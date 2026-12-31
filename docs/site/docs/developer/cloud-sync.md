---
sidebar_position: 5
title: Cloud Sync
---

# Cloud Sync

Cloud Sync is Inkweld's third storage mode, alongside Browser mode and Realtime
Sync (an Inkweld server). The user's own cloud storage holds a mirror of their
projects, so they can move between devices without an Inkweld server or an
Inkweld account. Identity comes from the provider account.

Dropbox, Google Drive and Nextcloud (WebDAV) are wired today. The design is
provider-neutral so OneDrive and S3-compatible stores can be added as adapters.

## How it fits the app

- `StorageConfigType` gains a third value, `cloud`. Everywhere the frontend
  decides between "talk to an Inkweld server" and "use browser storage", cloud
  mode takes the browser-storage path (`isLocalOrCloudMode`). Project
  activation treats cloud like server mode: projects from other devices appear
  as cards and are pulled in full only when activated.
- Each connected account gets its own storage context, prefixed
  `cloud-<provider>-<accountHash>:`, so two accounts on one browser never mix.
- Dropbox OAuth uses PKCE in the browser; Google uses the token flow (see
  [Sign-in without a refresh token](#sign-in-without-a-refresh-token)). There
  is no client secret anywhere in the frontend. Dropbox uses "App folder"
  access, so Inkweld can only see its own folder.
- Nextcloud has no usable OAuth for public clients (its OAuth2 server needs a
  client secret, and neither it nor Login Flow v2 sends CORS headers), so the
  user supplies a server address and a per-app password instead. Credentials
  are sent as HTTP basic auth over WebDAV and never expire on their own, so
  `normalizeNextcloudServerUrl` rejects anything but HTTPS except loopback
  hosts used for local development.
- **Nextcloud quirks handled by the adapter.** A `PUT` into a folder that does
  not exist answers `404` (RFC 4918 says `409`); both trigger folder creation
  and one retry. The store remembers every folder it has created or listed so
  later files in the same folder cost a single request; without that a first
  sync pays one failed `PUT` plus one `MKCOL` per ancestor for every file.
  `ETag`/`OC-ETag` on a `PUT` response is only readable when the CORS layer
  exposes it; when it is missing the store falls back to a `PROPFIND` for the
  version. A web server that compresses an answer adds a suffix to its `ETag`
  (`-gzip`, `-zstd`), which `normalizeEtag` takes off again: Nextcloud refuses
  an `If-Match` that has it. Nextcloud sends no `Cache-Control`, so every
  request goes out with `cache: 'no-store'`, or the browser would answer with
  its own old copy for hours. Expect a first sync of a few hundred files to take
  minutes on a server with slow round trips.

## Profiles on the device

Every storage configuration is presented to the user as a **profile**: one
author identity on one backend. `ProfileManagerService`
(`services/core/profile-manager.service.ts`) is the single place that
switches, removes, resets, and describes them; the profiles dialog, the
user-menu switcher and the Profile settings tab are thin views over it.

- **Ids.** The first Browser profile keeps the legacy id `local`; further ones
  are `local-<hash(username)>`. The first profile on a server takes
  `hash(serverUrl)` (scheme, host and port) and a second author on the same
  server `<hash(serverUrl)>-<hash(username)>`, as long as those ids are free.
  Profiles are matched to a server by its full address, path included, so a
  second server on the same host (or one whose hash is already taken) gets
  unused ids of its own, built from hashes of its full address, instead of
  the existing profiles; an id never changes once assigned. Cloud
  profiles are `cloud-<provider>-<hash(accountId)>`. Each id is its own
  storage prefix, so profiles never share IndexedDB databases, localStorage
  keys or tokens.
- **Login binding.** `StorageContextService.adoptServerLogin` runs after every
  server login. If the active server profile has no user or the same user,
  the profile is updated in place. If a different author logs in, the login
  is moved to that author's profile (found or created), the auth token is
  carried across, and the app reloads into the new storage context. The
  migration dialog avoids the fork by passing the username to
  `configureServerMode` before logging in.
- **Remove** first sends what only this device has, and names in its question
  what it couldn't send
  ([Sending a Whole Project](./architecture.md#sending-a-whole-project)). It
  then clears the profile's credentials (auth token or cloud token),
  deletes every IndexedDB database and localStorage key under its prefix
  (first closing this tab's cached connections to an inactive profile's
  databases, which would block the delete), then removes the configuration. Remote data is never touched. If the
  active profile goes, the most recently used remaining one becomes active;
  with none left the app returns to the welcome screen.
- **Storage scan** (`StorageContextService.describeContextData` and
  `findOrphanedData`) lists what each prefix holds and finds prefixes that
  no configuration owns any more, so leftovers can be cleaned up.
- **Connecting a cloud account** never adopts a profile silently. When the
  folder already has authors, `CloudSyncConnectService` returns
  `choose-profile` and the welcome screen offers each author (with a project
  count) or "Add a new profile". Continuing as an author creates or finds the
  local profile for that username (`cloud-<provider>-<hash>` for the first
  author, `-<hash(username)>` appended for further ones), copies the account's
  provider tokens to it, and reloads. Adding an author appends to the
  manifest's `profiles` with optimistic concurrency.
- **Upgrading into an account that already has this author** compares the
  source's project slugs with the author's slugs in the manifest, when the
  account is connected and again right before the copy (another device may have
  added a project meanwhile). Clashing projects get a new address on the
  welcome screen before anything is copied, and the copies are stored under it.
  A project that was deleted counts as a clash only if its deletion is dated in
  the future, by a device whose clock is ahead. The source profile is never
  modified.
- **Upgrading an author who already has a profile for this account on the
  device** is refused, because two profiles can't be merged. So is copying to a
  storage prefix that holds records no profile owns. The welcome screen says
  what to do instead, and nothing is changed.
- **Upgrade** (Browser to cloud) adds the new profile last. The setup page
  lists the author in the manifest (`CloudSyncConnectService.registerAuthor`);
  then `ProfileManagerService.upgradeInto` has
  `StorageContextService.cloneContextData` copy the source to the storage
  prefix of the profile still to be added and read it back, and only then adds
  the profile, switches to it and records the move, in one synchronous step.
  The app reloads into the new profile. Whatever fails before that step, or a
  closed tab, leaves the app in the untouched Browser profile. The author keeps
  the same username so project paths match (the welcome screen shows it
  read-only). A Browser placeholder name (`Local User`) is replaced by the
  account's name.
- **What an upgrade copies** is what belongs to the projects on the source's
  list: their Yjs databases and localStorage keys, their records in the shared
  databases `inkweld-media`, `inkweld-snapshots` and `documentCache`, the
  author's picture and the profile's settings. What this device noted about the
  old profile stays behind: deletion records (one would delete that project
  from the cloud and from every other device at the first sync), sync marks,
  activations and caches. So does what a deleted project left in storage, which
  would be merged into a project with the same address. The copies are dated
  now, in their old order, so an older deletion in the manifest can't win over
  them, and they are activated (`activateProjectsInContext`), so the engine's
  first full pass pushes every project to the cloud folder.
- **An upgrade that was cut off** starts over. While a copy runs, the key
  `inkweld-unfinished-copy` stands under the target prefix. It stays after a
  failed one, in case clearing up failed as well. The next attempt
  clears that prefix only if the key is there and no profile has its id
  (`discardUnfinishedCopy`), and saving the configuration removes the key for
  every profile in it.
- **After an upgrade** the Browser profile stays, with a note of the move,
  until the user removes it. Another window that still has it open goes on
  writing there. What it wrote during the copy may be missing in the new
  profile, too, so it says both and asks whether to switch
  (`StorageContextService.movedMeanwhile`, set from the `storage` event). After
  a move to a server, which takes projects off the old bookshelf, it asks only
  if the open project is among them, and says that writing in it leads nowhere.
- **Which bookshelf is the current one** is said by
  `MovedProjectsBannerComponent` on the home page: in the Browser profile for
  as long as it exists (removing the Cloud Sync profile leads back to it), in
  the new profile until it is dismissed. Upgrading the same Browser profile
  into the same account again (`migratedTo`) first offers to continue as the
  author there, without copying.
- **The pending upgrade** is remembered in sessionStorage across the OAuth
  redirect. The welcome screen honours it only on a visit that names it
  (`?upgradeFrom=`, also in the link back from a cancelled sign-in) or returns
  from a provider (`?cloud=`); any other visit drops a leftover one. While
  upgrading, the welcome screen ("Connect to sync") offers only where the
  profile can move up to (`AppModePolicyService.upgradeTargets`), never a new
  Browser profile.
- **Upgrading to a server** is the profile manager's guided move (sign in,
  pick projects, copy, sync), also when it is chosen on the welcome screen:
  that opens the profile manager on its server form
  (`{ view: 'add-server', sourceProfileId }`, the profile being upgraded)
  rather than adding a bare server profile, which would leave the projects
  behind. The move reads the source profile by its id (`MigrationService`
  and `LocalProjectService.getProjectsInConfig`), because the sign-in has
  already made the server profile active and the source need not be the
  first Browser profile (`local`). Its media is copied database to database
  (`LocalStorageService.copyProjectMediaBetweenProfiles`), which closes the
  connections it opened afterwards. A Cloud Sync project moves only once a
  full sync pass has finished on this device: it must be activated
  (`ProjectActivationService.isActivatedInConfig`) and its last pass must
  have finished (`CloudSyncStateService.hasRecordInConfig` on
  `syncCompletePath`, a local-only record each `syncProject` pass clears
  when it starts and writes when it ends; a cover-only adoption never
  writes it). Activation alone isn't enough, because opening a project
  records it before the download runs, and an earlier finished pass isn't
  either, because a later one can fail after pulling new elements but
  before their documents. A project "Connect to sync" named that is no longer on the
  device stops the move. A moved project's cover is queued as a pending cover upload
  (creating the project doesn't send it) and the project is activated in
  the server profile straight away, so it opens before the server has it.
  Then the copies are sent completely
  ([Sending a Whole Project](./architecture.md#sending-a-whole-project)). A
  project is marked migrated in its source profile, and leaves its list, only
  when the server has all of it. Otherwise the dialog names what is missing and
  offers another try, and the server profile goes on sending the rest.
- **Migration history** is recorded with `StorageContextService.recordMigration`
  when projects are copied from one profile to another (e.g. Browser to a
  server): both configurations get a `MigrationRecord` with the other side's
  id and name, the username used on the destination, the project count and a
  timestamp. The profiles list renders it as a one-line history.
- The server a hosted build ships with is re-created on every load, so it is
  shown as **built in** and cannot be removed.

## Remote layout

Everything lives inside the provider app folder:

```
/manifest.json
/sync-protocol.json                             newest sync protocol that wrote here (absent = 1)
/projects/<username>/<slug>/project.json        title, description, dates (last writer wins)
/projects/<username>/<slug>/elements.yjs        full Yjs state of the elements doc
/projects/<username>/<slug>/documents/<id>.yjs  prose documents (ITEM elements)
/projects/<username>/<slug>/worldbuilding/<id>.yjs
/projects/<username>/<slug>/snapshots/<id>/<snapshotId>.json  version history entries
/projects/<username>/<slug>/media.json          media index: mime type, filename, size
/projects/<username>/<slug>/media/<mediaId>     raw blob bytes
```

Yjs files contain `Y.encodeStateAsUpdate(doc)`. Merging is `Y.applyUpdate`, so
two devices that edited the same document before either synced converge
without a conflict dialog. Canvas, timeline and relationship-chart data live
inside the elements doc, so these files cover a whole project.

Usernames, slugs and ids become path segments through `safePathSegment`
(`cloud-sync-layout.ts`), which throws on an empty segment, `.`, `..`, or one
containing `/`, `\` or NUL, so a crafted id can't reach outside its project
folder.

Names must also be ones that Windows allows, so no colon, because a Nextcloud
can be set to refuse any other. Earlier versions kept snapshots under
`snapshots/<username>:<slug>:<id>/`. Those files stay there, and are found by
their own id.

### The sync protocol marker

`/sync-protocol.json` (`{ "protocol": <n> }`) records the newest sync protocol
(`CLIENT_PROTOCOL_VERSION`) that has written to the folder. Every full pass
reads it first, and a project sync re-reads it at most once a minute. A build
whose protocol is lower, or that can't read the marker, stops before reading
anything else and shows "update Inkweld to keep syncing" (status `outdated`):
an older build that pulled what a newer one wrote could delete that content
for everyone. A build with a higher protocol raises the marker; equal
protocols write nothing, so the file only appears after the first bump.

It is a separate file because builds from before it rebuild the manifest from
the fields they know, and never touch anything outside `/projects`. Those
builds can't be stopped by the marker, so a protocol bump must also keep them
away from what the new protocol writes, for example by storing documents
under new paths.

### The manifest

`manifest.json` is read before any project and written last in every full pass.
Projects it doesn't list yet are also written to it before their upload, which
can take minutes: a device that connects meanwhile then sees that the address is
taken. If that fails, the pass leaves the new projects out and syncs the others.
Such an entry gets no card on other devices until the project's
`project.json` is there, which is uploaded last.
It carries the provider account that owns the folder (`owner`), the author
profiles that sync through this account (`profiles`), the project list with
covers, deletion tombstones, and a `revision` counter bumped on every write.
One account can hold several authors; each owns the projects under its
username, and a device only follows the projects of the author it is signed in
as. Entries merge by key with
last-writer-wins on `updatedAt`; a tombstone beats any edit made before the
deletion. Writes use the provider's version tag for optimistic concurrency and
re-merge on conflict.

A project that was deleted must not come back by accident:

- The tombstone gets into the manifest first, then the project's folder is
  deleted, and only then does the device drop its own record of the deletion. A
  sync that is cut short in between carries out the rest the next time. On a
  full storage the manifest can't be written before something is deleted, so
  the folder goes first there.
- When the storage refuses to delete the folder, a new project at the same
  address isn't synced, or it would get the old files. Everything else is.
- The sync of a single project reads the manifest before it uploads anything,
  and leaves out a project that was deleted on another device.
- A project that is deleted while it is being synced is not uploaded any
  further.
- `LocalProjectService` dates a change or a deletion after the last change of
  the project, which may come from a device whose clock is ahead.

The other way round, a tombstone from a clock that is ahead must not remove a
new project with the same address. A project that was started on this device and
never synced can't be the one that was deleted, so it stays and gets a date just
after the deletion.

## Sync algorithm

`CloudProjectMirrorService` handles one project. For each Yjs file it keeps a
local record (`CloudSyncStateService`, prefixed IndexedDB) of the remote
version tag last seen and digests of the local state last pushed: the state
vector, and a Yjs snapshot, which also covers deletions.

1. If the remote version tag moved, download and `Y.applyUpdate` into the
   local doc (the live doc when an editor has it open, otherwise a headless
   IndexedDB load).
2. If the local snapshot differs from what the remote now holds, upload the
   full state. The state vector alone would miss an edit that only deletes.
   The upload names the version it is based on (`ifVersion`). When another
   device has uploaded the same document since the files were listed, its state
   is merged first, and the upload tried again up to twice. An empty `ifVersion`
   says that the file wasn't listed and must still not exist. `project.json` is
   uploaded in the same way.
3. Media is content-addressed by id, so it is a set difference each way. The
   files are uploaded before `media.json`, so a device can download one that
   isn't described there yet. It then tells the type by the bytes, and takes
   type and name from the index once they are in it. A device that knows more
   about a file than the index completes the entry.
4. Snapshots (version history) are immutable and keyed by UUID, so they are a
   set difference each way too. Deleting a snapshot is not propagated yet.
5. `project.json` is last writer wins by `updatedDate`; of two versions with
   the same date every device keeps the same one. The cover isn't in it: the
   elements doc names it, and the device's own project record, which the
   bookshelf shows, follows that. A device that only lists a project takes its
   title, description and cover from the manifest.

A device uploads the elements doc before the documents, so a worldbuilding
element without a file may be one that another device has filled in and not
uploaded yet, however many passes find none. Its tab says that it has not been
synced yet, looks again after each pass and offers an empty sheet. What
somebody enters there is merged with the file when that arrives.

`CloudSyncEngineService` decides when to run: app start, project open, a few
seconds after the last local edit or a deletion, window focus, coming back
online, a one-minute timer while visible, and "Sync now" in the user menu. A full pass
also adopts projects created elsewhere (as deactivated cards, downloading only
the cover) and applies deletions both ways. Only activated projects are mirrored
in full.

### Another project at the same address

The folder of a project is found by its address, and so is the copy on a device.
But another device may have deleted the project and made a new one under the same
name, or two devices may each have made one before they synced. Merging would mix
the two, so before anything is merged `CloudProjectMirrorService` compares the
tree in the folder with the one on the device (`isOfAnotherProject`,
`project-origin.ts`). Yjs keeps everything in a document under the id of its
writer. Two copies of one project have at least the writer in common who made it,
and two projects have none. Then:

- A project that was synced before was replaced on another device. Its copy is
  set aside, and the bookshelf asks the writer: keep it as a new project, or
  delete it.
- A project that was made on this device and never synced goes on at a free
  address (`novel-2`), also while it is open.
- The project of the folder is listed like any other from another device.

A project that was deleted on another device goes from this one too, if the
folder is known to have had all of it: texts are compared with the digests in the
local records, pictures and versions with the ids noted after the last complete
upload (`savedFilesPath`, a record on the device only). Otherwise the copy is set
aside as well (`CloudCopiesService`).

A move that was cut short is finished before anything else is synced
(`ProjectCopiesService.finishMoves`). None of this is stored in the folder, so
older versions can still use it. They mix two projects at one address, as they
always did.

### When a file fails

One picture that is too large for the storage must not hold back the chapters
that come after it. Each file is tried on its own
(`CloudSyncAttemptsService.attempt`), and the pass goes on without one that
failed:

- The pass ends only when nothing else would work either: the provider wants a
  pause or a new sign-in, or doesn't answer at all. An adapter throws
  `RemoteFileError` for what concerns a single file. After any other error the
  service lists the root folder to find out whether the storage still works.
- `CloudSyncEngineService.failures` holds what each project went on without, and
  `lastError` puts that into words. The status is `error` then as well, and an
  empty `failures` means that the whole sync failed. The user menu names the
  files by reason; the strip in the project shows only what that project is
  missing (`problemsOf`).
- `CloudSyncAttemptsService.upload` sends a file that failed again after one
  minute, then after 2, 4 and so on up to 30 minutes, or as soon as its size
  changes. "Sync now" tries everything at once.
- A Yjs file or `project.json` that can't be read is replaced by what this device
  has. If it has nothing, the file counts as failed.
- The manifest keeps its entry for a project whose tree or details couldn't be
  read, because the title and the cover aren't known then.
- `syncProject` returns the failures too. The question before a project is
  removed from the device names what the storage doesn't have.

## Nextcloud adapter

`NextcloudRemoteStore` (`services/cloud-sync/nextcloud/`) maps the store
contract onto plain WebDAV against `remote.php/dav/files/<loginName>/Inkweld/`:

| Operation | WebDAV                                                                                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `list`    | `PROPFIND` `Depth: 1`, walked folder by folder when recursive                                                                                                                        |
| `stat`    | `PROPFIND` `Depth: 0`                                                                                                                                                                |
| `get`     | `GET`; version is the `ETag`                                                                                                                                                         |
| `put`     | `PUT`, with `If-Match` when `ifVersion` is given (412 = conflict), or after a `PROPFIND` when it is empty; on 404 or 409 the parent folders are `MKCOL`ed and the write retried once |
| `delete`  | `DELETE`; 404 is success                                                                                                                                                             |

A 401 means that the app password doesn't work any more, and disconnects the
profile. A 403 (a folder shared read-only, or a rule for file names) is about
the one path, like 413 (too large) and 507 (no space left): the adapter throws
`RemoteFileError`. Only while connecting does a 403 count as a wrong password.

Nextcloud disables `Depth: infinity` by default, which is why recursive
listing walks. The layout is shallow (five levels at most) so this costs a
handful of requests per project.

`connectNextcloud` in `CloudSyncConnectService` verifies the credentials with a
`PROPFIND` on the user's files root before storing anything. A `TypeError` from
`fetch` there is reported as "unreachable" and the setup page points at the
Nextcloud guide, because from a web origin that is almost always the server
not sending CORS headers. Nextcloud's WebDAV does not emit them out of the
box; the user guide walks admins through the WebAppPassword app or a
reverse-proxy rule. The account id is `<serverUrl>#<loginName>`, so the same
login on two servers gets two storage contexts.

## Google Drive adapter

`GoogleDriveRemoteStore` (`services/cloud-sync/google-drive/`) asks only for
the `drive.appdata` scope, so
everything lives in Drive's hidden `appDataFolder`: the user cannot browse or
edit the files (they are Yjs state, not readable documents anyway), and
Inkweld cannot see the rest of their Drive. A user removes the data with
"Delete hidden app data" under Drive settings → Manage apps; to take a copy
elsewhere they export a project archive.

Drive addresses files by id, and a folder hierarchy would mean creating and
resolving folders on every write, so the layout is **flat**: each file sits
directly in `appDataFolder` and its name is its full store path
(`/projects/alice/novel/elements.yjs`). The store keeps an in-memory index of
path to file:

- The first call builds it from one paged `files.list` (`spaces=appDataFolder`),
  taking a Changes API start token first so nothing written during the
  listing is missed.
- After that, `changes.list` from the saved token brings it up to date, so an
  unchanged account costs one request. `list` and `delete` always poll;
  `stat`, `get` and `put` reuse an index polled in the last
  `INDEX_FRESHNESS_MS` (5 s), so a sync pass polls about once. An expired
  token (410) rebuilds from a listing.
- `get` returns the version from the index, read before the bytes, so the
  version can lag the content (the next pass downloads again) but never lead
  it (which would hide a change). A 404 re-polls once and follows the path's
  current file.

| Concern         | How the adapter handles it                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Version tag     | `headRevisionId`, which only moves on content changes; `version` as fallback                                                                                                                                                                                                                                                                                                                                                                          |
| Duplicate names | Drive allows them, so two devices creating one path at once leave two files. Everyone reads and writes the oldest (`createdTime`, then id); a successful write deletes the rest. The device that wrote a removed copy still has the data and re-pushes it when it sees the version move. Writes to one path are serialized on each device, and a path missing from the index is re-polled before creating, so a device never duplicates its own files |
| `ifVersion`     | Drive v3 has no conditional update. The live version is fetched just before the write and compared; a write landing in between is not detected, which merging tolerates                                                                                                                                                                                                                                                                               |
| Uploads         | Multipart (create) or media (update) up to 5 MB; larger bodies use a resumable session sent in one `PUT`                                                                                                                                                                                                                                                                                                                                              |
| Folder delete   | Every file whose name has the folder prefix, four at a time                                                                                                                                                                                                                                                                                                                                                                                           |
| Errors          | 401 → `RemoteReauthRequiredError` (the token is marked expired, so sync pauses and the next request renews it; never a disconnect); 429 or 403 `rateLimitExceeded`/`userRateLimitExceeded` → `RemoteRateLimitError` (Retry-After, else 10 s); 404 → `RemoteFileNotFoundError`; 403 `storageQuotaExceeded` → `RemoteFileError` ('storageFull')                                                                                                         |

Specs run against `FakeGoogleDrive` (`services/cloud-sync/testing/`), an
in-memory imitation of the endpoints the store calls.

### Sign-in without a refresh token

Google issues refresh tokens to a "Web application" client only in exchange
for its client secret, even with PKCE, and Cloud Sync has no server to keep a
secret. So Google uses the browser token flow (`response_type=token`,
`google-auth.ts`): the redirect carries a one-hour access token in the URL
fragment and nothing else. `CloudSyncConnectService.completeGoogleAuthorization`
takes it from the callback page, identifies the account with
`about.get` (`user.permissionId` is the account id, the email is kept as
`loginHint`), and joins the usual profile flow.

`GoogleDriveAuthService` keeps the token alive:

1. From ten minutes before expiry, a hidden iframe asks again with
   `prompt=none` and `login_hint`. This works when the browser sends Google's
   cookies to the iframe (Chrome does; Safari and Firefox usually don't). A
   failure is not retried for five minutes.
2. If that fails, the next click anywhere in the app opens a popup with the
   same request. For a user still signed in to Google it closes itself within
   a second or so. It opens on one click only; after that "Sync now" (or the
   retry on the sync strip) opens it.
3. If the token expires first, the store throws `RemoteReauthRequiredError`
   and the engine goes to `paused`: credentials are kept, edits wait locally,
   and the next renewal resumes sync. Unlike `RemoteAuthError` this never
   disconnects the profile. A 401 from Drive (a token revoked early, or a
   skewed clock) is handled the same way: the store marks the token expired
   and pauses.

A renewed token is stored only after `about.get` confirms it belongs to the
connected account (`permissionId`). `login_hint` is only a hint, and in the
popup the user could pick another account, whose app data folder sync would
otherwise read and overwrite.

Renewals redirect to the same registered callback URL, marked by a `state`
starting `renew.`. `main.ts` checks for that before bootstrapping
(`relayGoogleAuthResponse`): it posts the fragment on the
`inkweld-google-auth` BroadcastChannel, removes the token from the address
bar, closes a popup, and does not start the app inside the iframe or popup.
The CSP's `frame-src` allows `https://accounts.google.com` for the iframe.

**Separate Google Cloud projects per deployment.** The app data folder belongs
to the Cloud project, so preview and production must use different projects
(not two clients in one project), just as Dropbox uses two apps. A shared
folder is unsafe: an older build treats a newer manifest version as unreadable
and rebuilds it, dropping other authors and tombstones. The preview project
also covers `localhost`. PR previews live on per-PR `pages.dev` hosts that
Google cannot allow-list (no wildcard origins), so their builds leave the
client id empty.

## Configuration

Provider app keys are public OAuth client identifiers and ship in the browser
bundle via the environment file:

```ts
cloudSync: {
  dropbox: { appKey: '...' },
  'google-drive': { appKey: '<client id>.apps.googleusercontent.com' },
},
```

An empty key hides the provider from the setup page. Nextcloud needs no key
and is always offered (`KEYLESS_CLOUD_PROVIDERS`), so Cloud Sync appears even
in a build with no OAuth keys. The Cloudflare deploy
workflow reads `DROPBOX_APP_KEY` and `GOOGLE_DRIVE_CLIENT_ID` from the GitHub
environment's variables. The Google client is a "Web application" client
whose authorized JavaScript origins and redirect URIs list the frontend
origin; its client secret is never used. Self-hosters
register their own provider app (Google and Microsoft bind allowed origins to
the client, so the hosted Inkweld app cannot serve other domains) and can
override the key at runtime; the override is stored in `localStorage` under
`inkweld-cloud-sync-app-keys`.

The OAuth redirect URI is `/cloud-sync/callback/<provider>` on the frontend
origin and must be registered with the provider exactly.

## Adding a provider

1. Add the id to `CloudProvider` in `storage-context.service.ts`.
2. Implement `RemoteStore` (`list`, `stat`, `get`, `put`, `delete`) for the
   provider's API, mapping its errors to `RemoteFileNotFoundError`,
   `RemoteAuthError`, `RemoteConflictError`, `RemoteRateLimitError` and, for a
   refusal of one file, `RemoteFileError`, and return it from
   `CloudSyncConnectService.createStore`.
3. Add the OAuth pieces to `CloudSyncConnectService` (the authorize URL in
   `beginAuthorization`, `exchangeCode`, `describeAccount`, token refresh) and
   list the provider in
   `IMPLEMENTED_CLOUD_PROVIDERS`. A provider that authenticates some other way
   gets its own `connect<Provider>` entry point that ends in
   `adoptOrRequestProfile`, as Nextcloud does, and goes in
   `KEYLESS_CLOUD_PROVIDERS`.
4. Add a `cloudSync.<provider>.appKey` field to the environment files (OAuth
   providers only).
5. Add a card to `PROVIDER_OPTIONS` in the setup page and a name to
   `getCloudProviderDisplayName`.
