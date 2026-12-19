import { createHash, timingSafeEqual } from 'crypto';
import { UnauthorizedException } from '@nestjs/common';

// Explicit, server-only issuer configuration. Never ship tokens to a browser.
// JSON array: [{ "id":"example", "tokenSha256":"64 hex chars", "rewardCodes":["action"], "spendCodes":["exchange"] }]
// "spendCodes" is optional: only issuers that list a code may debit members' wallets for it.
export type IssuerScope = 'reward' | 'spend';
const CODE = /^[a-zA-Z0-9_-]{1,80}$/;
export function authorizeRewardIssuer(bearer: string | undefined, code: string, raw = process.env.SQUARE_REWARD_ISSUERS, scope: IssuerScope = 'reward'): string {
  if (!raw) throw new UnauthorizedException('Issuer access unavailable');
  let entries: unknown;
  try { entries = JSON.parse(raw); } catch { throw new Error('Invalid SQUARE_REWARD_ISSUERS JSON'); }
  if (!Array.isArray(entries)) throw new Error('SQUARE_REWARD_ISSUERS must be an array');
  // Reject ambiguous identities and shared secrets before accepting any credentials.
  const seenIds = new Set<string>();
  const seenDigests = new Set<string>();
  for (const value of entries) {
    const entry = value as Record<string, unknown> | null;
    if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string'
      || !/^[a-z0-9_-]{1,48}$/.test(entry.id)
      || typeof entry.tokenSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.tokenSha256)
      || !Array.isArray(entry.rewardCodes) || entry.rewardCodes.length === 0
      || !entry.rewardCodes.every((s: unknown) => typeof s === 'string' && CODE.test(s))
      || (entry.spendCodes !== undefined && (!Array.isArray(entry.spendCodes)
        || !entry.spendCodes.every((s: unknown) => typeof s === 'string' && CODE.test(s))))) {
      throw new Error('Invalid SQUARE_REWARD_ISSUERS entry');
    }
    if (seenIds.has(entry.id) || seenDigests.has(entry.tokenSha256)) {
      throw new Error('Duplicate issuer identity or token digest');
    }
    seenIds.add(entry.id);
    seenDigests.add(entry.tokenSha256);
  }
  const token = /^Bearer ([A-Za-z0-9_-]{32,256})$/.exec(bearer ?? '')?.[1];
  if (!token) throw new UnauthorizedException('Invalid issuer credentials');
  const digest = createHash('sha256').update(token).digest();
  let matched: string | undefined;
  for (const value of entries) {
    const entry = value as Record<string, unknown> | null;
    const permitted = (scope === 'spend' ? entry.spendCodes ?? [] : entry.rewardCodes) as string[];
    if (timingSafeEqual(digest, Buffer.from(entry.tokenSha256 as string, 'hex'))
      && permitted.includes(code)) matched = entry.id as string;
  }
  if (!matched) throw new UnauthorizedException('Invalid issuer credentials or scope');
  return matched;
}
