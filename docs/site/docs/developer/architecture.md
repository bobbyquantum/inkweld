---
id: architecture
title: Architecture Overview
description: Technical architecture and design decisions in Inkweld.
sidebar_position: 1
---

## System Architecture

Inkweld is a monorepo application with distinct frontend and backend services:

```mermaid
%%{init: {'theme':'neutral'}}%%
graph TB
    subgraph Browser["🌐 Browser Client"]
        Angular["Angular SPA"]
        IndexedDB["IndexedDB<br/>(Offline Storage)"]
        Angular --> IndexedDB
    end

    subgraph Backend["⚡ Backend Server (Bun)"]
        Hono["Hono API +<br/>WebSocket Handler"]

        subgraph Storage["Storage Layer"]
            Drizzle["Drizzle ORM/DB<br/>(Users/Meta)"]
            YjsLevel["Yjs + LevelDB<br/>(Document CRDTs)"]
        end

        Hono --> Drizzle
        Hono --> YjsLevel
    end

    Browser <-->|HTTP + WebSocket| Hono

    style Browser fill:#e1f5ff,stroke:#01579b,stroke-width:2px
    style Backend fill:#fff3e0,stroke:#e65100,stroke-width:2px
    style Storage fill:#f3e5f5,stroke:#4a148c,stroke-width:2px
```

## Frontend

### Technology Stack

- **Framework**: Angular with standalone components
- **State Management**: Services holding Angular signals, with RxJS for HTTP and event streams
- **Offline Storage**: IndexedDB, one database per document (`DocumentStorageService`)
- **Real-Time**: Yjs + y-websocket provider
- **Editor**: ProseMirror with y-prosemirror binding
- **Build**: Angular CLI (`@angular/build` application builder, esbuild + Vite dev server)
- **Testing**: Vitest (unit, with `vitest-mock-extended` for mocks) + Playwright (e2e)

### Modern Angular Patterns

```typescript
// Dependency injection with inject()
export class MyComponent {
  private projectService = inject(ProjectService);
  private router = inject(Router);
}

// Modern control flow
@if (project) {
  <app-editor [project]="project" />
} @else {
  <app-loading />
}

@for (item of items; track item.id) {
  <app-item [data]="item" />
}
```

### Key Services

- **ProjectStateService** - Central project state management
- **UnifiedProjectService** - Hybrid online/offline operations
- **DocumentService** - Yjs document lifecycle
- **WorldbuildingService** - Template/schema system
- **UserService** (`services/user/`) - Current user, sign-in state and account actions; passkey, recovery, password-reset and policy-acceptance helpers live in `services/auth/`
- **SyncQueueService** (`services/sync/`) - Brings whole projects to this device and up to date, one after the other (see [Bringing Projects to a Device](#bringing-projects-to-a-device))
- **DocumentSyncPlannerService** (`services/sync/`) - Decides which documents "Sync All" can skip (see [Bulk Sync Fast Path](#bulk-sync-fast-path))
- **ProjectUploadService** (`services/sync/`) - Sends a whole project to the server and names what is missing there (see [Sending a Whole Project](#sending-a-whole-project))
- **UnsentEditsService** (`services/sync/`) - Notes what is edited in an open project, so that it is sent later if it couldn't go out at once (see [What Couldn't Be Sent at Once](#what-couldnt-be-sent-at-once))

### Public live project sharing

Owners can turn on **Public access** under **Public project link** in the
Collaboration section of project Settings and copy an absolute
`/public/:username/:slug` URL. Projects are private by default. Sharing
publishes the whole current project, not selected elements; visitors need
neither an account nor an app profile.

Public routes reuse `ProjectComponent`, its child routes and normal renderers:
formatted documents and conversations, worldbuilding, canvases, timelines,
relationship charts and media, plus published files to download (only those the
owner shared with **Anyone**).
Editing, uploads, publishing, administrative actions and user presence are
disabled, and neither Project Settings nor the publishing pages are offered
(`publicProjectTabRoutes` sends their URLs to the project home). Read-only
documents still scroll, and their text can be selected and copied. Like
`:username/:slug`, the `public/:username/:slug` route is reused while the
project stays the same (`CustomRouteReuseStrategy`), so opening a tab doesn't
reload the project. Public content remains live while sharing is enabled.

Two more owner-only switches under the public link, **Show comments**
(`publicComments`) and **Show activity** (`publicActivity`), are off by
default. While one is off, `requireProjectReadAuth` answers public reads of
`/comments/…` or `/activity/projects/…` with 404, and the reader's view drops
the comments toolbar, panel, highlights and popover or the Activity tab
(`ProjectStateService.showComments` / `showActivity`). A shared activity feed
leaves out comment events unless comments are shown too, because they carry a
preview of the comment, and always leaves out published files and collaborator
changes.

A reader downloads the whole document, comment marks included, so a mark holds
no author name or message text: only the thread's id, message count, resolved
flag and creation time. Older versions stored the author and a preview in the
mark. The server removes those from a document when a public reader opens it
while **Show comments** is off (`clearCommentMarkText`). The exception is a
comment made in local-only mode, which exists only in its mark: if that project
is later moved to a server and shared publicly, its readers can still find that
comment in the document data.

`PublicProjectContextService` selects a transient server context without
changing the visitor's saved local, cloud or server profile. It never restores
private cached documents, starts background uploads or shares unsent edits
through BroadcastChannel. Anonymous HTTP reads opt in with
`X-Inkweld-Public-View`; the server still checks the requested project's
`isPublic` flag on every request. Public reads use `no-store` and `noindex`.

Both WebSocket runtimes authenticate `public-view` as read-only. Their frame
filter decodes varuint message types, rejecting mutation frames even when the
type has a noncanonical encoding. Public sockets carry a sentinel identity for
revocation, not a real user. Only the owner may change visibility; disabling it
closes existing public sockets, including hibernated Durable Object connections,
without closing collaborators' sockets. Data already downloaded while public
cannot be recalled.

### Editor Schema

The ProseMirror schema is assembled in
`frontend/src/app/components/element-ref/extended-schema.ts`. It composes
three sources:

1. ngx-editor's base nodes and marks (`@bobbyquantum/ngx-editor/schema`)
2. `prosemirror-tables`' `tableNodes()` output
3. Inkweld's own extensions from `@inkweld/prosemirror/schema` — the
   `elementRef` node, the conversation nodes (`speech`, `parenthetical`,
   `dialogue`), and the `comment`, `autoReview` and secure `link` marks

`new Schema(...)` is constructed **in the frontend**, never inside the shared
package. The shared package returns specs only; building the `Schema` there
would pull a second copy of `prosemirror-model` into the bundle and break the
class-identity checks in y-prosemirror and `EditorView` — typing would
silently stop working. `prosemirror-tables` is pinned in `resolutions`
alongside the other ProseMirror packages for the same reason.

#### Tables

Table support is layered on `prosemirror-tables` rather than on ngx-editor's
menu, because Inkweld replaced that menu with its own Material toolbar
(`editor-toolbar.component.ts`). Only the schema and the editing plugins come
from the library:

- **Schema** — `tableNodes()` with `cellContent: 'paragraph+'`. Cells are
  restricted to paragraphs deliberately: allowing arbitrary blocks would
  permit nested tables and headings that no export format renders sensibly.
  An extra `align` cell attribute carries GFM column alignment.
- **Plugins** — `columnResizing`, `tableEditing`, and a `Tab` / `Shift-Tab`
  keymap, appended to the editor's plugin list in `document.service.ts`.
  `columnResizing` must be registered before `tableEditing`.
- **Wire format** — table node names are block-level in
  `packages/inkweld-prosemirror/src/xml/tags.ts`, so an empty cell serializes
  as `<table_cell></table_cell>` rather than collapsing to a self-closing tag
  and desynchronising the row.
- **Markdown** — `markdownToXml` parses GFM tables and `xmlToMarkdown` emits
  them, so tables round-trip through the MCP tools and markdown export.
- **Publish** — the HTML, EPUB, and Typst/PDF generators each render tables.
  Tables are not yet part of the user-configurable publish-styles system and
  currently get fixed built-in styling.

### Publish output

The publish generators (`frontend/src/app/services/publish/`) read documents,
convert them for a format and never write back to the stored content.

- **Typographic quotes** — a plan option (`typographicQuotes`). Unset, it is
  on for EPUB, PDF, HTML and website output and off for Markdown, whose output
  is source text. `typography.ts` curls straight quotes and apostrophes and
  turns `--` / `---` into dashes, using the quote style and dash convention of
  the plan's language (`metadata.language`; unknown languages use English).
  A paragraph is converted as one run, so a quote after an emphasised word
  still opens correctly, and the name of a linked element counts as words
  (`@Ada` followed by `'s`). Code blocks, code-marked text and web addresses are
  left alone. Titles, element names and worldbuilding entries go through the
  same rules (`typesetPlan`, `typesetElements`, `typesetEntries`).
- **EPUB cover** — the stored project cover (or the cover chosen on the plan)
  is packaged as the `cover-image`. A project with no stored cover shows a CSS
  placeholder on its home page, which is not a file, so the EPUB generator
  renders that placeholder (artwork, title, author) to a JPEG with
  `DefaultCoverRendererService` and packages it instead.
- **E-book presets** — EPUB is reflowable, so the style editor hides the
  page-setup panel (size, margins, page numbers, running header) for it and
  offers the e-book presets (`medium: 'reflowable'`) alongside the universal
  ones, rather than the print presets. New plans start from the e-book preset.

## Backend (Bun + Hono)

### Technology Stack

- **Runtime**: Bun (JavaScript runtime built for speed)
- **Framework**: Hono (lightweight web framework)
- **Database**: SQLite or D1 via Drizzle ORM
- **Document Storage**: LevelDB (per-project instances)
- **Real-Time**: Yjs over WebSocket (Bun's native WebSocket, or a Durable Object on Workers)
- **Testing**: Bun's built-in test runner (`bun test`)

### API Architecture

Routes are OpenAPI-described Hono routers (`@hono/zod-openapi`) mounted under `/api/v1`, with Zod schemas shared between validation and the generated spec:

```typescript
// Simplified shape of a route in backend/src/routes/
app.use('/projects/*', requireAuth);
app.get('/projects', async (c) => {
  const user = c.get('user');
  const projects = await projectService.findByUser(c.get('db'), user.id);
  return c.json(projects);
});

// Collaboration WebSocket: /api/v1/ws/yjs?documentId=<username>:<slug>:<elementId>
// (the client sends its JWT as the first message; no token in the URL)
```

### Key Modules

- **config/** - Environment parsing and route registration (including rate limits)
- **middleware/** - Auth, CSRF/CORS helpers, per-runtime database injection, error handling, request logging
- **routes/** - HTTP endpoints (one OpenAPI router per area)
- **schemas/** - Zod/OpenAPI request and response schemas
- **services/** - Business logic layer
- **db/** - Drizzle ORM schema and database setup
- **mcp/** - Model Context Protocol server (tools, resources, OAuth-grant permission checks)
- **durable-objects/** - Cloudflare Workers only: the per-project Yjs Durable Object
- **utils/** - Shared helpers (session validity, CSP, project access, WebSocket guards)

Entry points per runtime are `bun-app.ts` / `bun-runner.ts`, `node-app.ts` / `node-runner.ts` and `worker-app.ts`; all call the same `registerCommonRoutes()`.

#### Module map

| Area                                      | Where to look                                                                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sync capacity (per-user storage quotas)   | `services/quota.service.ts`, `utils/sync-quota.ts`; guide: [Sync Capacity](../admin-guide/sync-capacity.md)                                                                          |
| Legal documents and policy acceptance     | `services/legal.service.ts`, `/config/legal/*` routes                                                                                                                                |
| Account deletion (self-service and admin) | `services/account-deletion.service.ts`                                                                                                                                               |
| Content-Security-Policy                   | `utils/csp.ts` (kept in step with `frontend/public/_headers`)                                                                                                                        |
| Custom HTML injection, SPA serving        | `utils/spa-utils.ts`; guide: [Custom HTML](../admin-guide/custom-html.md)                                                                                                            |
| AI image generation providers             | `services/image-providers/` (OpenAI, fal.ai, OpenRouter, Stable Diffusion, ComfyUI, Workers AI), `image-generation.service.ts`, `image-profile.service.ts`, `image-audit.service.ts` |
| Linting and auto-review                   | `services/openai-lint.service.ts`, `services/auto-review.service.ts`, `auto-review-rejection.service.ts`                                                                             |
| Passkeys and recovery                     | `services/passkey.service.ts`, `passkey-recovery.service.ts`                                                                                                                         |
| GitHub and OpenID Connect sign-in         | `routes/github-auth.routes.ts`, `routes/oidc-auth.routes.ts`, `services/oidc-auth.service.ts`                                                                                        |
| Home Assistant ingress                    | `utils/ingress.ts`, `services/ingress-auth.service.ts`                                                                                                                               |
| MCP and its OAuth server                  | `mcp/`, `services/mcp-oauth.service.ts`; guide: [MCP & OAuth](./mcp-oauth.md)                                                                                                        |
| Runtime configuration, email, appearance  | `services/config.service.ts`, `email.service.ts`, `appearance.service.ts`                                                                                                            |
| Presence, activity, writing sessions      | `services/presence.service.ts`, `activity.service.ts`, `writing-session.service.ts`, `utils/word-ledger.ts`                                                                          |

### Shared Packages

`packages/` holds TypeScript workspaces used by both the frontend and backend (installed from the repo root with `bun install`, tested with `npm run test:packages`):

| Package                                                         | Purpose                                                                       |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `@inkweld/prosemirror` (`packages/inkweld-prosemirror`)         | ProseMirror schema _specs_, Yjs XML serialisation and Markdown/XML conversion |
| `@inkweld/presence` (`packages/inkweld-presence`)               | Binary presence protocol multiplexed onto the elements Yjs WebSocket          |
| `@inkweld/async` (`packages/inkweld-async`)                     | Sequential/paginated/bounded-concurrency promise helpers                      |
| `@inkweld/canvas` (`packages/inkweld-canvas`)                   | Canvas data model, Yjs layout and the canvas tools' shared edit planning      |
| `@inkweld/project-library` (`packages/inkweld-project-library`) | Time systems and random generators: model, validation and the roll engine     |

## Real-Time Collaboration (Yjs)

### CRDT Technology

Yjs uses Conflict-free Replicated Data Types (CRDTs) to enable:

- **Concurrent editing** without conflicts
- **Eventual consistency** across all clients
- **Offline support** with automatic merging
- **Fine-grained updates** (character-level)

### Data Flow

```mermaid
%%{init: {'theme':'neutral'}}%%
graph TD
    User["👤 User Types"] --> PM["ProseMirror Editor"]
    PM --> YPM["y-prosemirror<br/>binding"]
    YPM --> YDoc["Yjs Document<br/>(CRDT)"]

    YDoc --> YWS["y-websocket<br/>(to server)"]
    YDoc --> YIdb["IndexedDB<br/>(local copy)"]

    YWS --> WSServer["WebSocket Server"]
    WSServer --> YLevel["y-leveldb<br/>(persistence)"]

    style User fill:#e8f5e9,stroke:#2e7d32,stroke-width:2px
    style PM fill:#fff3e0,stroke:#f57c00,stroke-width:2px
    style YDoc fill:#e1f5fe,stroke:#0277bd,stroke-width:3px
    style YIdb fill:#fce4ec,stroke:#c2185b,stroke-width:2px
    style YLevel fill:#f3e5f5,stroke:#7b1fa2,stroke-width:2px
```

### Undo and Redo in a Document

ProseMirror's own history isn't used. A change by a co-author, by another window
or by Undo itself reaches an editor as a whole new text, and that history takes
nothing back any more after one. Each shared text has one history of its own
instead (`components/editor-history/`), used by every editor of the window that
shows the text. It holds only what the writer has done there. A change of a
shared text outside an editor, such as those of the browser assistants, is
somebody else's work, unless its transaction has the origin `RESTORED_TEXT`, as
when a snapshot is restored.

A step is a list of Yjs ids: what it has added and what it has deleted. Undo
deletes the one and makes copies of the other, in one transaction that reaches
co-authors like any other change. The `UndoManager` of Yjs isn't used for this,
because it mixes up letters once a paragraph was deleted and brought back.

### Lists in the Elements Document

The project tree, relationships, templates, publish plans, tags, calendars and
generators are arrays of plain objects in the project elements document, one
row per id. The app and the MCP tools work with whole lists, but only the rows
that changed are written (`rows.ts` in `@inkweld/project-library`), so two
people changing different elements at the same moment, or on two offline
devices, both keep their change.

When two people change the _same_ row at the same moment, both copies survive
the merge. Every client and the server then make the same one row of them, and
the next change to the list stores it. For this a row notes when each of its
parts was last changed (`changed`, see `row-changes.ts`), and the copy with the
later change gives the part. A part is a field, or one thing in a list: an event
of a timeline, a chapter of a plan, an object on a canvas. What is deleted
leaves its time for 90 days, so that the other copy can't bring it back. Only
two changes to the same part leave one of the two, the later one. Copies without
such notes were written by an earlier version; of those the first one counts.

A stored element also counts the changes of its content (`version`) and of its
place (`moves`), so one person can move it, or drag another part of the tree
past it, while someone else edits it. Its folder is the one `parentId` names; if
that was deleted meanwhile, the element goes to the top level. Projects that an
earlier version left with every element twice are repaired the same way.

The pinned elements and the home page are JSON texts in the `projectMeta` map,
of which two changes at once would leave one. So they are rows as well, in the
`projectLists` array (`project-lists.ts`). The texts are still written, for
earlier versions.

What somebody types into the front or back matter of a publish plan is kept out
of the plan's row, in the `planTexts` Y.Map: one entry per text, with the ids of
the plan and the page in its key (`plan-texts.ts`). So a page written on one
device and a setting changed on another both stay. The texts of a deleted page
or plan stay in the map, unseen, as another device may still bring its row back.
The app, the archives and the MCP tools still get whole plans.

Versions up to 1.0.0-beta.11 replace the whole list instead. While someone
still uses one, its copy can hide a change made elsewhere at the same moment,
and that version can itself show duplicates.

### The Trash

Deleting from the project tree moves the element and its subtree to the
project Trash instead of destroying them. Trashed elements leave the
`elements` Y.Array of the project elements document and are kept, unchanged,
in its `trash` Y.Map: one entry per deleted subtree, keyed by the root's id,
recording the original parent, the sibling before it and its position, so a
restore (or the snackbar's Undo) puts it back exactly. The move is one Yjs
transaction, and two people trashing different elements write different keys.

- Everything that lists the project reads `elements`, so the tree, search,
  pickers, publishing, archives and the MCP tools skip trashed elements
  without a filter of their own.
- Documents, canvases, relationships, tags and pins of a trashed element are
  kept. Code that drops links to elements that are gone treats trashed ones
  as present (`trashedElementIds`, `isTrashed` in
  `planRelationshipFieldLinks`), so a restore brings them back. Whatever
  lists links names a trashed element and says where it is
  (`trashedElements`): "(in the Trash)" in the Relationships panel, `inTrash`
  in the answers of the MCP and WebMCP tools, so nobody tidies it up as a
  link to an unknown element. The delete cleanup runs on **Delete
  permanently** / **Empty Trash** (once the removal is stored, and not for
  elements another Trash entry still holds) and on
  `ProjectStateService.deleteElement`, the immediate permanent delete that
  skips the Trash (used by the WebMCP `delete_element` agent tool); it too
  spares elements a Trash entry still holds.
- Builds from before the Trash never read the map: to them a trashed element
  looks deleted and a restored one reappears. An entry whose root such a
  build wrote back into `elements` is hidden from the Trash page, and a
  restore puts what the entry held under elements already back in the tree
  inside them.
- **Known limitation (sync protocol deliberately not bumped):** an older
  build treats a trashed element like a deleted one, so until it updates it
  may drop links to it: editing a relationship field that links to it
  removes that link, and a canvas it has open unlinks pins pointing at it.
  The element, its documents and everything else in it are untouched, and
  it does the same for a real delete. Bumping `PROTOCOL_VERSION` /
  `CLIENT_PROTOCOL_VERSION` would cut every older build off from syncing
  until it updates, which we judged worse than losing such links during the
  short window before the update card brings everyone onto the new build.
- A restore whose parent is gone (deleted for good, or itself in the Trash)
  goes to the end of the project root.
- Archives (`.inkweld.zip`) leave the Trash out, with the relationships and
  tags of trashed elements, so the Trash needs no `ARCHIVE_VERSION` of its own
  and every build can import them.

The shape lives in `@inkweld/project-library` (`trash.ts`); the planning is
in `frontend/src/app/services/project/trash-planner.ts`.

### Per-Project Storage

On Bun/Node each project gets its own LevelDB instance at `<DATA_PATH>/<username>/<slug>/.yjs`, next to the project's media and cover files. On Cloudflare Workers the same role is played by a Durable Object per project with its own SQLite storage:

```mermaid
%%{init: {'theme':'neutral'}}%%
graph TD
    Data["📁 DATA_PATH (default ./data)"]

    Data --> U1["👤 username1/"]
    Data --> U2["👤 username2/"]

    U1 --> P1["📂 project-slug/"]
    P1 --> L1["💾 .yjs/<br/>(LevelDB: Yjs documents)"]

    U2 --> P2["📂 another-project/"]
    P2 --> L2["💾 .yjs/<br/>(LevelDB: Yjs documents)"]

    style Data fill:#e3f2fd,stroke:#1565c0,stroke-width:2px
    style U1 fill:#f3e5f5,stroke:#7b1fa2,stroke-width:2px
    style U2 fill:#f3e5f5,stroke:#7b1fa2,stroke-width:2px
    style P1 fill:#fff3e0,stroke:#f57c00,stroke-width:2px
    style P2 fill:#fff3e0,stroke:#f57c00,stroke-width:2px
    style L1 fill:#e8f5e9,stroke:#2e7d32,stroke-width:2px
    style L2 fill:#e8f5e9,stroke:#2e7d32,stroke-width:2px
```

Benefits:

- **Isolation** - Projects don't interfere
- **Scalability** - Independent read/write operations
- **Cleanup** - Easy to delete project data
- **Idle eviction** - Documents with no connected sockets are dropped from memory after about a minute, and a project's LevelDB handle closes with its last document

### Server Real-Time Layer

Clients connect to `/api/v1/ws/yjs?documentId=<username>:<slug>:<elements|elementId>`. The first message is the user's JWT (keeping tokens out of URLs and logs); the server answers `authenticated` or `access-denied:<reason>`. Sync starts only once access is granted, but on Bun and Node the server's first binary sync frame goes out just before `authenticated`, so a client must handle binary frames from the start. Viewers receive updates but cannot send them. Prose documents each get a connection, while the project's _elements_ document also carries presence (who is online and where) multiplexed by `@inkweld/presence`.

Both runtimes read the document id with one parser, `utils/yjs-document-id.ts`, before anything else: three non-empty parts and at most one trailing `/` (the backend form; see the trailing-slash note in `AGENTS.md`). The first two parts always name the project, so the access check, the stored documents and the Durable Object all agree. Any other id is refused before authentication: the Bun route closes the socket with `access-denied:invalid-document` (code 4400), the Worker and the Durable Object answer 400. Both runtimes also check every sync and awareness message before applying it (`utils/yjs-message-limits.ts`): one that does not decode, or that holds a JSON value nested more than 256 levels deep, is dropped. The server publishes no awareness state of its own; a socket's awareness states are removed when it closes.

The socket URL also carries the client's sync protocol and app version. Before any token or document work, both runtimes refuse a client whose protocol differs from `PROTOCOL_VERSION`, or whose version is below `MIN_CLIENT_VERSION` (`config/protocol.ts`, checked by `utils/sync-client-gate.ts`), with `access-denied:version-mismatch` (code 4426), because an old build that can't read newer content would delete it for everyone. The version check compares `MAJOR.MINOR.PATCH` only, so it can't tell betas of one version apart, and it skips clients that send no version. To lock out older betas, raise `PROTOCOL_VERSION`.

A client also names the project that its copy is of: `projectId`, the project's id on the server. An address can change hands, after a rename or when a project was deleted and its name is used again. Merging the copy of the old project into the new one would mix the two for everybody, so once the access check has passed, both runtimes refuse it with `access-denied:other-project` (code 4409). The app then finds out where its project is by now (see [A Copy Follows Its Project](#a-copy-follows-its-project)). A client that sends no id is let in, as builds from before this don't know the parameter.

- **Bun / Node** - `services/yjs.service.ts` keeps `WSSharedDoc` instances in memory, persists every update to the project's LevelDB, compacts a document after 50 incremental updates (`LEVELDB_COMPACT_THRESHOLD`), and evicts idle documents. When a write fails, as on a full disk, it keeps the project's documents in memory, tries at least every 30 seconds to open the store again, and then writes each of them whole: LevelDB would lose whatever it took after the failed write. `services/presence.service.ts` holds the in-process presence registry. Every socket handler in `routes/yjs.routes.ts` catches its own errors, so a problem with one socket's input only affects that socket, and binary frames whose message type cannot be read are dropped. `bun-runner.ts` and `node-runner.ts` log any promise rejection nothing handled (`utils/unhandled-rejection.ts`) and keep running.
- **Cloudflare Workers** - `durable-objects/yjs-project.do.ts` is one Durable Object per `username:slug` that manages all of the project's documents (rather than one object per document, which is far cheaper). It uses WebSocket hibernation, keeps connection state in socket attachments, enforces the auth deadline with an alarm, persists update frames in batches (`yjs-do-write-batch.ts`: the first update after a pause at once, then the rest merged into one row a second) and compacted snapshots through `yjs-do-storage.ts`, and owns its own presence registry, which it fills again from the attachments when it wakes up. A document is compacted after 50 rows or 8 MB of them (`yjs-do-compactor.ts`), and a snapshot that is too large for one stored value is written in parts (`yjs-do-snapshot.ts`), so opening a project takes little more memory than the project itself, however much was written to it. `durable-objects/ws-rate-limiter.ts` throttles reconnect storms per document and account (readers of a public project share a larger budget), and `utils/ws-guards.ts` holds the guards for its asynchronous auth step.
- **Access** - Access is resolved once when a socket authenticates, so a collaborator removal or role change closes that user's open sockets (`utils/collaborator-revocation.ts`) and the client's reconnect re-runs the access check, after which the app asks for the user's access again and switches the open project between editable and read-only.
- **Who has written what** - Both runtimes apply a client's update with its socket as the origin, so each document with text has a `WordLedger` (`utils/word-ledger.ts`) that credits the words an update adds to the socket that sent it. What a co-author writes at the same time goes to them, and what an assistant writes or a restored version brings goes to nobody. `WritingSessionService.record` stores a stretch of writing when its socket closes, or after about a quarter of an hour. The Durable Object keeps the stretch in the socket's attachment until then, so that a sleep doesn't lose it.

### Bulk Sync Fast Path

"Sync All" on the home screen would otherwise open one WebSocket per prose
document. Instead it first asks the server which documents have changed:

- `GET /api/v1/projects/:username/:slug/docs/sync-manifest` returns an opaque
  `revision` token for every document of the project
  (`document-revision.service.ts`): the tree, the chapters and the
  worldbuilding entries, those in the Trash too. On Bun it is the clock and a
  hash of the document's newest LevelDB update; on Workers it is the newest
  `update:*` row key in the project's Durable Object, or, once compaction has
  removed them all, a unique revision marker written with each snapshot. A
  token never comes back, not even when the server's data was lost or replaced
  by an older backup. Tokens from the two runtimes are not comparable, and a
  client only compares tokens from the same server.
- `DocumentSyncPlannerService` skips a document only when its revision is
  unchanged **and** its local Yjs state digest still matches the checkpoint
  stored in IndexedDB — that is, nothing changed on either side since the last
  sync. The digest (`utils/yjs-state-digest.ts`) encodes a Yjs snapshot (state
  vector plus delete set), because a state vector alone does not change when
  text is only deleted.
- A checkpoint is written only when the revision is identical before and after
  the sync, so a concurrent edit by a collaborator is never recorded as synced.
- `revision: null` means "never persisted, nothing to pull"; `unknown: true`
  means "could not be read, sync it". A missing manifest, an unknown or changed
  revision, a changed digest, or unreadable local state all force a sync.

The planner is deliberately conservative: a bug can only cause an extra sync,
never a missed edit.

A document that is opened before it has reached this device doesn't wait for a
bulk sync: `DocumentSyncService` fetches it alone, and starts the bulk sync
once it is on screen.

### Bringing Projects to a Device

A download, "Sync All" and a reset of the local data all go through
`SyncQueueService` (`services/sync/`). It takes one project after the other, and
of each one the details, the tree, the chapters, the worldbuilding entries and
the files. What is asked for meanwhile waits its turn.

- One chapter or file that fails doesn't stop the rest. A project that lacks
  something in the end has failed, and its status says how many documents and
  files are missing. The cover on the bookshelf shows that.
- `ProjectActivationService.beginDownload()` marks a copy as incomplete before
  the first request. Only a complete sync takes the mark away, or Cancel.
  `BackgroundSyncService` goes on with the marked copies when the app starts,
  when the connection returns and after signing in.
- Before every few documents and before every file the queue looks whether the
  project is still wanted. **Cancel** ends it there. So does taking the project
  off the device; what arrives after that is removed again.

The bookshelf itself is made of two lists: `ProjectService` has the person's own
projects, `SharedProjectsService` those that others share with them. Both are
kept in the project cache of the profile and shown until the server has
answered. An answer that doesn't come from the server, such as the error page of
a proxy in front of it, never replaces a list that is known.

### Sending a Whole Project

A move to a server, an import and the deletion of a copy on this device all
need the server to have everything. `ProjectUploadService` (`services/sync/`)
sends a project whether or not it is open:

1. the project itself, its details and its cover, if they still wait
   (`BackgroundSyncService`),
2. the tree and every chapter and entry on this device, also those in the
   Trash,
3. the media files and snapshots that only this device has. Published files
   are kept among the media, but aren't sent: they have a route of their own.

It returns what the server still lacks, in words for the writer.

- A document counts as sent when the server's own copy, asked for on the same
  socket after the sync, contains every insertion and every deletion of the
  local one (`server-copy.ts`). The finished handshake doesn't prove that: the
  server drops a viewer's edits and messages over its limits without a reply.
- What the server confirmed is remembered in the checkpoint of the bulk sync,
  with the id of the server's project. A document that hasn't changed since
  isn't opened again, so a second run takes a few requests however long the
  project is.
- The checkpoint also holds the revision with which the server confirmed the
  document. If the sync manifest now lists another one, or no longer lists the
  document, it is compared again: the server may have gone back to an older
  backup.
- A project that isn't complete on the server keeps a mark in its sync state
  (`contentPending`). The app goes on with those when it starts, when the
  connection returns and after a sign-in. This also covers projects made
  offline or from a template, and projects moved by versions that didn't send
  their content.

**Deactivate on this device**, **Reset Local Data** and the removal of a
profile run `LocalCopyCheckService` before they ask. If everything is safe, the
question is the plain one. Otherwise it lists what exists only on this device
and asks for `DELETE` to be typed. With Cloud Sync the check syncs the project
with the cloud folder instead.

### What Couldn't Be Sent at Once

The tree is connected as long as a project is open, a chapter or entry only
while it is open itself. What is written in one that is closed before the
connection returns is sent later:

- `UnsentEditsService` notes in the checkpoints which documents were edited
  since the server confirmed them.
- Five seconds after an open project has connected, the app compares the sync
  manifest with its checkpoints and sends (`ProjectUploadService.sendChanges`)
  what was edited, what the server no longer has, and what it has in another
  state than it confirmed. So a server that went back to an older backup also
  gets back what was written since. While there is nothing to send, this takes
  two requests.
- Snapshots are sent as they are made. Those that didn't get through, as there
  was no connection, go in the same pass, with the time they were taken
  (`createdAt`). When one arrives twice, because the first answer got lost, the
  server answers with the one it has.
- A project that was written in without a connection also gets the mark for
  projects that aren't complete on the server (`contentPending`). So it is sent
  even if nobody opens it again.

### A Copy Follows Its Project

A device finds everything it stores of a project by the project's address,
`username/slug`. On another device the project can get a new address, or be
deleted, and another project can then be made at the old one. So a copy also
knows the id of its project, and `ProjectCopiesService` (`services/local/`)
keeps it where the project is:

- Whenever the server lists projects, `planMoves()` (`copy-plan.ts`) compares
  the ids and addresses with those of the copies. One whose project is at another
  address moves there with everything that is noted about it, and a page that
  shows the project goes along.
- When a sync socket is refused with `access-denied:other-project`, or the server
  doesn't find a project, the app asks for the list at once.
- What is sent by the address alone, such as a title, a cover or a picture, is
  held back until the server says that the address is still that of the project.
- A copy whose project was deleted goes from the device too, if the server is
  known to have had everything in it. If not, or if another project has its
  address, the copy is set aside at an address that no project can have
  (`username/~<id>`). `LeftCopiesService` and the card on the bookshelf then let
  the writer decide: keep it as a new project, or delete it.
- Edits are noted since version 1.0.0-beta.13. A copy that an older version made
  may hold something that nobody noted, so it is set aside rather than removed.

With Cloud Sync no server knows the ids. How two projects at one address are told
apart there is described in
[Cloud Sync](./cloud-sync.md#another-project-at-the-same-address).

## Database Schema

### Drizzle ORM Schema

The relational database holds accounts and metadata. **Elements, prose, worldbuilding data and element schemas live in Yjs documents**, not in tables. The tables below are the core ones; others cover sign-in transactions and recovery tokens, OAuth/MCP clients and sessions, comments, project slug aliases and tombstones, announcements, activity, writing sessions, image profiles and audits, rate limits, and runtime config (`backend/src/db/schema/`).

```mermaid
%%{init: {'theme':'neutral'}}%%
erDiagram
    users ||--o{ projects : owns
    users ||--o{ user_passkeys : registers
    users ||--o{ project_collaborators : "is invited as"
    projects ||--o{ project_collaborators : has
    projects ||--o{ document_snapshots : has
    projects ||--o{ published_files : has

    users {
        string id PK
        string username
        string email
        string password "null in passwordless mode"
        boolean approved
        boolean enabled
        boolean isAdmin
        int sessionsValidFrom "token revocation watermark"
        int syncQuotaBytes
    }

    projects {
        string id PK
        string slug
        string title
        string description
        string user_id FK
        string cover_image
    }

    project_collaborators {
        int id PK
        string project_id FK
        string user_id FK
        string role
        string status
    }

    user_passkeys {
        string id PK
        string user_id FK
        string credential_id
        int counter
    }
```

Schema changes ship as Drizzle migrations in `backend/drizzle/` (a single `0000_baseline.sql` plus later migrations generated with `bunx drizzle-kit generate`); they run automatically on startup, and via `wrangler d1 migrations` on Cloudflare.

### Document Storage Architecture

```mermaid
%%{init: {'theme':'neutral'}}%%
graph LR
    subgraph Client["Client Side"]
        App["Angular App"]
        IDB[("IndexedDB<br/>Offline Cache")]
    end

    subgraph Server["Server Side"]
        API["Hono API"]
        DB[("SQLite/D1<br/>Metadata")]
        LDB[("LevelDB<br/>Document Content")]
    end

    App -->|Offline| IDB
    App <-->|HTTP/WS| API
    API --> DB
    API --> LDB

    style Client fill:#e1f5fe,stroke:#0277bd,stroke-width:2px
    style Server fill:#fff3e0,stroke:#e65100,stroke-width:2px
    style IDB fill:#f3e5f5,stroke:#7b1fa2,stroke-width:2px
    style DB fill:#e8f5e9,stroke:#2e7d32,stroke-width:2px
    style LDB fill:#fce4ec,stroke:#c2185b,stroke-width:2px
```

## Authentication & Security

```mermaid
%%{init: {'theme':'neutral'}}%%
sequenceDiagram
    participant User
    participant Browser
    participant Backend
    participant Database

    User->>Browser: Passkey prompt (or password, if enabled)
    Browser->>Backend: POST /api/v1/auth/passkeys/login/start + finish
    Backend->>Database: Verify credential, check approved/enabled
    Database-->>Backend: User found
    Backend-->>Browser: { user, token } (HS256 JWT, 30 days)
    Browser-->>User: Signed in

    Note over Browser,Backend: Subsequent requests send Authorization: Bearer token

    Browser->>Backend: GET /api/v1/users/me
    Backend->>Backend: Verify signature, expiry, iat >= sessionsValidFrom
    Backend->>Database: Get user data
    Backend-->>Browser: User profile
```

### Signed Tokens Instead of Server Sessions {/* #tokens-not-server-sessions */}

- **JWT bearer tokens** - sign-in returns `{ user, token }`; the client stores the token (`AuthTokenService`) and sends `Authorization: Bearer <token>`. Tokens are HS256-signed with `DATABASE_KEY` / `SESSION_SECRET` and last 30 days. WebSockets authenticate with the same token as their first message.
- **Each token stays with its server** - the client keeps one token per profile, stored with the address of the server it belongs to, and sends it only to that profile's server while it is the active one: same origin and, for a server under a path prefix, a path inside it (`AuthTokenService.getTokenForUrl`, used by the HTTP interceptor, direct `fetch` calls and WebSocket sign-in). Requests to any other server, such as one being added in the profile manager, go out without it.
- **Revocation** - because tokens are stateless, each user has a `sessionsValidFrom` watermark. It is bumped by password reset, passkey recovery, and admin disable/unapprove; any token issued before it is rejected (`utils/session-validity.ts`, also enforced by the Durable Object). MCP OAuth sessions answer to it too, see [When the Account Changes](./mcp-oauth.md#when-the-account-changes).
- **Enrolment tokens** - a newly registered user awaiting approval gets a 15-minute token that can only enrol a passkey.
- **MCP** uses separate OAuth 2.1 access tokens scoped to per-project grants; see [MCP & OAuth](./mcp-oauth.md).
- **Optional GitHub OAuth** sign-in.
- **Optional OpenID Connect** sign-in (`OIDC_ENABLED`, `services/oidc-auth.service.ts`). `OIDC_ONLY` turns every other sign-in method off.

### Passwordless-First

- **Passkeys (WebAuthn)** are the default sign-in. `PASSWORD_LOGIN_ENABLED` defaults to `false`: `/auth/login` and the password-reset endpoints are disabled, and registration enrols a passkey immediately (via `@simplewebauthn/server`; challenges are single-use and expire after 5 minutes).
- **Email recovery** (`EMAIL_RECOVERY_ENABLED`, needs SMTP) - in passwordless mode a magic link lets a user enrol a _new_ passkey from a verified email; existing passkeys are kept. In password mode it powers the classic forgot-password flow.
- **User approval workflow** (optional) gates new accounts.
- **Home Assistant ingress** - when run as a Home Assistant app, requests from the Supervisor proxy are trusted by TCP peer address (never by header alone) and the HA user is linked to an Inkweld account by `POST /api/v1/auth/ingress`. A session is only valid for the HA user making the request.

### Security Measures

- **CORS** configuration via `ALLOWED_ORIGINS`, which is also the expected origin set for passkeys
- **CSRF protection** (origin checks) on state-changing requests
- **Content Security Policy** on the served `index.html`; scripts are allowed by hash/origin, so the built page contains no inline script (`utils/csp.ts`)
- **Rate limiting** on auth, passkey, recovery and OAuth endpoints (per client IP), and on AI generation and collaborator invitations (per account). The limits are fixed (not configurable); they are held in process memory on Bun and Node and in the `rate_limit_buckets` D1 table on Workers. See [API](./api.md#rate-limiting)
- **Live sync sockets follow the session**: a password change, disable, rejection or account deletion closes the account's sockets on Bun at once, and every member socket re-checks its session every 5 minutes (`SESSION_RECHECK_MS`) on both runtimes, so an expired or revoked token can't keep syncing on an open connection
- **Storage quotas** (optional) refuse new uploads, never edits, once an account is over its allowance
- **Usernames** of new accounts are 3 to 39 ASCII letters, digits, `-` and `_` and must differ from every existing username in more than letter case (`schemas/auth.schemas.ts`; the insert itself checks, so overlapping sign-ups can't both take a name), because a username names storage directories, R2 keys and Yjs document ids. Older accounts keep their usernames, and lookups and sign-in accept any stored name, but the storage adapters refuse a username or slug containing `/`, `\`, `..` or NUL (`utils/storage-segment.ts`; deleting such a project or account skips its files), MCP tools refuse a project whose username or slug contains `:`, and on disk a project slug is refused when an account whose username differs only in case or Unicode form already has it, since the two would share a directory on a case-insensitive file system

## Deployment Targets

```mermaid
%%{init: {'theme':'neutral'}}%%
graph TB
    subgraph Dev["Development"]
        DevBun["Bun Runtime<br/>Port 8333"]
        DevNG["Angular CLI<br/>Port 4200"]
    end

    subgraph Prod["Production Options"]
        BunProd["🚀 Bun Server<br/>(Primary)"]
        NodeProd["Node.js Server<br/>(Compatible)"]
        Docker["🐳 Docker Container<br/>(Recommended)"]
        CF["☁️ Cloudflare Workers<br/>(hosted inkweld.app)"]
    end

    subgraph Storage["Storage Backends"]
        SQLite[("SQLite")]
        D1[("D1 Database")]
        R2[("R2 Storage")]
    end

    BunProd --> SQLite
    NodeProd --> SQLite
    Docker --> SQLite
    CF --> D1
    CF --> R2

    style Dev fill:#e8f5e9,stroke:#2e7d32,stroke-width:2px
    style Prod fill:#e3f2fd,stroke:#1565c0,stroke-width:2px
    style Storage fill:#fff3e0,stroke:#f57c00,stroke-width:2px
    style BunProd fill:#bbdefb,stroke:#0d47a1,stroke-width:3px
    style Docker fill:#c8e6c9,stroke:#1b5e20,stroke-width:3px
```

### Bun (Primary)

```bash
cd backend
bun run dev          # Development
bun run build        # Production build into dist/
bun run start        # Production server (NODE_ENV=production)
```

### Node.js (Compatible)

```bash
cd backend
bun run build:node   # Transpile for Node
bun run start:node   # node dist/node-runner.js
```

### Cloudflare Workers

The hosted preview and production sites run here, deployed by CI (see [CI/CD](../admin-guide/ci-cd.md)). To deploy your own, use `bun run cloudflare:setup` and the `cloudflare:*` scripts described in [Getting Started](../getting-started.md#cloudflare-worker--durable-objects). `bun run build:worker` only validates the bundle (`wrangler deploy --dry-run`).

Requires:

- Durable Objects (`YJS_PROJECTS`) for WebSocket persistence
- A D1 database binding
- An R2 bucket (`STORAGE`) for media and other files

### Docker (Recommended for Production)

```bash
docker build -t inkweld .
docker run -p 8333:8333 -v inkweld_data:/data \
  -e SESSION_SECRET=$(openssl rand -hex 32) \
  -e WEBAUTHN_RP_ID=localhost \
  -e ALLOWED_ORIGINS=http://localhost:8333 \
  inkweld
```

Benefits:

- Single self-contained image with the frontend embedded
- Automatic migrations on startup
- Volume mounting for persistence
- Health check endpoint

## Build Pipeline

```mermaid
%%{init: {'theme':'neutral'}}%%
graph LR
    subgraph Dev["Development"]
        DevStart["npm run dev"]
        Concurrent["Concurrently"]
        AngularDev["Angular CLI<br/>:4200"]
        BunDev["Bun<br/>:8333"]

        DevStart --> Concurrent
        Concurrent --> AngularDev
        Concurrent --> BunDev
    end

    subgraph Prod["Production Build"]
        ProdBuild["Build Process"]

        FEBuild["Frontend Build<br/>(Angular + Vite)"]
        BEBuild["Backend Build<br/>(Bun optimize)"]

        FEDist["frontend/dist/"]
        BEDist["backend/dist/"]

        ProdBuild --> FEBuild
        ProdBuild --> BEBuild
        FEBuild --> FEDist
        BEBuild --> BEDist
    end

    subgraph Docker["Docker Multi-Stage"]
        Stage1["Stage 1:<br/>Frontend Build"]
        Stage2["Stage 2:<br/>Backend Build"]
        Stage3["Stage 3:<br/>Runtime Image"]

        Stage1 --> Stage2
        Stage2 --> Stage3
    end

    style Dev fill:#e8f5e9,stroke:#2e7d32,stroke-width:2px
    style Prod fill:#fff3e0,stroke:#f57c00,stroke-width:2px
    style Docker fill:#e1f5fe,stroke:#0277bd,stroke-width:2px
```

### Development

```bash
npm run dev  # Runs both frontend and backend
```

Powered by:

- **Concurrently** to run multiple processes
- **Angular CLI** dev server (port 4200)
- **Bun** runtime (port 8333)

### Production

```bash
# Frontend
cd frontend
bun run build
bun run compress-wasm  # Optional: Brotli-compress .wasm files

# Backend
cd backend
bun run build
```

Output:

- **frontend/dist/** - Angular production bundle
- **backend/dist/** - Bun-optimized backend code (the Docker image instead compiles a single `inkweld-server` binary with `bun compile`, ahead of time to machine code)

### Docker Build

Multi-stage Dockerfile:

1. **Frontend build** stage (Bun image with a Node binary for `ng build`; skipped when CI supplies a pre-built frontend)
2. **Backend build** stage (Bun) - embeds the frontend assets and compiles a standalone `./inkweld-server` binary with its native modules
3. **Runtime** stage (`debian:bookworm-slim`)
   - Runs `./inkweld-server`, not a Bun install
   - Copies the frontend dist and Drizzle migrations for auto-run
   - Non-root `inkweld` user and a health check on `/api/v1/health`

## Testing Strategy

### Frontend Tests

```bash
npm test          # Vitest unit tests
npm run e2e       # Playwright e2e tests
```

- **Unit tests** with Vitest and `vitest-mock-extended` (`*.spec.ts` next to the code)
- **E2E tests** in four groups: `e2e/local` (offline, no backend), `e2e/online` (real Bun backend), `e2e/mcp` and `e2e/screenshots`; each has its own `fixtures.ts`. Wrangler and Docker variants of the online suite run in CI
- **Mock API** handlers in `e2e/screenshots/mock-api/`
- **Screenshot tests** generate the documentation images

### Backend Tests

```bash
bun run test   # bun test --parallel
```

- **Unit tests** for services and utilities (`*.spec.ts` in `src/`, plus `backend/test/`)
- **Integration tests** call the Hono app directly (`app.request(...)`), with no HTTP server or Supertest
- **In-memory SQLite** for test isolation
- Rate limiting is disabled under `NODE_ENV=test`

## API Documentation

### OpenAPI Specification

Generated from code annotations:

```bash
cd backend
bun run generate:openapi
```

Output: `backend/openapi.json`

### Client Generation

Auto-generate TypeScript client for frontend:

```bash
cd backend
bun run generate:angular-client
```

Output: `frontend/src/api-client/`

**Never edit generated files manually.**

## Code Quality

### Linting

- **ESLint** with TypeScript support (lint rules only; it does not check formatting)
- **`bun fmt`** for formatting, with the Prettier config in each package. `bun run format` writes, `bun run format:check` (run by verify and CI) only reports
- **`npm run typecheck`** (`bun check`) type checks every project, including specs and e2e tests

### Git Hooks

[Husky](https://typicode.github.io/husky/) hooks live in `.husky/` and are installed by `bun install` (the `prepare` script):

- **pre-commit** runs `lint-staged` (`bun fmt` on staged frontend, backend and docs files, plus ESLint `--fix` on backend sources) and blocks an accidental `backend/package-lock.json`
- **pre-push** refuses direct pushes to `main` and checks the messages of the commits being pushed with commitlint (conventional commits). Merge commits are not checked, and neither are commits already on the local `origin/main` ref, such as ones a merge of `main` brings in. Without that ref (never fetched) the hook checks every non-merge commit since the remote branch's tip, so run `git fetch` if a commit from `main` blocks a push. A new branch, or a remote tip that isn't available locally, has the commits that are on no remote checked

### CI/CD

GitHub Actions workflow:

1. **Check** the code: lint, formatting, type check, and that the OpenAPI spec and client are up to date
2. **Test** packages, frontend and backend, then the e2e suites
3. **Build** the Docker images and publish them to GHCR as `:dev` (on main);
   release tags are published by a separate workflow
4. **Deploy** to Cloudflare: preview from `main`, production (inkweld.app)
   from the `production` branch — see [CI/CD](../admin-guide/ci-cd.md)

## Performance Considerations

### Frontend

- **Lazy loading** for routes
- **OnPush change detection** where appropriate
- **Service Worker** for offline support

### Backend

- **LevelDB handles and in-memory documents** are opened on demand and evicted when idle
- **Database indexing** on foreign keys
- **Pagination** for large result sets
- **WebSocket reconnect throttling** per document and account, to protect against reconnect storms

### Real-Time

- **Debounced updates** for UI refresh
- **Incremental sync** (only changed content)
- **Efficient CRDT** merging via Yjs
- **Binary encoding** over WebSocket

## Development Workflow

### Workspace Structure

```mermaid
%%{init: {'theme':'neutral'}}%%
graph TD
    Root["📦 inkweld/"]

    Root --> FE["🎨 frontend/<br/>(Angular App)"]
    Root --> BE["⚡ backend/<br/>(Bun/Hono API)"]
    Root --> PK["📦 packages/<br/>(shared libraries)"]
    Root --> Docs["📚 docs/"]
    Root --> Assets["🖼️ assets/<br/>(Demo covers)"]
    Root --> PKG["📄 package.json<br/>(Root scripts)"]

    Docs --> Site["📖 site/<br/>(Docusaurus)"]

    FE --> FESrc["src/ (specs sit next to code)"]
    FE --> FEE2E["e2e/"]

    BE --> BESrc["src/"]
    BE --> BETest["test/"]
    BE --> BEMig["drizzle/ (migrations)"]

    PK --> PKP["inkweld-prosemirror<br/>inkweld-presence<br/>inkweld-async<br/>inkweld-canvas<br/>inkweld-project-library"]

    style Root fill:#e3f2fd,stroke:#1565c0,stroke-width:3px
    style FE fill:#fff3e0,stroke:#f57c00,stroke-width:2px
    style BE fill:#f3e5f5,stroke:#7b1fa2,stroke-width:2px
    style Docs fill:#e8f5e9,stroke:#2e7d32,stroke-width:2px
    style Assets fill:#fce4ec,stroke:#c2185b,stroke-width:2px
```

### NPM Scripts (Root)

```bash
bun install          # Install all dependencies
npm run dev          # Start dev servers
npm test             # Run all tests
npm run lint         # Lint all code
npm run typecheck    # Type check every project (bun check)
```

`backend/data/` (or whatever `DATA_PATH` points at) is created at runtime and holds the SQLite file and per-project data; it is not part of the source tree.

### Git Workflow

1. Create feature branch
2. Make changes + add tests
3. Run `npm test`, `npm run lint` and `npm run typecheck`
4. Open PR
5. CI validates
6. Merge to main

## Extensibility

### Custom Worldbuilding Templates

Worldbuilding element schemas (templates) are edited in-app through the unified
interactive schema editor: the `WorldbuildingEditorComponent` renders a live
preview of the schema (`previewSchema` + `editMode` inputs) and the owning
`TemplateEditorPageComponent` applies the resulting `SchemaEditEvent`s to its
own schema state, autosaving via the `schemaChange` output.

The editor has two responsive layouts — a sidenav with sections on wide screens
and a stacked accordion on narrow ones. In edit mode **Template Details** is the
top tab/section (name, icon, description), followed by the schema's tabs and the
fixed Identity, Relationships, Media and Styling sections. Within the preview
you can:

- add/remove/reorder tabs and fields,
- edit each field's config inline (label, type, placeholder, options, …),
- rename a tab and pick its icon from a curated Material-icon picker that covers
  every built-in element-type icon (so existing schemas' icons are always
  available),
- edit the schema name/icon/description under Template Details,
- set the default appearance/image that new elements of this type get under
  Styling.

Changes save automatically; schema-design snapshots can be created and restored
from the snapshot button.

```typescript
interface ElementTypeSchema {
  id: string; // nanoid, used for all lookups
  name: string;
  icon: string; // Material icon name
  description: string;
  version: number; // bumped on each save, used for migrations
  tabs: TabSchema[];
  defaultValues?: Record<string, unknown>;
  defaultAppearance?: ElementAppearance; // menu/content backgrounds
  defaultImage?: string; // media:// reference or URL
  nameGeneratorId?: string; // project generator that rolls names
  createdAt?: string;
  updatedAt?: string;
}

interface TabSchema {
  key: string;
  label: string;
  icon?: string;
  order?: number;
  fields: FieldSchema[];
}

interface FieldSchema {
  key: string;
  label: string;
  type:
    | 'text'
    | 'textarea'
    | 'number'
    | 'date'
    | 'select'
    | 'multiselect'
    | 'array'
    | 'checkbox'
    | 'relationship';
  placeholder?: string;
  description?: string;
  defaultValue?: unknown;
  options?: string[] | { value: string; label: string }[];
  validation?: FieldValidation;
  layout?: { span?: number; order?: number };
  generatorId?: string; // text fields: project generator offered beside the field
  // Relationship fields only
  targetSchemaId?: string; // schema the linked element must have; unset = any
  multiple?: boolean;
  inverseLabel?: string; // label for the backlink direction
  relationshipTypeId?: string; // the auto-managed relationship type
}
```

### Plugin System (Future)

Consider:

- Custom document types
- Export format plugins
- Theme customization
- Integration hooks (Discord, Slack)

## Next Steps

- Review [API documentation](/api)
- Read [deployment guide](../installation/docker)
- Check the [user guide](/user-guide/)
- Explore the [features](/features)
