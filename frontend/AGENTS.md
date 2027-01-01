# Frontend: agent notes

Angular (standalone components, signals, RxJS services), Vitest for unit tests,
Playwright for e2e, Transloco for i18n. The root `AGENTS.md` rules still apply.
Feature-specific notes live in `AGENTS.md` files next to the code (listed at the
end).

## Commands

```bash
npm run dev          # Dev server (localhost:4200)
npm test             # Vitest. NEVER `bun test`: Bun's runner can't run Angular tests
npm test -- --include=<path>
npm run test:stories # Every story as a Vitest browser test (also run by npm test)
npm run lint         # npm run lint:fix to auto-fix
npm run e2e          # Playwright (npm run e2e:ci in CI mode)
npm run storybook    # Component workbench (localhost:6006)
```

Stories use `@storybook/angular-vite` (Storybook 11, Vite builder). `npm test`
runs `ng test` first (without coverage), then `vitest.storybook.config.ts`
through addon-vitest, which renders each story in Chromium and runs its `play`
functions. Arguments after `--` go to `ng test` only. Locally, if the installed
Chromium doesn't match the pinned Playwright, set `CHROMIUM_EXECUTABLE_PATH` to
a compatible binary; CI installs Chromium with `playwright install`.

Every component gets a `*.stories.ts` next to it. Stories run the real services
on demo projects or a mocked server; `src/testing/stories/AGENTS.md` has the
helpers and conventions.

Never run `npm install` here; install from the repo root with `bun install`.

## Angular conventions

- Everything is standalone; no NgModules.
- **`inject()` for dependency injection, never constructor injection.**
- **Built-in control flow only**: `@if`/`@else` (with `as` when useful),
  `@for` with `track` on a unique id (not identity) and `@empty`, `@switch`.
  No `*ngIf`, `*ngFor`, `*ngSwitch`.
- `@defer (on idle)` needs a limit, as in `on idle(500ms)`: a slow computer
  that draws a moving background is never idle, and the spinner of a
  placeholder is enough to keep it busy.
- Signals for reactive state where appropriate; strict typing, no `any`.
- Alias imports (`@components`, `@services`, …).
- Never edit `src/api-client/`; it is generated (see the root `AGENTS.md`).
- **Leaving a page destroys it.** `CustomRouteReuseStrategy` keeps no page
  for a later visit, so `ngOnInit` reads the query params and resets the
  form on every visit. Don't bring back a page cache: a kept page skipped
  `ngOnInit` and came back as it was left. A navigation that stays on the
  same route (only the params or query params change) reuses the component
  in place, so read params from the observables or set
  `data: { reuseComponent: false }` to get a fresh component, as setup and
  the project tabs do. The project route itself (`:username/:slug`, and its
  `public/` twin) ignores that flag: it is reused within one project and
  recreated for another.

`src/app/` holds `components/` (shared UI), `pages/` (routed pages),
`dialogs/`, `services/`, `guards/`, `interceptors/`, `directives/`, `models/`,
`pipes/`, `config/`, `utils/` and `editor/` (a barrel of ProseMirror plugin factories so
`document.service.ts` doesn't import from `components/`).

## Unit tests (Vitest)

- `*.spec.ts` next to the code. Coverage thresholds: 80% statements,
  functions and lines; 60% branches. `npm test` skips coverage; check with
  `npm run test:coverage` (CI enforces them on the merged shards).
- Use `vitest-mock-extended` for deep mocks. Never Jasmine.
- Add `translocoTestProvider()` (`src/testing/transloco-test-provider.ts`) to
  `imports` in `TestBed.configureTestingModule()` for any component that
  translates.
- **Don't recompile a template for every test.** `TestBed.overrideComponent`
  in a `beforeEach` compiles the whole template again each time (over 100 ms
  for a large page). To mock a provider, component-level ones included, use
  `TestBed.overrideProvider`; to swap a child for a stub, use
  `overrideComponentOnce` (`src/testing/override-component-once.ts`) at the top
  of the `describe`. Stub children that render a lot and have their own spec.
- **Don't sit through debounces and pauses.** `skipTimerWaits()`
  (`src/testing/skip-timer-waits.ts`) makes timers fire at once, in order.
- The API client returns `Observable<HttpEvent<T>>`; in tests, use an `obs()`
  helper returning `Observable<any>` for mock return values.
- **Never hold a `setTimeout` mock that runs its callback on the spot across an
  `await`.** Spec files in a worker share globals (`isolate: false`), so a real
  timer left by an earlier test can fire during the wait. If it reschedules
  itself through the mock, as a `ReconnectScheduler` whose attempt fails at once
  does, the loop never yields to the event loop: no timer fires again, not even
  the test timeout, and the worker runs out of heap. Confine the mock to one
  synchronous call (`runWithImmediateTimers` in `document.service.spec.ts`).
- **A delayed `URL.revokeObjectURL` from an earlier spec file can land in your
  test.** `setup-vitest.ts` replaces the mock for each spec file, but the late
  call looks up the global when it runs, so it reaches the current mock. After
  an `await`, assert on a URL only your test uses
  (`not.toHaveBeenCalledWith(url)`), not `not.toHaveBeenCalled()`. The default
  `URL.createObjectURL` mock returns `blob:mock-url` for every caller, so give
  your test its own value first
  (`vi.spyOn(URL, 'createObjectURL').mockReturnValue(...)`).
- **Specs must pass in any locale and time zone.** Contributors run them on
  their own machines, Windows included, where `toLocaleString()` and `Intl`
  without a locale follow the machine's settings (the `number` pipe doesn't:
  `LOCALE_ID` is `'en'`). Build expected text with the same call as the code
  (`(1000).toLocaleString()`), and give date inputs the local times the UI
  produces (`new Date(2025, 0, 15)`, not `'2025-01-15T00:00:00Z'`). To check,
  run `bun exec "export TZ=Pacific/Kiritimati LC_ALL=fr_FR.UTF-8; npm test"`
  here, and again with `ar_EG.UTF-8` for non-Latin digits. `bun exec` runs it
  in Bun's shell, so the same line works in bash, PowerShell and Command
  Prompt; keep the `export`, because an inline `TZ=… npm test` there doesn't
  replace a `TZ` the machine already sets. `TZ` works on every OS, but Node
  reads `LC_ALL` only on Linux and macOS: on Windows the locale is the
  regional format in Settings (Time & language → Language & region), so
  change it there to try another.

## E2E tests (Playwright)

Read `e2e/BEST_PRACTICES.md` before writing one.

- Select with `data-testid`, never text or class.
- Fixtures per suite: `e2e/{local,online,mcp,screenshots}/fixtures.ts`
  (local: `localPage`, `localPageWithProject`; online: `anonymousPage`,
  `authenticatedPage`, `adminPage`; the rest are listed in `e2e/README.md`).
  Shared helpers: `e2e/common/`.
- The Docker, Wrangler and Cloudflare configs run the online specs
  (`e2e/online/`) against other servers, so a new online spec runs there too.
- Local-mode suites fail on any `/api/` request.
- A spec that changes an instance-wide setting must start its own backend with
  `e2e/common/isolated-backend.ts` (online config, `E2E_BACKEND_RUNTIME=bun`),
  or it breaks specs running in parallel. Restoring the setting afterwards is
  not enough: an account registered while `PASSWORD_LOGIN_ENABLED` is off has no
  password, and the spec that registered it fails much later.
- A test can take twice as long in a full parallel run as it does alone, so one
  that passes alone can still run past the timeout (30 s in the online suite,
  60 s in the local one). Check a long test in a full run, and give it
  `test.slow()` if it really needs the time.
- The online backend opts into `PASSWORD_LOGIN_ENABLED=true` and
  `EMAIL_RECOVERY_ENABLED=true` (`playwright.online.config.ts`) because the
  fixtures use the password API.
- **Service workers are blocked** in the local, online, Docker and Wrangler
  configs: a production build's worker downloads the whole app for every new
  context, which holds the page up for about 4 s. A spec about the worker sets
  `test.use({ serviceWorkers: 'allow' })`.
- The local, online, Docker and Wrangler jobs keep the trace of a test's first
  failed attempt and upload `test-results/`; open a trace with `npx playwright show-trace <trace.zip>`.
- **Touch gestures**: Playwright's touchscreen only taps. Send swipes and
  long-press drags as raw touch points over CDP (`Finger` in
  `e2e/common/finger.ts`); Chromium holds back `touchmove`
  until the finger leaves a slop region of about 15 px.
- **Reduced motion**: the suites run with `reducedMotion: 'reduce'`. An
  element without a transition of its own has none then, and one that names a
  transition ends it at once but still reports the end
  (`src/themes/theme.scss`). Check what somebody sees or measures while
  something moves under
  `page.emulateMedia({ reducedMotion: 'no-preference' })`.

## Rules that apply across the app

- **Local document databases are profile-scoped.** Every path that opens a
  prose or worldbuilding IndexedDB database uses
  `storageContext.prefixDocumentId(docId)`; the WebSocket id stays bare. See
  `services/core/AGENTS.md`, which also says how a copy follows its project to a
  new address (`ProjectCopiesService`; don't move one in any other way).
- **The app must work under a path prefix** (Home Assistant ingress). Use
  relative asset URLs (`assets/…`, not `/assets/…`) and `appUrl()` /
  `appOrigin()` from `utils/app-base.ts` for full-page navigations, new
  windows and server URLs. Under ingress, sign-out and the account/server
  switcher are hidden.
- **Every API path segment goes through `encodePathSegment()`**
  (`utils/url-path.ts`), which percent-encodes it and throws for `.`, `..`
  and non-strings. Hand-built paths call it for each segment; the generated
  API client calls it for every path parameter (`encodeApiPathParam` in
  `config/api.config.ts`), so a generated call given such a value throws
  synchronously, before any request; a caller outside a `try` handles that
  (`UserAvatarComponent` falls back to its generated avatar). Ids read from
  project data are checked before they name a server resource: comment
  thread and message ids must be UUIDs (`isCommentId` in
  `services/project/comment.service.ts`; the comment popover shows and acts
  on a server thread only once it has loaded the open mark's thread, and
  shows any other server comment as unavailable), and a `media://` filename
  must be one plain path segment (`safeMediaReferenceFilename` /
  `isSafeMediaFilename` in `utils/media-reference.ts`), else it resolves to
  no image without a request.
- **Backgrounds**: never reference a background image in a component
  stylesheet; use the mixins in `src/themes/_app-background.scss`
  (`services/core/AGENTS.md`).
- **AI features**: gate them on `SystemConfigService.isAiOffForUser`,
  `isAiAutoReviewEnabled` or `isAiImageGenerationEnabled`, which combine the
  server kill switch with the user's own "No AI / Allow AI" preference
  (`SettingsService.aiAllowed`, default No AI). The browser keeps a copy
  that `AiPreferenceSyncService` keeps in step with the server account's
  `aiAllowed` (`GET`/`PATCH /users/me`): an unsynced change made in the
  browser is sent up, otherwise the account wins. Change the choice only
  through `setAiAllowed`, which marks it unsynced. The raw
  `isAiKillSwitchEnabled` is for admin pages only.
- **Adding profiles**: every path that creates a profile asks
  `AppModePolicyService` (`APP_MODE`); see `services/core/AGENTS.md`.
  A profile never changes server, and a new server never takes the id of
  another server's profile (same file, "Server profile ids").
- **The session token only goes to the active profile's server.** A manual
  `Authorization` header or a socket token comes from
  `AuthTokenService.getTokenForUrl(url)` with the URL being contacted (`null`
  for any other server), never straight from `getToken()`. `AuthInterceptor`
  applies the same rule to `HttpClient` requests, and tokens are only
  written through `AuthTokenService`, which records each one's server
  (`services/auth/AGENTS.md`).
- **Storage quota errors** are 403 with `code: 'QUOTA_EXCEEDED'`; tell them
  apart from access errors with `getQuotaExceeded()` /
  `StorageUsageService.noteQuotaError()`, and only warn when
  `StorageUsageService.enforced` is true. A refused media upload throws
  `MediaQuotaExceededError`, stops the batch and pauses background uploads for
  `QUOTA_UPLOAD_PAUSE_MS` (`services/local/media-sync.service.ts`); files stay
  local. Manual "Upload all" and a server-side media delete lift the pause.
  Deleting media in the Media tab (server mode) deletes the server copy first
  and keeps the local copy if that fails.
- **Two projects never share an address**, or they would share their databases
  and the template of one would replace the tree of the other. The server
  refuses a taken one (400 with `code: 'SLUG_TAKEN'`); without it
  `ProjectService.createLocalProject()` and `LocalProjectService` do. All
  three end as a `ProjectServiceError` with the code `SLUG_TAKEN`.
- **Clearing a project from a device** goes through `LocalProjectDataService`
  (`services/local/`): `removeDeleted()` after a project was deleted,
  `removeContent()` when only its copy on this device goes. A store that is
  forgotten there shows up in the next project at that address, so a new kind
  of local data belongs in it (or in
  `StorageContextService.forgetProjectInContext()`). Whatever creates or moves
  a project clears its new address: with `isLeftBehind()` before and
  `removeDeleted()` after creating it on a server, otherwise with
  `clearForNewProject()`. Both take proof that the old project was deleted,
  because one that is only missing from the list may have its last copy here.
- **Project archives** (`.inkweld.zip`): when the format changes, bump
  `ARCHIVE_VERSION` in `models/project-archive.ts`, document it in that
  file's version-history JSDoc, and make
  `services/project/project-import.service.ts` upgrade the previous version
  (tested in its spec). Since 1.0.0-beta.1, dropping support for an older
  archive version is not an option (root `AGENTS.md`, "Releases and
  versioning").
  `ARCHIVE_VERSION` (file format) and the sync protocol
  (`CLIENT_PROTOCOL_VERSION` in `services/core/sync-protocol.ts` and the
  backend `PROTOCOL_VERSION`, live Yjs sync; see `services/sync/AGENTS.md`,
  "Version gate") are separate. Docs: `docs/site/docs/developer/project-archives.md`.
- **The Trash**: deleting from the tree moves the subtree out of `elements`
  into the elements doc's `trash` Y.Map (`ProjectStateService.moveToTrash`,
  `restoreFromTrash`, `deleteFromTrash`), so anything reading
  `projectState.elements()` already skips it. Its documents, relationships,
  canvas links, tags and pins stay: code that drops links to elements that are
  gone must treat `projectState.trashedElementIds()` as present (as the canvas
  dangling-link cleanup and relationship fields do), and code that copies a
  project's documents must include them (`elementsIncludingTrash`). The
  delete cleanup (`cleanupReferencesToDeleted`) runs on two paths: Delete
  permanently / Empty Trash (`deleteFromTrash`, once the provider has stored
  the removal, and not for ids another entry still holds) and
  `deleteElement`, the immediate permanent delete the WebMCP `delete_element`
  agent tool uses, which skips the Trash (and also spares ids a Trash entry
  still holds). Archives leave the Trash out. The sync protocol was not
  bumped for it, so builds from before the Trash may still drop links to
  trashed elements until they update (`services/sync/AGENTS.md`).
  Design: `docs/site/docs/developer/architecture.md`, "The Trash".
- **A window in which somebody writes something** opens with
  `openFormDialog()` (`utils/form-dialog.ts`), or a stray click beside it
  throws the text away. In a spec, `closedDialog(result)`
  (`src/testing/closed-dialog.ts`) stands for the window.
- **Markdown input rules** are opt-in (`components/editor-input-rules/AGENTS.md`).
- **Undo** in a document takes back what the writer has done. A transaction that
  isn't the writer's work gets `setMeta('addToHistory', false)`
  (`components/editor-history/AGENTS.md`).
- **Commands and keyboard shortcuts** go through `CommandRegistryService`;
  never add a raw global `keydown` listener for a shortcut
  (`services/core/AGENTS.md`, "Commands, the command palette and keyboard
  shortcuts").
- **Editor appearance** (Settings → Appearance → Writing: font, size, line
  spacing, column width, paragraph spacing, indent) is
  `SettingsService.editorAppearance`, read through
  `normalizeEditorAppearance` so missing or stale fields fall back to their
  defaults (`models/editor-appearance.ts`). `DocumentElementEditorComponent`
  sets it as `--editor-*` custom properties on its host, read by
  `document-element-editor-appearance.scss`; publishing never reads them.
  Zen mode's typewriter scrolling and focus mode are the writing-modes plugin
  (`components/writing-modes`), installed in every document and switched on
  only for the zen editor with `setWritingModes`.
- **Zen mode is a second editor on the same document**, over the one in the
  tab, which stays alive underneath. What the app has only once (shortcuts,
  clicks in the text, the @ list, the find bar, the document new comments
  belong to, the focus) goes to the editor in front: ask `isInFront()` in
  `DocumentElementEditorComponent` before answering such a signal.
  `DocumentService` closes a document when the last of its editors has left,
  so `disconnect` wants to know which one leaves.
- **Read-only documents stay clickable.** ngx-editor's
  `NgxEditor__Content--Disabled` turns pointer events off, but that element
  is the editor's scroll container, so `document-element-editor-read-only.scss`
  turns them back on: viewers and public links scroll, select, open comments and
  follow references. So anything in the editor that a click or a selection
  opens and that edits the document (menus, popovers, node views) must check
  `view.editable` or `projectState.canWrite()`, as the floating menu, the
  element-reference menu and the auto-review popover do.
- **`y-prosemirror` is patched** (`patches/y-prosemirror@1.3.7.patch` through
  `patchedDependencies`). An error while it renders a change from elsewhere is
  not a hiccup: the editor stays on the old text, and its next update writes
  that over the new one for everybody. Bun drops the patch without a word when
  the version changes; `editor/selected-node-sync.spec.ts` fails then. Make it
  anew with `bun patch y-prosemirror`, and patch `src/`, which is what the app
  imports.
- **CDK drag and drop**: on release the CDK emits `cdkDragEnded` before
  `cdkDropListDropped`, so a drop handler can't read state that the drag-end
  handler clears (see `drop()` in `components/project-tree/`).
- **Fingers.** For everything that a phone, a tablet or a laptop with a touch
  screen shows (`e2e/local/touch-screen.spec.ts`):
  - A small window that belongs to a line of the text gets its place from
    `besideLine()` (`utils/beside-line.ts`) with
    `ViewportService.visibleArea()`, never from `innerHeight`: an iPhone's
    keyboard covers the page without making it lower. Specs open and close one
    with `phonePage()` (`src/testing/visible-area.ts`).
  - A field with letters under 16 px writes
    `font-size: max(14px, var(--least-field-letters))`. Safari on an iPhone
    enlarges the page for smaller ones and leaves it like that.
  - What shows only while the mouse is over its row also gets
    `@include touch.screen { opacity: 1; }` (`themes/_touch.scss`): a tap
    presses a transparent button too.
  - Whatever can be dragged anywhere on it has
    `[cdkDragStartDelay]="{ touch: 500, mouse: 0 }"`, or a swipe moves it
    instead of scrolling. `liftWithFinger()` (`src/testing/lift-item.ts`)
    tries it in a spec.
  - A tooltip opens for a finger that rests, and a finger that moves scrolls
    (`TooltipGesturesService`). So whatever is dragged by pointer events of
    its own and needs `touch-action: none` can't have one, other than a
    `cdkDragHandle`.
  - What opens with a right-click opens for a resting finger below an
    `appLongPressMenu`: iPhones and iPads send no `contextmenu` for one. Android
    does, and the directive leaves it alone there.

## Internationalization (Transloco)

**Never hardcode user-facing English strings.** English is the source
language; translations are JSON files per locale and scope in
`public/assets/i18n/<lang>/<scope>.json` (`common`, `app`, `login`, `home`,
`settings`, …). `transloco-loader.ts` merges the scope files, `app.config.ts`
configures `provideTransloco()` with `autoPrefixKeys: false` (full dot-notation
keys), and `services/core/locale.service.ts` persists the active language.

- **Templates**: `{{ 'login.myNewField' | transloco }}`.
- **TypeScript**: `inject(TranslocoService).translate('login.welcomeBack', { username })`.
- **Keys**: scope prefix for scope strings (`login.title`, `home.syncAll`);
  shared strings flat at the root (`cancel`, `close`, `retry`); dots for
  grouping (`login.errors.loginFailed`); `{{param}}` for interpolation.
- Components with no user-facing strings (e.g. `AriaTabPanelComponent`,
  `TreeNodeIconComponent`) don't use Transloco.

**Error codes** of errors thrown as `PasskeyError` or `UserServiceError` are
mapped to keys in `services/core/error-translation.service.ts`; add new codes
there and the key to the right JSON file. Unmapped errors fall back to
`errors.unknown`. Sign-in callback codes are mapped separately (below).

| Error class        | Code                  | Translation key / behaviour         |
| ------------------ | --------------------- | ----------------------------------- |
| `PasskeyError`     | `CANCELLED`           | Silent                              |
| `PasskeyError`     | `PENDING_APPROVAL`    | Redirect to `/approval-pending`     |
| `PasskeyError`     | `VERIFICATION_FAILED` | `login.errors.verificationFailed`   |
| `PasskeyError`     | `NETWORK_ERROR`       | `login.errors.networkError`         |
| `PasskeyError`     | `UNSUPPORTED`         | `login.errors.unsupported`          |
| `PasskeyError`     | `ACCOUNT_DISABLED`    | `login.errors.accountDisabled`      |
| `UserServiceError` | `LOGIN_FAILED`        | `login.errors.loginFailed`          |
| `UserServiceError` | `ACCOUNT_PENDING`     | Redirect to `/approval-pending`     |
| Either             | `ACCOUNT_REJECTED`    | `/approval-pending?status=rejected` |

**Sign-in callback codes**: OIDC and GitHub sign-in failures arrive on
`/oauth/callback` as `?error=<code>`. `ERROR_MESSAGE_KEYS` in `OAuthCallbackComponent`
maps the codes that have their own message (`email_in_use` →
`auth.oauthCallback.emailInUse`); add new ones there. Any other code shows
`errors.unknown`.

**Adding a locale**: copy `public/assets/i18n/en/` to `<lang>/` and translate
it; register the Angular locale data (`registerLocaleData`) and add
`{ id, label }` to `availableLangs` in `app.config.ts`; make sure
`transloco-loader.ts` loads its scope files; add its translations to
`src/testing/transloco-test-provider.ts`. There is no language switcher yet:
the UI for one, calling `LocaleService.setLang()`, has to be added with the
first translation.

## Feature notes next to the code

| Area                                                                                                                                                | Notes                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Profile-scoped storage, server profile ids, profile upgrades, project rename, APP_MODE, backgrounds, update dialog, commands and keyboard shortcuts | `src/app/services/core/AGENTS.md`                 |
| Starting offline, bulk sync planner                                                                                                                 | `src/app/services/sync/AGENTS.md`                 |
| Canvas Yjs model                                                                                                                                    | `src/app/services/canvas/AGENTS.md`               |
| Where the session token is sent, passkeys, policy acceptance                                                                                        | `src/app/services/auth/AGENTS.md`                 |
| WebMCP tools                                                                                                                                        | `src/app/services/webmcp/AGENTS.md`               |
| EPUB output, share links                                                                                                                            | `src/app/services/publish/AGENTS.md`              |
| Per-element schema copies, how an element's values are stored, identity images                                                                      | `src/app/services/worldbuilding/AGENTS.md`        |
| Template (schema) editor, prose and canvas tabs                                                                                                     | `src/app/components/worldbuilding/AGENTS.md`      |
| Editor schema and tables                                                                                                                            | `src/app/components/element-ref/AGENTS.md`        |
| Markdown input rules                                                                                                                                | `src/app/components/editor-input-rules/AGENTS.md` |
| Undo and Redo in documents                                                                                                                          | `src/app/components/editor-history/AGENTS.md`     |
| Conversations                                                                                                                                       | `src/app/components/conversation/AGENTS.md`       |
