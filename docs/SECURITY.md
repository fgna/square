# Security of a public instance

What Square protects against, what the operator has to set, and what is still open
before an instance goes on the internet (#154).

## Who might attack, and what stops them

| Attempt | Control | Proof |
|---|---|---|
| A stranger reads or changes data | Every route needs a sign-in unless it is on a short list of exceptions | `route-access.spec.ts`, `security.postgres.spec.ts` |
| A stranger guesses passwords | At most 10 sign-ins per address in 15 minutes, and a limit per account across addresses. Browsers that signed in to the account before are counted apart, so guessing does not lock its owner out there | `security.postgres.spec.ts` |
| A stranger finds out who has an account | Same answer for every address on sign-in, password reset and verified registration; sign-in also takes equally long ([PUBLIC-REGISTRATION.md](PUBLIC-REGISTRATION.md)) | `registration-verification.spec.ts` |
| A member becomes admin or uses forged fields | Admin areas need the role from the database; unknown fields are refused | `security.postgres.spec.ts` |
| A child or parent reaches another family | Child tokens are checked against profile, guardian and device on every request | `family.postgres.spec.ts` |
| Someone keeps using a known password or a lost device | Replacing the password ends all sessions and family devices | `security.postgres.spec.ts` |
| Somebody uses a stolen refresh token | A replaced token that turns up again later ends the whole session | `security.postgres.spec.ts` |
| A member floods others or fills the disk | Limits per member for posts, comments, messages, groups, testimonials and uploads, and for the storage they use in total | both, `private-files.spec.ts` |
| A member plants a formula in an admin's CSV export | Such text is exported as plain text | `input-limits.spec.ts` |
| Somebody registers another person's address in advance | The first Google or LinkedIn sign-in with a never confirmed address removes the older password, sessions, linked providers and calendar links | `security.postgres.spec.ts` |
| A stranger opens lesson files without a valid link | Files need a signed link; other spellings of their path are refused | `attachment-links.spec.ts` |
| Someone reads the logs | No addresses, subjects, cookies, tokens or query strings in request and e-mail log lines | `log-content.spec.ts` |

Adding a public route without listing it, or an admin route without the role, fails
`apps/api/src/security/route-access.spec.ts`.

The PostgreSQL tests need disposable containers:

```bash
FAMILY_DISPOSABLE_DB=1 DATABASE_URL=… REDIS_URL=… \
  pnpm --dir apps/api exec vitest run --no-file-parallelism src/security/security.postgres.spec.ts src/family/family.postgres.spec.ts
```

## Settings the operator is responsible for

With `NODE_ENV=production` the API refuses to start when a value marked with * is
missing or unsafe.

- `JWT_SECRET`* and `JWT_REFRESH_SECRET`*: two different values, each from `openssl rand -hex 32`.
- `CORS_ORIGINS`*: exactly the instance's own addresses.
- `THROTTLE_DISABLE`*: never set. It is for isolated tests.
- `SQUARE_CAPABILITIES` and `NEXT_PUBLIC_SQUARE_CAPABILITIES`: only what the instance uses.
  Areas that are off are refused by the API as well, and left out of search and topic pages. A site for families usually needs
  neither feed nor messages.
- **Require email verification** in Admin → Settings before public sign-ups are allowed.
- `UPLOAD_QUOTA_MB`: what one member may store in total, 1024 by default. Admins have no limit.
- With S3 storage (`S3_ENDPOINT` and so on): allow public reading for `uploads/*` (pictures)
  **only**, never for the whole bucket. Lesson files are stored under `private/` and reach
  members through the API against a signed link. Files stored before `private/` existed
  keep their public address until they are moved, see below.
- `CORS_ORIGINS` and `NEXT_PUBLIC_APP_URL` also decide where a payment may return to.
- HTTPS only. The reverse proxy ends TLS, redirects HTTP, sends HSTS and is the only
  service reachable from outside. PostgreSQL, Redis, the API and the web server are not.
- The proxy sends `/api` and `/uploads` **directly to the API** and **replaces**
  `X-Forwarded-For` with the caller's address. The API trusts exactly one proxy. With a
  second hop all callers share one address and lock each other out; with a header passed
  through, attackers choose their address.
- One API process. Request limits are counted in its memory.
- Proxy logs: leave out query strings. Links for invitations, password reset and
  verification carry their token there.
- Keep Redis running: without it the limit per account is skipped (the limit per address
  stays) and family unlock is refused.

### Moving older lesson files (S3 storage only)

After a backup, in `apps/api` of the updated and built instance, with the API's environment:

```bash
node dist/uploads/protect-stored-files.js          # only lists what would move
node dist/uploads/protect-stored-files.js --apply  # moves the files and changes their links
```

Pictures stay where they are. A file that is also linked inside a text (a post, a lesson)
is listed and left public, because that link would break: attach it to the lesson instead,
then remove the link. A run that was cut off can be repeated. Copies in a CDN cache
stay reachable until they expire or are cleared.

## Open before a public release

- No reviewed container and proxy configuration ships with Square
  ([DEPLOYMENT-BOUNDARY.md](DEPLOYMENT-BOUNDARY.md)). The settings above are therefore
  requirements, not something this repository enforces.
- `docker-secrets.adversarial.spec.ts` cannot run until that configuration exists.
- No outside penetration test. The tests here are written by the project itself.
