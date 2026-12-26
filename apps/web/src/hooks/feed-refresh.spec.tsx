import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FEED_FRESH_MS, useFeed } from './use-feed';
import { useRefreshFeedOnNewNotification } from './use-notifications';

const get = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({ default: { get } }));

/** Same defaults as the app: nothing refetches on focus unless a query asks for it. */
function setup(count?: number) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: 5 * 60_000, refetchOnWindowFocus: false, retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(
    ({ unread }: { unread?: number }) => {
      useRefreshFeedOnNewNotification(unread);
      return useFeed(1, 50, undefined, 'interests');
    },
    { wrapper, initialProps: { unread: count } },
  );
}

function returnToTab() {
  act(() => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
}

describe('the open forum shows new posts without a reload', () => {
  let now = 0;

  beforeEach(() => {
    now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    get.mockReset();
    get.mockResolvedValue({ data: { data: [] } });
  });
  afterEach(() => {
    focusManager.setFocused(undefined);
    vi.restoreAllMocks();
  });

  it('reloads when the member returns to the tab after a while', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    now += FEED_FRESH_MS + 1;
    returnToTab();
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  });

  it('does not reload on a quick switch between tabs', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    returnToTab();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('reloads when the unread count rises, not when it first loads or falls', async () => {
    const { result, rerender } = setup(undefined);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    rerender({ unread: 2 });
    rerender({ unread: 0 });
    expect(get).toHaveBeenCalledTimes(1);

    rerender({ unread: 1 });
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  });
});
