import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { mkdirSync, renameSync, writeFileSync, chmodSync } from 'node:fs';
import { childProfileNames, missingChildProfiles, testAccount } from './authenticated.accounts';
import { homedir } from 'node:os';
import { join } from 'node:path';

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}: configure the isolated test instance`);
  return value;
}

// Playwright's TimeoutError message reads "Timeout 15000ms exceeded", not its class name.
function isTimeout(detail: string): boolean {
  return /TimeoutError|Timeout \d+ms exceeded/.test(detail);
}

// A controlled input typed into before React hydrates is reset to its empty
// state, and a wrapper that remounts the page after the session loads resets it
// again. Fill only hydrated elements, refill after any reset, and finish once the
// value is seen to stay. The value is never printed (it may be a password).
async function fillHydrated(field: Locator, value: string): Promise<void> {
  await expect.poll(async () => {
    const state = await field.evaluate((el, v) => ({
      hydrated: Object.keys(el).some((key) => key.startsWith('__reactProps' + '$')),
      kept: (el as HTMLInputElement).value === v,
    }), value).catch(() => null);
    if (!state?.hydrated) return false;
    if (state.kept) return true;
    await field.fill(value).catch(() => undefined);
    return false;
  }, { timeout: 20000, intervals: [250, 500, 1000], message: 'Form field never kept its value' }).toBe(true);
}

async function submitWhenEnabled(button: Locator): Promise<void> {
  await expect(button).toBeEnabled({ timeout: 15000 });
  await button.click();
}

// Playwright's first error line names the failed call and reason. It does not
// contain typed values; the account's email and password are redacted anyway.
function safeCause(detail: string, secrets: string[]): string {
  let line = (detail.split('\n').find((l) => l.trim()) ?? '').replace(/\x1b\[[0-9;]*m/g, '').trim().slice(0, 240);
  for (const secret of secrets) if (secret) line = line.split(secret).join('[redacted]');
  return line || 'no message';
}

function testOrigin(): URL {
  const url = new URL(required('SQUARE_TEST_URL'));
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('SQUARE_TEST_URL must be an http(s) instance origin without credentials');
  }
  return url;
}

function persistAccount(file: string, data: { email: string; password: string }): void {
  const dir = process.env.SQUARE_TEST_ACCOUNT_DIR || join(homedir(), '.config', 'turbo-mathe');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = file + '.tmp-' + process.pid;
  writeFileSync(temp, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
  renameSync(temp, file);
  chmodSync(file, 0o600);
}

/** Managed child profiles (#113) on the scoped synthetic guardian; see docs/AUTHENTICATED-PLAYWRIGHT.md. */
export type FamilyDevice = {
  /** The guardian's child profile names this test asked for. */
  names: string[];
  /** Turns this browser into a family device; the adult session ends and the picker opens. */
  start(): Promise<void>;
  /** Picks a profile on the picker and waits for the child's start page. */
  pick(name: string): Promise<void>;
  /** Parent unlock on the picker with the guardian password: the adult session returns. */
  unlock(): Promise<void>;
};

type Fixtures = {
  authenticatedPage: Page;
  syntheticAccountScope: string;
  childProfiles: string[];
  guardianPage: Page;
  family: FamilyDevice;
};

const onPath = (page: Page, path: string) => new URL(page.url()).pathname === path;

export const test = base.extend<Fixtures>({
  syntheticAccountScope: ['', { option: true }],
  childProfiles: [[], { option: true }],
  authenticatedPage: async ({ page, syntheticAccountScope }, use) => {
    const origin = testOrigin();
    const member = testAccount(origin.origin, syntheticAccountScope);
    const protectedPath = process.env.SQUARE_TEST_PROTECTED_PATH || '/dashboard';
    const loginPath = process.env.SQUARE_TEST_LOGIN_PATH || '/login';
    for (const path of [protectedPath, loginPath]) {
      if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\\\') ||
          new URL(path, origin).origin !== origin.origin) {
        throw new Error('Test routes must be same-origin absolute paths');
      }
    }
    const target = new URL(protectedPath, origin);
    let phase = 'navigation';
    // Square rate-limits sign-in per address and token refresh per account.
    let rateLimited = false;
    const watchLimits = (response: { status(): number; url(): string }) => {
      if (response.status() === 429 && new URL(response.url()).pathname.startsWith('/api/auth/')) rateLimited = true;
    };
    page.on('response', watchLimits);
    try {
      if (member.newlyGenerated) {
        phase = 'registration';
        await page.goto(new URL('/register', origin).href, { waitUntil: 'domcontentloaded' });
        // Hydrate before submitting to avoid native GET with synthetic credentials.
        await page.waitForFunction(() => {
          const form = document.querySelector('form');
          return !!form && Object.keys(form).some(key => key.startsWith('__reactProps' + '$'));
        }, undefined, { timeout: 15000 });
        await page.locator('#name').fill('Square Synthetic Browser Test');
        await page.locator('#email').fill(member.email);
        await page.locator('#password').fill(member.password);
        await page.locator('#confirmPassword').fill(member.password);
        await page.locator('button[type="submit"]').click();
        await expect(page).not.toHaveURL(/\/register(?:[/?#]|$)/, { timeout: 15000 });
        phase = 'registration session';
        await expect.poll(async () => (await page.context().cookies(origin.origin))
          .some(cookie => cookie.name === 'auth-session' && cookie.value === '1'), { timeout: 15000 }).toBe(true);
        persistAccount(member.file!, member);
      } else {
        phase = 'login';
        const login = new URL(loginPath, origin);
        if (loginPath === '/login') login.searchParams.set('from', target.pathname);
        await page.goto(login.href, { waitUntil: 'load' });
        // Wait until React has hydrated the form. Otherwise a fast headless
        // click may submit server-rendered markup before its login handler exists.
        if (!process.env.SQUARE_TEST_LOGIN_FRAME) {
          await page.waitForFunction(() => {
            const form = document.querySelector('form');
            return !!form && Object.keys(form).some(key => key.startsWith('__reactProps' + '$'));
          }, undefined, { timeout: 15000 });
        }
        const selector = process.env.SQUARE_TEST_LOGIN_FRAME?.trim();
        const form = selector ? page.frameLocator(selector) : page;
        await form.locator('input[type="email"]').fill(member.email);
        await form.locator('input[type="password"]').fill(member.password);
        await form.locator('button[type="submit"]').click();
        phase = 'login session';
        await expect.poll(async () => (await page.context().cookies(origin.origin))
          .some(cookie => cookie.name === 'auth-session' && cookie.value === '1'), { timeout: 15000 }).toBe(true);
      }
      phase = 'protected page';
      const response = await page.goto(target.href, { waitUntil: 'domcontentloaded' });
      if (!response || response.status() >= 400) throw new Error('Protected route unavailable');
      await expect(page).not.toHaveURL(/\/login(?:[/?#]|$)/);
    } catch (error) {
      const detail = error instanceof Error ? error.message : '';
      if (rateLimited) {
        throw new Error(`Square authentication failed during ${phase} (RATE_LIMITED). The instance answered 429 on /api/auth: sign-in allows 10 attempts per address and token refresh 30 per account in 15 minutes. Wait, or run browser suites against an isolated instance started with THROTTLE_DISABLE=true. No credentials are logged.`);
      }
      const diagnostic = /net::ERR_CERT_[A-Z_]+/.exec(detail)?.[0]
        || (isTimeout(detail) ? 'TIMEOUT' : 'FORM_OR_SESSION_FAILURE');
      throw new Error(`Square authentication failed during ${phase} (${diagnostic}). Cause: ${safeCause(detail, [member.email, member.password])}. Check browser TLS trust, form and synthetic account. No credentials are logged.`);
    } finally {
      page.off('response', watchLimits);
    }
    await use(page);
  },

  // The authenticated guardian with the requested child profiles, created
  // through Square's own family page. Nothing is deleted afterwards.
  guardianPage: async ({ authenticatedPage: page, syntheticAccountScope, childProfiles }, use) => {
    const names = childProfileNames(syntheticAccountScope, childProfiles);
    if (!names.length) throw new Error('guardianPage needs test.use({ childProfiles: [...] })');
    const origin = testOrigin();
    const guardian = testAccount(origin.origin, syntheticAccountScope);
    const profilesUrl = new URL('/api/family/profiles', origin).href;
    let phase = 'family page';
    // A new synthetic guardian has unfinished onboarding. Its modal wizard opens
    // over /family and makes the form inert, so typed values never arrive. Skip
    // it (Escape is the wizard's own skip path) whenever it blocks an action.
    await page.addLocatorHandler(page.locator('#onboarding-wizard'), async (wizard) => {
      await page.keyboard.press('Escape');
      await expect(wizard).toBeHidden({ timeout: 15000 });
    });
    try {
      // A full page load starts without an access token: the first request answers
      // 401 and the client retries after refreshing. Wait for the final answer.
      // A development server may reload the page while compiling it, which
      // discards the response body; load the page again a few times.
      let existing: string[] | undefined;
      for (let attempt = 1; !existing; attempt++) {
        const listed = page.waitForResponse((r) => r.url() === profilesUrl && r.request().method() === 'GET' && r.status() !== 401, { timeout: 15000 });
        listed.catch(() => undefined);
        try {
          const response = await page.goto(new URL('/family', origin).href, { waitUntil: 'domcontentloaded' });
          if (!response || response.status() >= 400) throw new Error('Family page unavailable');
          const list = await listed;
          if (list.status() === 404) throw new Error('managed-profiles capability disabled');
          if (list.status() === 429) throw new Error('Profile list unavailable (RATE_LIMITED: start the isolated instance with THROTTLE_DISABLE=true)');
          if (!list.ok()) throw new Error(`Profile list unavailable (HTTP ${list.status()})`);
          existing = ((await list.json()) as { name: string }[]).map((p) => p.name);
        } catch (error) {
          const detail = error instanceof Error ? error.message : '';
          if (attempt >= 3 || /capability disabled|unavailable/.test(detail)) throw error;
        }
      }
      phase = 'profile consent';
      const missing = missingChildProfiles(existing, names);
      phase = 'profile creation';
      if (missing.length) {
        // Let the session refresh and profile queries settle before typing.
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);
        phase = 'profile creation: password field';
        await fillHydrated(page.locator('#family-password'), guardian.password);
      }
      for (const name of missing) {
        phase = 'profile creation: name field';
        await fillHydrated(page.locator('#family-profile-name'), name);
        phase = 'profile creation: password kept';
        await fillHydrated(page.locator('#family-password'), guardian.password);
        phase = 'profile creation: create button';
        const created = page.waitForResponse((r) => r.url() === profilesUrl && r.request().method() === 'POST', { timeout: 15000 });
        created.catch(() => undefined);
        await submitWhenEnabled(page.locator('form:has(#family-profile-name) button[type="submit"]'));
        phase = 'profile creation: server answer';
        if ((await created).status() !== 201) throw new Error('Profile creation refused');
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : '';
      const known = /capability disabled|SQUARE_TEST_ALLOW_CHILD_PROFILES|no room|refused|unavailable/.test(detail) ? detail
        : isTimeout(detail) ? 'TIMEOUT' : 'FORM_OR_SESSION_FAILURE';
      const cause = known === detail ? '' : ` Cause: ${safeCause(detail, [guardian.email, guardian.password])}.`;
      throw new Error(`Square family setup failed during ${phase} (${known}).${cause} No credentials are logged.`);
    }
    await use(page);
  },

  family: async ({ guardianPage: page, syntheticAccountScope, childProfiles }, use) => {
    const origin = testOrigin();
    const names = childProfileNames(syntheticAccountScope, childProfiles);
    const password = () => testAccount(origin.origin, syntheticAccountScope).password;
    await use({
      names,
      async start() {
        if (!onPath(page, '/family')) await page.goto(new URL('/family', origin).href, { waitUntil: 'domcontentloaded' });
        await fillHydrated(page.locator('#family-password'), password());
        await submitWhenEnabled(page.locator('#family-start'));
        await expect.poll(() => onPath(page, '/profiles'), { timeout: 15000 }).toBe(true);
        await expect(page.locator('main button', { hasText: names[0] })).toBeVisible();
      },
      async pick(name) {
        if (!names.includes(name)) throw new Error('Unknown child profile for this test');
        if (!onPath(page, '/profiles')) await page.goto(new URL('/profiles', origin).href, { waitUntil: 'domcontentloaded' });
        await page.locator('main li button', { hasText: name }).click();
        await expect.poll(() => onPath(page, '/profiles'), { timeout: 15000 }).toBe(false);
      },
      async unlock() {
        if (!onPath(page, '/profiles')) await page.goto(new URL('/profiles', origin).href, { waitUntil: 'domcontentloaded' });
        if (!(await page.locator('#family-unlock-password').isVisible())) await page.locator('#family-parent').click();
        await fillHydrated(page.locator('#family-unlock-password'), password());
        await submitWhenEnabled(page.locator('form:has(#family-unlock-password) button[type="submit"]'));
        await expect.poll(() => onPath(page, '/family'), { timeout: 15000 }).toBe(true);
      },
    });
  },
});

export { expect };

