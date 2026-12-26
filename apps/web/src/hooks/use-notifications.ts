import { useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { useAuthStore } from '@/store/auth.store';
import type { PaginatedNotifications } from '@community/shared';

export function useUnreadCount() {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  return useQuery<{ count: number }>({
    queryKey: ['notifications', 'unread-count'],
    queryFn: () => apiClient.get('/notifications/unread-count').then((r) => r.data),
    enabled: isAuthenticated,
    // Foreground polling, not operating-system push delivery: React Query skips
    // hidden tabs and waits while offline. Do not turn the interval off here for
    // a hidden tab: nothing would turn it back on when the member returns.
    refetchInterval: 30_000,
  });
}

/**
 * Reloads the feed when the unread count rises. The bell polls but the feed
 * does not, so the bell could announce a post the open forum did not show.
 */
export function useRefreshFeedOnNewNotification(count: number | undefined) {
  const queryClient = useQueryClient();
  const previous = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (count === undefined) return;
    const rose = previous.current !== undefined && count > previous.current;
    previous.current = count;
    if (rose) queryClient.invalidateQueries({ queryKey: ['feed'] });
  }, [count, queryClient]);
}

export function useNotifications(page = 1) {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  return useQuery<PaginatedNotifications>({
    queryKey: ['notifications', page],
    queryFn: () =>
      apiClient.get('/notifications', { params: { page, limit: 10 } }).then((r) => r.data),
    enabled: isAuthenticated,
  });
}

export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.patch(`/notifications/${id}/read`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useMarkAllRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.patch('/notifications/read-all'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}
