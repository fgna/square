# Verified public registration (Square #152)

Square already offers two ways to join:

- **Invitation** (`/register?invite=…`): the invitation proves the address, and
  the account is created at once.
- **Open sign-up**, when Admin → Settings → *Allow public sign-ups* is on.

For a public instance (for example, parents creating accounts for a learning
site), turn on **Require email verification** in the same section. It is off by
default, so existing instances keep their behaviour. It only applies while
public sign-ups are allowed, and never to invitations or Google/LinkedIn
sign-in.

## Flow with verification on

1. `POST /api/auth/register` returns **202** with
   `{ verificationRequired: true, message }` for every address: new, existing
   or rate-limited. No account and no session are created at this point.
2. For a new address, Square sends a link to `/verify-email?token=…`.
   - The pending sign-up (email, name and an argon2 hash of the password) is
     kept in Redis under a SHA-256 hash of the token for 24 hours.
   - Each address gets at most one email per minute. If delivery fails, the
     pending entry is deleted.
3. For an existing address, the owner gets a short notice with links to sign in
   and to reset the password. The person who submitted the form sees the same
   response as anyone else.
4. The person opens the link and clicks **Create account**. The click is
   required so that mail scanners which prefetch links cannot use up the
   token. `POST /api/auth/register/verify` `{ token }` then:
   - consumes the token atomically;
   - creates the account and signs the person in.
   It rejects the token when it was already used, has expired, or the address
   was taken in the meantime. It also rejects it when public sign-ups were
   closed after the email was sent.

Only an adult email address is needed. Child profiles are a separate design
(#113).

## Requirements

Verification needs the same configuration as password recovery
([PASSWORD-RECOVERY.md](PASSWORD-RECOVERY.md)): SMTP and a trusted
`PUBLIC_BASE_URL` (HTTPS; plain HTTP only for loopback). Without them,
registration with verification on answers **503** for every address. It fails
closed and never creates unverified accounts.

Existing limits stay in place: `register` allows 5 requests per hour per IP,
and `register/verify` allows 10 per 15 minutes.

## Tests

- `apps/api/src/auth/registration-verification.spec.ts`:
  - no account before verification;
  - identical answers for new and existing addresses;
  - single use, expiry, failed delivery, address taken meanwhile, sign-ups
    closed meanwhile;
  - per-address limit, fail-closed configuration;
  - invite-only instances and the off setting unchanged.
- `apps/web/e2e/registration-verification.auth.spec.ts`: the browser states,
  with mocked API answers so the instance settings stay untouched.
