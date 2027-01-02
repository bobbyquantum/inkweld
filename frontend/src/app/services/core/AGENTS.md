# Core services: agent notes

Notes for `StorageContextService`, `AppModePolicyService`,
`BackgroundService`, the update notices (`UpdateService`, `WhatsNewService`,
`LoadFailureService`), public project browsing (`PublicProjectContextService`)
and the command palette (`CommandRegistryService`). The rules in the root and
`frontend/AGENTS.md` still apply.

## Local document storage is profile-scoped

Prose documents and worldbuilding docs are kept in IndexedDB
(`DocumentStorageService`) under `storageContext.prefixDocumentId(docId)` — e.g. `local:alice:novel:<id>`,
`srv:<configId>:alice:novel:<id>` or `local:worldbuilding:alice:novel:<id>` —
just like the elements doc. **Only the local database name carries the prefix;
the WebSocket document id stays the bare `username:slug:elementId`** (for
worldbuilding too — the `worldbuilding:` marker is local-only). Every path
that opens a document database must use the prefixed name: the editor and
`WorldbuildingService` connections, headless reads (`getLocalStateDigest`,
`getDocumentContent`, `getYDoc`), headless sync (`syncDocumentToServer` /
`syncWorldbuildingToServer`, which are called with bare ids),
`LiveDocumentRegistryService.hasLocalContent`,
`ProjectStateService.isDocumentUnavailable`, import, Cloud Sync's
`YDocAccessService` (which takes bare ids and prefixes them), the project
reset/purge paths, the move to a server and the moves of `ProjectCopiesService`.
Because of this, `StorageContextService.clearContextData()` (profile disconnect,
account deletion) removes a profile's documents and worldbuilding data without
touching another profile's copy of the same `username:slug`, and
`moveProjectInContext()` moves both.

## The browser's storage can fail for a moment

A browser may refuse to store something (full disk), close all databases of a
page (iOS, while the app is in the background) or fail to open one. The two
services that keep things in IndexedDB expect that, so go through them:

- **Records** (`StorageService`): ask `initializeDatabase()` for the connection
  before each use and never keep it in a field. The service keeps it, and opens
  the database again after the browser has closed it. What it writes is stored
  when the call resolves. In a transaction of your own, wait for `commit()`
  (`utils/indexed-db.ts`): a request can succeed and be undone after that,
  because there is no room. Without it the browser also stores nothing when the
  window is closed before the page has seen the answer, so call
  `transaction.commit()` after the last request where that one follows from an
  answer, and wait for `whenComplete()`.
- **Yjs documents** (`DocumentStorageService`): `open()` stores a document for
  as long as it is open and tries again after a refusal. Use `use()` to read or
  change one that isn't open, then `flush()` to know that a change is stored,
  and `isStored()` to ask for one without making a database. Code that deletes
  or renames document databases emits `StorageContextService.databaseRemoval$`
  first, or an open document writes its text back.

The person has to know when that happens:

- `DocumentStorageService.isNotSaving()` is true while something isn't stored.
  The bar at the top of the page (`NotSavedBarComponent`) shows it, and every
  text that says "saved" has to ask for it first.
- A document whose copy can't be read fails with `UnreadableDocumentError`.
  Show `UnreadableNoticeComponent` then: an empty page would look like lost
  writing.
- Store a picture that somebody adds with `InsertImageService.store()`, and add
  it only if that resolves with `true`. It has told the person if not.
- What is pasted or dropped into a text goes through `PasteService` and the
  plugin in `components/image-paste/`. A copied image carries the key of its
  project (`data-project`), because another project needs the file as well.
  Any web page can write that on the clipboard, so a file is only taken from
  another project if `copied-images.ts` knows that it was copied there.
- In a browser that blocks its storage altogether the word `localStorage`
  throws. Then the app doesn't start at all (`start-app.ts` shows a notice), so
  only code that runs before or inside that notice has to expect it.

## Public project browsing

`PublicProjectContextService` is an ephemeral context for
`/public/:username/:slug`. It must never switch or create a stored profile.
Public elements, prose/conversations, and worldbuilding use transient Yjs
documents, no IndexedDB or BroadcastChannel, and the `public-view` token rather
than the visitor's JWT. Media and publications read directly from the link's
server. That server is the page's own origin (Docker, self-hosted, ingress) or
the build's `apiUrl`. When the app is served from a different address than
the project's server, the page can't tell, so the link names it as `?server=`
(`utils/public-project-link.ts`). `PublicProjectContextService` remembers it
per project once a navigation to the link succeeds, for in-app navigation
(which drops the query) and, in sessionStorage, for reloads. A page opened
afresh without `?server=` uses the default server again. Public navigation
stays under `/public`; leaving uses a full reload to restore the saved
profile. Never replay pending profile writes or run automatic content
migrations in this context. The public route's children are
`publicProjectTabRoutes` (`pages/project/project-tab.routes.ts`): the same
pages without Project Settings, publishing or the Trash, whose paths go to the
project's home (`MEMBER_ONLY_PATHS`). Public media
listings can come without types (R2 leaves them out), so `LocalStorageService`
takes them from the file name (`mediaTypeFromFilename`).

## Server profile ids

A server profile's id names its storage prefix (`srv:<id>:`) and its token
key, so it is fixed for good and a profile never moves to another server.

- **Profiles are matched to a server by address**, never by id:
  `serverAddress()` (`utils/server-address.ts`) is the lowercase scheme and
  host, the port unless it is the default, and the path without trailing
  slashes. `https://host/a` and `https://host/b` are two servers.
- **Ids** come from `StorageContextService.resolveServerConfigId`, which
  takes the first unused id from a fixed list of candidates per server:
  `hashServerUrl()` (djb2 of scheme, host and port, no path), then a hash of
  the full address, then of the address with a counter. Existing profiles
  were created with the first, so a server whose ids never collided keeps
  exactly the ids it always had (upgrade path: the ids name IndexedDB
  databases). A server whose preferred id another server's profile already
  uses gets a later candidate and keeps it: adding the same server again
  finds its profiles by address. A further author's profile takes the first
  unused `<candidate>-<hash(username)>` in the same order, so it is
  `<hashServerUrl()>-<hash(username)>` unless that is taken, and it need not
  start with the id of the server's first profile.
- `addServerConfig` only ever updates a profile of the same server;
  `hasServerConfig` compares addresses. Don't look a server's profile up by
  `hashServerUrl()`, and don't work out a server from a profile id.
- An id freed by removing a profile can go to another server later. A tab
  that still shows the removed profile keeps using the id, so stored tokens
  record the server they belong to (`services/auth/AGENTS.md`).
- **A server whose address changes is a new server.** A Home Assistant app
  reinstalled under a new ingress path, or a hosted build whose `apiUrl`
  moves to another path, gets new profiles and signs in again. The old
  profiles keep their ids, local data and sessions; under ingress, where the
  profile switcher is hidden, they are no longer shown.

## A copy follows its project

A device finds everything it stores of a project by the address,
`username/slug`. An address can change hands, on any device: the project is
renamed, or it is deleted and another one is made under the same name. So a copy
also knows the id of its project, and **only `ProjectCopiesService`
(`services/local/`) moves copies**, after a rename in this window as well.
`planMoves()` (`copy-plan.ts`) decides where each one belongs.

- Give the server's id to `ProjectActivationService.activate(key, id)`. A copy
  whose project isn't known stays where it is, whatever the server lists.
- Whoever gets a list of projects from the server hands it to `follow()`. Whoever
  is refused, or doesn't find a project, asks with `check()` or `locate()`.
- **Before something is sent by the address alone** (a title, a cover, a file),
  `check()` must have said that the copy's project is still there. A sync socket
  names the project itself (`services/sync/AGENTS.md`).
- **Whoever holds a project while something is open** (a question, a lifted
  cover, a menu) looks it up again by its id before acting on it. A page that
  shows a project listens to `moves$` and goes along. Whoever opens a project
  hands its id to that page (`ProjectPageState` in `utils/tab-route.ts`), so
  that it finds a copy that moves at the same moment.
- `StorageContextService.moveProjectInContext()` moves what is stored under the
  address: the Yjs databases, media, snapshots, saved tabs, caches, the entry in
  the project list. `ProjectCopiesService` moves what services have noted about
  it. **A new store with addresses in its keys belongs in one of the two**, and
  in `LocalProjectDataService`, which clears a project.
- The record at the new address comes first (`isArriving` until everything is
  there) and the one at the old address goes last, so a move that was cut short
  is finished at the next start. What is open is stored at the new address from
  the first moment (`announceMove()`).
- `cloneDatabase` never overwrites an existing target: the `updates` records of
  a document are appended under fresh keys, other records only fill free keys.
- A copy whose project was deleted goes too, if the server is known to have had
  all of it. Otherwise it is set aside at `username/~<id>`, which no project can
  have as its address. Nothing shows or sends such a copy, so leave it out of
  whatever goes through all projects on a device (`isAside()`). The bookshelf
  asks the writer what to do with it (`LeftCopiesService`).

With Cloud Sync no server knows the ids: see "Another project at the same
address" in `docs/site/docs/developer/cloud-sync.md`. The server side of a rename
is described in `backend/AGENTS.md`.

## Upgrading a profile ("Connect to sync")

- The welcome screen is in upgrade mode only when the visit names the source
  (`?upgradeFrom=`) or comes back from a cloud provider (`?cloud=`); any
  other visit drops a leftover sessionStorage marker. In upgrade mode it
  offers only `AppModePolicyService.upgradeTargets()`, never a Browser
  profile.
- An upgrade to Cloud Sync adds the new profile last
  (`ProfileManagerService.upgradeInto`): copy to the storage of a profile that
  doesn't exist yet, read it back, then add the profile, switch and record the
  move without an `await` in between. Whatever fails before that, or a closed
  tab, leaves the app in the untouched source. Never remove the source.
- `cloneContextData` copies what belongs to the projects on the list, and of
  the databases they share only `SHARED_CONTENT_DATABASES`. **Add a new
  database there if it holds the writer's work, and never one with
  bookkeeping** (deletion records, sync marks, queues, caches): a copied
  deletion record deletes the project from the cloud and from other devices.
- Only `discardUnfinishedCopy` may clear a target, and only while the key
  `inkweld-unfinished-copy` is under its prefix and no profile has its id.
  Records without that key may be somebody's only copy: refuse
  (`ProfileNotEmptyError`).
- The page reloads into the new profile, so a snackbar at the end of an
  upgrade is never read. `MovedProjectsBannerComponent` on the home page says
  what was moved and which of the two profiles is the current one.
- A move to a server always goes through the profile manager's guided flow
  (`openProfileManagerDialog({ view: 'add-server', sourceProfileId })` from
  the welcome screen, with the `?upgradeFrom` profile). Never add a bare
  server profile for an upgrade: the projects would stay behind.
- The move reads its source by profile id, never through the active profile
  (the sign-in has switched to the server by then) and never as `local`
  (any Browser or Cloud Sync profile can be the source). A named source
  that is gone stops the move; it never falls back to the active profile.
  A Cloud Sync project moves only once its last sync pass on this device has
  finished (`syncCompletePath` marker; activation alone is recorded before
  the download runs), else it fails instead of copying empty or partial
  databases. The copy queues the project's creation and its cover and
  activates it in the server profile. `ProjectUploadService` then sends it
  (`services/sync/AGENTS.md`), and **only a project that the server has
  completely is marked migrated** and leaves the source's list. Until then it
  is in both profiles, and the server profile goes on sending it. Cancelling
  returns to the profile that was active, which may not be the source; once
  something was copied, closing goes on in the server profile instead.
- Two projects at one address are mixed into one. `slugProblem()` refuses an
  address that the account, a project waiting in the server profile, or
  another project of the same move has, and the list is read again when the
  move starts.
- A switch without a reload can leave this tab's connections to the old
  profile's databases open. Services drop theirs on their next use, and
  removing a profile (`ProfileManagerService.releaseConnections`) closes the
  rest first, so its databases can be deleted. Details:
  `docs/site/docs/developer/cloud-sync.md`.

## APP_MODE (which profiles may be added)

`APP_MODE` (`ONLINE` | `LOCAL` | `BOTH`, backend env, sent as `appMode` in
`/config/features`) is the admin's policy for adding profiles. The frontend
reads it in one place, `AppModePolicyService`, and every path that creates a
profile asks it: setup, the profile manager (add server, add Browser, upgrade,
add cloud storage), the user menu's upgrade button.

- **The home server decides, not the active profile**:
  `resolveHomeServerUrl()` is the ingress origin, the build's `apiUrl`, or the
  page's own origin (no apiUrl: Docker/binary).
  Another server added as a profile has no say.
- `ONLINE` forbids Browser **and** Cloud Sync (both store in the browser);
  `LOCAL` forbids adding servers.
- **Fetching is lazy** (`ready()`): Browser/Cloud Sync profiles must not
  contact a server (the local e2e fixtures fail on any `/api/` request), so
  only setup, the profile manager's upgrade/add-server views, and the user
  menu/profile manager _while a server profile is active_ call it.
- The last reported mode is cached per home server
  (`inkweld-app-mode-policy`). An unreachable server keeps the cached mode;
  never fall back to `SystemConfigService`'s "server unavailable" defaults
  here (they say `LOCAL`). With nothing cached, nothing is restricted.
- Existing profiles always keep working: switching to them, and reconnecting a
  cloud profile (`?mode=cloud&provider=` is allowed on an `ONLINE` site when
  the device already has a profile for that provider; the callback then only
  restores credentials for an account already linked here).
- `environment.autoConfigure` is a first-run convenience only and must not
  restrict anything by itself. Ingress / hosted auto-configuration bypasses
  the policy (it isn't a user adding a profile).

## App backgrounds (login / home)

The full-screen background behind the login page and home screen is
admin-configurable and optionally user-personalisable, driven by CSS custom
properties. Admin-facing docs: `docs/site/docs/admin-guide/appearance.md`.

**Do not reference a background image in a component stylesheet.** Use the
mixins in `frontend/src/themes/_app-background.scss`:

```scss
@use '../../../themes/app-background' as appBackground;

.my-hero-surface {
  @include appBackground.surface($attachment: fixed); // omit for centred views

  &::before {
    // …the existing full-bleed scrim…
    @include appBackground.scrim-blur();
  }
}
```

- `BackgroundService` resolves the background and writes `--app-bg-image` /
  `--app-bg-color` / `--app-bg-filter` / `--app-bg-scrim-override` onto
  `document.documentElement`. The defaults in `theme.scss` are what renders
  before it runs, in LOCAL mode, and when the server is unreachable.
- Precedence: **user preference → admin surface config → bundled default**
  (`DEFAULT_BACKGROUND` in `config/background-presets.ts`; `theme.scss` repeats it).
- Two surfaces: `login` (pre-auth) and `app` (post-auth; `home` in the server
  config). The surface follows authentication, not the route: an `effect()` in
  `AppComponent`'s constructor calls `setSurface()` as authentication resolves,
  so every signed-in page shares it. A user preference only ever affects the post-auth surface — nobody is signed in when
  the login page renders.
- An unset login background **inherits the home one** (resolved server-side in
  `appearance.service.ts`), so one upload brands both.
- **Two spellings of the blur, deliberately.** `--app-bg-filter` is a standalone
  `backdrop-filter` value (`none` when off, which also avoids creating a
  compositing layer). `--app-bg-blur-fn` is appended to scrims that already have
  their own filter list via `var(--app-bg-blur-fn, )`, because a CSS filter list
  cannot contain the keyword `none`. The service _removes_ the second property
  rather than blanking it.
- The scrim opacity arrives as `--app-bg-scrim-override` on the root and is read
  through a `var()` fallback chain in `home.component.scss`. It has to work that
  way round: a `:host` declaration out-specifies anything set on `:root`, but
  custom-property _values_ still inherit into it.
- Uploaded images use a "single-slot" storage API (`saveSlotImage` /
  `getSlotImage` on the backend `StorageService`), namespaced `branding` (admin,
  two slots), `backgrounds` and `banners` (one of each per user; banners are
  the public profile's, served by `profile.routes.ts`). On the filesystem the extension
  records the stored content type and reads probe for it, because `sharp` is
  unavailable on Workers and the upload is then stored untranscoded.
- `GET /api/v1/appearance/config` and `/appearance/background/{surface}` are
  **unauthenticated by necessity** — the login page resolves its background
  before anyone can sign in — which also makes branding images world-readable.
  `/appearance/user-background` is authenticated and self-only; there is no
  `/:username/` form of it.
- Background presets are CSS gradients or animated SVG scenes
  (`public/assets/backgrounds/<id>.svg`, and `<id>-tall.svg` for phones). The list lives in
  `frontend/src/app/config/background-presets.ts`; the ids are mirrored in
  `BACKGROUND_PRESET_IDS` in `backend/src/services/appearance.service.ts` for
  server-side validation. **Keep the two lists in step.**
- **An animated scene is two layers.** `--app-bg-image` is the file with
  `#still`, which holds its first frame, so anything that paints a preset
  (swatches, the first paint) needs no special case. `<app-animated-backdrop />`
  plays the moving version over it, inline in a shadow root. Put it first inside
  every element that uses the `surface` mixin. Don't animate through the CSS
  background instead: browsers redraw the whole image for each frame, and
  `prefers-reduced-motion` doesn't reach into it. In a scene, animate only
  `transform` and `opacity`, start every animation at once (negative delays
  are fine) so that the first frame matches the still one, and keep `#still`
  working.
- **Every scene has a tall drawing**, because a phone would show only the middle
  third of the wide one. CSS picks the still frame (`--app-bg-image-tall` in
  the `surface` mixin) and the component picks the moving one (`TALL_SCREEN`);
  the two queries must stay the same. A page that sets its own
  `--app-bg-image` must set `--app-bg-image-tall` too, or it inherits the app's.
- Values reaching a CSS `url()` token are validated on both sides
  (`isSafeExternalImageUrl` in the backend, `isSafeUrlToken` in the service) so a
  stored value cannot break out of the token. The localStorage first-paint cache
  is re-validated on read for the same reason.

## Update card, release notes and "What's new" notice

Updates never interrupt: `UpdateCardComponent`, a small card in the corner,
shows `UpdateService.download` and then `UpdateService.ready`. Its Update
button (`showUpdate()`) opens a dialog with the release notes, which reloads on
"Update now", or reloads at once when the build has no notes. Hiding the card
or choosing "Later" puts that build off for this window; the service worker
runs it from the next load on anyway.

The version and notes come from the new build's
`ngsw.json` `appData` (`{ version, releases: [{ version, highlights, more }] }`),
written after `ng build` by `scripts/write-sw-app-data.ts`. The pure helpers
both sides use (SemVer compare, bump classification, changelog parsing) live
in `utils/release-notes.ts`, which must stay free of Angular imports because
Bun loads it in that script. `appData` is untrusted input from another build:
read it through `readUpdateAppData()`. When it's missing or isn't newer than
`environment.version`, the card names no version and there are no notes.

Angular's worker fetches a new build one
file after another, and nearly all of the ~200 code files get a new name in
every release (they import each other by hashed name), so round trips made it
take minutes. `prefetchUpdate()` (`utils/update-download.ts`) fetches them five
at a time from the page into the HTTP cache, where the worker finds them. It
relies on those files being served `immutable` (`public/_headers`,
`buildAssetHeaders` in the backend): without that they'd be downloaded twice.
The worker checks for updates by itself too, so events for one build can come
twice; compare hashes before acting on one.

The app's own warning bars (`app.component.html`) take a row above the page.
Anything `position: fixed` at the top of the window needs
`top: var(--app-bar-height, 0px)`, or it covers them.

`WhatsNewService` keeps the last announced version in `localStorage`
(`inkweld-last-seen-version`, per browser, not per profile). It shows a
snackbar at most once per version, never on a browser's first run, and never
after the user updated from the release notes (`markVersionSeen()`), so people
using several devices get one quiet notice per device and no dialogs.
`UpdateService` calls `markVersionSeen()` as a plain function rather than
injecting `WhatsNewService`: everything that injects `UpdateService` (sync
providers via `VersionCompatibilityService`) would otherwise pull in Router
and Transloco, which creates DI cycles in tests.

`LoadFailureService` covers what the dialog can't: over plain http and in Home
Assistant there is no service worker, so nothing tells an open window that the
server was updated, and the files of its version are gone. Pages and dialogs
that weren't opened before then fail to load, and a snackbar offers to reload,
but only if the server answers: without a connection a reload would take the
page away. It hears of failed pages from the router and of failed dialogs from
`unhandledrejection`, so code that `import()`s on demand and catches the error
has to tell the writer itself.

## Pictures that somebody adds

Store them with `InsertImageService.store()`, and add the picture only if that
resolves with `true`. It has told the person if not: a browser with a full disk
refuses it, and there would be an empty frame in its place.

## Commands, the command palette and keyboard shortcuts

Every palette command and every app-wide keyboard shortcut is an `AppCommand`
registered with `CommandRegistryService`. Don't add another
`document.addEventListener('keydown', …)` for a shortcut: give the command
`shortcuts` and `GlobalShortcutService` (started by the app root) runs it.

- **Where to register**: commands that exist on every page go in
  `GlobalCommandsService` (lazy-`import()` anything heavy there, it is in the
  initial bundle). A page registers its own commands while mounted and calls
  the returned function in `ngOnDestroy`, as `ProjectComponent` does with
  `pages/project/project-commands.ts`. Registering an id again replaces the
  command; unregistering only removes that registration.
- **Fields**: `labelKey` and `keywordsKey` are Transloco keys (under
  `app.commands`), `category` is a `ShortcutGroupId`
  (`models/keyboard-shortcuts.ts`), `shortcuts` use `prosemirror-keymap`
  notation (`'Mod-Shift-p'`, `'?'`).
- **Hidden vs greyed**: `visible` says whether the command exists here (a
  project is open, server mode, not a public link…): hidden from the palette
  and its shortcut lets the key through. `enabled` says whether it can run
  now (write access, a document tab…): listed greyed out and not run. Gate AI
  commands on `SystemConfigService.isAiOffForUser` in one of them.
- **Contexts**: `enterContext('project')` marks a page as mounted for
  predicates of commands registered elsewhere (`ProjectStateService.project()`
  is never cleared, so don't use it to mean "on the project page").
- **Shortcut rules** (`GlobalShortcutService`): a bare key (`?`) never fires in
  a text field, the editor, or while a dialog is open; inside the editor any
  key the editor keymap binds wins (Mod-k inserts a link there); a key bound
  by someone else is declared with `shortcutBinding: 'display'` so it is only
  shown.
- **Editor shortcuts** are defined once in
  `components/editor-shortcuts/editor-shortcut-definitions.ts` (no ProseMirror
  imports); `editor-shortcuts-plugin.ts` maps each id to its command and the
  shortcut sheet lists them. Add a key there, its command in
  `EDITOR_SHORTCUT_COMMANDS` (the compiler insists) and its label in
  `editor.shortcuts`.
- The palette is the quick open dialog in commands mode (`>` prefix,
  `QuickOpenService.open('commands')`); the shortcut sheet
  (`dialogs/keyboard-shortcuts-dialog`) is built from the editor definitions
  and the registered commands, so neither needs editing by hand.
