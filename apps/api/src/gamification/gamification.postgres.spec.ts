import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { GamificationService } from './gamification.service';

// Runs only in the dedicated CI PostgreSQL job. Never use a shared/live database.
const enabled = process.env.GAMIFICATION_INTEGRATION_TEST === '1';
describe.skipIf(!enabled)('gamification PostgreSQL transaction guarantees', () => {
  const prisma = new PrismaClient();
  const game = new GamificationService(prisma as never);
  const token = 'gamification-' + process.pid + '-' + Date.now();
  let userId: string;
  let itemId: string;

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({ data: { email: token + '@example.test', name: 'Integration test' } });
    userId = user.id;
    const item = await prisma.gameItem.create({ data: { name: token, price: 7 } });
    itemId = item.id;
    await game.defineReward(token, 10);
  });

  afterAll(async () => {
    if (userId) {
      await prisma.gameTransaction.deleteMany({ where: { userId } });
      await prisma.gameRewardEvent.deleteMany({ where: { userId } });
      await prisma.gamePurchase.deleteMany({ where: { userId } });
      await prisma.gameSpendEvent.deleteMany({ where: { userId } });
      await prisma.gameInventory.deleteMany({ where: { userId } });
      await prisma.gameWallet.deleteMany({ where: { userId } });
      await prisma.user.delete({ where: { id: userId } });
    }
    if (itemId) await prisma.gameItem.delete({ where: { id: itemId } });
    await prisma.gameRewardDefinition.deleteMany({ where: { code: token } });
    await prisma.gameSpendDefinition.deleteMany({ where: { code: token } });
    await prisma.$disconnect();
  });

  it('credits an idempotent reward exactly once even on retries', async () => {
    const first = await game.issueReward(userId, token, token + ':event');
    const retry = await game.issueReward(userId, token, token + ':event');
    expect(first.duplicate).toBe(false);
    expect(retry.duplicate).toBe(true);
    expect((await game.wallet(userId)).balance).toBe(10);
    expect(await prisma.gameTransaction.count({ where: { userId, kind: 'REWARD' } })).toBe(1);
  });

  it('never double-credits simultaneously submitted identical reward events', async () => {
    const results = await Promise.allSettled([
      game.issueReward(userId, token, token + ':simultaneous'),
      game.issueReward(userId, token, token + ':simultaneous'),
    ]);
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    expect(await prisma.gameRewardEvent.count({ where: { userId, eventKey: token + ':simultaneous' } })).toBe(1);
    expect(await prisma.gameTransaction.count({ where: { userId, kind: 'REWARD' } })).toBe(2);
    expect((await game.wallet(userId)).balance).toBe(20);
  });

  it('cannot debit twice under competing purchases and persists the ledger', async () => {
    const attempts = await Promise.allSettled([
      game.purchase(userId, itemId, token + ':purchase-a'),
      game.purchase(userId, itemId, token + ':purchase-b'),
    ]);
    expect(attempts.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect((await game.wallet(userId)).balance).toBe(13);
    expect(await prisma.gameInventory.count({ where: { userId, itemId } })).toBe(1);
    expect(await prisma.gamePurchase.count({ where: { userId, itemId } })).toBe(1);
    expect((await prisma.gameTransaction.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } }))
      .reduce((sum, row) => sum + row.delta, 0)).toBe(13);
  });

  it('rejects insufficient funds without creating purchase or negative balance', async () => {
    const user = await prisma.user.create({ data: { email: token + '-poor@example.test', name: 'No funds' } });
    try {
      await expect(game.purchase(user.id, itemId, token + ':insufficient')).rejects.toThrow('Insufficient funds');
      expect((await game.wallet(user.id)).balance).toBe(0);
      expect(await prisma.gamePurchase.count({ where: { userId: user.id } })).toBe(0);
      expect(await prisma.gameTransaction.count({ where: { userId: user.id } })).toBe(0);
      expect(await prisma.gameInventory.count({ where: { userId: user.id } })).toBe(0);
    } finally {
      await prisma.user.delete({ where: { id: user.id } });
    }
  });

  it('isolates wallet, inventory and transaction history across members', async () => {
    const other = await prisma.user.create({ data: { email: token + '-other@example.test', name: 'Another member' } });
    try {
      expect((await game.wallet(other.id)).balance).toBe(0);
      expect(await game.history(other.id)).toEqual([]);
      expect(await game.inventory(other.id)).toEqual([]);
      expect((await game.wallet(userId)).balance).toBe(13);
      expect((await game.inventory(userId)).length).toBe(1);
      expect((await game.history(userId)).length).toBeGreaterThan(0);
    } finally {
      await prisma.user.delete({ where: { id: other.id } });
    }
  });

  it('rejects conflicting idempotency keys without changing the ledger', async () => {
    await game.defineReward(token + '-alternative', 5);
    try {
      await expect(game.issueReward(userId, token + '-alternative', token + ':event')).rejects.toThrow();
      expect((await game.wallet(userId)).balance).toBe(13);
      expect(await prisma.gameRewardEvent.count({ where: { userId, eventKey: token + ':event' } })).toBe(1);
    } finally {
      await prisma.gameRewardDefinition.delete({ where: { code: token + '-alternative' } });
    }
  });

  it('rejects the same purchase request without charging again', async () => {
    const winner = await prisma.gamePurchase.findFirstOrThrow({ where: { userId, itemId } });
    expect((await game.purchase(userId, itemId, winner.requestKey)).duplicate).toBe(true);
    expect((await game.wallet(userId)).balance).toBe(13);
  });

  it('spends idempotently and never overdraws under competing spends', async () => {
    await game.defineSpend(token, 5);
    // Balance 13: two competing spends of 5 fit, the third does not.
    const first = await game.spend(userId, token, token + ':spend-1');
    expect((await game.spend(userId, token, token + ':spend-1')).duplicate).toBe(true);
    expect(first.duplicate).toBe(false);
    const attempts = await Promise.allSettled([
      game.spend(userId, token, token + ':spend-2'),
      game.spend(userId, token, token + ':spend-3'),
    ]);
    expect(attempts.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect((await game.wallet(userId)).balance).toBe(3);
    expect(await prisma.gameSpendEvent.count({ where: { userId } })).toBe(2);
    expect(await prisma.gameTransaction.count({ where: { userId, kind: 'SPEND' } })).toBe(2);
    expect((await prisma.gameTransaction.findMany({ where: { userId } })).reduce((sum, row) => sum + row.delta, 0)).toBe(3);
  });

  it('answers an overlapping retry of a paid spend as duplicate, even when the wallet held only one price', async () => {
    const user = await prisma.user.create({ data: { email: token + '-retry@example.test', name: 'Retry' } });
    try {
      await game.issueReward(user.id, token, token + ':retry-funds');
      await game.defineSpend(token, 10);
      const both = await Promise.all([
        game.spend(user.id, token, token + ':same'),
        game.spend(user.id, token, token + ':same'),
      ]);
      expect(both.map((result) => result.duplicate).sort()).toEqual([false, true]);
      expect((await game.wallet(user.id)).balance).toBe(0);
      expect(await prisma.gameSpendEvent.count({ where: { userId: user.id } })).toBe(1);
      // Too little left: the failed spend leaves no event behind, so the key stays free.
      await expect(game.spend(user.id, token, token + ':later')).rejects.toThrow('Insufficient funds');
      expect(await prisma.gameSpendEvent.count({ where: { userId: user.id, eventKey: token + ':later' } })).toBe(0);
    } finally {
      await prisma.gameTransaction.deleteMany({ where: { userId: user.id } });
      await prisma.gameSpendEvent.deleteMany({ where: { userId: user.id } });
      await prisma.gameRewardEvent.deleteMany({ where: { userId: user.id } });
      await prisma.gameWallet.deleteMany({ where: { userId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
    }
  });
});
