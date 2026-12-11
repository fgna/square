import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CreatePost, SCHEDULE_TIMES, defaultSchedule } from './create-post';

const auth = vi.hoisted(() => ({ user: { id: 'a1', name: 'Peter', role: 'ADMIN' } }));
const create = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/use-feed', () => ({ useCreatePost: () => ({ mutateAsync: create, isPending: false }) }));
vi.mock('@/lib/api-client', () => ({ default: { get: vi.fn().mockResolvedValue({ data: [] }), post: vi.fn() } }));
vi.mock('./rich-text-editor', () => ({
  RichTextEditor: ({ onChange }: { onChange: (html: string) => void }) => (
    <textarea aria-label="Post text" onChange={(e) => onChange(`<p>${e.target.value}</p>`)} />
  ),
}));
vi.mock('./post-attachments-picker', () => ({ PostAttachmentsPicker: () => null }));

window.matchMedia ??= ((query: string) =>
  ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);

function renderComposer() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CreatePost initialFocused />
    </QueryClientProvider>,
  );
}

describe('Scheduling a post', () => {
  beforeEach(() => { create.mockReset(); create.mockResolvedValue({ id: 'p1' }); auth.user.role = 'ADMIN'; });

  const write = (text: string) => fireEvent.change(screen.getByLabelText('Post text'), { target: { value: text } });
  const startScheduling = () => fireEvent.click(screen.getByRole('button', { name: 'Publish later' }));

  it('starts with a real date and time, so no part of the date is only a placeholder', () => {
    renderComposer();
    expect(screen.queryByLabelText('Date')).not.toBeInTheDocument();
    startScheduling();
    expect((screen.getByLabelText('Date') as HTMLInputElement).value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(SCHEDULE_TIMES).toContain((screen.getByLabelText('Time') as HTMLSelectElement).value);
  });

  it('sends the chosen time and says "Schedule" instead of posting now', async () => {
    renderComposer();
    write('Monday Motivator');
    startScheduling();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2099-11-02' } });
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '06:00' } });
    fireEvent.click(screen.getAllByRole('button', { name: /Schedule/ }).at(-1)!);
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][0].publishAt).toBe(new Date('2099-11-02T06:00').toISOString());
  });

  it('schedules with the suggested time when only the button was clicked', async () => {
    renderComposer();
    write('Monday Motivator');
    startScheduling();
    fireEvent.click(screen.getAllByRole('button', { name: /Schedule/ }).at(-1)!);
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(new Date(create.mock.calls[0][0].publishAt).getTime()).toBeGreaterThan(Date.now() + 59 * 60 * 1000);
  });

  it('refuses a time in the past', async () => {
    renderComposer();
    write('Too late');
    startScheduling();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2020-01-01' } });
    fireEvent.click(screen.getAllByRole('button', { name: /Schedule/ }).at(-1)!);
    expect(await screen.findByText('Choose a time in the future.')).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
  });

  it('publishes at once after "publish now instead"', async () => {
    renderComposer();
    write('Monday Motivator');
    startScheduling();
    fireEvent.click(screen.getByRole('button', { name: 'Publish now instead' }));
    expect(screen.queryByLabelText('Date')).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /Post/ }).at(-1)!);
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][0].publishAt).toBeUndefined();
  });

  it('does not publish at once when the date was emptied', async () => {
    renderComposer();
    write('Monday Motivator');
    startScheduling();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '' } });
    fireEvent.click(screen.getAllByRole('button', { name: /Post/ }).at(-1)!);
    expect(await screen.findByText(/date is incomplete or invalid/)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('lets the app, not the browser, check the form', () => {
    renderComposer();
    expect(document.querySelector('form')).toHaveAttribute('novalidate');
  });

  it('is not offered to members', () => {
    auth.user.role = 'MEMBER';
    renderComposer();
    expect(screen.queryByRole('button', { name: 'Publish later' })).toBeNull();
  });
});

describe('defaultSchedule', () => {
  it('suggests the first quarter of an hour at least an hour away', () => {
    expect(defaultSchedule(new Date(2026, 11, 8, 10, 6))).toEqual({ date: '2026-12-08', time: '11:15' });
    expect(defaultSchedule(new Date(2026, 11, 8, 10, 0))).toEqual({ date: '2026-12-08', time: '11:00' });
  });

  it('moves to the next day late in the evening', () => {
    expect(defaultSchedule(new Date(2026, 11, 31, 23, 50))).toEqual({ date: '2027-01-01', time: '01:00' });
  });
});
