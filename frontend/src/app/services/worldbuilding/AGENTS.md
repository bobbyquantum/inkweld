# Worldbuilding services: agent notes

The template (schema) editor UI is described in
`components/worldbuilding/AGENTS.md`.

## Per-element schema copies

Every worldbuilding element owns a copy of its schema in a third Yjs map on
the element doc, `schema` (alongside `worldbuilding` and `identity`), with keys
`snapshot` (the `ElementTypeSchema`), `baseHash`, and `baseSchemaId`.
`WorldbuildingService.getSchemaForElement` returns that copy, never the shared
library object. Elements without a copy (imported without one, or after "Revert
to shared schema") get the shared schema copied in on first open by
`getElementSchemaState`.

- **Drift detection**: `schemaContentHash` (`frontend/src/app/utils/schema-hash.ts`)
  hashes only `name/icon/description/tabs/defaultValues/defaultAppearance/defaultImage/nameGeneratorId`,
  never `id/version/createdAt/updatedAt/isNew`, because `saveSchemaToLibrary` bumps
  `version` on every save. `isCustom` = copy hash ≠ `baseHash`; `sharedUpdated` =
  shared hash ≠ `baseHash`. The backend mirror in `backend/src/utils/schema-hash.ts`
  **must stay byte-equivalent** (both specs assert the same golden hash) because
  the MCP `create_element` tool writes the copy and `baseHash` at creation.
  Add every new hashed field to both: the backend copy still leaves out
  `nameGeneratorId`, so an element created over MCP from a schema that has one
  reads as changed.
- **Editing**: the element editor toggles `elementSchemaEditing` (status-bar chip
  menu) and applies `SchemaEditEvent`s through the shared `SchemaEditService`
  reducer with `removeRelationshipTypes: false` — a per-element edit must never
  delete a relationship type other elements still use. The template editor uses
  the same reducer with the default (`true`). Template Details / defaults remain
  template-only (`templateEditingEnabled()`).
- **Sync** ("Update from shared schema") is a whole-schema apply via
  `mergeElementSchema`: shared wins for matching keys, local-only tabs/fields are
  appended, element data is never touched. Snapshots and project archives carry
  the copy (`__elementSchema` key inside `worldbuildingData`; `schema` +
  `schemaBaseHash` on `ArchiveWorldbuildingData`).
- **Identity vs template fields**: `description` and `image` live in the
  element's `identity` map, outside any schema, but a template may still
  define a field with one of those keys (older templates do). MCP
  `update_worldbuilding` (`backend/src/mcp/tools/worldbuilding-fields.ts`)
  resolves a bare key against the element's schema (copy, else shared by
  `schemaId`) first, so the template field stays writable;
  `identity.<key>` / `worldbuilding.<key>` pick a map explicitly. New templates
  start with an empty General tab rather than seeding `name`/`description`
  fields that duplicate identity.

- **Relationship fields** keep their value in the relationships store, never
  in the `worldbuilding` map: each link is a relationship of the field's
  `relationshipTypeId`, source = the element. The app's
  `RelationshipFieldComponent`, WebMCP `update_worldbuilding` and the server's
  MCP `update_worldbuilding` all go through `planRelationshipFieldLinks` and
  `relationshipFieldLinkErrors` in `@inkweld/project-library`
  (`relationship-field.ts`); reads derive the value with `linkedTargetIds`.
  Older MCP writes left copies of the ids in the map: the server drops a copy
  when it next writes or deletes one of that field's relationships, and every
  reader ignores it. Don't start persisting the value in the map again.

- **`multiple: false` is enforced per write, not by the CRDT.** Every writer
  plans against the relationships it can see, so a single-valued field can
  still end up with two links when two writers each add one from the same
  state: two app clients at once, or an edit made offline. Server MCP
  writes are serialised: `update_worldbuilding` plans inside the
  transaction that applies the plan, on Bun's live shared doc, and on
  Workers in the project Durable Object (`relationships.action: 'reconcile'`
  on `POST /api/document`, `backend/src/utils/relationship-field-reconcile.ts`),
  never on the Worker's copy, where two concurrent calls would each add a
  link (`backend/test/yjs-do-relationship-reconcile.test.ts`). An extra link
  is healed by the next write of the field, which keeps one link per wanted
  target; until then reads (`linkedTargetIds`) return every link, and the
  app's field shows each one, so picking a new element or removing a chip
  fixes it. Don't plan a relationship field write on a Worker's copy of the
  elements doc.

- **MCP schema tools** (`create_schema` / `update_schema` / `delete_schema`,
  `backend/src/mcp/tools/schema.tools.ts`) edit the shared schemas only, never
  element copies. `schema-editing.ts` there mirrors `SchemaEditService`'s
  validation and `RelationshipFieldService.buildTypeDef` (template mode:
  removing a relationship field removes its type and relationships). Keep them
  in step when either side changes.

## How an element's values are stored

Two devices can fill in the same element without knowing of each other. Of two
values under one Y.Map key Yjs keeps that of the writer with the higher client
id, with everything set on top of it later, and the ids are random: a blank
sheet prepared on one device could erase what was filled in on another.
`entry-values.ts` prevents that. Write to an element's `worldbuilding`,
`identity` and `schema` maps with its functions:

- **Empty fields are not stored.** A field without a key is an empty one, and
  `storeValue` writes only what differs from that. A field that was emptied
  keeps its key, with an empty value.
- **What the app fills in by itself** (template copy, name, defaults) goes in
  with `writePrepared`: under a client id so low that it loses against
  anything a person entered, on the server too, and with an origin that keeps
  it from counting as an edit.
- **What a person enters** goes in with `storeValue` or `enterValue`. A plain
  `map.set` on top of a prepared value would rank as low as that one.
- **Blank sheets of older versions** are still on people's devices, under
  random ids. A document from `createEntryDoc` puts a value back that such a
  sheet displaced, so wherever two copies of an element are merged (its
  socket, "Sync all", Cloud Sync) the document must be one of those, never a
  plain `Y.Doc`. The root map `seen` holds what a value had replaced on
  purpose, so that an older text doesn't return in place of a newer one.
  `enterValue` adds to it when somebody empties a field or sets it back to the
  default or the name, because such a value looks like one of the app's own.
  After a value was put back, `lastModified` is stored again as it is: the open
  form of an older version hears of the outer keys only, and would save its
  empty fields over the texts in groups. One
  race stays: where such a sheet meets texts of two people who didn't know of
  each other, an outdated one can remain if one of them was just correcting
  theirs.
- **All devices write the very same.** The client ids of a group of fields
  (`openGroup`) and of a value put back (`putBack`) are computed from what is
  stored, so devices that do this without knowing of each other write one
  struct instead of two that compete. The computation, the ranges of the ids
  and what is written under them must therefore stay the same in every
  version: of one id with two contents, each device would go on showing its
  own, and no later message repairs that.

Its spec has a test for each rule. After a change, also try random programs of
several devices with old and new versions: which rule applies depends on the
order in which updates arrive.

**An element whose content has not reached this device is not an empty one.**
`isContentKnown` tells them apart: its content is here, or the server was
asked and has none, which is noted in the element's own database
(`noteKnownEmpty`). Until then the tab says that the element isn't synced yet,
and nothing may prepare a sheet for it. With Cloud Sync nobody can be asked, so
there the tab lets the writer open an empty sheet (`openAsEmpty`). The stored
copy counts as missing only once it has been read, however long that takes.

## Identity images are media references

`identity.image` holds a `media://<id>.<ext>` reference, never a base64
`data:` URL (one generated image is ~2.7 MB of base64 in every sync, snapshot,
archive and MCP read). `IdentityImageService` (`identity-image.service.ts`)
saves the image as local media (uploaded by the media sync, so the server
quota applies) under an id derived from its bytes, or references the media
item it came from (the generator's saved copy, an uncropped library pick).
Opening an older element with an inline image migrates it with a
compare-and-set (`WorldbuildingService.replaceIdentityImage`). The Media tab's
delete check counts identity images and backgrounds as usages.

Every resolver (`AppearanceService.resolveImageReference`, the identity
panel, the element-reference tooltip, the relationship chart, the canvas
renderer) checks the filename with `safeMediaReferenceFilename`
(`utils/media-reference.ts`) before any lookup, `MediaSyncService` checks it
with `isSafeMediaFilename` before any download, and server URLs are built
with `mediaFilePath`, which encodes each segment. A reference whose filename
is not one plain path segment shows no image and is never requested, and
media sync never uploads a local item whose id fails `isSafeMediaFilename`.
