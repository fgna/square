# Member password recovery (Square #88)

Members who signed up with email and password can set a new password from the
sign-in page (**Forgot password?**). The flow is off until the instance has
working email and a trusted public address.

## Configuration

| Variable | Purpose |
| --- | --- |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Mail transport. Without `SMTP_HOST`, no reset email is sent (the request still answers with the generic confirmation). |
| `PUBLIC_BASE_URL` | Origin used in reset links, e.g. `https://community.example.org`. Falls back to `NEXT_PUBLIC_APP_URL`. |

The origin must be HTTPS, with no path, query, fragment or credentials. Plain
HTTP is accepted only for `localhost`, `127.0.0.1` and `[::1]`, so isolated local
acceptance runs work. Reset links are never built from request headers. Redis is
required for the one-time tokens and the per-address request lock.

## Behaviour

- `POST /api/auth/password-reset/request` `{ email }` always returns the same
  message, for known, unknown, inactive and OAuth-only accounts and when
  recovery is not configured. At most one email per address per minute, on top
  of the route throttle (5 requests per 15 minutes per IP).
- The email links to `/reset-password?token=…`. Tokens are 32 random bytes, kept
  in Redis only as a SHA-256 hash, valid for 20 minutes, and consumed atomically
  (`GETDEL`), so a link works once. A failed delivery deletes the token.
- Each token is bound to the password at issue time. Any later password change
  (another reset, or in the profile settings) voids all older links. The new
  password is written with a compare-and-set on the previous hash, so of two
  links used at the same moment only one succeeds.
- A sign-in locks the member's row while it re-checks the password hash and
  stores its refresh token. Refresh-token rotation, and a retried refresh within
  the rotation grace period, take the same lock first. A sign-in with the old password that overlaps a
  reset therefore either finishes first, and the reset deletes its token, or
  it sees the new hash and is refused.
- `POST /api/auth/password-reset/confirm` `{ token, password }` (8–128
  characters, 10 requests per 15 minutes per IP) sets the new password, deletes
  every refresh token of the member and records `passwordChangedAt`.
- Access tokens issued before `passwordChangedAt` are rejected. `iat` has
  one-second resolution, so a token from the same second as the change counts
  as older. Members who never reset keep their sessions: the column is
  nullable and starts empty, so the rollout signs nobody out.
- After a successful reset, the page removes the token from the address bar.
  The reset page is `noindex` and sends no referrer.

## Operations

Tokens must not appear in logs or analytics. Proxies and access logs should
redact query strings on `/reset-password`. Mail failures are logged without
token content. Square source contains no provider credentials or
instance-specific hostnames.

## Tests

- `apps/api/src/auth/password-recovery.service.spec.ts`: enumeration, one-time
  use, expiry, rate limit, inactive/OAuth-only accounts, provider and Redis
  failure, origin rules, `passwordChangedAt`.
- `apps/api/src/auth/strategies/jwt.strategy.spec.ts`: token rejection after a
  change and unchanged sessions for everyone else.
- `apps/web/e2e/password-recovery.auth.spec.ts`: runs in the isolated Square
  Playwright stack (`SQUARE_TEST_URL`); the request step reaches the real API.

Acceptance needs an isolated instance with a mail sink and a synthetic member:
sign in → request → email → reset → old session and old password rejected →
link reuse rejected → sign in with the new password. Do not run it against
production.
