import { useEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, ImagePlus, LogOut, MoreVertical, Pencil, Send, Trash2, UserPlus, X } from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { appendMessage, replaceMessage } from '../../api/chatCache';
import { uploadFiles } from '../../api/uploads';
import { useAuth } from '../../context/AuthContext';
import { useChat } from '../../context/ChatContext';
import { useToast } from '../../context/ToastContext';
import { chatTitle, otherParticipants } from '../../utils/chat';
import { timeAgo } from '../../utils/format';
import Avatar from '../ui/Avatar';
import Lightbox from '../ui/Lightbox';
import Markdown from '../ui/Markdown';

export default function ChatWindow({ chat }) {
  const { user } = useAuth();
  const { showList, typingUsers, streamingMessages, sendTyping } = useChat();
  const queryClient = useQueryClient();
  const toast = useToast();
  const scroller = useRef(null);
  const fileInput = useRef(null);
  const lastTypingSent = useRef(0);

  const [draft, setDraft] = useState('');
  const [mediaUrls, setMediaUrls] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editBody, setEditBody] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [groupName, setGroupName] = useState(chat.name ?? '');
  const [addingMember, setAddingMember] = useState(false);
  const [memberUsername, setMemberUsername] = useState('');
  const [lightbox, setLightbox] = useState(null); // { urls, index }

  const messages = useInfiniteQuery({
    queryKey: ['chat-messages', chat.id],
    initialPageParam: null,
    queryFn: async ({ pageParam }) =>
      (await api.get(`/chats/${chat.id}/messages`, { params: { before: pageParam ?? undefined, limit: 30 } })).data,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
  });
  const list = messages.data ? [...messages.data.pages].reverse().flatMap((page) => page.items) : [];
  const lastId = list.at(-1)?.id;
  const hasUnread = chat.unreadCount > 0;
  const people = new Map(chat.participants.map((p) => [p.id, p]));

  // Opening the chat (or receiving a message while it is open) marks it as read.
  useEffect(() => {
    if (!hasUnread) return;
    api.post(`/chats/${chat.id}/read`).then(() => queryClient.invalidateQueries({ queryKey: ['chats'] }));
  }, [chat.id, hasUnread, lastId, queryClient]);

  const streamingText = streamingMessages[chat.id] ?? '';

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [chat.id, lastId, streamingText]);

  const send = useMutation({
    mutationFn: async (payload) => (await api.post(`/chats/${chat.id}/messages`, payload)).data.message,
    onSuccess: (message) => {
      appendMessage(queryClient, message);
      queryClient.invalidateQueries({ queryKey: ['chats'] });
    },
  });

  const editMsg = useMutation({
    mutationFn: async ({ msgId, body }) => (await api.patch(`/chats/${chat.id}/messages/${msgId}`, { body })).data.message,
    onSuccess: (message) => {
      replaceMessage(queryClient, message);
      queryClient.invalidateQueries({ queryKey: ['chats'] });
      setEditingId(null);
    },
    onError: (err) => toast(getErrorMessage(err), 'error'),
  });

  const deleteMsg = useMutation({
    mutationFn: async (msgId) => (await api.delete(`/chats/${chat.id}/messages/${msgId}`)).data.message,
    onSuccess: (message) => {
      replaceMessage(queryClient, message);
      queryClient.invalidateQueries({ queryKey: ['chats'] });
    },
    onError: (err) => toast(getErrorMessage(err), 'error'),
  });

  const renameGroup = useMutation({
    mutationFn: async (name) => (await api.patch(`/chats/${chat.id}`, { name: name || null })).data.chat,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['chats'] });
      setRenaming(false);
    },
    onError: (err) => toast(getErrorMessage(err), 'error'),
  });

  const addMember = useMutation({
    mutationFn: async (username) => (await api.post(`/chats/${chat.id}/members`, { usernames: [username] })).data.chat,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['chats'] });
      setMemberUsername('');
      setAddingMember(false);
    },
    onError: (err) => toast(getErrorMessage(err), 'error'),
  });

  const leaveGroup = useMutation({
    mutationFn: async () => api.delete(`/chats/${chat.id}/membership`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['chats'] });
      showList();
    },
    onError: (err) => toast(getErrorMessage(err), 'error'),
  });

  const handleDraftChange = (e) => {
    setDraft(e.target.value);
    const now = Date.now();
    if (now - lastTypingSent.current > 2000) {
      lastTypingSent.current = now;
      sendTyping(chat.id, true);
    }
  };

  const handleFilePick = async (e) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    setUploading(true);
    try {
      const uploaded = await uploadFiles(files.slice(0, 4 - mediaUrls.length));
      setMediaUrls((prev) => [...prev, ...uploaded.map((u) => u.url)].slice(0, 4));
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setUploading(false);
    }
  };

  const submit = () => {
    const body = draft.trim();
    if (!body && mediaUrls.length === 0) return;
    const payload = { body, mediaUrls };
    setDraft('');
    setMediaUrls([]);
    sendTyping(chat.id, false);
    send.mutate(payload, {
      onError: (err) => {
        setDraft(body);
        setMediaUrls(payload.mediaUrls);
        toast(getErrorMessage(err), 'error');
      },
    });
  };

  const onKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  const others = otherParticipants(chat, user);
  const first = others[0];
  const lastMineIdx = list.reduce((acc, m, idx) => (m.senderId === user.id ? idx : acc), -1);
  const lastMine = lastMineIdx >= 0 ? list[lastMineIdx] : null;
  const seenByOthers =
    lastMine &&
    others.some((p) => {
      const readIso = chat.readAt?.[p.id];
      return readIso && Date.parse(readIso) >= Date.parse(lastMine.createdAt);
    });

  const activeTypers = Object.keys(typingUsers[chat.id] ?? {})
    .filter((id) => id !== user.id)
    .map((id) => people.get(id)?.username)
    .filter(Boolean);

  return (
    <div className="flex h-full flex-col">
      <header className="relative flex items-center gap-3 border-b border-line px-4 py-3">
        <button onClick={showList} className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-hover sm:hidden" aria-label="Back">
          <ArrowLeft size={18} />
        </button>
        <Avatar name={first?.username ?? '?'} src={first?.avatarUrl} size={32} online={Boolean(first?.online)} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h2 className="truncate text-sm font-semibold">{chatTitle(chat, user)}</h2>
            {!chat.isGroup && first?.isBot && (
              <span className="shrink-0 rounded-full bg-brand/15 px-1.5 py-0.5 text-[9px] font-semibold text-brand">AI</span>
            )}
          </div>
          {!chat.isGroup && first?.online && <p className="text-[11px] text-green-500">Online</p>}
          {chat.isGroup && <p className="text-[11px] text-muted">{chat.participants.length} members</p>}
        </div>
        {chat.isGroup && (
          <button
            onClick={() => setMenuOpen((v) => !v)}
            className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-hover"
            aria-label="Group options"
          >
            <MoreVertical size={16} />
          </button>
        )}
        {menuOpen && chat.isGroup && (
          <div className="absolute right-4 top-12 z-20 w-44 rounded-xl border border-line bg-app p-1 shadow-lg">
            <button
              onClick={() => {
                setGroupName(chat.name ?? '');
                setRenaming(true);
                setMenuOpen(false);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-hover"
            >
              <Pencil size={14} /> Rename group
            </button>
            <button
              onClick={() => {
                setAddingMember(true);
                setMenuOpen(false);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-hover"
            >
              <UserPlus size={14} /> Add member
            </button>
            <button
              onClick={() => leaveGroup.mutate()}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-red-500 hover:bg-hover"
            >
              <LogOut size={14} /> Leave group
            </button>
          </div>
        )}
      </header>

      {renaming && (
        <div className="flex items-center gap-2 border-b border-line bg-hover/40 px-3 py-2">
          <input
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            placeholder="Group name..."
            maxLength={60}
            className="flex-1 rounded-full bg-input px-3 py-1 text-xs outline-none"
          />
          <button onClick={() => renameGroup.mutate(groupName)} className="rounded-full bg-btn px-3 py-1 text-xs font-semibold text-white">
            Save
          </button>
          <button onClick={() => setRenaming(false)} className="rounded-full px-2 py-1 text-xs text-muted hover:bg-hover">
            Cancel
          </button>
        </div>
      )}

      {addingMember && (
        <div className="flex items-center gap-2 border-b border-line bg-hover/40 px-3 py-2">
          <input
            value={memberUsername}
            onChange={(e) => setMemberUsername(e.target.value)}
            placeholder="Username to add..."
            className="flex-1 rounded-full bg-input px-3 py-1 text-xs outline-none"
          />
          <button
            onClick={() => memberUsername.trim() && addMember.mutate(memberUsername.trim().replace(/^u\//i, ''))}
            className="rounded-full bg-btn px-3 py-1 text-xs font-semibold text-white"
          >
            Add
          </button>
          <button onClick={() => setAddingMember(false)} className="rounded-full px-2 py-1 text-xs text-muted hover:bg-hover">
            Cancel
          </button>
        </div>
      )}

      <div ref={scroller} className="flex-1 space-y-2 overflow-y-auto p-4">
        {messages.hasNextPage && (
          <button onClick={() => messages.fetchNextPage()} disabled={messages.isFetchingNextPage} className="mx-auto block text-xs font-medium text-link hover:underline">
            {messages.isFetchingNextPage ? 'Loading...' : 'Load earlier messages'}
          </button>
        )}
        {messages.isLoading && <div className="skeleton h-12" />}
        {messages.data && list.length === 0 && <p className="py-10 text-center text-sm text-muted">Say hi 👋</p>}

        {list.map((m, i) => {
          const mine = m.senderId === user.id;
          const showName = chat.isGroup && !mine && list[i - 1]?.senderId !== m.senderId;
          const isEditing = editingId === m.id;
          return (
            <div key={m.id} className={`group flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
              {showName && <span className="mb-0.5 px-2 text-xs text-muted">u/{people.get(m.senderId)?.username ?? 'unknown'}</span>}
              <div className="flex items-center gap-1.5">
                {mine && !m.deleted && !isEditing && (
                  <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                    <button
                      onClick={() => {
                        setEditingId(m.id);
                        setEditBody(m.body);
                      }}
                      className="rounded-full p-1 text-muted hover:bg-hover hover:text-ink"
                      aria-label="Edit message"
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      onClick={() => deleteMsg.mutate(m.id)}
                      className="rounded-full p-1 text-muted hover:bg-hover hover:text-red-500"
                      aria-label="Delete message"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                )}

                {isEditing ? (
                  <div className="flex items-center gap-1.5 rounded-2xl bg-input p-2">
                    <input
                      value={editBody}
                      onChange={(e) => setEditBody(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && editBody.trim() && editMsg.mutate({ msgId: m.id, body: editBody.trim() })}
                      className="bg-transparent text-sm outline-none"
                      autoFocus
                    />
                    <button
                      onClick={() => editBody.trim() && editMsg.mutate({ msgId: m.id, body: editBody.trim() })}
                      className="rounded-full bg-btn p-1 text-white"
                      aria-label="Save edit"
                    >
                      <Check size={12} />
                    </button>
                    <button onClick={() => setEditingId(null)} className="rounded-full p-1 text-muted hover:bg-hover" aria-label="Cancel edit">
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <div
                    className={`rtl-aware max-w-[80%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm [overflow-wrap:anywhere] ${
                      m.deleted ? 'border border-line bg-transparent italic text-muted' : mine ? 'bg-btn text-white' : 'bg-input'
                    }`}
                  >
                    {m.deleted ? (
                      'Message deleted'
                    ) : (
                      <>
                        {m.mediaUrls?.length > 0 && (
                          <div className="mb-1.5 grid gap-1.5">
                            {m.mediaUrls.map((url, idx) => (
                              <img
                                key={url}
                                src={url}
                                alt=""
                                onClick={() => setLightbox({ urls: m.mediaUrls, index: idx })}
                                className="max-h-48 cursor-zoom-in rounded-xl object-cover"
                              />
                            ))}
                          </div>
                        )}
                        {people.get(m.senderId)?.username === 'snoo_ai' ? <Markdown>{m.body}</Markdown> : m.body}
                      </>
                    )}
                  </div>
                )}
              </div>
              <span className="px-2 text-[10px] text-muted">
                {timeAgo(m.createdAt)}
                {m.editedAt && !m.deleted && ' (edited)'}
                {i === lastMineIdx && seenByOthers && ' • Seen'}
              </span>
            </div>
          );
        })}

        {streamingText && (
          <div className="flex flex-col items-start">
            <div className="rtl-aware max-w-[80%] rounded-2xl bg-input px-3 py-2 text-sm [overflow-wrap:anywhere]">
              <Markdown>{streamingText}</Markdown>
            </div>
            <span className="px-2 text-[10px] text-muted">Snoo AI • streaming...</span>
          </div>
        )}

        {activeTypers.length > 0 && !streamingText && (
          <div className="px-2 text-xs italic text-muted">
            {activeTypers.includes('snoo_ai')
              ? 'Snoo AI is thinking...'
              : `${activeTypers.map((u) => `u/${u}`).join(', ')} ${activeTypers.length > 1 ? 'are' : 'is'} typing...`}
          </div>
        )}
      </div>

      {lightbox && (
        <Lightbox
          urls={lightbox.urls}
          index={lightbox.index}
          onChange={(index) => setLightbox((prev) => ({ ...prev, index }))}
          onClose={() => setLightbox(null)}
        />
      )}

      {mediaUrls.length > 0 && (
        <div className="flex gap-2 border-t border-line px-3 pt-2">
          {mediaUrls.map((url) => (
            <div key={url} className="relative h-14 w-14">
              <img src={url} alt="" className="h-full w-full rounded-lg object-cover" />
              <button
                onClick={() => setMediaUrls((prev) => prev.filter((u) => u !== url))}
                className="absolute -right-1 -top-1 rounded-full bg-app p-0.5 shadow"
                aria-label="Remove attachment"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-end gap-2 border-t border-line p-3">
        <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={handleFilePick} />
        <button
          onClick={() => fileInput.current?.click()}
          disabled={uploading || mediaUrls.length >= 4}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-input text-muted hover:bg-hover hover:text-ink disabled:opacity-40"
          aria-label="Attach image"
        >
          <ImagePlus size={18} />
        </button>
        <textarea
          value={draft}
          onChange={handleDraftChange}
          onBlur={() => sendTyping(chat.id, false)}
          onKeyDown={onKeyDown}
          rows={1}
          maxLength={2000}
          placeholder="Message"
          className="rtl-aware max-h-28 min-h-10 flex-1 resize-none rounded-3xl bg-input px-4 py-2.5 text-sm outline-none placeholder:text-muted"
        />
        <button
          onClick={submit}
          disabled={(!draft.trim() && mediaUrls.length === 0) || uploading}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-btn text-white hover:opacity-90 disabled:opacity-40"
          aria-label="Send"
        >
          <Send size={18} />
        </button>
      </div>
    </div>
  );
}
