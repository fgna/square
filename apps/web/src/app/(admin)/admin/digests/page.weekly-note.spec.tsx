import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AdminDigestsPage from './page';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ default: api }));

function renderPage(note: string, client = new QueryClient()) {
  api.get.mockImplementation(async (url: string) => ({
    data: url === '/digest-templates' ? []
      : url === '/digest-templates/weekly-note' ? { note }
      : url === '/digest-templates/schedule' ? { daily: { hour: 8, minute: 0 }, weekly: { day: 5, hour: 15, minute: 0 }, timeZone: 'Europe/Berlin' }
      : {},
  }));
  render(
    <QueryClientProvider client={client}>
      <AdminDigestsPage />
    </QueryClientProvider>,
  );
}

describe('Text for the next weekly digest', () => {
  it('shows the saved text and when it goes out', async () => {
    renderPage('Danke für diese Woche');
    expect(await screen.findByDisplayValue('Danke für diese Woche')).toBeInTheDocument();
    expect(await screen.findByText(/next weekly digest \(Fridays at 15:00\)/)).toBeInTheDocument();
  });

  it('saves a new text', async () => {
    api.put.mockResolvedValue({ data: { note: 'Neu' } });
    renderPage('');
    const box = await screen.findByLabelText('Text for the next weekly digest');
    const save = screen.getByRole('button', { name: 'Save text' });
    expect(save).toBeDisabled();
    fireEvent.change(box, { target: { value: 'Neu' } });
    fireEvent.click(save);
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/digest-templates/weekly-note', { note: 'Neu' }));
    expect(await screen.findByText('Saved. The text goes out with the next weekly digest.')).toBeInTheDocument();
  });

  it('keeps what was typed while saving', async () => {
    let answer!: (v: unknown) => void;
    api.put.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    renderPage('');
    const box = await screen.findByLabelText('Text for the next weekly digest');
    fireEvent.change(box, { target: { value: 'Neu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save text' }));
    fireEvent.change(box, { target: { value: 'Neu und mehr' } });
    answer({ data: { note: 'Neu' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save text' })).toBeEnabled());
    expect(screen.getByDisplayValue('Neu und mehr')).toBeInTheDocument();
  });

  it('says when saving failed and keeps the text', async () => {
    api.put.mockRejectedValue(new Error('500'));
    renderPage('');
    const box = await screen.findByLabelText('Text for the next weekly digest');
    fireEvent.change(box, { target: { value: 'Nicht verlieren' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save text' }));
    expect(await screen.findByText('Saving did not work.')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Nicht verlieren')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save text' })).toBeEnabled();
  });

  it('drops cached template previews after saving, so they show the new text', async () => {
    api.put.mockResolvedValue({ data: { note: 'Neu' } });
    const client = new QueryClient();
    client.setQueryData(['admin', 'digest-templates', 'preview', 't1'], { html: '<p>Alt</p>' });
    renderPage('', client);
    const box = await screen.findByLabelText('Text for the next weekly digest');
    fireEvent.change(box, { target: { value: 'Neu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save text' }));
    await waitFor(() =>
      expect(client.getQueryState(['admin', 'digest-templates', 'preview', 't1'])?.isInvalidated).toBe(true));
  });
});
