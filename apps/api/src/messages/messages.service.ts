import { Injectable, NotFoundException, ForbiddenException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateMessageDto } from './dto/create-message.dto';
import { Prisma } from '@prisma/client';
import { instanceCapabilities } from '../config/capabilities';
import { contactKey, directMessagePolicy } from '../config/direct-message-policy';
import { ContactPermissionDto } from './dto/contact-permission.dto';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class MessagesService {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
  ) {}

  private assertMessagingEnabled() {
    if (!instanceCapabilities.has('messages') || directMessagePolicy === 'disabled') {
      throw new NotFoundException('Messaging unavailable');
    }
  }

  private async assertEligible(db: Prisma.TransactionClient, userId: string, otherUserId: string) {
    this.assertMessagingEnabled();
    if (userId === otherUserId) throw new ForbiddenException('Contact unavailable');
    const contact = await db.directMessageContact.findUnique({
      where: { firstUserId_secondUserId: contactKey(userId, otherUserId) },
    });
    if (contact?.blocked || (directMessagePolicy === 'approved-contacts' && !contact?.approved)) {
      throw new ForbiddenException('Contact unavailable');
    }
    for (const id of [userId, otherUserId]) {
      const account = await db.user.findUnique({ where: { id }, select: { isActive: true, accountType: true } });
      if (!account || !account.isActive || account.accountType !== 'MEMBER') throw new NotFoundException('Contact unavailable');
    }
  }

  private async transaction<T>(work: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(work, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        throw new ConflictException('Contact changed; please retry');
      }
      throw error;
    }
  }

  async setContactPermission(adminId: string, a: string, b: string, permission: ContactPermissionDto) {
    // Check the database role again, not a supplied role or a member's grant.
    return this.transaction(async db => {
      const admin = await db.user.findUnique({ where: { id: adminId }, select: { role: true, isActive: true, accountType: true } });
      if (admin?.role !== 'ADMIN' || !admin.isActive || admin.accountType !== 'MEMBER') throw new ForbiddenException('Access denied');
      if (a === b) throw new ForbiddenException('Contact unavailable');
      for (const id of [a, b]) {
        const account = await db.user.findUnique({ where: { id }, select: { accountType: true, isActive: true } });
        if (!account || account.accountType !== 'MEMBER' || (permission.approved && !account.isActive)) {
          throw new NotFoundException('Contact unavailable');
        }
      }
      const key = contactKey(a, b);
      const saved = await db.directMessageContact.upsert({
        where: { firstUserId_secondUserId: key },
        create: { ...key, approved: permission.approved, blocked: permission.blocked },
        update: { approved: permission.approved, blocked: permission.blocked },
        select: { approved: true, blocked: true },
      });
      await db.auditLog.create({
        data: { action: 'DIRECT_MESSAGE_CONTACT_PERMISSION', resource: 'DirectMessageContact', userId: adminId, metadata: { ...key, ...permission } },
      });
      return saved;
    });
  }

  async listContactCandidates(userId: string) {
    this.assertMessagingEnabled();
    const allowed: Prisma.UserWhereInput = directMessagePolicy === 'approved-contacts' ? {
      OR: [
        { directMessageContactsFirst: { some: { secondUserId: userId, approved: true, blocked: false } } },
        { directMessageContactsSecond: { some: { firstUserId: userId, approved: true, blocked: false } } },
      ],
    } : {};
    return this.prisma.user.findMany({
      where: {
        id: { not: userId },
        accountType: 'MEMBER',
        isActive: true,
        ...allowed,
        NOT: [
          { directMessageContactsFirst: { some: { secondUserId: userId, blocked: true } } },
          { directMessageContactsSecond: { some: { firstUserId: userId, blocked: true } } },
        ],
      },
      select: { id: true, name: true, avatarUrl: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 50,
    });
  }

  async getOrCreateConversation(userId: string, otherUserId: string) {
    this.assertMessagingEnabled();
    return this.transaction(async db => {
      await this.assertEligible(db, userId, otherUserId);
      const existing = await db.conversation.findFirst({
        where: {
          participants: {
            every: { userId: { in: [userId, otherUserId] } },
          },
          AND: {
            participants: { some: { userId } },
          },
        },
        include: {
          participants: {
            include: {
              user: { select: { id: true, name: true, avatarUrl: true } },
            },
          },
          messages: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { id: true, content: true, senderId: true, createdAt: true },
          },
        },
      });

      if (existing) {
        const participants = await db.conversationParticipant.findMany({
          where: { conversationId: existing.id },
        });
        if (participants.length === 2 &&
            participants.some(p => p.userId === userId) &&
            participants.some(p => p.userId === otherUserId)) {
          return existing;
        }
      }

      return db.conversation.create({
        data: {
          participants: {
            create: [{ userId }, { userId: otherUserId }],
          },
        },
        include: {
          participants: {
            include: {
              user: { select: { id: true, name: true, avatarUrl: true } },
            },
          },
          messages: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { id: true, content: true, senderId: true, createdAt: true },
          },
        },
      });
    });
  }

  async listConversations(userId: string) {
    this.assertMessagingEnabled();
    const participations = await this.prisma.conversationParticipant.findMany({
      where: { userId },
      include: {
        conversation: {
          include: {
            participants: {
              include: {
                user: { select: { id: true, name: true, avatarUrl: true } },
              },
            },
            messages: {
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: { id: true, content: true, senderId: true, createdAt: true },
            },
          },
        },
      },
      orderBy: { conversation: { updatedAt: 'desc' } },
    });

    return participations.map(p => p.conversation);
  }

  async getMessages(conversationId: string, userId: string, page = 1, limit = 50) {
    this.assertMessagingEnabled();
    await this.assertParticipant(conversationId, userId);

    limit = Math.max(1, Math.min(limit, 100));
    page = Math.max(1, page);
    const skip = (page - 1) * limit;
    const [data, total] = await Promise.all([
      this.prisma.message.findMany({
        where: { conversationId },
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          content: true,
          senderId: true,
          createdAt: true,
          sender: { select: { id: true, name: true, avatarUrl: true } },
        },
      }),
      this.prisma.message.count({ where: { conversationId } }),
    ]);

    // Reading the conversation settles its message notifications too.
    await this.prisma.notification.updateMany({
      where: { userId, type: 'MESSAGE', entityId: conversationId, read: false },
      data: { read: true },
    });

    await this.prisma.conversationParticipant.updateMany({
      where: { conversationId, userId },
      data: { lastReadAt: new Date() },
    });

    return { data: data.reverse(), total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async sendMessage(conversationId: string, dto: CreateMessageDto, senderId: string) {
    this.assertMessagingEnabled();
    const message = await this.transaction(async db => {
      const participants = await db.conversationParticipant.findMany({
        where: { conversationId },
        select: { userId: true },
      });
      if (participants.length !== 2 || !participants.some(p => p.userId === senderId)) {
        throw new ForbiddenException('Not a participant of this conversation');
      }
      const other = participants.find(p => p.userId !== senderId);
      if (!other) throw new ForbiddenException('Contact unavailable');
      await this.assertEligible(db, senderId, other.userId);
      const created = await db.message.create({
        data: { conversationId, senderId, content: dto.content },
        select: {
          id: true,
          content: true,
          senderId: true,
          createdAt: true,
          sender: { select: { id: true, name: true, avatarUrl: true } },
        },
      });

      await db.conversation.update({
        where: { id: conversationId },
        data: { updatedAt: new Date() },
      });

      return created;
    });
    await this.notifyRecipients(conversationId, senderId);

    return message;
  }

  /**
   * Tells the other participants a message arrived — until now a new
   * message raised no notification at all. One unread notification per
   * conversation and sender is enough: a burst of ten messages should not
   * put ten entries in the bell.
   */
  private async notifyRecipients(conversationId: string, senderId: string) {
    const recipients = await this.prisma.conversationParticipant.findMany({
      where: { conversationId, userId: { not: senderId } },
      select: { userId: true },
    });

    for (const { userId } of recipients) {
      const pending = await this.prisma.notification.findFirst({
        where: { userId, actorId: senderId, type: 'MESSAGE', entityId: conversationId, read: false },
        select: { id: true },
      });
      if (!pending) {
        await this.notifications.create(userId, senderId, 'MESSAGE', conversationId, 'conversation');
      }
    }
  }

  private async assertParticipant(conversationId: string, userId: string) {
    const participant = await this.prisma.conversationParticipant.findUnique({
      where: { conversationId_userId: { conversationId, userId } },
    });
    if (!participant) throw new ForbiddenException('Not a participant of this conversation');
  }
}
