import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { AllCalendarService } from './all-calendar.service';
import { calendarSafePath } from './calendar-log-path';
import type { PrismaService } from '../prisma/prisma.service';

const token = 'a'.repeat(43);
const event = { id: 'e1', title: 'Meeting', description: 'Details', isVirtual: false,
  meetingUrl: null, location: 'Room', startsAt: new Date('2026-03-29T05:45:00Z'),
  endsAt: new Date('2026-03-29T06:45:00Z'), updatedAt: new Date('2026-03-01T10:00:00Z') };

const subscriptions = { findUnique: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() };
const events = { findMany: vi.fn() };
const service = new AllCalendarService({ allCalendarSubscription: subscriptions, event: events } as unknown as PrismaService);
beforeEach(() => {
  vi.resetAllMocks();
  subscriptions.findUnique.mockResolvedValue({ user: { isActive: true } });
  events.findMany.mockResolvedValue([event]);
});

describe('all-events subscription', () => {
  it('status never creates a token; enable generates an independent stable credential', async () => {
    subscriptions.findUnique.mockResolvedValue(null);
    expect(await service.getToken('u1')).toBeNull();
    expect(subscriptions.upsert).not.toHaveBeenCalled();
    subscriptions.upsert.mockResolvedValue({ token });
    expect(await service.enable('u1')).toBe(token);
    const args = subscriptions.upsert.mock.calls[0][0];
    expect(args.where).toEqual({ userId: 'u1' });
    expect(args.create.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(args.update).toEqual({});
    await service.revoke('u1');
    expect(subscriptions.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
  });

  it('rejects invalid, revoked and inactive credentials before reading events', async () => {
    await expect(service.getFeed('invalid', 'https://app')).rejects.toThrow(NotFoundException);
    subscriptions.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ user: { isActive: false } });
    await expect(service.getFeed(token, 'https://app')).rejects.toThrow(NotFoundException);
    await expect(service.getFeed(token, 'https://app')).rejects.toThrow(NotFoundException);
    expect(events.findMany).not.toHaveBeenCalled();
  });

  it('exports every materialized occurrence without RSVP filtering, retaining UTC and stable IDs', async () => {
    events.findMany.mockResolvedValue([event, { ...event, id: 'e2', startsAt: new Date('2026-03-30T05:45:00Z'), endsAt: new Date('2026-03-30T06:45:00Z') }]);
    const first = await service.getFeed(token, 'https://app');
    expect(events.findMany.mock.calls[0][0]).not.toHaveProperty('where');
    expect(first).toContain('UID:event-e1@community-platform');
    expect(first).toContain('UID:event-e2@community-platform');
    expect(first).toContain('DTSTART:20260329T054500Z');
    expect(first).toContain('LAST-MODIFIED:20260301T100000Z');
    events.findMany.mockResolvedValue([{ ...event, title: 'Updated' }]);
    const next = await service.getFeed(token, 'https://app');
    expect(next).toContain('UID:event-e1@community-platform');
    expect(next).toContain('SUMMARY:Updated');
    expect(next).not.toContain('UID:event-e2');
  });

  it('escapes CRLF injection and folds UTF-8 lines', async () => {
    events.findMany.mockResolvedValue([{ ...event, title: 'ä'.repeat(80) + '\r\nBEGIN:VEVENT' }]);
    const feed = await service.getFeed(token, 'https://app');
    expect(feed.match(/\r\nBEGIN:VEVENT\r\n/g)).toHaveLength(1);
    expect(feed.split('\r\n').every(line => Buffer.byteLength(line) <= 75)).toBe(true);
    expect(feed.replace(/\r\n /g, '')).toContain('\\nBEGIN:VEVENT');
  });

  it('redacts both bearer feed paths from logs', () => {
    expect(calendarSafePath('/api/calendar/all/' + token + '/feed.ics?x=1')).toBe('/api/calendar/[redacted]/feed.ics');
    expect(calendarSafePath('/api/calendar/' + token + '/feed.ics')).toBe('/api/calendar/[redacted]/feed.ics');
    expect(calendarSafePath('/api/calendar/all/' + token + '/feed.ics/')).toBe('/api/calendar/[redacted]/feed.ics');
    expect(calendarSafePath('/api/calendar/all/' + token + '/feed%2Eics')).toBe('/api/calendar/[redacted]/feed.ics');
    expect(calendarSafePath('/api/events')).toBe('/api/events');
  });
});
