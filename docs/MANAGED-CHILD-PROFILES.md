# Managed child profiles

A parent creates profiles for their children and hands them a shared device. Each
child then uses the instance as themselves, without an email address or password.
Only the parent's account password opens the parent account again. The reasoning
is in the [design](design/MANAGED-CHILD-PROFILES.md).

## Enable it

The feature is off by default. List `managed-profiles` in both variables, next to
the other capabilities the instance uses, and rebuild the web app:

```dotenv
SQUARE_CAPABILITIES=journal,managed-profiles
NEXT_PUBLIC_SQUARE_CAPABILITIES=journal,managed-profiles
```

Redis must be reachable. Without it the parent unlock is refused (503) rather than
left unprotected.

## Use it

1. The parent opens **Family** and creates a profile: a display name and one of the
   built-in animals. Nothing else is stored about the child.
2. The parent starts family mode on the shared device with the account password. The
   parent's session ends there, in every tab.
3. Children pick their profile. They can switch to a sibling without the parent.
4. **Parents** on the picker, with the account password, ends family mode.

Under **Family** the parent can rename, deactivate or delete a profile and sign out
a family device from anywhere. Deactivation, sign-out and a password reset take
effect with the next request.

## Limits

| | |
|---|---|
| Profiles per parent | 6 |
| Family device without use | signed out after 30 days |
| Wrong unlock passwords | 5 in 15 minutes, then locked for 15 minutes |
| Guardians per profile | 1 |

A profile cannot become an independent account, and existing accounts cannot become
profiles. Browser storage on a shared device is not protected against a person who
uses the browser's developer tools; keep personal data on the server.

## What a child can reach

Every route is refused with 403 unless it is marked for child profiles. That leaves
the profile picker, the child's own name and picture, and the plugins that opted in.
If such a plugin has a [native app](PLUGINS.md#native-app), the child can connect it.
The app reaches this child's data in this plugin only. The parent sees it under
**Family** and can remove it there.
Routes that need no sign-in at all, such as the community's name and logo, stay
public. Profiles never appear in the member directory, search or mail.

## Data, export and deletion

- A child's records belong to the child's own user id. Nothing is shared with the
  parent or siblings.
- The parent's export (**Settings → Privacy**) has one section per child, with the
  journal, learning progress, plugin saves, virtual coins and everything else
  listed in [PRIVACY.md](PRIVACY.md). A child cannot export.
- Deleting a profile deletes everything the child stored. Deleting the parent's
  account also deletes all profiles, their data and the family devices. Neither can
  be undone. Copies in the operator's backups remain until those expire.

## For plugins

- Opt in with `"childProfiles": true` in `plugin.json`.
- Always take the person from `ctx.CurrentUser()`, never from the request. In a
  child's session it is the child. `profile.managed` tells whether it is a child;
  the parent's id is not available.
- `ctx.data.*` works unchanged with that id.
- Key browser storage by the current user's id, because siblings share the browser.
- A request that was still running when the device switched to another child is
  refused with 401. The web client never repeats it for the next child.

## Tests

`apps/api/src/family/family.postgres.spec.ts` runs the complete API with synthetic
families: separate data, forged ids and tokens, every route in a child's session,
delayed writes, revocation, export and deletion. It needs a **disposable** database
with the migrations applied, and Redis:

```bash
FAMILY_DISPOSABLE_DB=1 DATABASE_URL=… REDIS_URL=… \
  pnpm --dir apps/api exec vitest run src/family/family.postgres.spec.ts
```

The browser scenario is `apps/web/e2e/managed-profiles.auth.spec.ts`, see
[AUTHENTICATED-PLAYWRIGHT.md](AUTHENTICATED-PLAYWRIGHT.md).
