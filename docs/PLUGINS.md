# Plugins

An instance runs on a fixed Core version and adds its own features in two ways:

- **Content packs** (`COMMUNITY_CONTENT_DIR`): content and rules as data.
- **Plugins**: own code for modules with their own pages or logic.

An instance never changes Core code. If a plugin needs something the Core does
not offer, the missing interface belongs in the Core.

## How plugins are installed

Plugins are trusted code chosen by the operator. They are installed at build
time, not loaded at runtime. There is no marketplace and no sandbox.

1. `community.plugins.json` lists the plugin folders. The default location is the
   repository root; `COMMUNITY_PLUGINS_FILE` can point elsewhere.

   ```json
   { "plugins": [{ "path": "../my-instance/plugins/journal-plus" }] }
   ```

2. `pnpm plugins:sync` checks every plugin and copies it into the apps:
   - `web/` → `apps/web/src/plugins/installed/<id>/`
   - `api/` → `apps/api/src/plugins/installed/<id>/`
   - `messages/` → `apps/web/src/plugins/messages.generated.json`

   It also writes the registries `apps/{api,web}/src/plugins/registry.generated.ts`.

3. The apps are built as usual. Plugin code is compiled and type-checked together
   with the Core, so incompatibilities stop the build instead of failing in
   production.

Removing a plugin from the config and syncing again uninstalls it: no navigation
entry, its pages answer 404, and its API routes are not registered.

### A plugin as the start page

An instance whose main experience is a plugin (a learning game, for example) can
make it the start page:

```json
{ "plugins": [{ "path": "../my-instance/plugins/game" }], "home": "game" }
```

`home` must name an active plugin with a web part; the sync writes
`apps/web/src/plugins/home.generated.ts`. Then:

- after signing in or registering, members go back to the page that asked for the
  sign-in (`/login?from=…`), otherwise to `/p/<home>` instead of the dashboard;
- signed-in members opening `/`, `/login` or `/register` land on `/p/<home>`;
  visitors opening `/` see the sign-in instead of the Core's landing page;
- if the start page plugin exports `AuthFrame`, it frames the sign-in and
  registration pages. It renders `children` (the Core's forms and legal links)
  once and can restyle them through the `--theme-*` CSS variables; sign-in
  itself stays the Core's.

Without `home` everything stays as before. If an operator switches the plugin's
path off (capabilities), the dashboard is the start page again.

## Built-in plugins

The Core ships some modules as plugins of its own, in
`apps/web/src/plugins/bundled/<id>/` (with `plugin.json`) and
`apps/api/src/plugins/bundled/<id>/`. They are active by default; the committed
registries are those for this default, so the Core builds without running the
sync. An instance can switch one off, or replace it with its own plugin of the
same id:

```json
{ "disable": ["journal"] }
```

```json
{ "plugins": [{ "path": "../my-instance/plugins/journal" }] }
```

Built-in plugins are part of the Core: they may use Core internals, and their
navigation labels are Core message keys (e.g. `nav.journal`).

| Plugin | Member page | API | Notes |
|---|---|---|---|
| `journal` | `/p/journal` (`/journal` redirects) | `/api/p/journal` | Entries stay in the Core tables; the method comes from the content pack. The admin page for prompts is still at `/admin/journal-prompts`. |

Examples:

- `examples/plugins/hello-world`: page, navigation entry and API route.
- `examples/plugins/simple-journal`: replaces the built-in journal (same id
  `journal`) using only the SDK: one note a day through `ctx.data.journal`, the
  prompt of the day from `ctx.contentPack`.

```bash
pnpm plugins:sync --config examples/plugins/community.plugins.json
pnpm plugins:sync --config examples/plugins/replace-journal.plugins.json
pnpm plugins:sync   # back to the default
```

A replacement journal stores its own content shape in the same entries; when
an instance switches journals, existing entries keep the shape of the previous
one. The admin page `/admin/journal-prompts` belongs to the built-in journal
and does not work with a replacement yet.

## Plugin layout

```
plugin.json          id, name, version, supported Core versions, navigation
messages/de.json     texts, available as plugin.<id>.* (both languages, same keys)
messages/en.json
web/index.tsx        default export: WebPlugin (optional)
api/index.ts         default export: ApiPlugin (optional)
offline/index.html   static page for use without a connection (optional)
```

Tests next to the code (`*.spec.ts`, `*.spec.tsx`) are copied as well and run
with the app's tests.

`plugin.json`:

```json
{
  "id": "hello-world",
  "name": "Hello World",
  "version": "1.0.0",
  "core": "^1.0.0",
  "nav": [{ "path": "", "labelKey": "nav", "icon": "Sparkles", "group": "more", "order": 0 }]
}
```

- `id`: 2–40 lower case letters, digits or dashes; also the URL segment.
- `core`: `*`, `1.2.3`, `>=1.2.3`, `~1.2.3` or `^1.2.3`, checked against the Core's
  `package.json` version.
- `nav`: `group` is one of `main`, `together`, `learning`, `live`, `more`; `icon` is
  one of the icons listed in `NavIcon`; `order` is the position in the group
  (default: after the Core's entries).

- `childProfiles` (optional): `true` makes the plugin usable by
  [managed child profiles](MANAGED-CHILD-PROFILES.md). Without it a child gets 403
  from its routes and sees no navigation entry.
- `apps` (optional): `true` lets a [native app](#native-app) of this plugin connect.
- `wasm` (optional): `true` lets this instance's pages compile WebAssembly
  (`'wasm-unsafe-eval'` in the content security policy), which game engines need.
  Inline scripts and `eval` stay blocked.

## Offline page

A plugin that can work without the server, such as a game, may ship a static page
in `offline/`. After a member opened the plugin once, the service worker keeps
exactly these files. Without a connection, or without an answer for 10 seconds,
`/p/<id>` opens the stored page; for the start page plugin `/` and `/login` do
too. With a connection nothing changes. Other pages show the Core's offline page.

- The sync copies the folder to `apps/web/public/plugin-offline/<id>/` and writes
  `manifest.json` with a version that follows the content. A new version replaces
  the stored one only when it is complete.
- The files are public and anonymous: no secrets, no personal data.
- Use absolute addresses (`/plugin-offline/<id>/…`). The page appears under the
  address the member opened.
- The content security policy allows scripts only from files, not inline.
- `/offline-session.js` is the only Core module such a page may import. It is a
  plain JavaScript module, also available to the plugin's online page:
  - `currentUser()` returns `{ id, name, managed }` or `null`. It is what this
    browser last showed, not proof of identity.
  - `signOut()` signs an adult out on this device. The Core ends the session on
    the server before its next request, sign-in included. It returns `false` and
    changes nothing for a child profile. Load `/login` as a full page afterwards.
- The worker runs in production builds. A development server registers it only
  with `NEXT_PUBLIC_OFFLINE_WORKER=1`.

## Native app

A plugin may have a native app, for example a game for Android, that works on the
same data as its web page. With `"apps": true`:

1. The plugin's page calls `connectApp()` and shows the `address` and the `code`.
   A code has eight characters, works once and for ten minutes. A child profile
   gets one only for plugins with `childProfiles`.
2. The app sends the code and keeps the answer in its private storage:

   ```
   POST <address>/api/app-connections   {"code": "ABCD2345"}
   201 {"key": "sqa_…", "pluginId": "game", "memberId": "…", "name": "…"}
   404 unknown, used or expired          429 too many attempts
   ```

3. The app calls the plugin's routes with `Authorization: Bearer <key>`. They run as
   the member who asked for the code. Every other route answers 403, and the key never
   carries the admin role. All routes of the plugin are open to the app, so keep out
   what the app must not do.

401 means that the app is not connected (any more). The adult removes an app under
**Settings** or **Family**, for child profiles as well. The app can end its own access
with `DELETE <address>/api/app-connections/current`. Access also ends with the profile
or account, while a profile is paused, after a password reset, and after 90 days without
use. Square stores only a hash of the key. A member can connect ten apps.

## Contract: `@community/plugin-sdk`

`packages/plugin-sdk` holds types only, and plugins import from it with
`import type`. Whatever a plugin needs at runtime, the Core hands to it. Only
what the SDK declares is part of the contract; plugins must not import Core
internals such as `@/lib/…`.

**Web** (`WebPlugin`): `Page` is rendered for every path below `/p/<id>` in the
member area, and in the installed app (PWA). It receives the path segments and
an API client limited to `/api/p/<id>/…`. Texts come from `useTranslations('plugin.<id>')`.

**API** (`ApiPlugin`): `register(ctx)` returns controllers and providers, which
the Core mounts under `/api/p/<id>`. The global guards apply as for Core routes:
members must be signed in, `ctx.Roles('ADMIN')` restricts a route,
`ctx.CurrentUser()` gives the signed-in member. Plugins import NestJS decorators
from `@nestjs/common` themselves. The API runs on NestJS 11 and Express 5: a wildcard
needs a name (`*path`, which arrives as a list of segments), and `?a[b]=c` in an
address is no longer read as a nested object.

**Data and content pack** (usable in request handlers, not during `register`):

- `ctx.data.journal`: members' journal entries, one per member and day, in the
  Core's `JournalEntry` table, so account deletion and data export cover them.
  `list`, `get`, `save`, `remove`, `dates`; days are `YYYY-MM-DD`. Only the
  active journal plugin should write here.
- `ctx.data.tasks`: members' answers and small saved states as records that are
  never changed. `record`, `list`, `listByPrefix`, hints. `remove` deletes a
  member's superseded records (old versions of a saved game) by task family and
  idempotency key; answers are the learning record and stay.
- `ctx.data.clubs`: child-safe clubs, scoped to the plugin. Joined only with a
  code and the creator's approval, nicknames and animals instead of names, no
  messages, at most 8 members, and immutable shared records for contributions
  and votes. See [PLUGIN-CLUBS.md](PLUGIN-CLUBS.md).
- `ctx.contentPack`: `source()` (`pack` or `legacy`), `journalMethod()` and
  `journalTexts(locale)` from the instance's content pack, checked once and
  pinned for the lifetime of the process.

The built-in journal uses the same services, so the Core's own journal and a
replacement see the same data.

**Runtime-neutral helpers**: besides the types, the SDK ships small pure
modules that any plugin may use. They know nothing about a plugin's subject.

- `@community/plugin-sdk/tasks`: validation and grading of numeric and choice
  tasks; answer keys stay on the server.
- `@community/plugin-sdk/adaptive`: adaptive practice. `replayLadder` replays
  judged trials over a plugin's ordered levels (move up after stable
  independent success, step back one level after repeated failure),
  `reviewQueue` brings failed items back with growing spacing,
  `planNextTrial` mixes practice, review and an easier "confidence" trial after
  a failure streak, and `personalPace`/`isBrisk` compare a learner only with
  their own typical response time (never show it as a countdown).

The Core does not hand these modules to plugins at runtime yet, so a plugin
that needs one copies the file unchanged (with its `.d.ts`) and checks it
against the SDK version it targets. `pnpm test:sdk` runs their tests.

## Not part of the first step

Dashboard tiles, admin pages, a generic data store for plugins (`PluginRecord`),
assessment data and further extension points follow when a real plugin needs
them.
