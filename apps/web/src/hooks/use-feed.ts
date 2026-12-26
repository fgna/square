import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import type { PaginatedPosts } from '@community/shared';

/**
 * How long a loaded feed counts as current. Shorter than the app-wide five
 * minutes: a member coming back to the tab expects to see what was posted.
 */
export const FEED_FRESH_MS = 30_000;

export function useFeed(page = 1, limit = 20, type?: string, prioritize?: string, enabled = true) {
  return useQuery({
    queryKey: ['feed', page, limit, type, prioritize],
    enabled,
    staleTime: FEED_FRESH_MS,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const params: Record<string, any> = { page, limit };
      if (type) params.type = type;
      if (prioritize) params.prioritize = prioritize;
      const { data } = await apiClient.get<PaginatedPosts>('/posts', { params });
      return data;
    },
  });
}

export function usePost(id: string) {
  return useQuery({
    queryKey: ['post', id],
    queryFn: async () => {
      const { data } = await apiClient.get(`/posts/${id}`);
      return data;
    },
    enabled: !!id,
  });
}

interface CreatePostPayload {
  content: string;
  type?: 'DISCUSSION' | 'QUESTION' | 'ANNOUNCEMENT' | 'INTRODUCTION' | 'SUCCESS_STORY' | 'TOPIC_SUGGESTION';
  categoryIds?: string[];
  poll?: {
    question: string;
    options: string[];
    endsAt?: string;
  };
  /** Admins only: publish at this time (ISO) instead of now. */
  publishAt?: string;
}

export function useCreatePost() {
  const queryClient = useQueryClient();
  return useMutation({
    // Reported inline by the form itself; a toast would say it twice.
    meta: { silent: true },
    mutationFn: async (payload: CreatePostPayload) => {
      const { data } = await apiClient.post('/posts', payload);
      return data;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['feed'] });
    },
  });
}

export function useCreateComment(postId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // A string is a top-level comment; with parentId it is a reply.
    mutationFn: async (input: string | { content: string; parentId?: string }) => {
      const body = typeof input === 'string' ? { content: input } : input;
      const { data } = await apiClient.post(`/posts/${postId}/comments`, body);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['post', postId] });
      queryClient.invalidateQueries({ queryKey: ['feed'] });
    },
  });
}

export function useToggleReaction(postId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (type: string) => {
      const { data } = await apiClient.post(`/posts/${postId}/reactions/${type}`);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['feed'] });
      queryClient.invalidateQueries({ queryKey: ['post', postId] });
    },
  });
}

export function useUpdatePost() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ postId, content, categoryIds }: { postId: string; content: string; categoryIds?: string[] }) => {
      const { data } = await apiClient.put(`/posts/${postId}`, categoryIds ? { content, categoryIds } : { content });
      return data;
    },
    onSuccess: (_data, { postId }) => {
      queryClient.invalidateQueries({ queryKey: ['feed'] });
      queryClient.invalidateQueries({ queryKey: ['post', postId] });
      queryClient.invalidateQueries({ queryKey: ['bookmarks'] });
    },
  });
}

export function useDeletePost() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (postId: string) => {
      const { data } = await apiClient.delete(`/posts/${postId}`);
      return data;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['feed'] });
    },
  });
}

/** Admins pin a post to the top of the feed, or unpin it. */
export function useTogglePin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (postId: string) => {
      const { data } = await apiClient.patch(`/admin/posts/${postId}/pin`);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['feed'] });
      queryClient.invalidateQueries({ queryKey: ['post'] });
    },
  });
}
