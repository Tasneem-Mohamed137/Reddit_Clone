import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getErrorMessage } from '../api/client';
import { appendMessage, replaceMessage } from '../api/chatCache';
import { registerServiceWorker, showBrowserNotification } from '../utils/pushNotifications';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';

const ChatContext = createContext(null);

export function ChatProvider({ children }) {
  const { user, openAuth } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState('empty'); // 'empty' (thread list only) | 'create' | 'chat'
  const [chatId, setChatId] = useState(null);
  const [typingUsers, setTypingUsers] = useState({}); // { [chatId]: { [userId]: true } }
  const [streamingMessages, setStreamingMessages] = useState({}); // { [chatId]: string }
  const [wsConnected, setWsConnected] = useState(false);
  const wsRef = useRef(null);
  const chatIdRef = useRef(chatId);

  useEffect(() => {
    chatIdRef.current = chatId;
  }, [chatId]);

  const chats = useQuery({
    queryKey: ['chats'],
    queryFn: async () => (await api.get('/chats')).data.items,
    enabled: Boolean(user),
  });
  const unreadTotal = (chats.data ?? []).reduce((sum, chat) => sum + chat.unreadCount, 0);

  // One WebSocket per logged-in user. The server pushes new chat messages and notification pings;
  // everything else is plain REST.
  useEffect(() => {
    if (!user) {
      setOpen(false);
      setMode('empty');
      setChatId(null);
      setTypingUsers({});
      setStreamingMessages({});
      setWsConnected(false);
      return undefined;
    }

    registerServiceWorker();

    let socket;
    let timer;
    let attempts = 0;
    let wasConnected = false;
    let stopped = false;

    const connect = () => {
      const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${scheme}://${window.location.host}/ws`);
      wsRef.current = socket;

      socket.onopen = () => {
        attempts = 0;
        setWsConnected(true);
        // After a reconnect we may have missed events, so refetch instead of trusting the cache.
        if (wasConnected) {
          queryClient.invalidateQueries({ queryKey: ['chats'] });
          queryClient.invalidateQueries({ queryKey: ['chat-messages'] });
          queryClient.invalidateQueries({ queryKey: ['notifications'] });
        }
        wasConnected = true;
      };

      socket.onmessage = (event) => {
        let data;
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }
        if (data.type === 'notification') {
          queryClient.invalidateQueries({ queryKey: ['notifications'] });
          if (localStorage.getItem('desktop_notifications') === 'true' && document.hidden) {
            showBrowserNotification('Reddit Clone', { body: 'You have a new notification', url: '/notifications' });
          }
        } else if (data.type === 'chat.message') {
          appendMessage(queryClient, data.message);
          setTypingUsers((prev) => {
            if (!prev[data.chatId]?.[data.message.senderId]) return prev;
            const nextChat = { ...prev[data.chatId] };
            delete nextChat[data.message.senderId];
            return { ...prev, [data.chatId]: nextChat };
          });
          setStreamingMessages((prev) => {
            if (!(data.chatId in prev)) return prev;
            const next = { ...prev };
            delete next[data.chatId];
            return next;
          });
          queryClient.invalidateQueries({ queryKey: ['chats'] });
        } else if (data.type === 'chat.stream_chunk') {
          setStreamingMessages((prev) => ({
            ...prev,
            [data.chatId]: (prev[data.chatId] ?? '') + data.chunk,
          }));
        } else if (data.type === 'chat.message_updated' || data.type === 'chat.message_deleted') {
          replaceMessage(queryClient, data.message);
          queryClient.invalidateQueries({ queryKey: ['chats'] });
        } else if (data.type === 'chat.read') {
          queryClient.setQueryData(['chats'], (list) =>
            list?.map((c) =>
              c.id === data.chatId ? { ...c, readAt: { ...(c.readAt ?? {}), [data.userId]: data.readAt } } : c,
            ),
          );
        } else if (data.type === 'chat.typing') {
          setTypingUsers((prev) => {
            const current = { ...(prev[data.chatId] ?? {}) };
            if (data.isTyping) current[data.userId] = true;
            else delete current[data.userId];
            return { ...prev, [data.chatId]: current };
          });
        } else if (data.type === 'chat.updated') {
          queryClient.invalidateQueries({ queryKey: ['chats'] });
        } else if (data.type === 'chat.left') {
          queryClient.invalidateQueries({ queryKey: ['chats'] });
          if (chatIdRef.current === data.chatId) {
            setMode('empty');
            setChatId(null);
          }
        } else if (data.type === 'presence') {
          queryClient.setQueryData(['chats'], (list) =>
            list?.map((c) => ({
              ...c,
              participants: c.participants.map((p) => (p.id === data.userId ? { ...p, online: data.online } : p)),
            })),
          );
          queryClient.setQueriesData({ queryKey: ['social'] }, (old) => {
            if (!Array.isArray(old)) return old;
            return old.map((u) => (u.id === data.userId ? { ...u, online: data.online } : u));
          });
        }
      };

      // Reconnect with exponential backoff: 1s, 2s, 4s ... capped at 15s.
      // If it never connected (e.g. backend down or stale cookie), try refresh once and stop after 4 attempts.
      socket.onclose = async () => {
        if (wsRef.current === socket) wsRef.current = null;
        setWsConnected(false);
        if (stopped) return;
        if (!wasConnected) {
          if (attempts === 1) {
            try {
              await api.post('/auth/refresh');
            } catch {
              return;
            }
          }
          if (attempts >= 4) return;
        }
        timer = setTimeout(connect, Math.min(1000 * 2 ** attempts++, 15_000));
      };
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      wsRef.current = null;
      socket.close();
    };
  }, [user?.id, queryClient]); // eslint-disable-line react-hooks/exhaustive-deps

  const sendTyping = useCallback((targetChatId, isTyping) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && targetChatId) {
      ws.send(JSON.stringify({ type: 'chat.typing', chatId: targetChatId, isTyping }));
    }
  }, []);

  const openPanel = () => {
    if (!user) {
      openAuth('login');
      return false;
    }
    setOpen(true);
    return true;
  };

  const value = {
    open,
    mode,
    chatId,
    chats,
    unreadTotal,
    typingUsers,
    streamingMessages,
    wsConnected,
    sendTyping,
    togglePanel: () => (open ? setOpen(false) : openPanel()),
    closePanel: () => setOpen(false),
    startNewChat: () => openPanel() && setMode('create'),
    showList: () => {
      setMode('empty');
      setChatId(null);
    },
    openThread: (id) => {
      setChatId(id);
      setMode('chat');
      setOpen(true);
    },
    openAiChat: async () => {
      if (!openPanel()) return;
      try {
        const { data } = await api.post('/chats/ai');
        queryClient.invalidateQueries({ queryKey: ['chats'] });
        setChatId(data.chat.id);
        setMode('chat');
      } catch (err) {
        toast(getErrorMessage(err), 'error');
      }
    },
    // Used by "Message" buttons: open (or create) the chat with one user and show it.
    messageUser: async (username) => {
      if (!openPanel()) return;
      try {
        const { data } = await api.post('/chats', { usernames: [username] });
        queryClient.invalidateQueries({ queryKey: ['chats'] });
        setChatId(data.chat.id);
        setMode('chat');
      } catch (err) {
        toast(getErrorMessage(err), 'error');
      }
    },
  };

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export const useChat = () => useContext(ChatContext);
