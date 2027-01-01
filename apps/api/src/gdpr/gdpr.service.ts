import { Injectable, NotFoundException, BadRequestException, ConflictException, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { removeUploadedFiles } from '../uploads/remove-uploaded-files';

@Injectable()
export class GdprService {
  private readonly logger = new Logger(GdprService.name);

  constructor(private prisma: PrismaService) {}

  async getConsent(userId: string) {
    return this.prisma.cookieConsent.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateConsent(userId: string, analytics: boolean, marketing: boolean) {
    const existing = await this.prisma.cookieConsent.findFirst({ where: { userId } });
    if (existing) {
      return this.prisma.cookieConsent.update({
        where: { id: existing.id },
        data: { analytics, marketing },
      });
    }
    return this.prisma.cookieConsent.create({
      data: { userId, analytics, marketing },
    });
  }

  async saveAnonymousConsent(sessionId: string, analytics: boolean, marketing: boolean) {
    // Public route without a DTO: an empty or malformed body must not reach the database.
    if (typeof sessionId !== 'string' || sessionId.length > 128 || typeof analytics !== 'boolean' || typeof marketing !== 'boolean') {
      throw new BadRequestException('Invalid session ID');
    }
    const existing = await this.prisma.cookieConsent.findFirst({ where: { sessionId } });
    if (existing) {
      return this.prisma.cookieConsent.update({
        where: { id: existing.id },
        data: { analytics, marketing },
      });
    }
    return this.prisma.cookieConsent.create({
      data: { sessionId, analytics, marketing },
    });
  }

  /** Records that the member saw the current notice. The first time stays; it is not a consent. */
  async acknowledgeNotice(userId: string, version: unknown) {
    const settings = await this.prisma.platformSettings.findUnique({ where: { id: 'default' }, select: { privacyNoticeEnabled: true, privacyNoticeVersion: true } });
    const current = settings?.privacyNoticeEnabled ? settings.privacyNoticeVersion?.trim() : undefined;
    if (!current || version !== current) throw new ConflictException('This is not the current version of the notice');
    await this.prisma.privacyAcknowledgement.createMany({ data: [{ userId, version: current }], skipDuplicates: true });
    return this.prisma.privacyAcknowledgement.findUnique({ where: { userId_version: { userId, version: current } }, select: { version: true, createdAt: true } });
  }

  async exportUserData(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        posts: {
          take: 1000,
          orderBy: { createdAt: 'desc' },
          include: {
            comments: { take: 100 },
            reactions: { take: 100 },
          },
        },
        comments: { take: 1000, orderBy: { createdAt: 'desc' } },
        reactions: { take: 1000, orderBy: { createdAt: 'desc' } },
        courseProgress: { include: { course: { select: { id: true, title: true } } } },
        eventRsvps: { include: { event: { select: { id: true, title: true, startsAt: true } } } },
        privacyAcknowledgements: { orderBy: { createdAt: 'desc' }, select: { version: true, createdAt: true } },
        cookieConsents: { take: 10, orderBy: { createdAt: 'desc' } },
        // The member's own journal; for a child profile (#113) it is most of what they wrote.
        journalEntries: { orderBy: { date: 'desc' }, select: { date: true, content: true, moods: true, createdAt: true, updatedAt: true } },
        // Everything else the member wrote, chose or joined (#153).
        assessments: { orderBy: { completedAt: 'desc' }, include: { answers: { select: { questionId: true, dimension: true, text: true, score: true } } } },
        courseNotes: { orderBy: { createdAt: 'desc' }, select: { lessonId: true, content: true, createdAt: true, updatedAt: true } },
        goals: { orderBy: { order: 'asc' } },
        challenge: true,
        interests: { select: { categoryId: true, createdAt: true } },
        bookmarks: { select: { postId: true, createdAt: true } },
        // Only the member's own messages: the other side's belong to someone else's export.
        sentMessages: { orderBy: { createdAt: 'desc' }, select: { conversationId: true, content: true, createdAt: true } },
        // Bilateral permissions are the member's own relationship data. Export
        // only the other member's opaque ID and decision flags, not profile details.
        directMessageContactsFirst: { select: { secondUserId: true, approved: true, blocked: true } },
        directMessageContactsSecond: { select: { firstUserId: true, approved: true, blocked: true } },
        learningGroupMembers: { select: { joinedAt: true, group: { select: { id: true, name: true } } } },
        learningGroupMessages: { orderBy: { createdAt: 'desc' }, select: { groupId: true, content: true, createdAt: true } },
        pluginClubMembers: { select: { clubId: true, nickname: true, animal: true, joinedAt: true, records: { select: { kind: true, key: true, data: true, createdAt: true } } } },
        testimonials: { select: { content: true, role: true, isApproved: true, createdAt: true, updatedAt: true } },
        testimonialComments: { select: { testimonialId: true, content: true, createdAt: true } },
        testimonialLikes: { select: { testimonialId: true } },
        pollVotes: { select: { pollId: true, optionId: true, createdAt: true } },
        proposalVotes: { select: { proposalId: true, dateVotes: true, createdAt: true } },
        postReports: { select: { postId: true, reason: true, createdAt: true } },
        following: { select: { followingId: true, createdAt: true } },
        uploads: { select: { filename: true, mimeType: true, size: true, url: true, createdAt: true } },
        oauthAccounts: { select: { provider: true, email: true, createdAt: true } },
        profileDevices: { select: { createdAt: true, lastSeenAt: true, revokedAt: true } },
        appConnections: { select: { pluginId: true, createdAt: true, lastSeenAt: true } },
        // Learning progress and saves of installed plugins. A child cannot call the task export itself,
        // so without this the guardian's export would miss everything a child did there.
        taskAttempts: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { taskId: true, taskVersion: true, response: true, correct: true, hintsUsed: true, idempotencyKey: true, createdAt: true },
        },
        taskHintSessions: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { taskId: true, taskVersion: true, idempotencyKey: true, hintsUsed: true, createdAt: true },
        },
        gameWallet: { select: { balance: true, updatedAt: true } },
        gameTransactions: { orderBy: { createdAt: 'asc' }, select: { delta: true, kind: true, reference: true, createdAt: true } },
        gameInventory: { select: { acquiredAt: true, item: { select: { id: true, name: true } } } },
        gameEquipment: { select: { slot: true, itemId: true, variant: true, updatedAt: true } },
      },
    });

    if (!user) throw new NotFoundException('User not found');

    // Credentials stay out: whoever gets hold of the file must not get into the account or calendar.
    const { passwordHash, calendarToken, ...userData } = user;

    // #113: the guardian's export carries one section per managed child profile,
    // built with this same export. A profile has no export of its own.
    const children = await this.prisma.user.findMany({
      where: { guardianId: userId, accountType: 'MANAGED_PROFILE' },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    const profiles = [];
    for (const child of children) profiles.push((await this.exportUserData(child.id)).user);

    return {
      exportedAt: new Date().toISOString(),
      user: userData,
      ...(profiles.length && { profiles }),
    };
  }

  /**
   * Deleting an account removes everything that was only ever the member's
   * own: journal, self-assessments, learning progress and plugin saves, virtual
   * coins and items, notes, goals, interests, bookmarks,
   * course progress, RSVPs, votes, notifications, follows, group memberships
   * and invitations, plugin club memberships and join requests, sign-in links, consents, invitations
   * to the address and the profile picture. What they shared with others
   * — posts, comments, messages, success stories, proposals, reports — stays
   * so conversations remain readable, but the account behind it is
   * anonymised. Before this, only the name and e-mail were overwritten and the
   * journal and self-assessments stayed in the database.
   */
  async deleteAccount(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    const mine = { where: { userId } };
    await this.prisma.$transaction([
      // Lock every plugin club the member is in or has asked to join, first and in id order: club
      // before membership or request, as club changes and club records do. Otherwise deleting the
      // last member and then the empty club (which cascades to other children's requests) could
      // deadlock with a record being written, or with another child's account deletion.
      // The guardian's managed child profiles (#113) are deleted below, so their clubs are locked too.
      this.prisma.$queryRaw`SELECT "id" FROM "PluginClub" WHERE "id" IN (SELECT "clubId" FROM "PluginClubMember" WHERE "userId" = ${userId} OR "userId" IN (SELECT "id" FROM "User" WHERE "guardianId" = ${userId}) UNION SELECT "clubId" FROM "PluginClubRequest" WHERE "userId" = ${userId} OR "userId" IN (SELECT "id" FROM "User" WHERE "guardianId" = ${userId})) ORDER BY "id" FOR UPDATE`,
      // Private to the member
      this.prisma.journalEntry.deleteMany(mine),
      this.prisma.assessment.deleteMany(mine), // answers cascade
      this.prisma.courseNote.deleteMany(mine),
      this.prisma.progress.deleteMany(mine),
      this.prisma.goal.deleteMany(mine),
      this.prisma.challenge.deleteMany(mine),
      this.prisma.userInterest.deleteMany(mine),
      this.prisma.bookmark.deleteMany(mine),
      this.prisma.notification.deleteMany(mine),
      this.prisma.eventRsvp.deleteMany(mine),
      this.prisma.pollVote.deleteMany(mine),
      this.prisma.proposalVote.deleteMany(mine),
      this.prisma.reaction.deleteMany(mine),
      this.prisma.testimonialLike.deleteMany(mine),
      // Learning progress, plugin saves and the virtual game economy
      this.prisma.taskAttempt.deleteMany(mine),
      this.prisma.taskHintSession.deleteMany(mine),
      this.prisma.gameEquipment.deleteMany(mine),
      this.prisma.gameInventory.deleteMany(mine),
      this.prisma.gamePurchase.deleteMany(mine),
      this.prisma.gameRewardEvent.deleteMany(mine),
      this.prisma.gameSpendEvent.deleteMany(mine),
      this.prisma.gameTransaction.deleteMany(mine),
      this.prisma.gameWallet.deleteMany(mine),
      // Its address alone gives access, like the calendar token below.
      this.prisma.allCalendarSubscription.deleteMany(mine),
      this.prisma.follow.deleteMany({ where: { OR: [{ followerId: userId }, { followingId: userId }] } }),
      // The adult user row is anonymised, not deleted, so cascading is insufficient.
      this.prisma.directMessageContact.deleteMany({ where: { OR: [{ firstUserId: userId }, { secondUserId: userId }] } }),
      this.prisma.learningGroupMember.deleteMany(mine),
      this.prisma.learningGroupInvite.deleteMany({ where: { OR: [{ userId }, { invitedById: userId }] } }),
      // Plugin clubs: memberships and requests go; contributions stay with the club, unattributed.
      this.prisma.pluginClubRequest.deleteMany(mine),
      this.prisma.pluginClubMember.deleteMany(mine),
      // #113: the guardian's child profiles and family devices go with the account;
      // each profile's own data cascades with its user row.
      this.prisma.profileDevice.deleteMany({ where: { guardianId: userId } }),
      this.prisma.appConnection.deleteMany(mine),
      this.prisma.user.deleteMany({ where: { guardianId: userId, accountType: 'MANAGED_PROFILE' } }),
      this.prisma.pluginClub.deleteMany({ where: { members: { none: {} } } }),
      this.prisma.oAuthAccount.deleteMany(mine),
      this.prisma.refreshToken.deleteMany(mine),
      this.prisma.cookieConsent.deleteMany(mine),
      this.prisma.privacyAcknowledgement.deleteMany(mine),
      // Invitations to this address, sent by others (#153).
      ...(user.email ? [this.prisma.invite.deleteMany({ where: { email: { equals: user.email, mode: 'insensitive' as const } } })] : []),
      // Shared with others: kept, but no longer says who wrote it beyond "deleted"
      this.prisma.testimonial.updateMany({ where: { authorId: userId }, data: { role: null } }),
      this.prisma.user.update({
        where: { id: userId },
        data: {
          email: `deleted-${userId}@deleted.invalid`,
          name: 'Gelöschtes Mitglied',
          bio: null,
          avatarUrl: null,
          isActive: false,
          passwordHash: 'DELETED',
          // The feed address alone gives access to the member's events.
          calendarToken: null,
        },
      }),
    ]);
    // The picture is personal. Only the member's own avatar: other files belong to shared posts.
    if (user.avatarUrl?.startsWith('/uploads/avatars/')) await removeUploadedFiles([user.avatarUrl], this.logger);

    return { message: 'Account deleted successfully' };
  }

  async getPrivacySettings(userId: string) {
    const consent = await this.getConsent(userId);
    return {
      analytics: consent?.analytics ?? false,
      marketing: consent?.marketing ?? false,
    };
  }
}
