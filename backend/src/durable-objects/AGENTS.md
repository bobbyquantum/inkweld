# Durable Objects (Cloudflare Workers): agent notes

`yjs-project.do.ts` is one Durable Object per `username:slug` holding all of
the project's Yjs documents; `yjs-do-storage.ts` persists update frames and
compacted snapshots. Overview: `docs/site/docs/developer/architecture.md` →
"Server Real-Time Layer".

- **Everything has to fit into an isolate of 128 MB, however much is stored.**
  Six minutes of drawing once left 343 rows with 113 MB for a document of
  2.4 MB, and nobody could open the project any more. So read rows
  `LIST_PAGE_SIZE` at a time (`pagePrefix` in `do-storage.ts`), never with a
  `list` that has no limit, and don't walk over pages with a function that
  still holds one while it waits for the next (as `forEachPage` of
  `@inkweld/async` takes care not to).
- **A document gets a new snapshot after 50 rows or 8 MB of rows**
  (`DocCompactor` in `yjs-do-compactor.ts`), one at a time. An update that is
  too large for a stored value (`STORED_VALUE_LIMIT`), like the first one of a
  large project that was made offline, is stored as a snapshot at once. Until
  that has been written, `noteUnsaved` tells the devices that the server holds
  something only in memory.
- **A snapshot has any size** (`yjs-do-snapshot.ts`): one row `snapshot`, or
  parts named by the row `snapshot-parts`, which is written last. A write that
  is cut off anywhere leaves the snapshot before it. Ask `forEachSnapshot`,
  `hasSnapshot` and `isSnapshotRow`, never the row `snapshot` itself.
- **Hand `put` a copy (`slice()`), never a view of a larger buffer**: the whole
  buffer is stored. Renamed projects took a hundred times their size that way.
  `StorageDouble` (`test/do-storage-double.ts`) does the same, and refuses what
  the real storage refuses; use it for tests of what is stored.
- **Persist only sync update frames** (`isSyncUpdateFrame`), never the
  sync-step-2 reply each connecting client receives. Storing that reply wrote
  a full copy of the document per connection and moved the revision token, so
  no document could ever be skipped by the bulk sync planner.
- **Update rows are written in batches** (`yjs-do-write-batch.ts`): the
  first update after a pause at once, later ones held until a second has
  passed since the last write and merged into one row. A timer runs only
  while updates are held, so an isolated edit doesn't delay hibernation.
  Anything that reads the rows or must not lose an edit writes
  the batches first (`flushWrites`): `GET /api/revisions` and the storage
  diagnostics (`FLUSH_BEFORE_ROUTES`), every HTTP `POST` before it answers
  (no client holds an MCP edit to send again), a closing socket's document,
  and the rename lock before the copy. `dropDocuments` discards what is
  collected, so call `flushWrites` before it unless storage is being wiped
  (`test/yjs-do-write-batch-do.test.ts`).
- **Pass the socket as the origin** to `WSSharedDoc.update(message, ws)` and
  `notify(listener, ws)` (y-durableobjects 2.x). The step 2 answering a
  socket's step 1 then goes to that socket only, and an update reaches every
  socket but its sender. Without it, every socket on the document got a copy
  of each step 2 (`test/yjs-do-sync-origin.test.ts`).
- **Replay stored rows with `applyPersistedFrame`**
  (`utils/yjs-persisted-frame.ts`), not `WSSharedDoc.update()`, which throws
  when Yjs refuses an update. `loadAndReplay` purges a row whose applier
  throws, so only rows that don't decode are purged; one Yjs refuses is
  logged and kept, as under y-durableobjects 1.x.
- **Re-attach hibernated sockets before the document changes.** After a wake,
  `this.connections` and the documents are empty but the sockets are still
  open. `loadDocument` subscribes every open, authenticated socket of that
  document (`attachDetachedSockets`) whichever event woke the object, an HTTP
  request (MCP writes) included, and a connection recorded without a document
  (a presence frame or close event wakes with `skipDocLoad`) is attached on
  its next document frame. A frame that still finds no document closes the
  socket with 4500 so the client resyncs. Never drop it: when frames were
  dropped, the app edited a copy the server never saw while MCP edited the
  server's, and the two whole-array element rewrites merged into duplicated
  folders on refresh (`test/yjs-do-wake-reattach.test.ts`).
- **What the object knows about a socket has to survive a sleep**, which begins
  after a few quiet seconds: put it into the socket's attachment, through
  `updateAttachment`, never only into a map. The words that somebody has
  written (`WritingStretch`) stand there until they are recorded. Count them
  when the updates are applied (`WordLedger`), not when the socket closes: the
  document is seldom in memory then, and a co-author may have changed it.
  Who is there (`PresenceSession`) stands there too: an app says Hello only when
  it connects, so the object fills `ProjectPresenceService` again from its
  sockets whenever it wakes up (`test/yjs-do-presence.test.ts`). An attachment
  holds 16 KB, so leave out what can be long.
- **A socket that the object has closed counts for nothing any more.** A close
  takes both sides: until the app agrees, the runtime goes on handing over what
  it sends, and the attachment still holds the rights it had. So
  `webSocketMessage` looks at `readyState` before anything else
  (`test/yjs-do-closed-socket.test.ts`).
- **What follows a document is attached in `loadDocument`**, never when somebody
  signs in: after a sleep the sockets are still open and nobody signs in again.
  The activity feed fell silent that way after half a minute without a change
  (`test/yjs-do-element-activity.test.ts`).
- **Revision tokens** (`GET /api/revisions`, used by the sync manifest) are the
  newest `update:*` row key, or, once compaction has removed them all, the
  unique `doc:<id>:revision` marker `compact()` writes with each snapshot
  (`YjsDocStorage.readRevision`). Both are read with one bounded reverse scan;
  no document is loaded. **Never use the fixed `snapshot` key as the token**:
  every compaction overwrites it, so a token would repeat after
  `snapshot → edit → compaction` and a changed document be skipped. A snapshot
  with no marker (written before markers existed) gets a fresh one backfilled
  on first read; only if that write fails is it reported `unknown`. Tokens are
  not comparable with the Bun server's.
- `POST /api/destroy` accepts the project owner **or an active site admin**
  (`isActiveSiteAdmin` in `utils/project-access.ts`). Without that, an admin
  account deletion would leave the object, and a re-registered username would
  inherit its documents. The object also refuses a disabled owner's token, so
  account deletion must never reserve the account by disabling it.
- `POST /api/document` with `yUpdate` can also carry `mirrorCanvas`, a canvas to
  mirror onto its element once the update is applied. The object has the merged
  document, which a Worker's copy doesn't (`CommitOptions` in
  `services/yjs-document-access.ts`).
- `POST /api/document` with `relationships: { action: 'reconcile', fields }`
  makes relationship fields link exactly `desiredIds`: the object plans with
  `planRelationshipFieldLinks` against its shared document and applies the
  plan in the same synchronous transaction, then answers with what it added
  and removed. MCP `update_worldbuilding` on Workers uses it so that two
  concurrent writes of a `multiple: false` field can't each add a link; a
  plan made on a Worker's copy could (`utils/relationship-field-reconcile.ts`,
  `test/yjs-do-relationship-reconcile.test.ts`). Keep the read and the write
  free of any `await` between them.
- The object's name is `username:slug` and its rows are keyed
  `doc:username:slug:…`, so a rename copies them to the object of the new
  slug. The Worker drives `/api/rename/*` on both objects
  (`utils/project-durable-object.ts`): lock the old object (closes sockets,
  refuses new ones and HTTP reads with 423, skips and waits for compactions),
  empty the new one, page the rows across with their keys rewritten
  (`yjs-do-transfer.ts`), and wipe the old object once the database has the
  new slug. Each step is authorized by `resolveProjectRenameAccess`, which
  finds the project under either slug and refuses when both name a project.
  The lock lapses after 5 minutes, so a rename that dies half-way cannot leave
  a project unusable.
- `GET /api/storage-size` reads the SQLite `databaseSize` (one property, no
  row reads) and only pages every key when the object has no `sql` API. The
  storage meter calls it once per owned project, so keep it cheap.
- `GET /api/documents` returns several element documents in one request
  (`YjsWorkerService.getElementDocuments`, at most `MAX_BATCH_DOCUMENTS`).
  It takes element ids, never document ids, so a caller can only name this
  project's documents. Use it instead of one `GET /api/document` per element.
