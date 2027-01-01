import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { endOfDayIso, toDateInput } from '@/lib/proposal-dates';
import en from '../../../messages/en.json';
import { EventProposalsSection } from './event-proposals-section';

// The next-intl mock in test-setup.ts resolves against en.json.
const EN = en.events.proposals;
const h = vi.hoisted(() => ({ role: 'ADMIN', proposals: [] as any[], create: vi.fn(), update: vi.fn() }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: { role: h.role } }) }));
vi.mock('@/hooks/use-event-proposals', () => {
  const idle = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
  return {
    useEventProposals: () => ({ data: { data: h.proposals }, isLoading: false }),
    useCreateProposal: () => ({ ...idle(), mutateAsync: h.create }),
    useUpdateProposal: () => ({ ...idle(), mutateAsync: h.update }),
    useVoteProposal: idle, useRemoveVote: idle, useCloseProposal: idle, useDeleteProposal: idle,
  };
});

const day = (offset: number) => toDateInput(new Date(Date.now() + offset * 86400000).toISOString());
const proposal = (extra: object) => ({
  id: 'p1', title: 'Live-Session', description: null, status: 'OPEN', expired: false, votingEndsAt: null,
  proposedDates: [`${day(10)}T18:00`, `${day(11)}T18:00`], createdAt: new Date().toISOString(), createdBy: { name: 'Peter' }, ...extra,
});
const show = (compact = false) =>
  render(<EventProposalsSection compact={compact} />);

function fillNew(deadline: string) {
  fireEvent.click(screen.getByText(EN.new));
  fireEvent.change(screen.getByPlaceholderText(EN.titlePlaceholder), { target: { value: 'Januar' } });
  screen.getAllByLabelText(EN.start).forEach((el, i) => fireEvent.change(el, { target: { value: `${day(10 + i)}T18:00` } }));
  fireEvent.change(screen.getByLabelText(/Vote by/), { target: { value: deadline } });
  fireEvent.click(screen.getByText(EN.create));
}

describe('event proposals with a deadline', () => {
  beforeEach(() => { h.role = 'ADMIN'; h.proposals = []; h.create.mockReset().mockResolvedValue({}); h.update.mockReset().mockResolvedValue({}); });
  afterEach(cleanup);

  it('sends the end of the chosen day', async () => {
    show();
    fillNew(day(5));
    await waitFor(() => expect(h.create).toHaveBeenCalledWith(expect.objectContaining({ votingEndsAt: endOfDayIso(day(5)) })));
  });

  it('works without a deadline', async () => {
    show();
    fillNew('');
    await waitFor(() => expect(h.create).toHaveBeenCalled());
    expect(h.create.mock.calls[0][0]).not.toHaveProperty('votingEndsAt');
  });

  it.each([[-1, /in the past/], [11, /first proposed date/]])('refuses a deadline %i days away', (offset, message) => {
    show();
    fillNew(day(offset as number));
    expect(screen.getByRole('alert').textContent).toMatch(message as RegExp);
    expect(h.create).not.toHaveBeenCalled();
  });

  it('asks members to vote by the deadline', () => {
    h.role = 'MEMBER';
    h.proposals = [proposal({ votingEndsAt: endOfDayIso(day(5)) })];
    show();
    expect(screen.getByText(/Please vote by .+\./)).toBeTruthy();
  });

  it('keeps an expired proposal editable for admins; the title alone leaves the deadline untouched', async () => {
    h.proposals = [proposal({ status: 'CLOSED', expired: true, votingEndsAt: endOfDayIso(day(-1)) })];
    show();
    expect(screen.getByText(/Voting ended on/)).toBeTruthy();
    fireEvent.click(screen.getByText(EN.edit));
    fireEvent.click(screen.getByText(EN.save));
    await waitFor(() => expect(h.update).toHaveBeenCalled());
    expect(h.update.mock.calls[0][0]).not.toHaveProperty('votingEndsAt');
  });

  it('does not refuse a title change over a deadline another admin set further west', async () => {
    // End of the first proposed day in Honolulu: already the next day further east.
    const first = day(10);
    h.proposals = [proposal({ votingEndsAt: new Date(`${first}T23:59:59.999-10:00`).toISOString() })];
    vi.stubEnv('TZ', 'Europe/Berlin');
    try {
      show();
      fireEvent.click(screen.getByText(EN.edit));
      fireEvent.click(screen.getByText(EN.save));
      await waitFor(() => expect(h.update).toHaveBeenCalled());
    } finally {
      vi.unstubAllEnvs();
    }
    expect(h.update.mock.calls[0][0]).not.toHaveProperty('votingEndsAt');
  });

  it('refuses moving the first date before the running deadline', () => {
    h.proposals = [proposal({ votingEndsAt: endOfDayIso(day(5)) })];
    show();
    fireEvent.click(screen.getByText(EN.edit));
    fireEvent.change(screen.getAllByLabelText(EN.start)[0], { target: { value: `${day(3)}T18:00` } });
    fireEvent.click(screen.getByText(EN.save));
    expect(screen.getByRole('alert').textContent).toMatch(/first proposed date/);
    expect(h.update).not.toHaveBeenCalled();
  });

  it('can remove the deadline', async () => {
    h.proposals = [proposal({ votingEndsAt: endOfDayIso(day(5)) })];
    show();
    fireEvent.click(screen.getByText(EN.edit));
    fireEvent.change(screen.getByLabelText(/Vote by/), { target: { value: '' } });
    fireEvent.click(screen.getByText(EN.save));
    await waitFor(() => expect(h.update).toHaveBeenCalledWith(expect.objectContaining({ votingEndsAt: null })));
  });

  it('does not offer editing once an admin closed it', () => {
    h.proposals = [proposal({ status: 'CLOSED' })];
    show();
    expect(screen.queryByText(EN.edit)).toBeNull();
  });
});
