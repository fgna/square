import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CalendarFeedCard } from './calendar-feed-card';

const state = vi.hoisted(() => ({
  query: vi.fn(),
  refetch: vi.fn(),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => state.query(),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useMutation: () => ({ isPending: false, mutate: vi.fn() }),
}));

describe('CalendarFeedCard', () => {
  beforeEach(() => {
    state.query.mockReset();
    state.refetch.mockReset();
    state.query.mockReturnValue({
      data: { url: 'https://example.test/calendar/demo.ics', webcalUrl: 'webcal://example.test/calendar/demo.ics' },
      refetch: state.refetch,
    });
  });

  it('preserves the native subscription link and reveals a fallback on click', () => {
    render(<CalendarFeedCard />);
    const link = screen.getByRole('link', { name: 'Add to my calendar' });
    expect(link).toHaveAttribute('href', 'webcal://example.test/calendar/demo.ics');
    link.addEventListener('click', event => event.preventDefault());
    fireEvent.click(link);
    expect(screen.getByRole('status')).toHaveTextContent('If no calendar app opens');
    expect(screen.getByRole('textbox')).toHaveValue('https://example.test/calendar/demo.ics');
  });

  it('shows a retry instead of a dead link when loading fails', () => {
    state.query.mockReturnValue({ isError: true, refetch: state.refetch });
    render(<CalendarFeedCard />);
    expect(screen.queryByRole('link', { name: 'Add to my calendar' })).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the calendar link');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(state.refetch).toHaveBeenCalledOnce();
  });
});
