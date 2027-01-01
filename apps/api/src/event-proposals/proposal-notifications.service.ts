import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { instanceCapabilities } from '../config/capabilities';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { renderProposal } from '../email/proposal-render';

/** Time to correct a typo before members are told. */
export const NOTIFY_AFTER_MS = 2 * 60 * 1000;
/** Proposals older than this are never sent, e.g. after a long outage. */
export const NOTIFY_WITHIN_MS = 24 * 60 * 60 * 1000;

/**
 * Tells every active member once about a new event proposal: a notification
 * in the bell for everyone, an e-mail for those who receive announcements by
 * e-mail. Editing a proposal or extending its deadline sends nothing.
 */
@Injectable()
export class ProposalNotificationsService {
  private readonly logger = new Logger(ProposalNotificationsService.name);

  constructor(
    private prisma: PrismaService,
    private email: EmailService,
  ) {}

  @Cron('* * * * *', { name: 'proposal-notifications' })
  async run() {
    if (!instanceCapabilities.has('events')) return;
    try {
      await this.notifyDue();
    } catch (err) {
      this.logger.error(`Sending proposal notifications failed: ${(err as Error).message}`);
    }
  }

  async notifyDue(now = new Date()): Promise<number> {
    const open = { status: 'OPEN' as const, announcedAt: null, OR: [{ votingEndsAt: null }, { votingEndsAt: { gt: now } }] };
    const due = await this.prisma.eventProposal.findMany({
      where: {
        ...open,
        createdAt: {
          lte: new Date(now.getTime() - NOTIFY_AFTER_MS),
          gte: new Date(now.getTime() - NOTIFY_WITHIN_MS),
        },
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });

    let notified = 0;
    for (const { id } of due) {
      // Claim first: a second worker or a restart must never send twice.
      const claimed = await this.prisma.eventProposal.updateMany({ where: { id, ...open }, data: { announcedAt: now } });
      if (!claimed.count) continue;
      try {
        await this.notify(id);
        notified++;
      } catch (err) {
        this.logger.error(`Notifying members about proposal ${id} failed`, err as Error);
      }
    }
    return notified;
  }

  private async notify(id: string) {
    const proposal = await this.prisma.eventProposal.findUnique({
      where: { id },
      include: { createdBy: { select: { name: true } } },
    });
    if (!proposal) return;

    const members = await this.prisma.user.findMany({
      // Managed child profiles get no notifications and have no e-mail address.
      where: { isActive: true, accountType: 'MEMBER', id: { not: proposal.createdById } },
      select: { id: true, email: true, name: true, announcementEmails: true },
    });
    if (!members.length) return;

    await this.prisma.notification.createMany({
      data: members.map((m) => ({
        userId: m.id,
        actorId: proposal.createdById,
        type: 'EVENT_PROPOSAL' as const,
        entityId: proposal.id,
        entityType: 'proposal',
      })),
    });

    // The switch for these e-mails belongs to the feed's settings. Without it nobody could turn them off.
    if (!instanceCapabilities.has('feed')) return;
    const recipients = members.filter((m) => m.announcementEmails && m.email);
    if (!recipients.length) return;
    const settings = await this.prisma.platformSettings.findFirst({ select: { platformName: true } });
    const platformName = settings?.platformName || 'Community';
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.API_URL || 'http://localhost:3000';

    let sent = 0;
    for (const member of recipients) {
      const { subject, html } = renderProposal({
        platformName,
        appUrl,
        userName: member.name,
        authorName: proposal.createdBy.name,
        title: proposal.title,
        description: proposal.description,
        proposedDates: proposal.proposedDates as string[],
        votingEndsAt: proposal.votingEndsAt,
      });
      try {
        if (await this.email.send({ to: member.email as string, subject, html })) sent++;
      } catch (err) {
        this.logger.error(`Proposal e-mail to user ${member.id} failed`, err as Error);
      }
    }
    this.logger.log(`Proposal ${proposal.id}: ${members.length} notified, ${sent} e-mail(s)`);
  }
}
