# Sync services: agent notes

The rules in the root and `frontend/AGENTS.md` still apply. Local document
databases are profile-scoped: see `services/core/AGENTS.md`.

## Starting offline

A socket that never connected has no y-websocket reconnect loop and no
online/visibility handlers, so the first handshake's failure must not be the
end. `YjsElementSyncProvider` and `DocumentService` (open editors) retry it
with `ReconnectScheduler` (`reconnect-scheduler.ts`: equal-jitter backoff to
60 s, waits for `online` while the browser is offline, one attempt at a time,
stops on a hard denial or teardown). `WorldbuildingService` keeps the document
of every element that was read, and an export or a publication reads them all,
so there one scheduler retries for all of them, four sockets at a time. Those
that were only read get at most 100 sockets this way: a browser opens 200 to
255, and without room a chapter would not sync.
`SystemConfigService` (features), `UserService` (`/users/me`) and
`VersionCompatibilityService` (`/health`) re-run a fetch that failed at
startup the same way, only for server profiles. These three check
`destroyRef.destroyed` before starting a scheduler: the fetch can fail after
the service is gone (a spec's TestBed reset), and nothing would ever stop a
scheduler started then.
A server out of reach (a home server while away, VPN off) often doesn't
refuse: requests and sockets just hang, for minutes. So nothing that a page
waits for may go without a limit. `UserService` waits 4 s when the user is
remembered, and a project whose tree is on the device 3 s. So does a
worldbuilding element whose content is on the device; one that isn't here waits
10 s, and none waits while another one has been left without an answer for 3 s.
`createAuthenticatedWebsocketProvider` gives a handshake up after 30 s, so that
the next attempt can start.
An unreachable `/health` leaves compatibility unknown; never store it as
incompatible, or `syncBlocked` keeps every connection local after the network
is back. `createAuthenticatedWebsocketProvider` destroys its provider on any
failure before auth (including a socket that closes without opening), so a
failed attempt never leaves an unauthenticated loop behind.

**Every provider from `createAuthenticatedWebsocketProvider` also needs
`setupReauthentication`.** y-websocket reconnects on its own after any drop
but never resends the token; the server closes that socket as `auth-timeout`
(a transient 45xx close), y-websocket reconnects again, and the loop costs a
Worker request, a Durable Object request and an alarm every ~10 s per open
document until the tab is closed.

## Role changes

A project opens from the cached copy, so `project().access` can be out of
date. `ProjectService.refreshProject` asks the server and reports the answer on
`accessUpdates$`, which `ProjectStateService` puts on the open project; a 403
or 404 from Inkweld itself makes a collaborator's copy read-only (never the
owner's); a proxy's 404 for a stopped server is an outage. It runs after
every open from the cache and on the elements provider's `recheckAccess$`: when
a dropped socket has synced again (the server drops a user's sockets when their
role changes) and when the server refuses the user.

## Version gate

An older build that receives Yjs data a newer protocol wrote can delete that
content for everyone (an old ProseMirror binding rewrites the document to match
the view it could render). So no build syncs with another sync protocol:

- **Server sockets**: `createAuthenticatedWebsocketProvider` adds
  `syncProtocol` and `clientVersion` to every socket URL
  (`core/sync-protocol.ts`, `withSyncClientParams`), ahead of `documentId`.
  The server refuses a mismatch with `access-denied:version-mismatch` (a hard
  denial), and the provider reports it through `reportSyncVersionMismatch()`;
  `VersionCompatibilityService` then re-checks `/health` and looks for an app
  update. This is what covers the window before `/health` has answered.
- **Cloud Sync**: no server, so the folder carries `/sync-protocol.json`
  (`cloud-sync/cloud-sync-protocol.ts`; no file means protocol 1), checked before every full pass and at
  most once a minute before a project sync. A build older than the marker
  stops with status `outdated` (only "Sync now" checks again); a newer one
  raises it. Builds from before the marker ignore it, so a protocol bump must
  also keep them away from what the new protocol writes (new file paths, say).
- **Other windows of the same browser**: all builds open the same IndexedDB
  databases, so no socket is involved. Each build raises the localStorage
  marker `inkweld-newest-sync-protocol` (`core/protocol-marker.ts`) before it
  starts, and never lowers it. A build that finds a higher number starts
  nothing but a notice that asks for a reload; one that is running when the
  number rises is destroyed 1 s later and replaced by that notice
  (`app/start-app.ts`, `components/outdated-window/`). It never reloads by
  itself, so a rolled-back installation can't loop: after a reload the notice
  offers to go on with the older build, which lowers the marker until a newer
  build starts again. Builds up to 1.0.0-beta.11 don't know the marker.

`CLIENT_PROTOCOL_VERSION` and the backend's `PROTOCOL_VERSION` must be bumped
together.

The project Trash (`trash` map of the elements doc) was added **without** a
bump, on purpose: older builds see a trashed element as deleted, so until they
update they may drop links to it (a relationship field edited there, pins on a
canvas open there). Nothing they could do loses the element or its documents,
and a bump would have stopped every older build from syncing at all. See
"The Trash" in `docs/site/docs/developer/architecture.md`.

The project home page (`homePage` in the `projectMeta` map, one JSON string,
model in `models/home-page.ts`) needed no bump either: older builds ignore the
key and show the default page. A new block type can be added the same way,
because `parseHomePage()` drops blocks it doesn't know. An older build that
then edits and saves the page loses those blocks, though, as a save replaces
the whole page.

## Which project a copy is of

Another project can be at the address of a copy by now
(`services/core/AGENTS.md`, "A copy follows its project").

- Build the address of a sync socket with `SyncAddressService.socketUrl()`. It
  names the project that the copy is of, and the server refuses it with
  `access-denied:other-project` when another one is there. That is a hard denial;
  `recheckAccess$` lets `ProjectService.refreshProject` find out where the
  project is.
- `SyncQueueService` knows projects by their id, since the address can change
  while one waits.
- With Cloud Sync `isOfAnotherProject()` compares the writers of the two trees
  before anything is merged, and `CloudCopiesService` decides about the copy.
- A copy may only go by itself if everything in it was sent.
  `UnsentEditsService` notes edits as they are made; a copy from before it did so
  counts as not sent (`ProjectCopy.notesEdits`).

## Lists in the elements document

Every top-level array of the elements doc (`elements`, `relationships`,
`schemas`, `publishPlans`, tags, ...) is read and written through `rows.ts` in
`@inkweld/project-library`: `readElementRows` / `writeElementRows` for
`elements`, `readRows` / `writeRows` for the rest. **Never empty an array and
insert the whole list again**: two devices that do so at the same moment, or
offline, merge into two copies of everything.

- Writers touch only the rows that changed. A row moved or edited is still
  deleted and inserted, so two edits of the _same_ row leave two copies.
- Readers make one row of the copies, by the same rules on every client and on
  the server (top of `rows.ts` and of `row-changes.ts`). A row notes when each
  of its parts was changed last (`changed`), and the copy with the later change
  gives the part. Where the notes don't tell, the first copy counts, and for
  `elements` the one with the highest `version`; the place in the tree is that
  of the copy with the most `moves`. The next write of the list stores the one
  row, which is also how projects duplicated by older builds heal. **Changing
  these rules needs care**: until everyone has updated, two builds then show two
  different trees, and each deletes copies the other one counts on.
- **Nothing else may change a stored row.** One that is replaced by hand has no
  notes, so it loses to any other copy. For one element there is
  `updateElementRow`, for one row of another list `writeRow`.
- **An editor that holds a row while somebody works on it** saves
  `changesOnTop(loaded, edited, stored)`, never what it holds. Everything in
  which that differs from the stored row would be noted as changed just now, so
  saving a new name would undo what a co-author did to the rest meanwhile.
  Templates, generators, calendars and the home page do this.
- **Things in a list are told apart** by their `key`, `id`, `text` or `value`,
  and what one of them says about itself is one part. So a new kind of list in a
  row needs ids that stay the same, also when it is loaded again: with new ones
  each time, a join has everything twice.
- The folder of an element is the one `parentId` names; the array's sequence
  is the order within a folder. The stored `order` can repeat, and after a
  merge even decrease: rows whose `order` alone changed are not rewritten.
  `readElementRows` fills in the index.
- What people type into the pages of a publish plan is not in its row but in the
  `planTexts` map (`plan-texts.ts`): use `readPlanRows` and `writePlanRows` for
  `publishPlans`. No release could edit these texts while they were in the row,
  so this needed no protocol bump.
- **`projectMeta` keeps one value per key.** A new title and a new description
  don't get in each other's way, but what people put together piece by piece
  must not be one text in it: the pins and the home page are rows of the
  `projectLists` array (`project-lists.ts`), read and written by
  `project-meta.ts`, which stores only what differs. Setting the same value
  again would win over somebody else's change.
- No sync protocol bump: older builds read what this writes. One that is still
  open replaces the whole list with each edit, so an edit made at the same
  moment elsewhere can lose to its copy, but updated clients never show
  duplicates.

## Bulk sync fast path (document revision manifest)

Design: `docs/site/docs/developer/architecture.md` → "Bulk Sync Fast Path".
"Sync All" first asks `GET /api/v1/projects/:username/:slug/docs/sync-manifest`
which documents changed, instead of opening one WebSocket per document. The
server side (revision tokens on Bun and Workers) is in `backend/AGENTS.md` and
`backend/src/durable-objects/AGENTS.md`.

- `DocumentSyncPlannerService` skips a document only when the manifest revision
  is unchanged **and** the local Yjs state digest still matches the checkpoint
  stored in `DocumentSyncStateService` (IndexedDB) — i.e. no local edits since
  the last sync. The digest (`utils/yjs-state-digest.ts`) encodes a Yjs
  _snapshot_ (state vector + delete set): **a state vector alone does not
  change on a delete-only edit**, so text removed offline would never be
  pushed. Missing manifest, unknown revision, changed revision, changed
  digest, or an unreadable local state all force a sync.
- Checkpoints are only written when the revision is **identical before and
  after** the sync run, so a concurrent collaborator edit can never be recorded
  as synced. `before === null` (manifest unavailable) disables checkpointing.
- `revision: null` means "never persisted, nothing to pull"; `unknown: true`
  means "could not read, sync it". Do not collapse these two.
- Revision tokens are opaque and **not comparable across runtimes**; a client
  only ever compares a token to one from the same server.
- The manifest lists the tree, chapters and entries, the Trash included, under
  the server's names for them (`serverDocumentId`: no `worldbuilding:` in
  front). Older servers list only the chapters outside the Trash. The planner
  tells the two apart by whether the tree is in the list.

The planner is deliberately conservative: a bug can only cause extra syncs,
never a missed edit. Keep it that way.

## Opening a document that isn't on this device

`DocumentSyncService` fetches that one document and shows it; the rest of the
project follows in the background. Never make the page wait for
`SyncQueueService.syncAllProjects()`: it opens a socket for every worldbuilding
entry, so the wait grows with the project, and it ends only once every project
that waits is done.

## Bringing whole projects to this device

Design: `docs/site/docs/developer/architecture.md` → "Bringing Projects to a
Device". `SyncQueueService` does it, one project after the other.

- **A stage must not lose a failure.** Whatever could not be synced counts in
  `ProjectSyncStatus.unsynced`, and a project is `Completed` only when nothing
  is missing. Whoever calls `syncDocumentsToServer()` or
  `syncWorldbuildingToServerBatch()` compares what came back with what was asked
  for; neither of them rejects.
- A new stage begins with `enter()`, and work that takes long asks `isWanted()`
  in between: somebody may have cancelled the sync, or taken the project off
  this device and downloaded it again.
- A download is marked with `ProjectActivationService.beginDownload()` **before**
  anything of it is asked for, also when the local copy is only replaced
  (`resetLocalData`). A mark that stays is why the app goes on with it later, so
  only a complete sync or Cancel calls `endDownload()`, and only for the download
  that it began with: a reset meanwhile asks for a new one.

## Before a book or an archive is made

Both are made from the copies on this device, so they call
`DocumentRefreshService.refresh()` first. It never rejects: each document ends
up as `current`, `stored` (an older copy may be all there is) or `missing`, and
the caller has to name those that aren't current.

- **Never open a document's database to find out whether the document is here.**
  Opening one creates it, and from then on a chapter that never reached this
  device counts as an empty one. Ask `DocumentService.hasLocalContent()`;
  `getYDoc()` and `getDocumentContent()` do so themselves and return `null`.
- `reached: false` means that the server gave nothing at all. Don't ask it for
  media or snapshots then: each request may take half a minute to fail.

## Sending a whole project

Design: `docs/site/docs/developer/architecture.md` → "Sending a Whole Project".

- **Only `ProjectUploadService.send()` may call a project moved, sent or safe
  to delete.** A finished handshake proves nothing, because the server drops a
  viewer's edits and messages over its limits without a reply. `confirm` in
  `DocumentService` asks for the server's own copy and compares.
- `reached: false` means that the server couldn't be asked: `missing` is then
  what isn't known to be there, even when it is empty.
- `projectId` in a checkpoint is the id of the server's project that confirmed
  the document. Never replace it with the address: a project deleted and made
  again at the same address holds nothing yet. Checkpoints of older versions
  have none and count as not confirmed.
- A checkpoint says what the server held when it was asked, and an older backup
  may have taken its place since. So `findUnconfirmed` also compares
  `heldRevision` with the manifest of now. That revision can include changes of
  others which this device doesn't have: it says what is safe on the server,
  never what the bulk sync can skip (that is `serverRevision`).
- **Every button that deletes the copy on this device** gives the confirmation
  dialog a `check` from `LocalCopyCheckService`. The answer may need typing but
  must stay possible: the server may be gone for good.
- Both services bring `DocumentService` and the whole editor with them, so the
  app shell loads them with `import()` only (as `BackgroundSyncService` does).

## What couldn't be sent at once

Chapters and entries have a connection only while they are open. What is
written in one that is closed before the connection returns goes out like this:

- `UnsentEditsService` follows the open project and notes edits as `editedAt` in
  the checkpoints, at most every 10 s for a document. It listens to the
  `localEdit$` streams, so code that writes to a document without an editor has
  to report it there (`DocumentAccess` does).
- `setMany` keeps `editedAt` unless the server was asked (`projectId`) in a sync
  that began after the edit. Therefore `syncedAt` is the time when a sync began.
- 5 s after the project has connected, `ProjectUploadService.sendChanges()`
  sends what is noted, and also what the manifest lacks or has in another state
  than the checkpoint says: the server may have lost it. It goes by the manifest
  and the checkpoints alone, so a project without changes takes two requests.
  The tree and open chapters are left to their own connections.
  The owner's snapshots that are still `synced: false` go last, so a snapshot
  that can't be sent when it is made needs no try of its own.
- An edit without a connection also sets `contentPending`, so the project is
  sent when the app starts or the connection returns, even if nobody opens it.
