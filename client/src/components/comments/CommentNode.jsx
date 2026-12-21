import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowBigDown, ArrowBigUp, MessageSquare, Pencil, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCommentVote } from '../../hooks/useCommentVote';
import { useRequireAuth } from '../../hooks/useRequireAuth';
import { countDescendants } from '../../utils/comments';
import { formatCount, timeAgo } from '../../utils/format';
import { UserHover } from '../people/HoverCards';
import Avatar from '../ui/Avatar';
import Markdown from '../ui/Markdown';
import CommentForm from './CommentForm';

const MAX_DEPTH = 8; // replies below this depth are behind a "Load more replies" button
const MAX_INDENT_DESKTOP = 6; // hard cap on visual right-shift so deep threads NEVER hit the right sidebar
const MAX_INDENT_MOBILE = 3; // hard cap on phones so composers never squeeze
const actionBtn =
  'flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2 text-xs font-medium text-muted hover:bg-input whitespace-nowrap';

function useIsMobile() {
  const [mobile, setMobile] = useState(() => (typeof window !== 'undefined' ? window.innerWidth < 640 : false));
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = (e) => setMobile(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return mobile;
}

export default function CommentNode({ comment, depth, actions, canModerate }) {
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
  const [showDeep, setShowDeep] = useState(false);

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
  const hasChildren = comment.children.length > 0;
  const deepHidden = depth >= MAX_DEPTH && !showDeep && hasChildren;
  const maxIndent = isMobile ? MAX_INDENT_MOBILE : MAX_INDENT_DESKTOP;
  // Once we reach maxIndent, render children FLUSH (zero extra right-shift) so comments never collide with the sidebar!
  const shouldIndent = depth < maxIndent;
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
      </div>
    );
  }

  const remove = () => {
    if (window.confirm('Delete this comment?')) actions.remove(comment.id).catch(() => {});
  };

  // Original full-size 28px avatar + pixel-aligned 2-column grid so the vertical guide line
  // sits dead-center directly beneath the avatar and runs continuously down its entire branch.
  return (
    <div id={`comment-${comment.id}`} ref={nodeRef} className="min-w-0 pt-2 first:pt-0">
      <div className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-2">
        <div className="flex flex-col items-center">
          {author ? (
            <Avatar name={authorName || author.username} src={author.avatarUrl} size={28} />
          ) : (
            <div className="h-7 w-7 shrink-0 rounded-full bg-input" />
          )}
          {(hasChildren || replying) && (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              className="group mt-1.5 flex w-full flex-1 justify-center"
              aria-label="Collapse thread"
              title="Collapse thread"
            >
              <span className="w-[1.5px] rounded-full bg-line transition-colors group-hover:bg-muted" />
            </button>
          )}
        </div>

        <div className="min-w-0 pb-1">
          <div
            className={`min-w-0 rounded-xl transition-colors ${
              isTarget ? 'bg-brand/10 p-1.5 ring-1 ring-brand/40' : ''
            }`}
          >
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-7 text-muted">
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
              <div className="-ml-2 mt-1 flex flex-wrap items-center gap-y-0.5">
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
                    setShowDeep(true);
                  }}
                />
              </div>
            )}
          </div>

          {hasChildren && shouldIndent && (
            <div className="mt-1 min-w-0">
              {deepHidden ? (
                <button onClick={() => setShowDeep(true)} className="text-xs font-medium text-link hover:underline">
                  Load more replies ({countDescendants(comment)})
                </button>
              ) : (
                comment.children.map((child) => (
                  <CommentNode key={child.id} comment={child} depth={depth + 1} actions={actions} canModerate={canModerate} />
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {/* Beyond maxIndent: render children flush at the same column (no extra horizontal shift!) */}
      {hasChildren && !shouldIndent && (
        <div className="mt-1 min-w-0">
          {deepHidden ? (
            <button onClick={() => setShowDeep(true)} className="py-1 text-xs font-medium text-link hover:underline">
              Load more replies ({countDescendants(comment)})
            </button>
          ) : (
            comment.children.map((child) => (
              <CommentNode key={child.id} comment={child} depth={depth + 1} actions={actions} canModerate={canModerate} />
            ))
          )}
        </div>
      )}
    </div>
  );
}
