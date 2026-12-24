import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { recordingVideo } from '../events/events.service';
import { instanceCapabilities } from '../config/capabilities';

@Injectable()
export class SearchService {
  constructor(private prisma: PrismaService) {}

  async search(q: string, limit = 10) {
    if (!q || q.trim().length < 2) return { posts: [], users: [], courses: [], events: [], recordings: [] };

    limit = Math.max(1, Math.min(limit, 50));
    const term = q.trim();
    // Areas this instance has switched off are not searched.
    const on = instanceCapabilities;

    const [posts, users, courses, events, recordings] = await Promise.all([
      on.has('feed') ? this.prisma.post.findMany({
        where: {
          isHidden: false,
          publishAt: null,
          content: { contains: term, mode: 'insensitive' },
        },
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          content: true,
          type: true,
          createdAt: true,
          author: { select: { id: true, name: true, avatarUrl: true } },
        },
      }) : [],
      this.prisma.user.findMany({
        where: {
          isActive: true,
          // #113: managed child profiles are never found by search.
          accountType: 'MEMBER',
          OR: [
            { name: { contains: term, mode: 'insensitive' } },
            { bio: { contains: term, mode: 'insensitive' } },
          ],
        },
        take: limit,
        select: { id: true, name: true, bio: true, avatarUrl: true, role: true },
      }),
      on.has('courses') ? this.prisma.course.findMany({
        where: {
          isPublished: true,
          OR: [
            { title: { contains: term, mode: 'insensitive' } },
            { description: { contains: term, mode: 'insensitive' } },
          ],
        },
        take: limit,
        select: { id: true, title: true, description: true, coverUrl: true },
      }) : [],
      on.has('events') ? this.prisma.event.findMany({
        where: {
          OR: [
            { title: { contains: term, mode: 'insensitive' } },
            { description: { contains: term, mode: 'insensitive' } },
          ],
        },
        take: limit,
        orderBy: { startsAt: 'asc' },
        select: { id: true, title: true, description: true, startsAt: true, isVirtual: true },
      }) : [],
      on.has('recordings') ? this.prisma.recording.findMany({
        where: {
          OR: [
            { title: { contains: term, mode: 'insensitive' } },
            { description: { contains: term, mode: 'insensitive' } },
          ],
        },
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          title: true,
          description: true,
          url: true,
          duration: true,
          event: { select: { id: true, title: true, startsAt: true } },
        },
      }) : [],
    ]);

    // Recordings play on the recordings page; members never get the share link.
    return {
      posts,
      users,
      courses,
      events,
      recordings: recordings.map((r) => ({ ...r, ...recordingVideo(r.url, false) })),
    };
  }
}
