import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import DashboardPage from './page';

const { capabilities, get } = vi.hoisted(() => ({ capabilities: new Set<string>(), get: vi.fn() }));
vi.mock('@/lib/capabilities', () => ({ enabledCapabilities: capabilities }));
vi.mock('@/lib/api-client', () => ({ default: { get } }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: { name: 'Synthetic', role: 'MEMBER' } }) }));
vi.mock('@/hooks/use-members', () => ({ useMembers: () => ({ data: { total: 1 } }) }));
vi.mock('@/components/dashboard/my-challenge', () => ({ MyChallenge: () => null }));
vi.mock('@/components/dashboard/my-goals', () => ({ MyGoals: () => null }));
vi.mock('@/components/onboarding/welcome-video', () => ({ WelcomeVideoCard: () => null }));
vi.mock('@/components/feed/post-card', () => ({ PostCard: () => null }));
vi.mock('@/components/event-proposals/event-proposals-section', () => ({
  EventProposalsSection: () => <div data-testid="event-proposals" />,
}));
vi.mock('next/link', () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

describe('dashboard capability boundaries (#55)', () => {
  beforeEach(() => {
    capabilities.clear();
    get.mockReset().mockResolvedValue({ data: { data: [], total: 0 } });
  });

  it.each([
    { name: 'courses only', enabled: ['courses'] },
    { name: 'feed only', enabled: ['feed'] },
    { name: 'events only', enabled: ['events'] },
    { name: 'all dashboard capabilities', enabled: ['feed', 'events', 'courses'] },
    { name: 'none', enabled: [] },
  ])('$name: only enabled sections render and request data', async ({ enabled }) => {
    enabled.forEach(value => capabilities.add(value));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(<QueryClientProvider client={client}><DashboardPage /></QueryClientProvider>);
    try {
      await waitFor(() => expect(client.isFetching()).toBe(0));
      for (const [capability, href, endpoint] of [
        ['feed', '/feed', '/posts'],
        ['events', '/events', '/events'],
        ['courses', '/courses', '/courses'],
      ]) {
        expect(!!view.container.querySelector('a[href="' + href + '"]'), href).toBe(enabled.includes(capability));
        expect(get.mock.calls.some(([url]) => url === endpoint), endpoint).toBe(enabled.includes(capability));
      }
      expect(!!view.queryByTestId('event-proposals')).toBe(enabled.includes('events'));
      expect(view.container.querySelector('a[href="/members"]')).not.toBeNull();
    } finally {
      view.unmount();
      client.clear();
    }
  });
});
