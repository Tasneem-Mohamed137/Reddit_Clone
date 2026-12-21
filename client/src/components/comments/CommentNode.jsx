import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowBigDown, ArrowBigUp, ChevronRight, MessageSquare, Pencil, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCommentVote } from '../../hooks/useCommentVote';
import { useRequireAuth } from '../../hooks/useRequireAuth';
import { countDescendants } from '../../utils/comments';
import { formatCount, timeAgo } from '../../utils/format';
import { UserHover } from '../people/HoverCards';
import Avatar from '../ui/Avatar';
import Markdown from '../ui/Markdown';
import CommentForm from './CommentForm';

// Real-Reddit thread depth limits: beyond this depth, clicking "Continue this thread ->"
// opens the sub-thread focused at depth 0 with full width (zero staircase, zero squished composers).
const MAX_DEPTH_DESKTOP = 7;
const MAX_DEPTH_MOBILE = 4;

const actionBtn =
  'flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-medium text-muted hover:bg-input whitespace-nowrap';

function useIsMobile() {
  const [mobile, setMobile] = useState(() => (typeof window !== 'undefined' ? window.innerWidth < 640 : false));
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = (e) => setMobile(e.matches);
    setMobile(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return mobile;
}

export default function CommentNode({ comment, depth, actions, canModerate, onFocus }) {
  const { user } = useAuth();
  const requireAuth = useRequireAuth();
  const vote = useCommentVote();
  const { hash } = useLocation();
  const nodeRef = useRef(null);
  const isMobile = useIsMobile();
  const isTarget = hash === `#comment-${comment.id}`;
  const [collapsed, setCollapsed] = useState(false);
  const [replying, setReplying] = useState(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (isTarget && nodeRef.current) {
      nodeRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [isTarget]);

  const author = comment.author;
  const authorName = author?.displayName?.trim();
  const authorLabel = author ? authorName || `u/${author.username}` : '[deleted]';
  const showHandle = Boolean(author && authorName && authorName !== author.username);
  const isAuthor = Boolean(user && author?.username === user.username);
  const canDelete = isAuthor || canModerate;
  const maxDepth = isMobile ? MAX_DEPTH_MOBILE : MAX_DEPTH_DESKTOP;
  const hasChildren = comment.children.length > 0;
  const shouldContinueThread = depth >= maxDepth && hasChildren;
  const up = comment.userVote === 1;
  const down = comment.userVote === -1;

  if (collapsed) {
    return (
      <div className="flex items-center gap-2 py-1.5 text-xs text-muted">
        <button
          onClick={() => setCollapsed(false)}
          className="flex h-6 w-6 items-center justify-center rounded-full bg-input hover:bg-line"
          aria-label="Expand thread"
        >
          <Plus size={14} />
        </button>
        <span className="font-medium text-ink">{authorLabel}</span>
        <span>• {timeAgo(comment.createdAt)}</span>
        {hasChildren && <span className="text-muted">({countDescendants(comment)} hidden)</span>}
      </div>
    );
  }

  const remove = () => {
    if (window.confirm('Delete this comment?')) actions.remove(comment.id).catch(() => {});
  };

  // Compact deleted placeholder without wasting an avatar slot or pushing depth further right.
  if (comment.deleted && hasChildren) {
    return (
      <div id={`comment-${comment.id}`} ref={nodeRef} className="min-w-0 py-0.5">
        <div className="py-1 text-xs italic text-muted">
          {comment.body || '[deleted]'} • {timeAgo(comment.createdAt)}
        </div>
        <div className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-1.5 sm:grid-cols-[22px_minmax(0,1fr)] sm:gap-x-1.5">
          <div className="flex justify-center">
            <span className="w-[1.5px] flex-1 rounded-full bg-line" />
          </div>
          <div className="min-w-0">
            {comment.children.map((child) => (
              <CommentNode
                key={child.id}
                comment={child}
                depth={depth}
                actions={actions}
                canModerate={canModerate}
                onFocus={onFocus}
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Exact real-Reddit 2-column grid:
  //   Column 1: avatar + single continuous vertical guide line centered directly beneath it
  //   Column 2: header, body, action bar, reply form, AND nested children
  // Every level aligns mathematically to the exact same vertical axis with zero offset drift.
  return (
    <div id={`comment-${comment.id}`} ref={nodeRef} className="min-w-0 pt-2 first:pt-0">
      <div className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-1.5 sm:grid-cols-[22px_minmax(0,1fr)] sm:gap-x-1.5">
        {/* Column 1: Avatar + single aligned vertical thread line */}
        <div className="flex flex-col items-center">
          <div className="flex h-5 w-5 shrink-0 items-center justify-center sm:h-[22px] sm:w-[22px]">
            {author ? (
              <Avatar name={authorName || author.username} src={author.avatarUrl} size={isMobile ? 20 : 22} />
            ) : (
              <div className="h-5 w-5 rounded-full bg-input sm:h-[22px] sm:w-[22px]" />
            )}
          </div>
          {(hasChildren || replying) && (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              className="group mt-1.5 flex w-full flex-1 justify-center"
              aria-label="Collapse thread"
              title="Collapse thread"
            >
              <span className="w-[1.5px] rounded-full bg-line transition-colors group-hover:bg-brand" />
            </button>
          )}
        </div>

        {/* Column 2: Comment content + children */}
        <div className="min-w-0">
          <div
            className={`min-w-0 rounded-xl transition-colors ${
              isTarget ? 'bg-brand/10 px-2 py-1 ring-1 ring-brand/40' : ''
            }`}
          >
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-6 text-muted sm:leading-7">
              {author ? (
                <UserHover username={author.username}>
                  <Link to={`/user/${author.username}`} className="font-medium text-ink hover:underline">
                    {authorLabel}
                    {showHandle && <span className="ml-1 font-normal text-muted">u/{author.username}</span>}
                  </Link>
                </UserHover>
              ) : (
                <span>[deleted]</span>
              )}
              <span className="whitespace-nowrap">• {timeAgo(comment.createdAt)}</span>
              {comment.edited && <span className="whitespace-nowrap">• edited</span>}
            </div>

            {editing ? (
              <div className="mt-1">
                <CommentForm
                  initial={comment.body}
                  autoFocus
                  submitLabel="Save"
                  onCancel={() => setEditing(false)}
                  onSubmit={async (body) => {
                    await actions.edit(comment.id, body);
                    setEditing(false);
                  }}
                />
              </div>
            ) : comment.deleted ? (
              <p className="mt-0.5 text-sm italic text-muted">{comment.body}</p>
            ) : (
              <Markdown className="mt-0.5">{comment.body}</Markdown>
            )}

            {!comment.deleted && !editing && (
              <div className="-ml-2 mt-1 flex flex-wrap items-center gap-0.5">
                <button
                  onClick={() => vote(comment.id, up ? 0 : 1)}
                  className={`${actionBtn} ${up ? '!text-brand' : ''}`}
                  aria-label="Upvote"
                >
                  <ArrowBigUp size={18} fill={up ? 'currentColor' : 'none'} />
                </button>
                <span className={`min-w-4 text-center text-xs font-semibold ${up ? 'text-brand' : down ? 'text-down' : ''}`}>
                  {formatCount(comment.score)}
                </span>
                <button
                  onClick={() => vote(comment.id, down ? 0 : -1)}
                  className={`${actionBtn} ${down ? '!text-down' : ''}`}
                  aria-label="Downvote"
                >
                  <ArrowBigDown size={18} fill={down ? 'currentColor' : 'none'} />
                </button>
                <button onClick={() => requireAuth() && setReplying((r) => !r)} className={actionBtn}>
                  <MessageSquare size={14} /> Reply
                </button>
                {isAuthor && (
                  <button onClick={() => setEditing(true)} className={actionBtn}>
                    <Pencil size={14} /> Edit
                  </button>
                )}
                {canDelete && (
                  <button onClick={remove} className={actionBtn}>
                    <Trash2 size={14} /> {isAuthor ? 'Delete' : 'Remove'}
                  </button>
                )}
              </div>
            )}

            {replying && (
              <div className="mt-2">
                <CommentForm
                  autoFocus
                  placeholder="What are your thoughts?"
                  submitLabel="Reply"
                  onCancel={() => setReplying(false)}
                  onSubmit={async (body) => {
                    await actions.reply(comment.id, body);
                    setReplying(false);
                    if (depth >= maxDepth && onFocus) onFocus(comment.id);
                  }}
                />
              </div>
            )}
          </div>

          {hasChildren && (
            <div className="mt-1 min-w-0">
              {shouldContinueThread ? (
                <button
                  type="button"
                  onClick={() => onFocus?.(comment.id)}
                  className="mt-1 inline-flex items-center gap-1 rounded-full border border-line bg-card px-3 py-1 text-xs font-medium text-link hover:bg-hover"
                >
                  Continue this thread ({countDescendants(comment)}) <ChevronRight size={14} />
                </button>
              ) : (
                comment.children.map((child) => (
                  <CommentNode
                    key={child.id}
                    comment={child}
                    depth={depth + 1}
                    actions={actions}
                    canModerate={canModerate}
                    onFocus={onFocus}
                  />
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
