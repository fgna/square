import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

describe('disabled capabilities suppress background work and cross-feature content', () => {
  const previous = process.env.SQUARE_CAPABILITIES;
  beforeAll(() => { process.env.SQUARE_CAPABILITIES = 'courses'; vi.resetModules(); });
  afterAll(() => {
    if (previous === undefined) delete process.env.SQUARE_CAPABILITIES;
    else process.env.SQUARE_CAPABILITIES = previous;
    vi.resetModules();
  });

  it('does not publish posts, announce, send event reminders or delete disabled recordings', async () => {
    const { PostSchedulerService } = await import('../posts/post-scheduler.service');
    const { EventRemindersService } = await import('../events/event-reminders.service');
    const { RecordingRetentionService } = await import('../events/recording-retention.service');
    const posts = { publishDue: vi.fn() };
    const announcements = { announceDue: vi.fn() };
    const db = { event: { findMany: vi.fn() } };
    const events = { deleteExpiredRecordings: vi.fn() };
    await new PostSchedulerService(posts as never, announcements as never).run();
    await new EventRemindersService(db as never, {} as never, {} as never).checkReminders();
    await new RecordingRetentionService(events as never).run();
    expect(posts.publishDue).not.toHaveBeenCalled();
    expect(announcements.announceDue).not.toHaveBeenCalled();
    expect(db.event.findMany).not.toHaveBeenCalled();
    expect(events.deleteExpiredRecordings).not.toHaveBeenCalled();
  });

  it('omits disabled digest sections even when old content is present', async () => {
    const { renderDigest } = await import('../email/digest-render');
    const html = renderDigest({ sections: ['new_posts', 'upcoming_events', 'new_courses', 'community_stats'] }, {
      userName: 'Ada', platformName: 'Test', frequency: 'WEEKLY', appUrl: 'https://example.test',
      newPosts: 1, topPosts: [{ authorName: 'Old author', snippet: 'Disabled post', comments: 1, reactions: 1 }],
      upcomingEventCount: 1, upcomingEvents: [{ title: 'Disabled event', startsAt: new Date() }],
      newCourses: [{ title: 'Enabled course' }], unreadNotifications: 0,
    }).html;
    expect(html).not.toContain('Disabled post');
    expect(html).not.toContain('Disabled event');
    expect(html).toContain('Enabled course');
  });

  it('filters historical notifications before pagination or counting', async () => {
    const { NotificationsService } = await import('../notifications/notifications.service');
    const db = { notification: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0), create: vi.fn() }, event: { findMany: vi.fn() } };
    const notifications = new NotificationsService(db as never);
    await notifications.findAll('member');
    await notifications.getUnreadCount('member');
    const filter = { notIn: expect.arrayContaining(['MESSAGE', 'EVENT_REMINDER', 'ANNOUNCEMENT', 'GROUP_INVITE']) };
    expect(db.notification.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'member', type: filter } }));
    expect(db.notification.count).toHaveBeenCalledWith({ where: { userId: 'member', type: filter, read: false } });
    expect(db.event.findMany).not.toHaveBeenCalled();
    await notifications.create('member', 'other', 'MESSAGE');
    expect(db.notification.create).not.toHaveBeenCalled();
  });

  it('suppresses disabled member and topic counts while preserving enabled counts', async () => {
    const { UsersService } = await import('../users/users.service');
    const { CategoriesService } = await import('../categories/categories.service');
    const db = { user: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0) }, category: { findMany: vi.fn(async () => []) } };
    await new UsersService(db as never).findAll();
    await new CategoriesService(db as never).findAll();
    expect(db.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({ _count: { select: { posts: { where: { id: { in: [] } } }, courseProgress: true } } }),
    }));
    expect(db.category.findMany).toHaveBeenCalledWith(expect.objectContaining({
      include: { _count: { select: { posts: { where: { postId: { in: [] } } }, courses: true, events: { where: { eventId: { in: [] } } } } } },
    }));
  });

  it('does not query disabled admin analytics data', async () => {
    const { AdminService } = await import('../admin/admin.service');
    const table = () => ({ count: vi.fn(async () => 1), groupBy: vi.fn(async () => []), findMany: vi.fn(async () => []) });
    const db = { user: table(), post: table(), course: table(), event: table(), comment: table(), reaction: table(), eventRsvp: table(), message: table(), conversation: table() };
    const admin = new AdminService(db as never, {} as never);
    expect(await admin.getStats()).toEqual({ users: 1, activeUsers: 1, posts: 0, courses: 1, events: 0 });
    const analytics = await admin.getAnalytics();
    expect(analytics.content.posts).toBe(0);
    expect(analytics.messages.total).toBe(0);
    expect(analytics.events.upcoming).toBe(0);
    expect(analytics.courses.total).toBe(1);
    expect(db.post.groupBy).not.toHaveBeenCalled();
    for (const disabled of [db.post, db.event, db.comment, db.reaction, db.eventRsvp, db.message, db.conversation]) {
      expect(disabled.count).not.toHaveBeenCalled();
    }
  });
});
