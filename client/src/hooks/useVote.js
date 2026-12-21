import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, getErrorMessage } from '../api/client';
import { mapCachedPosts, restorePosts, snapshotPosts } from '../api/postCache';
import { useToast } from '../context/ToastContext';
import { useRequireAuth } from './useRequireAuth';

// Serialize vote requests per postId so fast upvote -> unvote clicks always reach the DB in exact click order.
const pendingByPost = new Map();
const latestSeqByPost = new Map();

const enqueueVote = (postId, value) => {
  const prev = pendingByPost.get(postId) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => (await api.put(`/posts/${postId}/vote`, { value })).data);
  pendingByPost.set(postId, next);
  next.finally(() => {
    if (pendingByPost.get(postId) === next) pendingByPost.delete(postId);
  });
  return next;
};

// Optimistic voting: the UI changes instantly, rolls back if the server refuses,
// and finally takes the server's score as the truth.
export const useVote = () => {
  const queryClient = useQueryClient();
  const toast = useToast();
  const requireAuth = useRequireAuth();

  const mutation = useMutation({
    mutationFn: ({ postId, value }) => enqueueVote(postId, value),

    onMutate: async ({ postId, value }) => {
      const seq = (latestSeqByPost.get(postId) ?? 0) + 1;
      latestSeqByPost.set(postId, seq);
      await queryClient.cancelQueries({ queryKey: ['posts'] });
      await queryClient.cancelQueries({ queryKey: ['post'] });
      const snapshot = snapshotPosts(queryClient);
      // Same delta rule as the server: newValue - oldValue.
      mapCachedPosts(queryClient, (post) =>
        post.id === postId ? { ...post, score: post.score + value - post.userVote, userVote: value } : post,
      );
      return { snapshot, seq, postId };
    },

    onError: (err, _vars, context) => {
      if (context && latestSeqByPost.get(context.postId) === context.seq) {
        restorePosts(queryClient, context.snapshot);
      }
      toast(getErrorMessage(err), 'error');
    },

    onSuccess: (result, { postId }, context) => {
      if (context && latestSeqByPost.get(postId) !== context.seq) return;
      mapCachedPosts(queryClient, (post) => (post.id === postId ? { ...post, ...result } : post));
    },
  });

  return (postId, value) => {
    if (requireAuth()) mutation.mutate({ postId, value });
  };
};