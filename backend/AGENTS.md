# Backend: agent notes

Hono on Bun (also Node and Cloudflare Workers), Drizzle ORM on SQLite/D1,
LevelDB per project for Yjs documents (Durable Objects on Workers). The root
`AGENTS.md` rules still apply. Architecture overview:
`docs/site/docs/developer/architecture.md`.

## Conventions

- **Run on Bun**: `bun run dev` (localhost:8333), `bun run test`, `bun run lint`.
  Not `npm` or `node`.
- **Type imports**: import Hono and Request/Response types with `import type`.
- **NODE_ENV**: read it through `config/runtime-env.ts`, never as
  `process.env.NODE_ENV` or `process.env['NODE_ENV']`: Bun's bundler replaces
  both with their build-time value, so the compiled Docker binary would keep
  the build machine's environment. Security-relevant decisions use
  `runtimeEnv(c.env)`: pass the request's bindings (on Workers `[vars]` are not
  in `process.env`), and a Worker without a NODE_ENV binding counts as
  production. `configuredNodeEnv()` also falls back to the value Wrangler wrote
  into the bundle, so it is only for the log format and the switches the
  Wrangler e2e backend turns off with NODE_ENV=test.
- Follow Hono middleware patterns; validate requests and responses with
  OpenAPI/Zod schemas (`src/schemas/`); return proper HTTP status codes.
- **API changes** need the OpenAPI spec and Angular client regenerated (see the
  root `AGENTS.md`); CI fails if they are stale.
- **Migrations**: `drizzle/` starts from a single `0000_baseline.sql` generated
  from `src/db/schema/`. Its statements use `IF NOT EXISTS` so a database
  created by the pre-squash migrations (the preview D1) records it as a no-op.
  Add new migrations with `bunx drizzle-kit generate` on top of it; never
  hand-patch columns at startup. Never squash or rewrite migrations again:
  every release since 1.0.0-beta.1 must upgrade automatically from any
  earlier one (root `AGENTS.md`, "Releases and versioning").
- **Sessions** are JWT bearer tokens (HS256, 30 days), not cookies; revoke them
  by bumping `users.sessionsValidFrom`. CSRF protection covers every
  state-changing request. MCP OAuth sessions outlive a login, so they check the
  same watermark and `enabled`/`approved` on every request and refresh
  (`mcpOAuthService.isSessionRevoked`). A new way to end a user's sessions also
  calls `mcpOAuthService.revokeUserSessions`, as `userService` does.
- **Rate limits** (`middleware/rate-limit.ts`): give every `rateLimit()` a
  `name`. On Workers a named limiter counts in the `rate_limit_buckets` D1
  table, shared by all isolates; an unnamed one counts in isolate memory,
  which limits nothing there. Endpoints that cost money (AI) or reach other
  users (invitations) use `userRateLimit()` after `requireAuth`, counting per
  account. List new limits in `docs/site/docs/developer/api.md`.
- **Live sockets and revocation**: a new way to end all of a user's sessions
  also calls `notifySessionsRevoked(userId)` (`utils/session-validity.ts`),
  which closes their Bun sockets at once. Sockets on both runtimes re-check
  their session every `SESSION_RECHECK_MS`; on Workers the Durable Object's
  alarm does it (`utils/socket-session-recheck.ts`), so keep `iat`, `exp` and
  `checkedAt` in every `WSAttachment` written after auth.
- **MCP OAuth redirect URIs** go through `isAllowedRedirectUri`
  (`utils/oauth-redirect-uri.ts`) at registration and at `/oauth/authorize`:
  https, loopback http or a native-app scheme, never `javascript:`/`data:`.
- **Reserved usernames** live in `RESERVED_USERNAMES`
  (`schemas/auth.schemas.ts`). A new top-level frontend route (such as
  `public`, for public project links) is added there too, or an account could
  take its URL. See "Usernames" below.
- **Per-project LevelDB**: each project has its own LevelDB instance, shared
  by all its documents through `YjsService.getPersistenceForProject()`. Never
  open a second handle for a project, and never `await` between looking the
  handle up and storing a new one: a client opens many documents at once, and
  a second handle can't take the LevelDB lock, so y-leveldb drops every write
  through it with only a console warning. Close handles with
  `releasePersistence()`, which waits for the lock before a reopen. A store
  that can't be opened (another server on the same folder, a full disk) rejects
  there with LevelDB's reason in the log and isn't kept: the next load tries
  again.
  After a write that failed, as on a full disk, a store loses what it takes next
  as soon as it is opened again. So `noteFailedWrite()` stops writing to it,
  the project's documents stay in memory, and `renewStore()` opens it again and
  writes each of them whole once the disk has room.
- **MCP canvas tools** (`mcp/tools/canvas.tools.ts`) only do the storage; what
  they accept and return is in `@inkweld/canvas`, shared with WebMCP. An edit
  must also mirror the canvas onto its element's `canvasConfig` metadata, which
  archives, templates and the media-usage scan read: `commit({ mirrorCanvas })`,
  which on Workers leaves it to the Durable Object. Mirroring on a Worker's copy
  misses other edits, and overlapping copies leave the element in the project
  several times.
- **Prose and canvas tabs** of a worldbuilding element are addressed with
  `tabKey` (`mcp/tools/element-tabs.ts`). A prose tab's text is the fragment
  `prose:<tabKey>` of the element's own document; comment threads on it store
  `proseTabDocumentId(…)` as their document, which is not a Yjs document, so
  go through `parseProseAddress` before opening one. A canvas tab is stored
  under `tabCanvasId(…)`: use that id for storage and `mirrorCanvas`, and the
  element's id for links and results. Tests: `mcp-worldbuilding-tabs.test.ts`,
  which runs every case on Bun and on the real Durable Object.
- **MCP tool annotations**: every tool sets all four hints (`readOnlyHint`,
  `destructiveHint`, `idempotentHint`, `openWorldHint`) by picking a preset
  from `mcp/tool-annotations.ts` (`READ_ONLY_TOOL`, `WRITE_TOOL`, …). A missing hint means
  the MCP default, and a non-read-only tool then counts as destructive, so
  clients (voice ones especially) ask before every call. `destructiveHint` is
  for tools that delete or wholesale replace data (`delete_*`,
  `replace_all_elements`); updates, creates and moves stay `false`.
  Tools that can remove data only depending on how they are called
  (`update_document_content`, `update_document_section`, `update_schema`,
  `edit_canvas`) say "potentially destructive" in their description instead,
  so agents take care without the client taking away the user's approval
  choice. `backend/test/mcp-tool-annotations.test.ts` enforces the hints.
- **MCP tool arguments**: `readToolArguments` (`mcp/tool-arguments.ts`) checks
  every call against the tool's `inputSchema` before `execute` runs, because
  clients send values as text (`'false'`, `'["a"]'`) and assistants get names
  wrong. It reads text as the declared type, takes `null` for an argument that
  was left out, and refuses unknown names and all other values. So a schema has
  to name every argument, form and option its tool takes. Where `null` means
  more than "left out", set `nullable: true` rather than a list of types, which
  not every client can read. An argument whose absence would change a lot
  (`newParentId`, the `content` of a section) is required.
- **MCP upload URLs** (`routes/mcp-upload.routes.ts`) authenticate by the token
  in the path, since the caller is an agent's HTTP tool. Anything added there
  must re-check what the token was issued against. A URL works once because
  `createProjectFile` only stores a file that isn't there; checking first is not
  enough. A tool's links for its caller use `ctx.requestOrigin`, not BASE_URL,
  which can be out of date. Details: `docs/site/docs/developer/mcp-oauth.md`.
- **Files on disk** (`services/file-storage.service.ts`) go through
  `writeWhole`: into a dot file beside their place, then renamed. Written
  straight to its name, a file is empty or cut off when the disk is full, and
  devices take that for a newer version of their own whole picture. When one
  file replaces another, delete the old one last.
- **Serializing a document to XML**: use `yjsFragmentToXml` / `yjsNodeToXml`
  (`utils/xml-utils.ts`), never `Y.XmlFragment.toString()`. Yjs writes mark
  attributes unescaped, so a comment preview with a `"` and a `<` breaks the
  XML and the Markdown read drops the rest of the document.
- **MCP comment tools** (`mcp/tools/comment.tools.ts`): a thread lives in the
  database; the `comment` mark (stored as `comment--<hash>` when marks
  overlap) only caches the count and `resolved`. A tool that changes a
  thread changes the database and then refreshes the mark, as the app does.
  Never put an author name or message text in a stored thread's mark: public
  readers receive marks even when the project hides comments.
- **Yjs document ids**: the backend/MCP use `username:slug:elements/` with a
  trailing slash, the frontend without. Not a bug; don't "fix" it.
- **Read-only sockets**: a viewer's socket may send only sync step 1 and
  awareness. `isYjsFrameBlockedForViewer` (`utils/yjs-document-utils.ts`)
  enforces it for both runtimes and for frames queued before auth. It reads
  the types with lib0's `readVarUint`, as the sync handlers do. Never judge a
  client's frame by its raw bytes: a padded varuint (`0x82 0x00` is 2) reads
  differently, and that let viewers' updates through.
- **HTTP routes that edit a Yjs document** must work on both runtimes.
  `yjsService` is Bun-only: on Workers it opens LevelDB and crashes the request
  with `indexedDB is not defined`. Use `openEditableDocument(documentId,
documentRuntime(c))` (`services/yjs-document-access.ts`). On Bun it returns
  the live document. On Workers it loads a copy from the project DO's
  `GET /api/document-state`, and `commit()` sends only that copy's changes back
  as a `yUpdate`. AI auto-review uses it. An edit that depends on what the
  document says right now can't be made on a copy, which may be older: the
  project DO makes it, as `POST /api/accept-suggestion` does.

Layout of `src/`: `config/` (environment, route registration), `db/` (Drizzle
schema), `durable-objects/` (Workers), `middleware/` (auth, session, CSRF,
errors), `mcp/` (Model Context Protocol), `routes/`, `schemas/` (Zod/OpenAPI),
`services/` (business logic), `types/`, `utils/`.

## AI kill switch

`AI_KILL_SWITCH` (default ON = all AI disabled; the env var locks it) is
enforced on the server, not only by the UI hiding buttons. **Every new endpoint
that sends content to an AI provider must be gated** with `requireAiEnabled`
from `src/utils/ai-kill-switch.ts` (a 403 with `code: 'AI_DISABLED'`),
registered with `.use(path, …)` _before_ the route handler. Use
`isAiKillSwitchOn(db)` / `resolveAiKillSwitch(value)` instead of reading the
config key yourself — they apply the env lock. Admin configuration endpoints
stay open so AI can be set up before the switch is turned off.
`test/ai-kill-switch.test.ts` lists the gated endpoints; add new ones there.

## Sync capacity (per-user storage quotas)

Each account has an allowance for the server storage of the projects it owns
(Yjs data + media + covers + published files). `users.syncQuotaBytes` is the
per-user override (`NULL` = instance default `SYNC_QUOTA_DEFAULT_BYTES`,
100 MB) and `users.storageUsedBytes` a fast running counter. Admin guide:
`docs/site/docs/admin-guide/sync-capacity.md`.

- **Off by default** (`SYNC_QUOTA_ENABLED=false`) so an upgrade never starts
  refusing uploads. Usage is measured and shown either way; the
  `GET /users/me/storage` response carries `enabled`.
- **Every write that adds project storage goes through
  `quotaService.assertCanStore()`** (media upload, cover upload, published
  file, MCP `apply_image`, `create_media_upload` URLs and `save_canvas_image`),
  and project creation
  through `assertCanCreateProject()`. A new storage write path must do the same, and
  pass `replacedBytes` when it overwrites a file so only the growth is charged.
  Deletions credit the counter (`recordDeletion`): media `DELETE`, cover
  delete, published-file delete, project delete (measured before teardown).
- **Yjs editing/sync is never blocked**, nor reads/exports/deletes. Don't add a
  quota check to the WebSocket or document paths.
- The counter drifts both ways (high: an uncounted deletion; low: Yjs growth
  is never counted), so `checkEnforcement` only trusts it while fresh: it may
  accept a write for `RECONCILE_MAX_AGE_MS` (10 min) after a recompute and
  refuse one for `RECONCILE_COOLDOWN_MS` (1 min); otherwise it reconciles
  against real storage first. Specs that need the fast path stamp the counter
  with `quotaService.persistUsage()`, and reset with
  `quotaService.clearReconcileCooldown()`.
- **Overlapping writes**: `assertCanStore` counts a write in the same SQL
  statement that checks it fits, and a reconcile doesn't store its figure over a
  counter that moved while it measured. Keep it in the database: a promise or
  lock shared between requests isn't safe on Workers.
- A refusal is **403 with `code: 'QUOTA_EXCEEDED'`** (and `reason`), so the
  client can tell it apart from an access-control 403.

## Serving index.html (custom HTML, CSP, ingress)

Details: `docs/site/docs/developer/legal-pages-and-custom-html.md` and
`docs/site/docs/developer/home-assistant-ingress.md`.

- `index.html` requests always go through `respondWithInjectedIndex()`, even
  when a `.br` variant exists, so admin custom HTML is substituted and the CSP
  header is sent. Keep any new serve path consistent with this.
- Never remove the `<!-- INKWELD_HEAD_EXTRA -->` / `<!-- INKWELD_BODY_EXTRA -->`
  markers when nothing is configured, and keep `ngsw.json` served through
  `patchNgswIndexHash()`: the service worker rejects an `index.html` whose hash
  differs from `ngsw.json`.
- Custom HTML is deliberately unsanitized; `injectCustomHtml` uses function
  replacements to avoid `$&` patterns.
- CSP (`src/utils/csp.ts`): never add `'unsafe-inline'` to `script-src`;
  `frontend/public/_headers` must carry the same base policy (`csp.spec.ts`
  checks).
- **Ingress trust is by TCP peer, never by header** (`src/utils/ingress.ts`,
  `INGRESS_TRUSTED_PROXY`). Don't switch it to `getClientIp()` /
  `X-Forwarded-For`. An ingress session is only valid for the Home Assistant
  user making the request (`ingressSessionMatches`).

## Rendering canvases on the server

`render_canvas` and `save_canvas_image` draw through `services/canvas-render/`.
Docs: `docs/site/docs/developer/mcp-oauth.md`.

- **The WebAssembly and the fonts reach each runtime differently**, so an entry
  point registers them: `registerCanvasRenderAssets` in `bun-app.ts` and
  `node-app.ts` (`assets.file.ts`, `with { type: 'file' }`) and in
  `cloudflare-runner.ts` (`assets.worker.ts`, Wrangler bundles the `.wasm` as a
  compiled module, since Workers cannot compile at run time). Nothing registered
  means the tools answer "not available".
- **A `with { type: 'file' }` import is a path, not a URL.** It is absolute
  when running from source or in a compiled binary, and relative in a bundle,
  so `assetPath()` uses an absolute one as it is: `new URL` would read a
  Windows drive (`C:\…`) as a URL scheme.
- **`resvg` and its render result must be `free()`d.** WebAssembly memory is not
  garbage collected.
- **Rebuild the font pack** with `bun scripts/build-canvas-font-pack.ts` after
  changing `CANVAS_BUNDLED_FONTS` or the addresses and digests of the font files
  in `backend/scripts/canvas-fonts.json`.
- **Never fetch an image from a URL stored in a canvas**, and check a stored
  `media:` reference with `isMediaReference` before using it as a filename:
  anyone with edit access can store any value, through the sync socket as well.
- **Check an image's pixels, not just its file size** (`readImageSize`): a 1.5 MB
  PNG of one colour can decode to gigabytes, and WebAssembly memory never shrinks.
- **Text outside `CANVAS_BUNDLED_FONTS` isn't the only difference from the app**:
  the server's measurements have no kerning, so a line very close to its width
  can break differently. `text-layout.ts` follows Konva's search on purpose,
  including what it does when letter spacing makes widths shrink.

## Auth and accounts

- **Signing key**: session tokens, MCP OAuth tokens, the MCP layer's own
  tokens and the Durable Object all get it from `signingSecret(c.env)`
  (`config/signing-secret.ts`), never from `config.databaseKey` directly. The
  rule is `chooseSigningKey` in `config/env.ts`: DATABASE_KEY, else
  SESSION_SECRET. Outside development/test, no key, the development key or a
  sample value from the docs (`PUBLISHED_KEYS`) is refused; a key shorter than
  32 characters is refused everywhere, except that a short DATABASE_KEY is
  passed over for a usable SESSION_SECRET (with a warning), because it still
  encrypts stored settings. A refusal throws `SigningSecretError` (a generic
  500 and one log line). Bun and Node also check at start-up, more strictly:
  a short DATABASE_KEY stops them. Resolve the key outside any `try` that turns
  failures into "invalid token" (the Durable Object answers with
  `access-denied:error` or a 500), so a missing key is a server error and
  clients keep their tokens. When the list of sample values changes, keep
  `SAMPLE_SECRETS` in step: `configService` also reads settings stored under
  any published key and stores them again under the configured one. The
  Docker image's entrypoint (`scripts/docker-entrypoint.sh`) generates a key in
  `/data/.inkweld-key` when neither variable is set, and sets
  `WEBAUTHN_RP_ID=localhost` (derive from `ALLOWED_ORIGINS`) when that is
  unset, so an install made before the image ran with the production checks
  still starts after an upgrade. It also makes sure that `DATA_PATH` and
  `DB_PATH` are in a volume, because the next update deletes everything else in
  the container: the image's own path replaces a relative one outside a volume,
  and with any other path outside a volume the server does not start.
- Passkey ceremonies must use `rpFromRequest(c)`, not `rpFromContext(c)`, so
  the hosted app's origin is accepted when `ALLOW_INKWELD_APP_CLIENT` is on.
  A new origin check must include `getInkweldAppClientOrigins()` too. Passkey
  timestamps are stored in **seconds**. Details:
  `docs/site/docs/developer/passkeys.md`.
- `PASSWORD_LOGIN_ENABLED` and `EMAIL_RECOVERY_ENABLED` default to `false`
  (passwordless-first). The online e2e backend opts into both.
- **OIDC** (`routes/oidc-auth.routes.ts`, `services/oidc-auth.service.ts`):
  accounts are keyed by issuer and subject, never linked by email. Compare `iss`
  with the issuer discovery returned, not `new URL().href`, which adds a slash
  that providers such as Pocket ID don't publish. `OIDC_ONLY` is enforced on the
  server, so a new route that signs someone in or creates an account must refuse
  while it is on. Only a fresh instance elects an admin. Details:
  `docs/site/docs/configuration.md`.
- **GitHub** (`routes/github-auth.routes.ts`,
  `userService.createOrUpdateGithubUser`): accounts are keyed by `githubId`,
  never linked by email. The `githubId` lookup runs before any email check,
  so an account linked to the id is never refused over its address (accounts
  from earlier versions may share one). The service ignores an address
  unless `emailVerified` is true, and compares addresses ignoring letter
  case. A new GitHub identity whose verified email another account already
  uses gets `GithubEmailInUseError`, which the callback turns into
  `/oauth/callback?error=email_in_use&provider=github`; it is neither
  attached to that account nor given a second one with the address. A linked
  account's stored email only changes to a verified address no other account
  uses. Details: `docs/site/docs/admin-guide/github-oauth.md`.
- **Usernames**: a name given to a new account is 3 to 39 ASCII letters,
  digits, `-` and `_` (39 is GitHub's limit), not reserved
  (`RESERVED_USERNAMES` and `RESERVED_STORAGE_NAMES`), and must not match an
  existing name ignoring case (`schemas/auth.schemas.ts`). Registration and
  check-username refuse other names; GitHub, OIDC and ingress sign-up derive a
  free one with `userService.availableUsername` (`name-2`, …). Compare names
  with `lower(username)`, which the `users_username_lower_idx` index serves
  (not unique: older accounts may differ only in case). `userService.create`
  repeats the check inside its INSERT, so an overlapping sign-up fails with
  the username unique error (`isUsernameConflict`); a new insert path into
  `users` must do the same. Never apply the rule on lookup or sign-in:
  accounts created before it keep their names and must keep working. The
  registration form checks the same rule
  (`frontend/src/app/utils/username-rules.ts`); keep the two in step.
- **Older usernames in storage and document ids**: usernames name storage
  directories, R2 keys and Yjs document ids. Both storage adapters refuse a
  username or slug that isn't one segment (`utils/storage-segment.ts`: no
  `/`, `\`, `..` or NUL); deleting a project or an account passes
  `skipUnstorableFiles` to `removeProjectData` so such an account can still be
  removed, leaving its files alone. MCP's `getProjectByKey` refuses a username
  or slug containing `:`, which would turn `username:slug:…` into another
  project's id. On disk, `sharesProjectDirectory` refuses a project slug
  another account whose username folds to the same name already has
  (case-insensitive file systems would give them one directory).
- **Account deletion** (`account-deletion.service.ts`, shared by self-service
  and admin deletion) reserves with `userService.reserveForDeletion()` — never
  by disabling the account, which breaks the Durable Object wipe — and tears
  down every owned project before deleting the user row. Details:
  `docs/site/docs/developer/account-deletion.md`.

## Projects and storage

- **Project rename** (`PUT /projects/:u/:s` with a new `slug`) moves
  everything stored under the slug before the database update, in
  `moveProjectData` (`services/project-data.service.ts`). A failed step undoes
  the earlier ones, newest first, and the project keeps its old slug. On a
  server that keeps files itself it first clears what a deleted project left at
  the new slug (`clearFreeSlug`), and moves and removals of one account wait
  for each other (`afterOthers`), so that none of them clears what another one
  has just moved there.
  - Files: `StorageService.moveProjectDirectory`, a directory rename on disk,
    and in R2 a copy of every `<user>/<slug>/` object followed by deleting the
    originals only after all copies succeed (a retry skips objects already
    copied). **Anything new stored per project must live under that prefix**,
    or move with it.
  - Documents on Bun: LevelDB names each document by its full id
    (`u:slug:docId`, and `…/`), so after the directory moves
    `yjsService.renameProjectDocuments` rewrites the names. Moving the
    directory alone leaves the renamed project empty on the server.
  - Documents on Workers: the Durable Object is copied to the object of the
    new slug (`prepareProjectDurableObjectMove`, see
    `src/durable-objects/AGENTS.md`) and the old object is wiped once the
    database has the new slug.
  - Comments: `commentService.moveThreads`. A thread, and what somebody has
    seen of a document's threads, name the document by its full id
    (`u:slug:docId`). **A new column that holds such an id must move too.**
- **A new project starts empty**: `POST /projects` runs `removeProjectData`
  (Yjs documents, project directory or R2 prefix, Durable Object; the same
  helper delete and account deletion use) for the new slug right after
  inserting the row. Renames from before documents moved left populated
  Durable Objects and R2 objects under old slugs, and older deletes left whole
  project directories, so a project created there would open with that data.
  It runs after the insert because the Durable Object only lets the project's
  owner wipe it, and because a duplicate create then fails on the unique index
  before it can wipe the winner's data. If the wipe fails, the row is removed
  without a tombstone (`discardCreated`) and the create returns 500; an
  existing tombstone is only cleared once the wipe has succeeded.
- **Share links**: the share page (`routes/share-page.routes.ts`) is served by
  the API server. Build its URL with `getPublicApiUrl(c)`, never `getBaseUrl`
  (SITE_URL is the frontend on split deployments). `share` is a reserved
  username. Details: `frontend/src/app/services/publish/AGENTS.md`.
- **Sync manifest** (`GET /projects/:u/:s/docs/sync-manifest`,
  `services/document-revision.service.ts`) returns an opaque revision token for
  every document of a project (`listProjectDocuments`: the tree, chapters and
  worldbuilding entries, the Trash included). The app takes what isn't listed
  for lost and sends it again, so list a new kind of document there too. On Bun
  the token is the clock and a hash of the document's newest update
  (`yjsService.getDocumentRevisions`), read under **both** `<id>/` (how
  WebSocket-edited docs are stored) and `<id>` (MCP/backend writers), joined
  with `/` when both exist. **The clock alone is no token**: a store that was
  lost or replaced by a backup counts on from where it is, and a device then
  takes other text for its own. Workers tokens come from the Durable Object
  (`src/durable-objects/AGENTS.md`). `revision: null` means "never persisted";
  `unknown: true` means "could not read, sync it".
- **Mirrored lists**: `src/utils/schema-hash.ts` must stay byte-equivalent to
  `frontend/src/app/utils/schema-hash.ts` (both specs assert the same golden
  hash), `BACKGROUND_PRESET_IDS` in `services/appearance.service.ts` must
  match `frontend/src/app/config/background-presets.ts`, and `TAG_ICONS` /
  `TAG_COLORS` in `mcp/tools/tag-store.ts` must match the tag editor's
  `ICON_OPTIONS` / `COLOR_OPTIONS` (`mcp-tag-tools.test.ts` compares them).
- **Replacing a list of the elements doc** (`elements`, `relationships`) goes
  through `writeElementRows` / `writeRows` from `@inkweld/project-library`,
  which write only the rows that changed, and reads go through `readRows` or
  `joinRows`, which make one row of the copies of an id; `updateElementRow` and
  `writeRow` change a single one. Never replace a stored row by hand: it would
  not say what was changed in it, and lose to any other copy. Emptying the array
  and inserting the list again duplicates
  it when someone edits in the app at the same moment
  (`frontend/src/app/services/sync/AGENTS.md`, "Lists in the elements
  document").
- **MCP tree tools** (`mcp/tools/mutation.tools.ts`) change the project tree
  with `changeElements` (`yjs-runtime.ts`), whose callback gets the elements as
  they are now and can't wait for anything. Never write back a list that was
  read before an `await`: an agent sends several calls at once and people go on
  working in the app, and their changes since the read would be undone. When
  the callback throws, nothing is written; `TreeError` is a reason meant for
  the agent. Only folders hold other elements (`validateMoveParent`), and an
  element with contents keeps its type (`typeChangeError`): publishing, search
  and backups pass over what is put anywhere else. Such a refusal says what to
  do instead, or the agent finds a way that hides the text. Tests:
  `mcp-tree-changes.test.ts`.
- **MCP worldbuilding tools** (`create_element`, `update_worldbuilding`,
  `create_relationship`) store only what the app shows. A template, a field or
  a relationship type has to exist in the project: `resolveRow`
  (`library-store.ts`) finds a row by id or name, and its error lists what
  there is. A field's value has to be of the kind that `fieldArgument`
  (`worldbuilding-fields.ts`) gives for its type; a new field type needs its
  kind there, or the tool takes any value for it. Without these checks an agent
  hears that all is done while the writer sees nothing. Tests:
  `mcp-update-worldbuilding.test.ts`, `mcp-create-relationship.test.ts`.
- **MCP search filters** go through `resolveFilter` (`library-store.ts`), which
  takes ids and names in any case and refuses a value that names nothing, with
  the list of what there is. "Found 0" for a misspelt filter reads as "Elara
  doesn't exist", and the agent writes her a second time. Tests:
  `mcp-search-filters.test.ts`.
- **MCP tag tools** (`mcp/tools/tag.tools.ts`) write the elements doc's
  `customTags` and `elementTags` arrays, the ones the app's `TagService`
  reads. Never store tags in element metadata: the app doesn't read it.
  `tag_element` refuses tags that aren't defined in the project. Copies
  edited apart (a Worker's copy, another device) can merge into duplicate
  entries, so readers join the definitions of an id and keep the first
  assignment per element and tag: `tag-store.ts` here and
  `frontend/src/app/utils/unique-tags.ts` in the app's sync provider. Tag
  writes delete the duplicates they see.
- **MCP time system and generator tools** (`mcp/tools/time-system.tools.ts`,
  `generator.tools.ts`, plumbing in `library-store.ts`) edit the elements
  doc's `timeSystems` and `generators` arrays one row at a time, with the same
  joined reading and cleanup as the tags. Validation, templates and
  the roll engine come from `@inkweld/project-library`, which the app uses
  too; never copy that logic here, or MCP and the app drift apart.
- **Both halves of an MCP answer**: some MCP clients show an agent only a
  tool's `structuredContent`, others only its text. Anything an agent needs
  (what was found, the ID of what was made, a `note` such as a roll's
  shortfall, `warnings`, how to start on an empty list) goes in both. Answer
  with `jsonResult` of `mcp/tools/library-store.ts`, which writes the payload
  into both; `test/mcp-answer-halves.test.ts` compares the halves of every tool
  that reads, so a new one needs a call there.

## Sync socket input

Details: `backend/src/routes/README_YJS.md`.

- **Document ids from a client go through `parseDocumentId`**
  (`utils/yjs-document-id.ts`), the one parser the Bun route, the Worker route
  and the Durable Object share: `owner:slug:docName`, non-empty parts, at most
  one trailing `/`. The first two parts always name the project (a
  `worldbuilding:` prefix is not stripped; clients never send it), so the
  access check, the LevelDB store and the Durable Object agree. A new route
  that takes a document id from a client uses it too. `YjsService` refuses ids
  it rejects, and its per-project helpers skip keys they cannot parse.
- **Client versions are checked at the sync handshake** (`checkSyncClient`,
  `utils/sync-client-gate.ts`, on both runtimes): a client of another
  `PROTOCOL_VERSION`, or below `MIN_CLIENT_VERSION`, is closed with
  `access-denied:version-mismatch` / 4426 before authenticating. Bump
  `PROTOCOL_VERSION` together with the frontend's `CLIENT_PROTOCOL_VERSION`
  whenever an older build could misread the Yjs data a newer one writes (a Yjs
  major, say); that locks out every older build, including those from before
  clients sent the parameter. `MIN_CLIENT_VERSION` can't tell betas of one
  version apart. Details: `src/routes/README_YJS.md`.
- **The copy of another project is refused** (`isCopyOfOther`,
  `utils/sync-client-gate.ts`, on both runtimes): clients find what they store
  by the address, which can change hands after a rename or a deletion, so they
  send the id of the project that their copy is of (`projectId`). If another one
  has the address, they get `access-denied:other-project` / 4409. A route that
  takes content for a project by its address alone has the same problem: let the
  answer to the question before it name the project, as the media list does
  (`MediaListResponse.projectId`).
- **Sync and awareness messages are checked before they are applied**, on both
  runtimes (`isYjsMessageWithinLimits`, `utils/yjs-message-limits.ts`): an
  update must decode completely and its JSON values may nest at most
  `MAX_YJS_JSON_DEPTH` (256) levels. Whatever a document or awareness state
  holds is encoded again for every client, compaction and export, so a new
  path that applies Yjs content from a client checks it the same way. The
  server's `Awareness` publishes no state and has its interval stopped
  (`stopAwarenessInterval` in `yjs.service.ts`, as in the Durable Object).
- **No error may escape a Bun socket handler.** Hono's Bun adapter does not
  await `onMessage`, and Bun ends the process when a socket callback or timer
  throws or a rejection goes unhandled. Catch in every handler, listener and
  timer (each close-cleanup step runs on its own, `runCloseStep`), give
  fire-and-forget promises a `.catch`, and read client frames with helpers
  that return null rather than throw (`peekFrameTag`). The logger
  `bun-runner.ts` and `node-runner.ts` install
  (`utils/unhandled-rejection.ts`) is only a backstop.

## Wrangler version pin

`package.json` pins `wrangler` to an **exact** `4.116.0` with a local patch
(`patches/wrangler@4.116.0.patch` via `patchedDependencies`), and Renovate is
disabled for it. **Do not change it to a range or drop the patch**: newer
releases (and unpatched 4.116.0) crash `wrangler dev` mid-run in CI
(cloudflare/workers-sdk#15317). If you must bump it, regenerate the patch with
`bun patch wrangler`. Full history, the crash mechanism and when to unpin:
`docs/site/docs/admin-guide/ci-cd.md` → "Wrangler version pin".
