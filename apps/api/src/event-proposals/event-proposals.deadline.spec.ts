import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { EventProposalsService } from './event-proposals.service';
import { isVotingOver, votingEndProblem, VOTING_END } from './proposal-dates';

const NOW = new Date('2026-12-22T12:00:00Z');
const DATES = ['2026-12-29T18:00/2026-12-29T19:00', '2026-12-30T18:00'];
const PAST = new Date('2026-12-21T22:59:59.999Z');
const FUTURE = new Date('2026-12-27T22:59:59.999Z');

function setup(proposal: Record<string, unknown> = {}) {
  const row = { id: 'p1', status: 'OPEN', votingEndsAt: null, proposedDates: DATES, votes: [], ...proposal };
  const prisma: any = {
    eventProposal: {
      findUnique: vi.fn().mockResolvedValue(row),
      findMany: vi.fn().mockResolvedValue([row]),
      count: vi.fn().mockResolvedValue(1),
      create: vi.fn(async ({ data }: any) => data),
      update: vi.fn(async ({ data }: any) => data),
    },
    proposalVote: { upsert: vi.fn(), delete: vi.fn(), update: vi.fn() },
  };
  prisma.$transaction = vi.fn(async (fn: any) => fn(prisma));
  return { prisma, service: new EventProposalsService(prisma) };
}

describe('voting deadline', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => vi.useRealTimers());

  it('is over when closed or past the deadline', () => {
    expect(isVotingOver({ status: 'OPEN', votingEndsAt: null })).toBe(false);
    expect(isVotingOver({ status: 'OPEN', votingEndsAt: FUTURE })).toBe(false);
    expect(isVotingOver({ status: 'OPEN', votingEndsAt: NOW })).toBe(true);
    expect(isVotingOver({ status: 'CLOSED', votingEndsAt: FUTURE })).toBe(true);
  });

  it('accepts the day of the first proposed date in any time zone, not the day after', () => {
    expect(votingEndProblem(new Date('2026-12-29T23:59:59.999-11:00'), DATES)).toBeNull();
    expect(votingEndProblem(new Date('2026-12-29T23:59:59.999+13:00'), DATES)).toBeNull();
    expect(votingEndProblem(new Date('2026-12-30T23:59:59.999+01:00'), DATES)).toMatch(/first proposed date/);
    expect(votingEndProblem(PAST, DATES)).toMatch(/future/);
  });

  it('requires a time zone', () => {
    expect(VOTING_END.test('2026-12-27T22:59:59.999Z')).toBe(true);
    expect(VOTING_END.test('2026-12-27T23:59')).toBe(false);
    expect(VOTING_END.test('2026-12-27')).toBe(false);
  });

  it('stores the deadline, or none', async () => {
    const { service } = setup();
    expect(await service.create('a', { title: 'Test', proposedDates: DATES, votingEndsAt: FUTURE.toISOString() })).toMatchObject({ votingEndsAt: FUTURE });
    expect(await service.create('a', { title: 'Test', proposedDates: DATES })).toMatchObject({ votingEndsAt: null });
    await expect(service.create('a', { title: 'Test', proposedDates: DATES, votingEndsAt: PAST.toISOString() })).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    ['expired', { votingEndsAt: PAST }],
    ['closed by an admin', { status: 'CLOSED' }],
  ])('refuses voting and withdrawing when %s', async (_name, state) => {
    const { service, prisma } = setup(state);
    await expect(service.vote('p1', 'u1', [DATES[0]])).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.removeVote('p1', 'u1')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.proposalVote.upsert).not.toHaveBeenCalled();
    expect(prisma.proposalVote.delete).not.toHaveBeenCalled();
  });

  it('still takes and withdraws votes before the deadline', async () => {
    const { service, prisma } = setup({ votingEndsAt: FUTURE });
    await service.vote('p1', 'u1', [DATES[0]]);
    await service.removeVote('p1', 'u1');
    expect(prisma.proposalVote.upsert).toHaveBeenCalledOnce();
    expect(prisma.proposalVote.delete).toHaveBeenCalledOnce();
  });

  it('reports the effective status in the list and on its own', async () => {
    const expired = setup({ votingEndsAt: PAST }).service;
    expect((await expired.findAll()).data[0]).toMatchObject({ status: 'CLOSED', expired: true });
    expect(await expired.findOne('p1')).toMatchObject({ status: 'CLOSED', expired: true });
    const closed = setup({ status: 'CLOSED', votingEndsAt: PAST }).service;
    expect(await closed.findOne('p1')).toMatchObject({ status: 'CLOSED', expired: false });
  });

  it('lets an admin correct, extend or remove an expired deadline', async () => {
    const { service } = setup({ votingEndsAt: PAST });
    expect(await service.update('p1', { title: 'Neu', proposedDates: DATES })).not.toHaveProperty('votingEndsAt');
    expect(await service.update('p1', { votingEndsAt: PAST.toISOString() })).not.toHaveProperty('votingEndsAt');
    expect(await service.update('p1', { votingEndsAt: FUTURE.toISOString() })).toMatchObject({ votingEndsAt: FUTURE });
    expect(await service.update('p1', { votingEndsAt: null })).toMatchObject({ votingEndsAt: null });
  });

  it('refuses new dates that start before the running deadline ends', async () => {
    const { service } = setup({ votingEndsAt: FUTURE });
    await expect(service.update('p1', { proposedDates: ['2026-12-24T18:00', DATES[1]] })).rejects.toBeInstanceOf(BadRequestException);
  });
});
