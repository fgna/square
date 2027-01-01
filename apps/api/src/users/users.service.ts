import { instanceCapabilities } from '../config/capabilities';
import { Injectable, NotFoundException, BadRequestException, UnauthorizedException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpsertChallengeDto } from './dto/upsert-challenge.dto';
import * as argon2 from 'argon2';
import { toVideoEmbed } from '../courses/video-url';
import { isHostedVideo } from '../videos/hosted-video';
import { signUploadPath } from '../uploads/attachment-links';
import { absoluteUploadUrl } from '../uploads/public-url';

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  async findAll(page = 1, limit = 20) {
    limit = Math.max(1, Math.min(limit, 100));
    page = Math.max(1, page);
    const skip = (page - 1) * limit;
    const [data, total] = await Promise.all([
      this.prisma.user.findMany({
        // #113: managed child profiles are never listed.
        where: { isActive: true, accountType: 'MEMBER' },
        skip,
        take: limit,
        select: {
          id: true,
          name: true,
          bio: true,
          avatarUrl: true,
          role: true,
          createdAt: true,
          _count: {
            select: { posts: instanceCapabilities.has('feed') ? true : { where: { id: { in: [] } } }, courseProgress: instanceCapabilities.has('courses') ? true : { where: { id: { in: [] } } } },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.user.count({ where: { isActive: true, accountType: 'MEMBER' } }),
    ]);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findOne(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        name: true,
        bio: true,
        avatarUrl: true,
        role: true,
        createdAt: true,
        _count: {
          select: { posts: instanceCapabilities.has('feed') ? true : { where: { id: { in: [] } } }, courseProgress: instanceCapabilities.has('courses') ? true : { where: { id: { in: [] } } }, eventRsvps: instanceCapabilities.has('events') ? true : { where: { id: { in: [] } } } },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async updateProfile(id: string, dto: UpdateProfileDto) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    return this.prisma.user.update({
      where: { id },
      data: dto,
      select: {
        id: true,
        email: true,
        name: true,
        bio: true,
        avatarUrl: true,
        role: true,
        updatedAt: true,
      },
    });
  }

  async getProfile(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        name: true,
        bio: true,
        avatarUrl: true,
        role: true,
        createdAt: true,
        hasIntroduced: true,
        onboardingCompleted: true,
        emailDigest: true,
        calendarInvites: true,
        eventReminders: true,
        announcementEmails: true,
        membershipTier: true,
        passwordHash: true,
        _count: {
          select: { posts: instanceCapabilities.has('feed') ? true : { where: { id: { in: [] } } }, courseProgress: instanceCapabilities.has('courses') ? true : { where: { id: { in: [] } } }, eventRsvps: instanceCapabilities.has('events') ? true : { where: { id: { in: [] } } } },
        },
      },
    });
    if (!user) throw new NotFoundException('User not found');
    const { passwordHash, ...rest } = user;
    return { ...rest, hasPassword: !!passwordHash };
  }

  /** Member-only portable export of the reusable task plugin's personal records. */
  async exportTaskData(userId: string) {
    const [attempts, hintSessions] = await Promise.all([
      this.prisma.taskAttempt.findMany({
        where: { userId },
        select: { taskId: true, taskVersion: true, response: true, correct: true,
          hintsUsed: true, idempotencyKey: true, createdAt: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.taskHintSession.findMany({
        where: { userId },
        select: { taskId: true, taskVersion: true, idempotencyKey: true,
          hintsUsed: true, createdAt: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    return { schemaVersion: 1, attempts, hintSessions };
  }

  async setPassword(userId: string, currentPassword: string | undefined, newPassword: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true },
    });
    if (!user) throw new NotFoundException('User not found');

    if (user.passwordHash) {
      if (!currentPassword) throw new BadRequestException('Current password is required');
      const valid = await argon2.verify(user.passwordHash, currentPassword);
      if (!valid) throw new UnauthorizedException('Current password is incorrect');
    }

    const passwordHash = await argon2.hash(newPassword);
    // Compare-and-set on the hash that was verified: if a password reset (or another
    // change) landed while this request was hashing, it must not be overwritten with a
    // password chosen using the old credentials.
    // Replacing a password ends every session and family device, like a reset does (#154):
    // whoever knew the old one must not stay signed in. Same lock and order as there.
    const signedOut = !!user.passwordHash;
    await this.prisma.$transaction(async (db) => {
      await db.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      const updated = await db.user.updateMany({
        where: { id: userId, passwordHash: user.passwordHash },
        data: { passwordHash, ...(signedOut ? { passwordChangedAt: new Date() } : {}) },
      });
      if (updated.count !== 1) throw new ConflictException('Password was changed meanwhile. Please sign in again.');
      if (signedOut) await db.refreshToken.deleteMany({ where: { userId } });
    });
    return { message: 'Password updated', signedOut };
  }

  async findOneWithFollow(id: string, requesterId: string) {
    // #113: a managed child profile has no public profile page.
    const user = await this.prisma.user.findFirst({
      where: { id, accountType: 'MEMBER' },
      select: {
        id: true,
        name: true,
        bio: true,
        avatarUrl: true,
        role: true,
        createdAt: true,
        _count: {
          select: { posts: instanceCapabilities.has('feed') ? true : { where: { id: { in: [] } } }, courseProgress: instanceCapabilities.has('courses') ? true : { where: { id: { in: [] } } }, followers: true, following: true },
        },
      },
    });

    if (!user) throw new NotFoundException('User not found');

    const isFollowing = requesterId !== id
      ? !!(await this.prisma.follow.findUnique({
          where: { followerId_followingId: { followerId: requesterId, followingId: id } },
        }))
      : false;

    return { ...user, isFollowing };
  }

  async follow(followerId: string, followingId: string) {
    if (followerId === followingId) return { message: 'Cannot follow yourself' };
    // #113: nobody can follow a managed child profile.
    const target = await this.prisma.user.findFirst({ where: { id: followingId, accountType: 'MEMBER' }, select: { id: true } });
    if (!target) throw new NotFoundException('User not found');

    await this.prisma.follow.upsert({
      where: { followerId_followingId: { followerId, followingId } },
      create: { followerId, followingId },
      update: {},
    });
    return { following: true };
  }

  async unfollow(followerId: string, followingId: string) {
    await this.prisma.follow.deleteMany({ where: { followerId, followingId } });
    return { following: false };
  }

  async updateCalendarInvites(userId: string, calendarInvites: boolean) {
    return this.prisma.user.update({
      where: { id: userId },
      data: { calendarInvites },
      select: { id: true, calendarInvites: true },
    });
  }

  async updateEventReminders(userId: string, eventReminders: boolean) {
    return this.prisma.user.update({
      where: { id: userId },
      data: { eventReminders },
      select: { id: true, eventReminders: true },
    });
  }

  async updateAnnouncementEmails(userId: string, announcementEmails: boolean) {
    return this.prisma.user.update({
      where: { id: userId },
      data: { announcementEmails },
      select: { id: true, announcementEmails: true },
    });
  }

  /** Whether this instance sends journal reminders, its default time and the member's choice. */
  async getJournalReminder(userId: string) {
    const [settings, user] = await Promise.all([
      this.prisma.platformSettings.findUnique({ where: { id: 'default' }, select: { journalReminders: true, journalReminderTime: true } }),
      this.prisma.user.findUnique({ where: { id: userId }, select: { journalReminder: true } }),
    ]);
    return {
      enabled: settings?.journalReminders ?? false,
      defaultTime: settings?.journalReminderTime ?? '16:30',
      choice: user?.journalReminder ?? 'default',
    };
  }

  /** "default" (the instance's time), "off", or the member's own "HH:MM". */
  async updateJournalReminder(userId: string, choice: string) {
    if (choice !== 'default' && choice !== 'off' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(choice)) {
      throw new BadRequestException('Choose "default", "off" or a time HH:MM');
    }
    await this.prisma.user.update({ where: { id: userId }, data: { journalReminder: choice === 'default' ? null : choice } });
    return this.getJournalReminder(userId);
  }

  async updateDigestPreference(userId: string, frequency: string) {
    return this.prisma.user.update({
      where: { id: userId },
      data: { emailDigest: frequency as any },
      select: { id: true, emailDigest: true },
    });
  }

  /**
   * The welcome video an admin set for new members, and whether this member
   * has hidden it. Shown in onboarding and on the dashboard until hidden.
   */
  async getWelcome(userId: string) {
    const [settings, user] = await Promise.all([
      this.prisma.platformSettings.findUnique({ where: { id: 'default' }, select: { welcomeVideoUrl: true } }),
      this.prisma.user.findUnique({ where: { id: userId }, select: { welcomeVideoDismissedAt: true } }),
    ]);
    const videoUrl = settings?.welcomeVideoUrl ?? null;
    // Only the player link: the share link would play outside the platform.
    return {
      videoEmbedUrl: videoUrl ? toVideoEmbed(videoUrl)?.embedUrl ?? null : null,
      // An uploaded welcome video plays from a signed, expiring link.
      videoFileUrl: isHostedVideo(videoUrl) ? absoluteUploadUrl(signUploadPath(videoUrl)) : null,
      dismissed: !!user?.welcomeVideoDismissedAt,
    };
  }

  async dismissWelcome(userId: string) {
    await this.prisma.user.update({ where: { id: userId }, data: { welcomeVideoDismissedAt: new Date() } });
    return { dismissed: true };
  }

  async getChallenge(userId: string) {
    return this.prisma.challenge.findUnique({
      where: { userId },
    });
  }

  async upsertChallenge(userId: string, dto: UpsertChallengeDto) {
    return this.prisma.challenge.upsert({
      where: { userId },
      create: {
        userId,
        title: dto.title,
        description: dto.description,
        reflection: dto.reflection,
        status: dto.status as any,
      },
      update: {
        title: dto.title,
        description: dto.description,
        reflection: dto.reflection,
        status: dto.status as any,
      },
    });
  }

  async completeOnboarding(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    return this.prisma.user.update({
      where: { id: userId },
      data: { onboardingCompleted: true },
      select: { id: true, onboardingCompleted: true },
    });
  }

  async getInterests(userId: string) {
    const interests = await this.prisma.userInterest.findMany({
      where: { userId },
      select: {
        categoryId: true,
        category: {
          select: { id: true, name: true, slug: true, icon: true, color: true },
        },
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    return interests.map((i) => i.category);
  }

  async updateInterests(userId: string, categoryIds: string[]) {
    // Validate that all category IDs exist
    if (categoryIds.length > 0) {
      const existingCategories = await this.prisma.category.findMany({
        where: { id: { in: categoryIds } },
        select: { id: true },
      });
      const existingIds = new Set(existingCategories.map((c) => c.id));
      const invalidIds = categoryIds.filter((id) => !existingIds.has(id));
      if (invalidIds.length > 0) {
        throw new NotFoundException(`Categories not found: ${invalidIds.join(', ')}`);
      }
    }

    // Replace all interests in a transaction
    await this.prisma.$transaction([
      this.prisma.userInterest.deleteMany({ where: { userId } }),
      ...(categoryIds.length > 0
        ? [
            this.prisma.userInterest.createMany({
              data: categoryIds.map((categoryId) => ({ userId, categoryId })),
              skipDuplicates: true,
            }),
          ]
        : []),
    ]);

    return this.getInterests(userId);
  }
}
