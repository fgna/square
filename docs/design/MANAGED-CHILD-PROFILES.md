# Design: managed child profiles and safe switching (Square #113)

Status: **implemented** (PRs #159 and #170). The owner accepted the recommendation
for every decision on 2026-12-05 (see [Decisions](#decisions)). How to enable and
use the feature is in [MANAGED-CHILD-PROFILES.md](../MANAGED-CHILD-PROFILES.md).

Related work:
- #88 password recovery (`passwordChangedAt`).
- #152 verified public registration.
- #70 and #71 contact and messaging policy.
- #102 / PR #103 authenticated browser acceptance.

## Goal

A parent signs in once and creates profiles for their children. Each child can
then use the instance on a shared device as themselves, without the parent's
password and without seeing anything an adult account can do. Returning to the
parent account needs the parent.

Square owns identity, authorization and the profile switcher. Subject-specific
content (for example Turbo Mathe) stays in plugins and their own repositories.

## Current model (checked against `main`)

- `User` is one independent account. It has a unique `email`, an optional
  `passwordHash` and `role`, and `isActive` for deactivation.
- `RefreshToken` belongs to exactly one user. Access tokens are JWTs
  (`sub`, `email`, `role`, `iat`) checked by `JwtStrategy` against the user row
  on every request. Since #88 that check also includes `passwordChangedAt`.
- Member-scoped data (journal, task attempts, gamification wallet and inventory,
  clubs, and so on) is keyed by `userId` and cascades on user deletion. Plugins
  see the caller through `ctx.CurrentUser()` and use `ctx.data.*` stores with
  that id.
- No guardian relation and no acting context exist.

## Proposed model

### 1. A child profile is its own `User` row

A managed profile is a `User` with `accountType = MANAGED_PROFILE` and
`guardianId` pointing to the adult. It has no password, no OAuth links and no
login. The adult's `accountType` stays `MEMBER`.

This makes the **effective identity of a child the child's own user id**. As a
result:

- All existing member-scoped storage works unchanged. Every row a child writes
  is keyed by the child's id, never by the adult's or a sibling's.
- Account deletion and export already cover every table that references
  `User`.
- Plugins need no new storage concept.

The alternative, a separate `Profile` table with a `profileId` column added to
every member-scoped table, would touch every store and every plugin. It is not
recommended.

Schema additions (one additive migration):

```prisma
enum AccountType { MEMBER MANAGED_PROFILE }

model User {
  // ...
  accountType AccountType @default(MEMBER)
  guardianId  String?
  guardian    User?  @relation("Guardian", fields: [guardianId], references: [id], onDelete: Cascade)
  profiles    User[] @relation("Guardian")
  @@index([guardianId])
}

model ProfileDevice {           // one per shared device in "family mode"
  id          String   @id @default(cuid())
  guardianId  String
  activeId    String?  // currently selected child profile, null = picker
  version     Int      @default(0)
  createdAt   DateTime @default(now())
  lastSeenAt  DateTime @default(now())
  revokedAt   DateTime?
}
```

`guardianId` is set only by the server when the adult creates a profile.
Existing independent accounts are never attached or migrated (out of scope by
the issue).

**Email.** A profile must not need an email address (D1). `User.email` becomes
nullable and stays unique for non-null values, so a profile has no email
address and can never be mailed.

### 2. Acting context is minted by the server, never chosen by the client

The client never sends "act as profile X" on ordinary requests. The profile is
encoded in the access token the server issued for this device, and every
request is checked against the database.

- **Child access token**: a JWT with these claims:
  - `sub` = child id;
  - `act` = guardian id;
  - `dev` = `ProfileDevice.id`;
  - `cv` = device `version`;
  - `ctx = "child"`.
- **Family device refresh token**: replaces the adult's refresh cookie on the
  device when family mode starts. It is bound to `(guardian, device)` and can
  only:
  - list the guardian's profiles (name and avatar);
  - mint a child access token for a profile the server finds under that
    guardian;
  - start the parent unlock.

  It never yields an adult access token.

`JwtStrategy` (and the refresh strategy) gain these checks for `ctx = "child"`:

1. The child exists, `isActive`, `accountType = MANAGED_PROFILE`, and its
   `guardianId` equals `act`.
2. The guardian exists, is active, and `act`'s `passwordChangedAt` is before
   `iat`, so a parent password reset (#88) ends all child sessions.
3. `ProfileDevice[dev]` is not revoked, belongs to `act`, has `activeId = sub`
   and `version = cv`.

Check 3 handles switching. Selecting another profile increments `version` and
sets `activeId` in one update. Any request still in flight with the previous
child's token then fails with 401 instead of writing under the wrong child.

That 401 must not be retried transparently under another identity. The web
client's refresh interceptor replays a request only if the refreshed token
belongs to the same profile as the tab that sent it. If the device now serves
a different profile, the request and any queued requests are rejected, the
in-memory session is cleared, and the tab returns to the profile picker. The
multi-tab delayed-write test goes through the real interceptor (#173).

### 3. Child context is default-deny

A new global `ProfileContextGuard` runs after authentication. In child context
it allows only:

- routes explicitly marked `@AllowInChildContext()`. This is the starting set:
  the session and profile switcher endpoints, `GET /users/me` (reduced), and the
  neutral activity used for acceptance;
- plugin routes of plugins whose manifest declares `"childProfiles": true`.

Everything else returns 403, regardless of role: admin, settings, account and
security, export and deletion, billing, messages, feed, member directory and
search, follow, events, invitations, and any route added later. A child is
always `role = MEMBER` and is ignored by `RolesGuard` for any elevated role.

### 4. Not discoverable

Profiles must never appear to other members. The guard covers what a child can
call. In addition, every query that lists or searches members filters
`accountType = MEMBER`, so other people cannot find a profile:

- directory, search, mentions;
- leaderboards, event attendees;
- digests, announcements, reminders.

The implementation PR includes an audit list of these queries with a test for
each. Profiles have no email address (D1), so mail jobs skip them
structurally. The contact and messaging rules stay those of #70 and #71. Nothing
here adds messaging.

### 5. Switching and the parent lock on a shared device

| Step | Endpoint | Who | Effect |
| --- | --- | --- | --- |
| Create profile | `POST /api/family/profiles` | adult, re-entered password | Creates a child `User`. Display name (1–30 chars) and an avatar chosen from built-in images. Nothing else is collected. |
| Start family mode | `POST /api/family/devices` | adult, re-entered password | Creates a `ProfileDevice`, revokes this device's adult refresh token and sets the family refresh cookie. In the same transaction it sets `User.accessTokensNotBefore = now()`, and `JwtStrategy` refuses adult access tokens issued before it, so another tab that still holds an adult access token cannot bypass the parent unlock. The guardian's other devices get a new access token from their own refresh cookie; the family device cannot, as its refresh token is revoked. |
| Pick profile | `POST /api/family/devices/current/select` `{ profileId }` | family device | The server checks `profileId` belongs to the guardian, increments `version` and returns a child access token. |
| Back to picker | `POST /api/family/devices/current/picker` | child or family device | Increments `version`, sets `activeId = null`. |
| Parent unlock | `POST /api/family/devices/current/unlock` | family device + adult account password (D2) | Rate limited per device and per guardian (5 per 15 min, then a 15-minute lock). Revokes the device and returns a normal adult session. |
| Remove a device | `DELETE /api/family/devices/:id` | adult | Revokes that device everywhere it is open. |
| Deactivate / delete profile | `PATCH` / `DELETE /api/family/profiles/:id` | adult, re-entered password | Deactivation rejects further requests at once. Deletion removes the child user, and its data cascades. |

The web client:
- shows who is active in the header at all times;
- on every switch, drops the access token, clears the React Query cache and
  profile-scoped storage, then reloads the profile's start page.

Plugins that keep browser storage must key it by `CurrentUser().id`. The SDK
documents this.

Lifetimes and limits (D3): child access tokens last 15 minutes, as today. A
family device stays valid for 30 days of inactivity, sliding, and can be revoked
by the adult from any device. An adult can have at most 6 profiles.

A child picks any sibling from the picker without the parent (D5).

### 6. Data, export and deletion

- **Export.** The adult's GDPR export includes one section per managed profile,
  built with the same per-user export code. A child cannot export anything.
- **Deletion.** Deleting a profile deletes the child `User`, and existing
  cascades remove its member-scoped data. Deleting the adult account deletes
  their profiles and family devices. `GdprService.deleteAccount()` anonymizes
  the adult row instead of deleting it, so `onDelete: Cascade` on `guardianId`
  never fires there: the deletion flow deletes the guardian's profiles and
  devices explicitly, in the same transaction, and a test covers that flow.
  The cascade only covers a hard delete of the row. The UI says so beforehand.
- No conversion of a profile into an independent account in the first slice.

### 7. Plugin contract

- `ctx.CurrentUser()` returns the effective identity (the child in child
  context) plus `profile: { managed: boolean }`. The guardian id is not
  exposed.
- `ctx.data.*` stores work unchanged with that id.
- The manifest flag `"childProfiles": true` makes a plugin usable in child
  context. Without it, its routes and navigation entries are hidden and
  rejected.
- Square ships no subject-specific code. Turbo Mathe declares the flag and keeps
  its own consumer tests.

## Enabling

The feature is off unless the instance enables it (D4) with the capability
`managed-profiles`. That capability is not part of "unset = all capabilities",
so it needs an explicit opt-in. With it off:

- no family endpoints exist (404);
- the new columns stay at their defaults;
- every current flow is byte-for-byte unchanged.

## Test plan (first implementation slice)

API, with focused Vitest specs and Postgres specs:
- one adult creates two profiles without email;
- a neutral sample activity (a journal entry) stays separate for adult, child A
  and child B across switching, refresh and logout/login.

Forged access is rejected:
- child A's token with B's id in body or path;
- tokens with a modified `sub` or `act`;
- a profile of another family;
- a stale `cv` after a switch (the delayed-write test);
- a revoked device;
- a deactivated profile;
- a guardian password reset.

Child context gets 403 on:
- admin, settings and security;
- export and deletion;
- messages and the directory;
- a non-opted-in plugin.

Unlock is rate limited and wrong passwords are counted.

Unchanged-behaviour tests cover feature-off instances and existing member
accounts.

Browser acceptance uses the #102 / PR #103 mechanism with a synthetic family
and the neutral activity: create → pick → use → switch sibling → refresh →
unlock.

## Out of scope (first slice)

Multiple guardians, school rosters, subscriptions, learning reports, converting
profiles to accounts, migrating existing child accounts, messaging, deployment
and production data migration.

## Decisions

Accepted by the owner on 2026-12-05.

| # | Question | Decision |
| --- | --- | --- |
| D1 | How does a profile exist without an email? | `User.email` becomes nullable, unique when set. No placeholder addresses. |
| D2 | Parent unlock: account password or a separate parent PIN? | The adult's account password. No PIN in the first slice. |
| D3 | Lifetimes and limits | 30-day sliding family device, 15-minute access tokens, at most 6 profiles per adult. |
| D4 | How is the feature enabled? | Capability `managed-profiles`, excluded from "unset = all capabilities", so explicit opt-in. |
| D5 | Can a child switch to a sibling without the parent? | Yes, through the picker. A per-profile PIN may follow later. |
