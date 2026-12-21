# Authenticated headless browser checks (Square #102)

This test-only fixture signs in a dedicated synthetic member using the **real Square login form**. It can create an isolated synthetic account through normal registration only when the operator explicitly enables `SQUARE_TEST_ALLOW_SIGNUP=1`. It never bypasses auth or deploys a candidate.

## One-time setup (authorized operator)

1. Provision or reuse a **dedicated synthetic member** through normal login, or set `SQUARE_TEST_ALLOW_SIGNUP=1` on a deliberately authorized isolated signup-enabled test instance to create one on the first run. The generated credentials are saved in `~/.config/turbo-mathe/playwright-account-<origin-hash>.json` with file mode 0600, matching the Turbo Mathe #52 mechanism. Use a unique account reserved for tests, not a real learner. Give it only the minimum member role.
2. Confirm that the test executor can reach the verified candidate instance over HTTPS and trusts any private Caddy test CA at the OS/browser level. An SSH tunnel or a headed browser is unnecessary when the instance is reachable by the executor.
3. Store the instance origin, account email and password in private runner environment/secrets. Never commit them, paste them into Issues, or include them in traces/artifacts.

Optional `SQUARE_TEST_PROTECTED_PATH` selects the authenticated protected route to validate (default `/dashboard`); use a known enabled plugin path if the dashboard is disabled on the instance. The runner includes `*.smoke.spec.ts` and `*.auth.spec.ts` scenarios under `apps/web/e2e`.

Required: `SQUARE_TEST_URL` (origin, e.g. `https://test.example.invalid`). Use either both `SQUARE_TEST_EMAIL` and `SQUARE_TEST_PASSWORD`, an existing saved synthetic account, or explicit `SQUARE_TEST_ALLOW_SIGNUP=1` on an isolated instance. Optional `SQUARE_TEST_LOGIN_PATH` selects a same-origin plugin login entry page (default `/login`); `SQUARE_TEST_LOGIN_FRAME` is the CSS selector of a same-origin or cross-origin iframe containing Square's normal email/password login form. Omit it for Square-hosted login. Frame navigation and cookies remain subject to the actual browser security model.

## One-command invocation

From the Square repository root with Node.js 22 and pnpm/Corepack installed:

```bash
corepack pnpm --filter @community/web exec playwright test --config=e2e/playwright.auth.config.ts
```

Bootstrap on a fresh executor first with `corepack enable && corepack pnpm install --frozen-lockfile && corepack pnpm --filter @community/web exec playwright install --with-deps chromium`. For systems using nvm, run `nvm use` first (Square's `.nvmrc` is 22). Do not run Chromium in headed mode on a server without X.

Missing instance configuration, synthetic account (unless opt-in registration is enabled), network access, a working Chromium install, or a successful normal login cause a **failed test**, never an implicit skip. The fixture reports the failing authentication phase without printing input values. Chromium must trust the instance's Caddy CA; do not use insecure TLS flags. The dedicated Playwright config disables screenshots, video and tracing to avoid persisting member sessions.

## Consuming from an instance/plugin regression

In a test file named `your-plugin.auth.spec.ts` in `apps/web/e2e/`:

```ts
import { test, expect } from './authenticated.fixture';

test('plugin screen is reachable for the synthetic member', async ({ authenticatedPage }) => {
  await authenticatedPage.goto(new URL('/your-plugin-route', process.env.SQUARE_TEST_URL).href);
  await expect(authenticatedPage.getByRole('main')).toBeVisible();
  // Add plugin-specific behavioral assertions here.
});
```

Plugins own their own behavioral assertions. If a plugin renders a Square login form in an iframe, set `SQUARE_TEST_LOGIN_PATH` to that plugin's login page and `SQUARE_TEST_LOGIN_FRAME` to its iframe selector. If login is Square-hosted, leave it unset. A plugin may import this fixture in its own Playwright project if its tooling resolves `@playwright/test`.

Before merging a behavior fix to `main`, deploy its **exact candidate SHA** to an authorized isolated test instance, independently verify the served revision, then run the generic smoke and the plugin-specific regression together. Record the SHA and the results on the relevant PR. This issue does **not** authorize deployment, instance mutation, synthetic account creation in production, or automatic destructive cleanup.

For a Nightly executor, configure network access and private secret injection in that executor's authorized runtime. Nightly must fail if any required runtime prerequisite is missing; it must not report a green test based only on compiling these files.

## Rate limits on the test instance

Every test signs in again, and every full page load refreshes the access token
once. Square allows 10 sign-ins per address and 30 token refreshes per account
in 15 minutes, so a suite with more than a handful of tests exceeds these limits.
The fixture then fails with `RATE_LIMITED` instead of a generic session error.
Run longer suites only against an authorized isolated test instance whose API was
started with `THROTTLE_DISABLE=true`, the existing switch for integration tests.
Never set it on a production or shared community.

## Isolated synthetic learner scopes

Consumers whose scenarios need different onboarding/progress can use
`test.use({ syntheticAccountScope: 'mecki-grade2' })`. The default empty scope
preserves the existing account filename and global credential configuration.
A named scope uses its own origin-specific private account file and never
silently reuses `SQUARE_TEST_EMAIL/PASSWORD`.

For a named scope, supply matching private environment variables, for example
`SQUARE_TEST_MECKI_GRADE2_EMAIL` and `SQUARE_TEST_MECKI_GRADE2_PASSWORD`, or opt
into normal registration with `SQUARE_TEST_ALLOW_SIGNUP=1` on the authorized
isolated instance. Registered scoped accounts are reused on later runs. No
account, learner history or profile is reset, and product onboarding belongs
to the consumer scenario. Missing scoped credentials/account and absent signup
authorization fail explicitly. No production auth change is introduced.

Selection regression: `node --test apps/web/e2e/authenticated.accounts.test.mjs`
on Node 22.18+ (native TypeScript stripping).

## Managed child profiles (#113)

Scenarios for child profiles use a **scoped synthetic guardian** and the
`guardianPage` and `family` fixtures:

```ts
import { test, expect } from './authenticated.fixture';

test.use({ syntheticAccountScope: 'my-plugin-family', childProfiles: ['Testkind A', 'Testkind B'] });

test('each child keeps its own progress', async ({ guardianPage: page, family }) => {
  // The guardian is signed in and both profiles exist.
  await family.start();            // family device: the adult session ends, the picker opens
  await family.pick('Testkind A'); // the child's start page
  // ... plugin assertions; go back with the plugin's own "switch profile" control or /profiles
  await family.unlock();           // parent unlock with the guardian password: back on /family
});
```

- `guardianPage` signs the scoped guardian in through the normal login and
  opens Square's family page. It reads the guardian's profiles and creates
  missing ones through that page's normal form. It needs a non-empty
  `syntheticAccountScope`, so profiles are never attached to the shared test
  account. Names follow Square's profile name rule (1–30 characters). At most
  six profiles fit one family.
- Creating a missing profile changes the instance, so it requires the explicit
  operator opt-in `SQUARE_TEST_ALLOW_CHILD_PROFILES=1` on an authorized
  isolated test instance. Without it, or if the instance lacks the
  `managed-profiles` capability, the test fails and names the reason.
  Existing profiles are reused on later runs.
- `family.start()` turns the test browser into a family device with the
  guardian password, `family.pick(name)` chooses a profile on the picker, and
  `family.unlock()` returns to the adult account. Each `start()` leaves a
  family device entry under the guardian. Profiles, devices and progress are
  never deleted automatically; remove them by hand on the family page when
  needed.
- Profile names and the guardian password are never logged. Failures report
  the setup phase only.

Square's own scenario `managed-profiles.auth.spec.ts` runs only with
`SQUARE_TEST_CHILD_PROFILE_TESTS=1`, against an instance that has
`managed-profiles` enabled. Generic CI keeps running the shared checks only.

## Plugin consumer execution

Generic isolated Square CI runs the shared authenticated smoke checks without assuming optional plugins are installed. To include the Turbo Mathe behavior consumer against an authorized instance that has the matching plugin revision, set `SQUARE_TEST_PLUGIN_TESTS=1` when invoking the same Playwright command. Never label the generic CI run as plugin behavior acceptance. The operator must verify the served Square and plugin revisions and record the actual test result before closing the acceptance issue.
