import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Cake, Calendar, MessageCircle, Pencil, X } from 'lucide-react';
import { api, getErrorMessage } from '../api/client';
import FeedControls from '../components/feed/FeedControls';
import PostCard from '../components/feed/PostCard';
import PostList from '../components/feed/PostList';
import FollowButton from '../components/people/FollowButton';
import PersonRow from '../components/people/PersonRow';
import Avatar from '../components/ui/Avatar';
import Markdown from '../components/ui/Markdown';
import { useAuth } from '../context/AuthContext';
import { useChat } from '../context/ChatContext';
import { useToast } from '../context/ToastContext';
import { useFeedControls } from '../hooks/useFeedControls';
import { useInfinitePosts } from '../hooks/useInfinitePosts';
import { formatCount, formatDate, postUrl, timeAgo } from '../utils/format';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'posts', label: 'Posts' },
  { id: 'comments', label: 'Comments' },
];

function useUserComments(username) {
  return useQuery({
    queryKey: ['user-comments', username],
    queryFn: async () => (await api.get(`/users/${username}/comments`)).data.items,
  });
}

function CommentRows({ username, items }) {
  if (items.length === 0) return <p className="py-10 text-center text-muted">No comments yet.</p>;
  return items.map((c) => (
    <Link key={c.id} to={postUrl(c.post.communityName, c.post.id, c.post.title)} className="block rounded-2xl p-3 hover:bg-hover">
      <div dir="auto" className="text-xs text-muted">
        <bdi className="font-medium text-ink">u/{username}</bdi> commented on{' '}
        <bdi className="font-medium text-ink/90">{c.post.title}</bdi>{' '}
        <bdi>• r/{c.post.communityName} • {timeAgo(c.createdAt)}</bdi>
      </div>
      <div className="mt-1 line-clamp-3">
        <Markdown className="text-sm">{c.body}</Markdown>
      </div>
    </Link>
  ));
}

function Overview({ username, onSeeAll }) {
  const posts = useInfinitePosts(`/users/${username}/posts`, { sort: 'new', range: 'all' });
  const comments = useUserComments(username);
  const latestPosts = posts.data?.pages[0]?.items.slice(0, 5) ?? [];
  const latestComments = comments.data?.slice(0, 5) ?? [];

  return (
    <div>
      <h2 className="px-3 pt-2 text-xs font-medium uppercase tracking-wider text-muted">Latest posts</h2>
      {posts.isLoading && <div className="skeleton m-3 h-24" />}
      {!posts.isLoading && latestPosts.length === 0 && <p className="py-6 text-center text-muted">No posts yet.</p>}
      {latestPosts.map((post) => <PostCard key={post.id} post={post} />)}
      {latestPosts.length > 0 && <button onClick={() => onSeeAll('posts')} className="px-3 py-2 text-sm font-medium text-link hover:underline">See all posts</button>}

      <h2 className="px-3 pt-4 text-xs font-medium uppercase tracking-wider text-muted">Latest comments</h2>
      {comments.isLoading && <div className="skeleton m-3 h-16" />}
      {comments.data && <CommentRows username={username} items={latestComments} />}
      {(comments.data?.length ?? 0) > 5 && <button onClick={() => onSeeAll('comments')} className="px-3 py-2 text-sm font-medium text-link hover:underline">See all comments</button>}
    </div>
  );
}

function PostsTab({ username }) {
  const controls = useFeedControls('new');
  return (
    <>
      <FeedControls controls={controls} />
      <PostList path={`/users/${username}/posts`} controls={controls} empty="No posts yet." />
    </>
  );
}

function CommentsTab({ username }) {
  const comments = useUserComments(username);
  if (comments.isLoading) return <div className="skeleton h-24" />;
  return <CommentRows username={username} items={comments.data ?? []} />;
}

function SavedTab() {
  const controls = useFeedControls('new');
  return (
    <>
      <FeedControls controls={controls} />
      <PostList path="/users/me/saved" controls={controls} empty="You have not saved any posts yet." />
    </>
  );
}

export default function ProfilePage() {
  const { username } = useParams();
  const { user } = useAuth();
  const { messageUser } = useChat();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [connectionsKind, setConnectionsKind] = useState(null); // 'followers' | 'following' | null
  const tab = params.get('tab') ?? 'overview';
  const selectTab = (id) => setParams(id === 'overview' ? {} : { tab: id });

  const { data: profile, isLoading, isError } = useQuery({
    queryKey: ['profile', username, user?.id ?? 'anon'],
    queryFn: async () => (await api.get(`/users/${username}`)).data.user,
    retry: false,
  });

  const connections = useQuery({
    queryKey: ['profile-connections', username, connectionsKind],
    queryFn: async () => (await api.get(`/users/${username}/${connectionsKind}`)).data.items,
    enabled: Boolean(connectionsKind),
  });

  const toggleBlock = useMutation({
    mutationFn: () => (profile?.isBlocked ? api.delete(`/users/${username}/block`) : api.post(`/users/${username}/block`)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['profile', username] });
      queryClient.invalidateQueries({ queryKey: ['social'] });
      queryClient.invalidateQueries({ queryKey: ['posts'] });
      toast(profile?.isBlocked ? `Unblocked u/${username}` : `Blocked u/${username}`, 'success');
    },
    onError: (err) => toast(getErrorMessage(err), 'error'),
  });

  if (isLoading) return <div className="skeleton h-40" />;
  if (isError) {
    return (
      <div className="py-24 text-center">
        <h1 className="text-2xl font-semibold">User not found</h1>
        <p className="mt-1 text-muted">u/{username} does not exist.</p>
      </div>
    );
  }

  const isMe = user?.username === profile.username;

  return (
    <>
      <section className="rounded-2xl bg-card p-4 ring-1 ring-line">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
          <div className="flex items-start justify-between gap-3 sm:block">
            <Avatar name={profile.username} src={profile.avatarUrl} size={76} online={Boolean(profile.online)} />
            <div className="flex flex-wrap items-center justify-end gap-2 sm:hidden">
              {isMe ? (
                <Link to="/settings/profile" className="flex h-9 items-center gap-1.5 rounded-full border border-line px-4 text-sm font-semibold hover:bg-hover">
                  <Pencil size={15} /> Edit profile
                </Link>
              ) : (
                <>
                  {!profile.isBlocked && !profile.isBot && <FollowButton username={profile.username} className="!h-9 !px-4 !text-sm" />}
                  {!profile.isBlocked && (
                    <button onClick={() => messageUser(profile.username)} className="flex h-9 items-center gap-1.5 rounded-full border border-line px-3 text-sm font-semibold hover:bg-hover" aria-label="Message">
                      <MessageCircle size={15} />
                    </button>
                  )}
                  {user && !profile.isBot && (
                    <button
                      onClick={() => toggleBlock.mutate()}
                      disabled={toggleBlock.isPending}
                      className="flex h-9 items-center gap-1.5 rounded-full border border-line px-3 text-sm font-semibold hover:bg-hover disabled:opacity-50"
                      aria-label={profile.isBlocked ? 'Unblock' : 'Block'}
                    >
                      <Ban size={15} />
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h1 dir="auto" className="rtl-aware text-2xl font-bold leading-tight">{profile.displayName}</h1>
              {profile.isBot && (
                <span className="rounded-full bg-brand/15 px-2 py-0.5 text-[11px] font-semibold text-brand">AI</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
              <span>u/{profile.username}</span>
              {profile.followsYou && <span className="rounded-full bg-input px-2 py-0.5 text-[10px] font-medium">Follows you</span>}
            </div>
            {profile.bio && <p dir="auto" className="rtl-aware mt-2 text-sm">{profile.bio}</p>}
            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted">
              <span><b className="text-sm text-ink">{formatCount(profile.karma)}</b> karma</span>
              <button onClick={() => setConnectionsKind('followers')} className="hover:underline">
                <b className="text-sm text-ink">{formatCount(profile.followerCount)}</b> followers
              </button>
              <button onClick={() => setConnectionsKind('following')} className="hover:underline">
                <b className="text-sm text-ink">{formatCount(profile.followingCount)}</b> following
              </button>
              {profile.cakeDay && (
                <span className="flex items-center gap-1.5 whitespace-nowrap">
                  <Cake size={14} /> Cake day: {formatDate(profile.cakeDay)}
                </span>
              )}
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <Calendar size={14} /> Joined: {formatDate(profile.joinedAt ?? profile.createdAt)}
              </span>
            </div>
          </div>

          <div className="hidden shrink-0 sm:flex sm:flex-wrap sm:items-center sm:gap-2">
            {isMe ? (
              <Link to="/settings/profile" className="flex h-9 items-center gap-1.5 rounded-full border border-line px-4 text-sm font-semibold hover:bg-hover">
                <Pencil size={16} /> Edit profile
              </Link>
            ) : (
              <>
                {!profile.isBlocked && (
                  <>
                    {!profile.isBot && <FollowButton username={profile.username} className="!h-9 !px-5 !text-sm" />}
                    <button onClick={() => messageUser(profile.username)} className="flex h-9 items-center gap-1.5 rounded-full border border-line px-4 text-sm font-semibold hover:bg-hover">
                      <MessageCircle size={16} /> Message
                    </button>
                  </>
                )}
                {user && !profile.isBot && (
                  <button
                    onClick={() => toggleBlock.mutate()}
                    disabled={toggleBlock.isPending}
                    className={`flex h-9 items-center gap-1.5 rounded-full border border-line px-4 text-sm font-semibold hover:bg-hover ${
                      profile.isBlocked ? 'text-red-500' : 'text-muted'
                    }`}
                  >
                    <Ban size={15} /> {profile.isBlocked ? 'Unblock' : 'Block'}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </section>

      {connectionsKind && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setConnectionsKind(null)}>
          <div className="flex max-h-[75vh] w-full max-w-md flex-col rounded-2xl bg-card p-4 shadow-xl ring-1 ring-line" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold capitalize">{connectionsKind}</h2>
              <button onClick={() => setConnectionsKind(null)} className="rounded-full p-1 hover:bg-hover" aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              {connections.isLoading && <div className="skeleton h-14" />}
              {connections.data?.length === 0 && <p className="py-8 text-center text-sm text-muted">No {connectionsKind} yet.</p>}
              {connections.data?.map((person) => (
                <PersonRow key={person.id} person={person} compact />
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="my-3 flex gap-1">
        {[...TABS, ...(isMe ? [{ id: 'saved', label: 'Saved' }] : [])].map((t) => (
          <button key={t.id} onClick={() => selectTab(t.id)} className={`h-9 rounded-full px-4 text-sm font-medium ${tab === t.id ? 'bg-hover' : 'text-muted hover:bg-hover'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && <Overview username={profile.username} onSeeAll={selectTab} />}
      {tab === 'posts' && <PostsTab username={profile.username} />}
      {tab === 'comments' && <CommentsTab username={profile.username} />}
      {tab === 'saved' && isMe && <SavedTab />}
    </>
  );
}