import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type TestAccount = { email: string; password: string; newlyGenerated: boolean; file?: string };
// Disposable test instances can keep synthetic account credentials inside their own
// private working directory instead of reusing stale accounts from an earlier run.
const configRoot = () => process.env.SQUARE_TEST_ACCOUNT_DIR || join(homedir(), '.config', 'turbo-mathe');

export function accountFile(origin: string, scope = '', root = configRoot()): string {
  if (scope && !/^[a-z][a-z0-9-]{0,47}$/.test(scope)) throw new Error('Invalid synthetic account scope');
  // Preserve the legacy unscoped account filename exactly.
  const key = scope ? `${origin}\0${scope}` : origin;
  const hash = createHash('sha256').update(key).digest('hex').slice(0, 12);
  return join(root, `playwright-account-${hash}.json`);
}

export function testAccount(origin: string, scope = '', env: NodeJS.ProcessEnv = process.env, root = configRoot()): TestAccount {
  const file = accountFile(origin, scope, root);
  // A scoped consumer never silently reuses the global account's learner state.
  const prefix = scope ? `SQUARE_TEST_${scope.replace(/-/g, '_').toUpperCase()}_` : 'SQUARE_TEST_';
  const email = env[`${prefix}EMAIL`];
  const password = env[`${prefix}PASSWORD`];
  if (email || password) {
    if (!email || !password) throw new Error(`Both ${prefix}EMAIL and ${prefix}PASSWORD are required`);
    return { email, password, newlyGenerated: false };
  }
  if (existsSync(file)) {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof data.email !== 'string' || typeof data.password !== 'string') throw new Error('Invalid synthetic account file');
    return { email: data.email, password: data.password, newlyGenerated: false };
  }
  if (env.SQUARE_TEST_ALLOW_SIGNUP !== '1') {
    throw new Error('No synthetic member exists for this scope. Set SQUARE_TEST_ALLOW_SIGNUP=1 only for an authorized isolated signup-enabled test instance');
  }
  return {
    email: `square-playwright-${randomBytes(10).toString('hex')}@example.test`,
    password: 'T' + randomBytes(24).toString('base64url') + 'a9!',
    newlyGenerated: true,
    file,
  };
}

// Managed child profiles (#113) for browser tests. Names follow the API rule
// (apps/api/src/family/dto/family.dto.ts) and the per-family limit.
const PROFILE_NAME = /^[\p{L}\p{N}][\p{L}\p{N} .'-]*$/u;
const MAX_PROFILES_PER_GUARDIAN = 6;

export function childProfileNames(scope: string, names: readonly string[]): string[] {
  if (!names.length) return [];
  // Child profiles belong to a dedicated scoped guardian, never to the shared account.
  if (!scope) throw new Error('Child profiles need a syntheticAccountScope: use a dedicated synthetic guardian');
  const list = names.map((name) => name.trim());
  if (new Set(list).size !== list.length) throw new Error('Child profile names must be unique');
  if (list.length > MAX_PROFILES_PER_GUARDIAN) throw new Error(`At most ${MAX_PROFILES_PER_GUARDIAN} child profiles per guardian`);
  for (const name of list) {
    if (name.length < 1 || name.length > 30 || !PROFILE_NAME.test(name)) throw new Error('Invalid child profile name');
  }
  return list;
}

/** Profiles still to create. Creating any requires explicit operator consent. */
export function missingChildProfiles(existing: readonly string[], names: readonly string[], env: NodeJS.ProcessEnv = process.env): string[] {
  const missing = names.filter((name) => !existing.includes(name));
  if (missing.length && env.SQUARE_TEST_ALLOW_CHILD_PROFILES !== '1') {
    throw new Error('The synthetic guardian lacks child profiles. Set SQUARE_TEST_ALLOW_CHILD_PROFILES=1 only on an authorized isolated test instance');
  }
  if (existing.length + missing.length > MAX_PROFILES_PER_GUARDIAN) {
    throw new Error('The synthetic guardian has no room for more child profiles; remove unused ones manually');
  }
  return missing;
}
