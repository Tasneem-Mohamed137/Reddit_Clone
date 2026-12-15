import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';

// The bell badge only needs a number, so it has its own small query.
export const useUnreadNotifications = () => {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: async () => (await api.get('/notifications/unread-count')).data.count,
    enabled: Boolean(user),
  });
};

export const useNotifications = (filter = 'all') => {
  const { user } = useAuth();
  return useInfiniteQuery({
    queryKey: ['notifications', 'list', filter],
    initialPageParam: null,
    queryFn: async ({ pageParam }) =>
      (
        await api.get('/notifications', {
          params: { filter, before: pageParam ?? undefined, limit: 20 },
        })
      ).data,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: Boolean(user),
  });
};
