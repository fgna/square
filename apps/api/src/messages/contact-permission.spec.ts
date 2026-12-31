import { afterEach, describe, expect, it, vi } from 'vitest';
import { ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

const previous = { policy: process.env.SQUARE_DIRECT_MESSAGE_POLICY, capabilities: process.env.SQUARE_CAPABILITIES };
afterEach(() => {
  for (const [key, value] of [['SQUARE_DIRECT_MESSAGE_POLICY', previous.policy], ['SQUARE_CAPABILITIES', previous.capabilities]]) {
    if (value === undefined) delete process.env[key!]; else process.env[key!] = value;
  }
  vi.resetModules();
});

async function setup(policy: string, capabilities = 'messages') {
  process.env.SQUARE_DIRECT_MESSAGE_POLICY = policy;
  process.env.SQUARE_CAPABILITIES = capabilities;
  vi.resetModules();
  const { MessagesService } = await import('./messages.service');
  const db = {
    directMessageContact: { findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn() },
    auditLog: { create: vi.fn() },
    user: { findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn().mockResolvedValue({ role: 'MEMBER', accountType: 'MEMBER', isActive: true }) },
    conversation: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ id: 'thread' }), update: vi.fn() },
    conversationParticipant: {
      findMany: vi.fn().mockImplementation(({ where }) => Promise.resolve(where.userId?.not ? [] : [{ userId: 'a' }, { userId: 'b' }])),
      findUnique: vi.fn(),
    },
    message: { create: vi.fn().mockResolvedValue({ id: 'message' }) },
    $transaction: vi.fn(),
  };
  db.$transaction.mockImplementation((work) => work(db));
  return { db, service: new MessagesService(db as never, {} as never) };
}

describe('direct-message eligibility', () => {
  it('rejects unauthorized first contact without querying member details', async () => {
    const { db, service } = await setup('approved-contacts');
    await expect(service.getOrCreateConversation('a', 'b')).rejects.toThrow('Contact unavailable');
    expect(db.user.findUnique).not.toHaveBeenCalled();
    expect(db.conversation.create).not.toHaveBeenCalled();
  });

  it('permits a bilateral approved contact, then refuses an existing thread after revocation', async () => {
    const { db, service } = await setup('approved-contacts');
    db.directMessageContact.findUnique.mockResolvedValue({ approved: true, blocked: false });
    await service.getOrCreateConversation('b', 'a');
    expect(db.directMessageContact.findUnique).toHaveBeenCalledWith({ where: { firstUserId_secondUserId: { firstUserId: 'a', secondUserId: 'b' } } });
    await service.sendMessage('thread', { content: 'hello' }, 'a');
    expect(db.message.create).toHaveBeenCalledOnce();
    db.directMessageContact.findUnique.mockResolvedValue({ approved: false, blocked: false });
    await expect(service.sendMessage('thread', { content: 'another' }, 'a')).rejects.toThrow('Contact unavailable');
    expect(db.message.create).toHaveBeenCalledOnce();
  });

  it('makes a block override an approval and legacy open mode', async () => {
    for (const policy of ['open', 'approved-contacts']) {
      const { db, service } = await setup(policy);
      db.directMessageContact.findUnique.mockResolvedValue({ approved: true, blocked: true });
      await expect(service.sendMessage('thread', { content: 'hello' }, 'a')).rejects.toThrow('Contact unavailable');
      expect(db.message.create).not.toHaveBeenCalled();
    }
  });

  it('rejects inactive and managed-profile participants', async () => {
    const { db, service } = await setup('open');
    for (const account of [{ accountType: 'MEMBER', isActive: false }, { accountType: 'MANAGED_PROFILE', isActive: true }]) {
      db.user.findUnique.mockResolvedValueOnce({ accountType: 'MEMBER', isActive: true }).mockResolvedValueOnce(account);
      await expect(service.sendMessage('thread', { content: 'hello' }, 'a')).rejects.toThrow('Contact unavailable');
    }
    expect(db.message.create).not.toHaveBeenCalled();
  });

  it('prevents cross-user sends and direct access when capability or policy is disabled', async () => {
    const { service, db } = await setup('open');
    await expect(service.sendMessage('thread', { content: 'hello' }, 'c')).rejects.toThrow('Not a participant');
    expect(db.message.create).not.toHaveBeenCalled();
    for (const [policy, capabilities] of [['disabled', 'messages'], ['open', '']]) {
      const disabled = await setup(policy, capabilities);
      await expect(disabled.service.getOrCreateConversation('a', 'b')).rejects.toThrow('Messaging unavailable');
      await expect(disabled.service.sendMessage('thread', { content: 'hello' }, 'a')).rejects.toThrow('Messaging unavailable');
      expect(disabled.db.$transaction).not.toHaveBeenCalled();
    }
  });

  it('queries only approved and unblocked contacts, selecting minimal profile fields', async () => {
    const { db, service } = await setup('approved-contacts');
    await service.listContactCandidates('a');
    expect(db.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ accountType: 'MEMBER', isActive: true, OR: [
        { directMessageContactsFirst: { some: { secondUserId: 'a', approved: true, blocked: false } } },
        { directMessageContactsSecond: { some: { firstUserId: 'a', approved: true, blocked: false } } },
      ] }),
      select: { id: true, name: true, avatarUrl: true },
    }));
  });

  it('only permits a current administrator to change pair approval and block status', async () => {
    const { db, service } = await setup('approved-contacts');
    const permission = { approved: true, blocked: false };
    await expect(service.setContactPermission('a', 'a', 'b', permission)).rejects.toThrow('Access denied');
    expect(db.directMessageContact.upsert).not.toHaveBeenCalled();
    db.user.findUnique.mockResolvedValueOnce({ role: 'ADMIN', accountType: 'MEMBER', isActive: true });
    await service.setContactPermission('admin', 'b', 'a', permission);
    expect(db.directMessageContact.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { firstUserId_secondUserId: { firstUserId: 'a', secondUserId: 'b' } },
      update: permission,
    }));
  });

  it('enforces contact permissions and caller identity through the real HTTP controller', async () => {
    const { db, service } = await setup('approved-contacts');
    const { MessagesController } = await import('./messages.controller');
    const { MessagesService } = await import('./messages.service');
    const { RolesGuard } = await import('../auth/guards/roles.guard');
    const { CapabilityGuard } = await import('../config/capabilities.guard');
    const module = await Test.createTestingModule({
      controllers: [MessagesController], providers: [{ provide: MessagesService, useValue: service }],
    }).compile();
    const app = module.createNestApplication();
    // Only this test fixture supplies a synthetic already-authenticated member.
    app.use((req: any, _res: any, next: () => void) => { req.user = { id: 'a', role: 'MEMBER' }; next(); });
    app.useGlobalGuards(new RolesGuard(new Reflector()), new CapabilityGuard());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
    app.setGlobalPrefix('api');
    await app.init();
    try {
      const http = request(app.getHttpServer());
      await http.put('/api/messages/contacts/a/b').send({ approved: true, blocked: false }).expect(403);
      await http.post('/api/messages/conversations/b').expect(403);
      await http.post('/api/messages/conversations/thread/messages').send({ content: 'hello', senderId: 'b' }).expect(400);
      await http.post('/api/messages/conversations/thread/messages').send({ content: 'hello' }).expect(403);
      db.directMessageContact.findUnique.mockResolvedValue({ approved: true, blocked: false });
      await http.post('/api/messages/conversations/thread/messages').send({ content: 'hello' }).expect(201);
      expect(db.message.create).toHaveBeenCalledWith(expect.objectContaining({ data: { conversationId: 'thread', senderId: 'a', content: 'hello' } }));
    } finally { await app.close(); }
  });

  it('defaults to legacy open unless managed profiles are enabled; invalid configuration fails', async () => {
    const { parseDirectMessagePolicy } = await import('../config/direct-message-policy');
    expect(parseDirectMessagePolicy(undefined, false)).toBe('open');
    expect(parseDirectMessagePolicy(undefined, true)).toBe('disabled');
    expect(() => parseDirectMessagePolicy('typo', false)).toThrow('Invalid SQUARE_DIRECT_MESSAGE_POLICY');
  });
});
