import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, getErrorMessage } from '../api/client';
import { useToast } from '../context/ToastContext';
import { useRequireAuth } from './useRequireAuth';

// Serialize vote requests per commentId so fast upvote -> unvote clicks always reach the DB in exact click order.
const pendingByComment = new Map();
const latestSeqByComment = new Map();

const enqueueCommentVote = (commentId, value) => {
  const prev = pendingByComment.get(commentId) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => (await api.put(`/comments/${commentId}/vote`, { value })).data);
  pendingByComment.set(commentId, next);
  next.finally(() => {
    if (pendingByComment.get(commentId) === next) pendingByComment.delete(commentId);
  });
  return next;
};

// Optimistic comment voting (same idea as post voting): instant change, rollback on error,
// then the server's score is taken as the truth. Comment lists are flat arrays under ['comments', ...].
export const useCommentVote = () => {
  const queryClient = useQueryClient();
  const toast = useToast();
  const requireAuth = useRequireAuth();

  const patch = (commentId, fn) =>
    queryClient.setQueriesData({ queryKey: ['comments'] }, (items) =>
      Array.isArray(items) ? items.map((c) => (c.id === commentId ? fn(c) : c)) : items,
    );

  const mutation = useMutation({
    mutationFn: ({ commentId, value }) => enqueueCommentVote(commentId, value),
    onMutate: async ({ commentId, value }) => {
      const seq = (latestSeqByComment.get(commentId) ?? 0) + 1;
      latestSeqByComment.set(commentId, seq);
      await queryClient.cancelQueries({ queryKey: ['comments'] });
      const snapshot = queryClient.getQueriesData({ queryKey: ['comments'] });
      patch(commentId, (c) => ({ ...c, score: c.score + value - c.userVote, userVote: value }));
      return { snapshot, seq, commentId };
    },
    onError: (err, _vars, context) => {
      if (context && latestSeqByComment.get(context.commentId) === context.seq) {
        context.snapshot.forEach(([key, data]) => queryClient.setQueryData(key, data));
      }
      toast(getErrorMessage(err), 'error');
    },
    onSuccess: (result, { commentId }, context) => {
      if (context && latestSeqByComment.get(commentId) !== context.seq) return;
      patch(commentId, (c) => ({ ...c, ...result }));
    },
  });

  return (commentId, value) => {
    if (requireAuth()) mutation.mutate({ commentId, value });
  };
};