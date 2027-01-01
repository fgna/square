import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../../../messages/en.json';

const api = vi.hoisted(() => ({ get: vi.fn(), delete: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ default: api }));

import { ConnectedAppsCard } from './connected-apps-card';

const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <NextIntlClientProvider locale="en" messages={messages}><ConnectedAppsCard /></NextIntlClientProvider>
  </QueryClientProvider>,
);
const day = '2026-12-01T10:00:00.000Z';

describe('connected apps', () => {
  beforeEach(() => { api.get.mockReset(); api.delete.mockReset().mockResolvedValue({}); });

  it('shows nothing without an app', async () => {
    api.get.mockResolvedValue({ data: [] });
    const { container } = show();
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/app-connections'));
    expect(container).toBeEmptyDOMElement();
  });

  it('names the plugin and the child, and withdraws only after a question', async () => {
    api.get.mockResolvedValue({ data: [
      { id: 'c1', pluginId: 'journal', childName: 'Kind A', createdAt: day, lastSeenAt: day },
      { id: 'c2', pluginId: 'gone', childName: null, createdAt: day, lastSeenAt: day },
    ] });
    show();
    expect(await screen.findByText(/for Kind A/)).toHaveTextContent('Journal');
    expect(screen.getByText(/^gone/)).toBeInTheDocument();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
    expect(api.delete).not.toHaveBeenCalled();
    ask.mockReturnValue(true);
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/app-connections/c1'));
  });
});
