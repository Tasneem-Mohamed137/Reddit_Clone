import { useMemo, useState } from 'react';
import { Bot, Search, Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useChat } from '../../context/ChatContext';
import { chatTitle, otherParticipants } from '../../utils/chat';
import { timeAgo } from '../../utils/format';
import Avatar from '../ui/Avatar';

export default function ThreadList({ query, activeId, onSelect }) {
  const { user } = useAuth();
  const { openAiChat } = useChat();
  const [filter, setFilter] = useState('');

  const filtered = useMemo(() => {
    const list = query.data ?? [];
    const q = filter.trim().toLowerCase();
    if (!q) return list;
    return list.filter((chat) => {
      const title = chatTitle(chat, user).toLowerCase();
      const preview = (chat.lastMessage?.body ?? '').toLowerCase();
      const matchesMember = otherParticipants(chat, user).some(
        (p) => p.username.toLowerCase().includes(q) || (p.displayName ?? '').toLowerCase().includes(q),
      );
      return title.includes(q) || preview.includes(q) || matchesMember;
    });
  }, [query.data, filter, user]);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="space-y-2 px-3 pb-2 pt-2">
        <div className="flex items-center gap-2 rounded-full bg-input px-3 py-1.5">
          <Search size={14} className="shrink-0 text-muted" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search chats..."
            className="w-full bg-transparent text-xs outline-none placeholder:text-muted"
          />
        </div>
        <button
          onClick={openAiChat}
          className="flex w-full items-center gap-2 rounded-xl border border-line bg-hover/40 px-3 py-2 text-left text-xs font-semibold hover:bg-hover"
        >
          <Bot size={16} className="shrink-0 text-brand" />
          <span>Ask Snoo AI</span>
          <span className="ml-auto rounded-full bg-brand/15 px-2 py-0.5 text-[10px] text-brand">AI Agent</span>
        </button>
      </div>

      {query.isLoading && (
        <div className="space-y-2 p-3">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="skeleton h-14" />
          ))}
        </div>
      )}

      {!query.isLoading && filtered.length === 0 && (
        <p className="px-4 py-8 text-center text-sm text-muted">
          {query.data?.length ? 'No matching chats.' : 'No chats yet. Start one with the + button.'}
        </p>
      )}

      <div className="flex-1 overflow-y-auto px-2 pb-2">
        {filtered.map((chat) => {
          const first = otherParticipants(chat, user)[0];
          const lastBody = chat.lastMessage?.deleted
            ? 'Message deleted'
            : chat.lastMessage?.body || (chat.lastMessage?.mediaUrls?.length ? 'Sent an image' : '');
          const preview = chat.lastMessage
            ? `${chat.lastMessage.senderId === user.id ? 'You: ' : ''}${lastBody}`
            : 'No messages yet';
          return (
            <button
              key={chat.id}
              onClick={() => onSelect(chat.id)}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-hover ${activeId === chat.id ? 'bg-hover' : ''}`}
            >
              {chat.isGroup ? (
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-btn/20 text-link">
                  <Users size={18} />
                </span>
              ) : (
                <Avatar name={first?.username ?? '?'} src={first?.avatarUrl} size={36} online={Boolean(first?.online)} />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className={`truncate text-sm ${chat.unreadCount ? 'font-semibold' : 'font-medium'}`}>{chatTitle(chat, user)}</span>
                    {!chat.isGroup && first?.isBot && (
                      <span className="shrink-0 rounded-full bg-brand/15 px-1.5 py-0.5 text-[9px] font-semibold text-brand">AI</span>
                    )}
                  </span>
                  <span className="shrink-0 text-[10px] text-muted">{timeAgo(chat.updatedAt)}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="rtl-aware truncate text-xs text-muted">{preview}</span>
                  {chat.unreadCount > 0 && (
                    <span className="min-w-5 shrink-0 rounded-full bg-brand px-1.5 text-center text-[10px] font-bold text-white">
                      {chat.unreadCount}
                    </span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
