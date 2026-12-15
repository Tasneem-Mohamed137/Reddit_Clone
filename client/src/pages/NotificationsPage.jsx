import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import RequireAuth from '../components/auth/RequireAuth';
import Avatar from '../components/ui/Avatar';
import { Snoo } from '../components/ui/Logo';
import { useNotifications } from '../hooks/useNotifications';
import { postUrl, timeAgo } from '../utils/format';

const TABS = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'comments', label: 'Comments' },
  { id: 'follows', label: 'Follows' },
  { id: 'mentions', label: 'Mentions' },
];

const describe = (n) => {
  if (n.type === 'post_comment') return 'commented on your post';
  if (n.type === 'comment_reply') return 'replied to your comment';
  if (n.type === 'follow') return 'started following you';
  if (n.type === 'mention') return n.commentId ? 'mentioned you in a comment' : 'mentioned you in a post';
  if (n.type === 'upvote_milestone') return `helped your post reach ${n.meta?.milestone ?? ''} upvotes`;
  if (n.type === 'post_removed') return `removed your post “${n.meta?.postTitle ?? ''}” in r/${n.meta?.communityName ?? ''}`;
  if (n.type === 'security_alert') return `detected a new login (${n.meta?.browser ?? 'Unknown'} on ${n.meta?.os ?? 'Unknown'})`;
  return 'interacted with you';
};

const hrefOf = (n) => {
  if (n.post) {
    const base = postUrl(n.post.communityName, n.post.id, n.post.title);
    return n.commentId ? `${base}#comment-${n.commentId}` : base;
  }
  if (n.type === 'post_removed' && n.meta?.communityName) return `/r/${n.meta.communityName}`;
  if (n.type === 'security_alert') return '/settings/profile';
  return `/user/${n.actor.username}`;
};

function Row({ n, onRead, onDelete }) {
  return (
    <div className={`group flex items-start gap-3 rounded-2xl p-3 hover:bg-hover ${n.read ? '' : 'bg-hover/60'}`}>
      <Link to={hrefOf(n)} onClick={() => !n.read && onRead(n.id)} className="flex min-w-0 flex-1 items-start gap-3">
        <Avatar name={n.actor.username} src={n.actor.avatarUrl} size={40} />
        <div className="min-w-0 flex-1 text-sm">
          <span className="font-medium">u/{n.actor.username}</span> {describe(n)}
          {n.post && <span className="rtl-aware text-muted"> “{n.post.title}”</span>}
          <div className="mt-0.5 text-xs text-muted">
            {timeAgo(n.createdAt)}
            {n.post && ` • r/${n.post.communityName}`}
          </div>
        </div>
      </Link>
      <div className="flex shrink-0 items-center gap-2 pt-1">
        {!n.read && <span className="h-2.5 w-2.5 rounded-full bg-brand" aria-label="Unread" />}
        <button
          onClick={() => onDelete(n.id)}
          className="rounded-full p-1.5 text-muted opacity-0 transition-opacity hover:bg-input hover:text-red-500 group-hover:opacity-100"
          aria-label="Delete notification"
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );
}

function EmptyState() {
  const popular = useQuery({
    queryKey: ['communities', 'popular-one'],
    queryFn: async () => (await api.get('/communities', { params: { limit: 1 } })).data.items[0] ?? null,
  });
  const community = popular.data;

  return (
    <div className="flex flex-col items-center py-12 text-center">
      <Snoo size={150} />
      <h2 className="mt-8 text-xl font-semibold">You don&apos;t have any activity yet</h2>
      <p className="mt-2 max-w-sm text-muted">
        That&apos;s okay, maybe you just need the right inspiration.{' '}
        {community ? `Check out r/${community.name}, a popular community for discussion.` : 'Check out Popular for discussion.'}
      </p>
      <Link to={community ? `/r/${community.name}` : '/popular'} className="mt-8 rounded-full bg-input px-5 py-3 text-sm font-semibold hover:bg-hover">
        {community ? `Visit r/${community.name}` : 'Visit Popular'}
      </Link>
    </div>
  );
}

function NotificationsView() {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState('all');
  const [desktopEnabled, setDesktopEnabled] = useState(
    () => typeof window !== 'undefined' && localStorage.getItem('desktop_notifications') === 'true',
  );
  const query = useNotifications(filter);
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const unreadCount = query.data?.pages[0]?.unreadCount ?? 0;

  const markRead = useMutation({
    mutationFn: (id) => api.post(`/notifications/${id}/read`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const markAllRead = useMutation({
    mutationFn: () => api.post('/notifications/read-all'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const remove = useMutation({
    mutationFn: (id) => api.delete(`/notifications/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const toggleDesktop = async () => {
    if (typeof Notification === 'undefined') return;
    if (!desktopEnabled) {
      const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (perm === 'granted') {
        localStorage.setItem('desktop_notifications', 'true');
        setDesktopEnabled(true);
      }
    } else {
      localStorage.setItem('desktop_notifications', 'false');
      setDesktopEnabled(false);
    }
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">Notifications</h1>
        <div className="flex items-center gap-2">
          {typeof Notification !== 'undefined' && (
            <button
              onClick={toggleDesktop}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold ${
                desktopEnabled ? 'bg-brand/15 text-brand' : 'bg-input text-muted hover:bg-hover'
              }`}
            >
              <Bell size={14} /> {desktopEnabled ? 'Desktop alerts on' : 'Enable desktop alerts'}
            </button>
          )}
          {unreadCount > 0 && (
            <button
              onClick={() => markAllRead.mutate()}
              disabled={markAllRead.isPending}
              className="flex items-center gap-1.5 rounded-full bg-input px-3 py-1.5 text-xs font-semibold hover:bg-hover"
            >
              <CheckCheck size={14} /> Mark all read
            </button>
          )}
        </div>
      </div>

      <div className="mb-4 flex flex-wrap gap-1.5">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setFilter(t.id)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold ${
              filter === t.id ? 'bg-btn text-white' : 'bg-input text-muted hover:bg-hover'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {query.isLoading && <div className="skeleton h-20" />}
      {!query.isLoading && items.length === 0 && <EmptyState />}
      {items.map((n) => (
        <Row key={n.id} n={n} onRead={(id) => markRead.mutate(id)} onDelete={(id) => remove.mutate(id)} />
      ))}

      {query.hasNextPage && (
        <div className="mt-4 flex justify-center">
          <button
            onClick={() => query.fetchNextPage()}
            disabled={query.isFetchingNextPage}
            className="rounded-full bg-input px-5 py-2 text-xs font-semibold hover:bg-hover"
          >
            {query.isFetchingNextPage ? 'Loading...' : 'Load more'}
          </button>
        </div>
      )}
    </>
  );
}

export default function NotificationsPage() {
  return (
    <RequireAuth>
      <NotificationsView />
    </RequireAuth>
  );
}
