import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Follow the repository's existing explicit disposable-database convention.
describe.skipIf(process.env.FAMILY_DISPOSABLE_DB !== '1')('direct-message permissions with PostgreSQL', () => {
  const prisma = new PrismaClient();
  const ids = ['admin', 'a', 'b', 'c'].map(name => 'dm-test-' + name + '-' + randomUUID());
  const [admin, a, b, c] = ids;
  let thread: string | undefined;
  let service: import('./messages.service').MessagesService;
  const previous = { policy: process.env.SQUARE_DIRECT_MESSAGE_POLICY, capabilities: process.env.SQUARE_CAPABILITIES };

  beforeAll(async () => {
    process.env.SQUARE_CAPABILITIES = 'messages';
    process.env.SQUARE_DIRECT_MESSAGE_POLICY = 'approved-contacts';
    vi.resetModules();
    const { MessagesService } = await import('./messages.service');
    service = new MessagesService(prisma as never, { create: vi.fn() } as never);
    await prisma.user.createMany({ data: ids.map(id => ({
      id, name: id, email: id + '@example.test', role: id === admin ? 'ADMIN' : 'MEMBER',
    })) });
  });
  afterAll(async () => {
    if (thread) await prisma.conversation.delete({ where: { id: thread } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
    if (previous.policy === undefined) delete process.env.SQUARE_DIRECT_MESSAGE_POLICY; else process.env.SQUARE_DIRECT_MESSAGE_POLICY = previous.policy;
    if (previous.capabilities === undefined) delete process.env.SQUARE_CAPABILITIES; else process.env.SQUARE_CAPABILITIES = previous.capabilities;
    vi.resetModules();
  });

  it('stores one symmetric pair, lists eligible contacts only, and rechecks an existing thread', async () => {
    await expect(service.getOrCreateConversation(a, b)).rejects.toThrow('Contact unavailable');
    await service.setContactPermission(admin, b, a, { approved: true, blocked: false });
    expect((await service.listContactCandidates(a)).map(u => u.id)).toEqual([b]);
    expect((await service.listContactCandidates(b)).map(u => u.id)).toEqual([a]);
    expect(await service.listContactCandidates(c)).toEqual([]);
    thread = (await service.getOrCreateConversation(a, b)).id;
    await service.sendMessage(thread, { content: 'hello' }, b);
    await service.setContactPermission(admin, a, b, { approved: true, blocked: true });
    expect(await service.listContactCandidates(a)).toEqual([]);
    await expect(service.sendMessage(thread, { content: 'blocked' }, a)).rejects.toThrow('Contact unavailable');
    await service.setContactPermission(admin, b, a, { approved: false, blocked: false });
    await expect(service.sendMessage(thread, { content: 'revoked' }, b)).rejects.toThrow('Contact unavailable');
    expect(await prisma.message.count({ where: { conversationId: thread } })).toBe(1);
    expect(await prisma.directMessageContact.count({ where: { firstUserId: { in: ids }, secondUserId: { in: ids } } })).toBe(1);
    // Account deletion anonymises the user row rather than physically deleting it.
    // Permission rows of either orientation must disappear, while the unrelated
    // pair and the messages of the old thread remain intact.
    await service.setContactPermission(admin, a, c, { approved: true, blocked: false });
    await service.setContactPermission(admin, b, c, { approved: true, blocked: false });
    const { GdprService } = await import('../gdpr/gdpr.service');
    const gdpr = new GdprService(prisma as never);
    const exported = await gdpr.exportUserData(a);
    expect(exported.user.directMessageContactsFirst).toHaveLength(2);
    expect(exported.user.directMessageContactsFirst).toEqual(expect.arrayContaining([
      { secondUserId: b, approved: false, blocked: false },
      { secondUserId: c, approved: true, blocked: false },
    ]));
    expect((await gdpr.exportUserData(b)).user.directMessageContactsSecond).toEqual([
      { firstUserId: a, approved: false, blocked: false },
    ]);
    await gdpr.deleteAccount(b);
    expect(await prisma.directMessageContact.count({ where: { OR: [{ firstUserId: b }, { secondUserId: b }] } })).toBe(0);
    expect(await prisma.directMessageContact.count({ where: { firstUserId: a, secondUserId: c } })).toBe(1);
    expect(await prisma.message.count({ where: { conversationId: thread } })).toBe(1);

  });
});
