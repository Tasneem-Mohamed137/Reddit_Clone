import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CornerUpLeft } from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { useRequireAuth } from '../../hooks/useRequireAuth';
import { buildTree } from '../../utils/comments';
import Dropdown from '../ui/Dropdown';
import SnooLoader from '../ui/SnooLoader';
import CommentForm from './CommentForm';
import CommentNode from './CommentNode';

const SORTS = [
  { value: 'best', label: 'Best' },
  { value: 'new', label: 'New' },
  { value: 'top', label: 'Top' },
];

const findNode = (nodes, targetId) => {
  for (const node of nodes) {
    if (node.id === targetId) return node;
    const found = findNode(node.children ?? [], targetId);
    if (found) return found;
  }
  return null;
};

export default function CommentSection({ postId, canModerate }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const requireAuth = useRequireAuth();
  const [sort, setSort] = useState('best');
  const [composing, setComposing] = useState(false);
  const [focusId, setFocusId] = useState(null); // real-Reddit "Continue this thread" focus mode

  const { data, isLoading, isError } = useQuery({
    queryKey: ['comments', postId, sort],
    queryFn: async () => (await api.get(`/posts/${postId}/comments`, { params: { sort } })).data.items,
  });
  const tree = useMemo(() => buildTree(data ?? []), [data]);
  const focusedNode = useMemo(() => (focusId ? findNode(tree, focusId) : null), [tree, focusId]);
  const displayed = focusedNode ? [focusedNode] : tree;

  // Runs a request, shows an error toast on failure (and rethrows so forms keep their text),
  // then refreshes the comments and the post's comment counter.
  const run = async (request, message) => {
    try {
      await request();
    } catch (err) {
      toast(getErrorMessage(err), 'error');
      throw err;
    }
    queryClient.invalidateQueries({ queryKey: ['comments', postId] });
    queryClient.invalidateQueries({ queryKey: ['post', postId] });
    if (message) toast(message);
  };

  const actions = {
    create: (body) => run(() => api.post(`/posts/${postId}/comments`, { body })),
    reply: (id, body) => run(() => api.post(`/comments/${id}/replies`, { body })),
    edit: (id, body) => run(() => api.patch(`/comments/${id}`, { body })),
    remove: (id) => run(() => api.delete(`/comments/${id}`), 'Comment deleted'),
  };

  return (
    <section className="mt-4">
      {composing ? (
        <CommentForm
          autoFocus
          placeholder="What are your thoughts?"
          onCancel={() => setComposing(false)}
          onSubmit={async (body) => {
            await actions.create(body);
            setComposing(false);
          }}
        />
      ) : (
        <button onClick={() => requireAuth() && setComposing(true)} className="h-10 w-full rounded-full border border-line px-4 text-left text-sm text-muted hover:bg-hover">
          Join the conversation
        </button>
      )}

      <div className="my-3 flex items-center text-xs text-muted">
        Sort by:
        <Dropdown label={SORTS.find((s) => s.value === sort).label} items={SORTS} onSelect={setSort} />
      </div>

      {focusedNode && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-card px-3 py-2 text-xs">
          <div className="flex items-center gap-2 font-medium text-ink">
            <span>Single comment thread</span>
          </div>
          <div className="flex items-center gap-3">
            {focusedNode.parentId && (
              <button
                type="button"
                onClick={() => setFocusId(focusedNode.parentId)}
                className="flex items-center gap-1 font-medium text-link hover:underline"
              >
                <CornerUpLeft size={13} /> Show parent
              </button>
            )}
            <button
              type="button"
              onClick={() => setFocusId(null)}
              className="flex items-center gap-1 font-medium text-link hover:underline"
            >
              <ArrowLeft size={13} /> View full discussion
            </button>
          </div>
        </div>
      )}

      {isLoading && <SnooLoader label="Loading comments..." size={30} compact />}
      {isError && <p className="text-sm text-danger">Could not load comments.</p>}
      {data && tree.length === 0 && (
        <p className="py-10 text-center text-muted">No comments yet. Be the first to share what you think!</p>
      )}
      {displayed.map((comment) => (
        <CommentNode
          key={comment.id}
          comment={comment}
          depth={0}
          actions={actions}
          canModerate={canModerate}
          onFocus={setFocusId}
        />
      ))}
    </section>
  );
}