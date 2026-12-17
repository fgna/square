import { Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { eventCalendarDescription, generateCalendarFeed } from '../email/ics.util';
import { eventUrl } from '../events/event-url';

@Injectable()
export class AllCalendarService {
  constructor(private readonly prisma: PrismaService) {}

  async getToken(userId: string): Promise<string | null> {
    const subscription = await this.prisma.allCalendarSubscription.findUnique({
      where: { userId }, select: { token: true },
    });
    return subscription?.token ?? null;
  }

  async enable(userId: string): Promise<string> {
    const subscription = await this.prisma.allCalendarSubscription.upsert({
      where: { userId },
      create: { userId, token: randomBytes(32).toString('base64url') },
      update: {},
      select: { token: true },
    });
    return subscription.token;
  }

  async revoke(userId: string): Promise<void> {
    await this.prisma.allCalendarSubscription.deleteMany({ where: { userId } });
  }

  async getFeed(token: string, appUrl: string): Promise<string> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new NotFoundException('Calendar not found');
    const subscription = await this.prisma.allCalendarSubscription.findUnique({
      where: { token },
      select: { user: { select: { isActive: true } } },
    });
    if (!subscription?.user.isActive) throw new NotFoundException('Calendar not found');

    // The existing events list (when=all, mine=false) exposes every Event
    // to authenticated active members. Recurrence is already materialized.
    // The global events capability guard also covers this calendar route.
    const events = await this.prisma.event.findMany({
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      select: { id: true, title: true, description: true, isVirtual: true,
        meetingUrl: true, location: true, startsAt: true, endsAt: true, updatedAt: true },
    });
    return generateCalendarFeed(events.map(event => ({
      uid: `event-${event.id}@community-platform`,
      title: event.title,
      description: eventCalendarDescription(event),
      location: event.isVirtual ? event.meetingUrl || 'Online' : event.location || undefined,
      url: eventUrl(appUrl, event.id),
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      updatedAt: event.updatedAt,
    })), 'Square — All Events');
  }
}
