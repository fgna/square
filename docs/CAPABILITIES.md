# Instance capabilities

Square can run with a subset of optional product capabilities. The base identity,
registration, authentication, profile, user administration, and settings APIs
remain available.

Set **both** variables to the same comma-separated allowlist:

```dotenv
# API runtime
SQUARE_CAPABILITIES=courses,assessments
# Web build/runtime (rebuild the Next.js app after changing this)
NEXT_PUBLIC_SQUARE_CAPABILITIES=courses,assessments
```

Supported names: `feed`, `messages`, `events`, `courses`, `journal`,
`assessments`, `testimonials`, `recordings`, `gamification`,
`learning-groups`, and `clubs`. The opt-in name `managed-profiles` is described below. An empty value disables everything. Unset values enable these eleven,
preserving existing full-featured deployments. Unknown names fail startup/build.
Each capability can be selected independently; there are currently no required
dependencies between these eleven capabilities.

The API's global capability guard rejects matching disabled endpoints with 404,
independent of authorization or whether the caller knows the URL. Next middleware
redirects disabled page requests to the dashboard, and the primary navigation,
admin navigation, command palette, and user menu omit disabled destinations.
The `journal` capability includes the bundled journal plugin.

**Deployment safety:** Keep both environment values identical; a difference
between API and web configuration can cause a misleading UI. Run
`node --experimental-strip-types scripts/check-capabilities.mjs` with both
values set before starting or building an instance. Neither toggle
removes stored data. Turning a capability back on exposes its existing data
according to normal authorization. Disabled feed, events, journal and recording background jobs are skipped;
digest content omits disabled feed, event and course sections; notifications and
admin dashboard/analytics omit disabled features. Member reports
remain available independently of feature-specific reports.
A deployment accepting only identity/user administration should validate its
actual browser and API flows before production rollout.

`gamification` controls `/api/gamification/*`; disabled endpoints return 404.
API and Web allowlists must match.

`learning-groups` controls `/api/learning-groups/*` and the learning-group
pages, including `/p/turbo-mathe/groups/*`. It can be enabled independently of
`courses`; Turbo Mathe task routes remain available according to their own
configuration when learning groups are disabled.

`clubs` controls the child-safe plugin clubs (`ctx.data.clubs`, see
[PLUGIN-CLUBS.md](PLUGIN-CLUBS.md)). It has no Core routes of its own: with it
off, every club call from a plugin fails with 404, and clubs stay stored. It is
independent of `learning-groups`.

`managed-profiles` (parents create child profiles, see
[MANAGED-CHILD-PROFILES.md](MANAGED-CHILD-PROFILES.md)) is opt-in: unset values do
**not** enable it. An instance must list it explicitly, together with every other
capability it uses, in both variables. It controls `/api/family/*`,
`/api/auth/family-device` and the family pages.

`recordings` controls recording-specific routes under `/api/events/recordings/*` and
`/api/events/:id/recordings` independently of the `events` switch. Operators can
retain event scheduling with recordings disabled. `testimonials` controls both the
public and admin pages and all `/api/testimonials/*` routes.

For a **new minimal instance**, explicitly configure both environment variables
with the desired allowlist (for example `courses,assessments`). This disables
journal, testimonials, recordings, learning groups, clubs, and every other capability
not named in the allowlist. Do not apply that allowlist to existing full-featured
deployments unless they intentionally opt in to that change.

## Direct-message permissions (#70)

For instances with the `messages` capability, configure the API environment:

- `SQUARE_DIRECT_MESSAGE_POLICY=open`: legacy adult member-to-member messaging.
- `SQUARE_DIRECT_MESSAGE_POLICY=disabled`: direct-message conversations, reads, and sends are unavailable.
- `SQUARE_DIRECT_MESSAGE_POLICY=approved-contacts`: only administrator-approved bilateral member pairs may create or send direct messages.

When unset, the default is `open` unless `managed-profiles` is enabled, in which
case it is `disabled`. Unknown values fail startup. Disabling the `messages`
capability overrides all modes. Managed profiles and inactive accounts cannot
start or send direct messages, even after an approval. No existing conversation,
follow, group membership, or client-supplied identity acts as contact approval.

A current administrator sets (or revokes) a pair's permission using:
`PUT /api/messages/contacts/{firstUserId}/{secondUserId}`, with JSON
`{"approved": true, "blocked": false}`. Use `approved: false` to revoke
approval; use `blocked: true` to prevent contact in **any** mode, even when
approved. The pair is unordered. The operation records an audit event. It
requires existing member IDs and does not provide a searchable directory.
Only an administrator can edit these flags; a normal member cannot grant
contact or remove a block. An existing thread is rechecked on every send.
Previously received messages are retained and may be read by participants
unless messaging is completely disabled.

The message composer uses `GET /api/messages/contacts` rather than the
general member directory; restricted mode reveals only eligible contacts,
with ID, name and avatar. This does not disable unrelated instance features
such as the general adult member directory. For a child-facing installation
such as Turbo Mathe, leave messaging disabled until the rest of the instance
privacy policy and the administrator workflow are verified, or explicitly
set `approved-contacts` for eligible adult/member accounts only. The policy
is generic and does not infer a user's age or grant managed-profile access.
