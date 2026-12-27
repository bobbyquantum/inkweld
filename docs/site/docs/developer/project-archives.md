---
id: project-archives
title: Project Archive Format
description: Technical reference for Inkweld's project archive (.inkweld.zip) format used for backup and migration.
sidebar_position: 3
---

# Project Archive Format

Technical documentation of the `.inkweld.zip` archive format used for project export and import.

## Overview

Project archives are complete snapshots of an Inkweld project packaged as ZIP files. They contain:

- All project metadata and settings
- Complete element tree structure (folders, documents, worldbuilding entries)
- Document content as ProseMirror JSON
- Worldbuilding data (flattened from Yjs CRDTs)
- Schemas, relationships (including custom relationship types), tags, and publish plans
- Time systems (calendars for the Timeline feature) and random generators
- Media-to-element tag assignments
- Media files (cover images, inline images)
- Optional document snapshots (version history)

Archives are self-contained and can be imported into any Inkweld instance.

## Archive Structure

```
project-slug_YYYY-MM-DD_HH-MM-SS.inkweld.zip
├── manifest.json              # Archive metadata & version
├── project.json               # Project settings
├── elements.json              # Element tree structure
├── documents.json             # ProseMirror document content
├── worldbuilding.json         # Worldbuilding entry data
├── schemas.json               # Worldbuilding templates
├── time-systems.json          # Project calendars (Timeline)
├── generators.json            # Random generators
├── relationships.json         # Element-to-element links
├── relationship-types.json    # Custom relationship definitions
├── tags.json                  # Tag definitions
├── element-tags.json          # Element-tag assignments
├── media-tags.json            # Media-to-element assignments
├── publish-plans.json         # Export configurations
├── snapshots.json             # Document version history (only when there are snapshots)
├── media-index.json           # Media file manifest
└── media/                     # Binary media files
    ├── cover-<timestamp>.jpg
    └── <mediaId>.{jpg,png,gif,webp,svg,pdf}
```

## File Specifications

### manifest.json

Archive metadata including version information.

```typescript
interface ArchiveManifest {
  /** Archive format version (1 or 2, see Version Compatibility) */
  version: number;
  /** ISO timestamp when archive was created */
  exportedAt: string;
  /** Inkweld version that created this archive (reserved; the exporter does not write it) */
  appVersion?: string;
  /** Project title for display */
  projectTitle: string;
  /** Original project slug */
  originalSlug: string;
  /** Optional checksums for validation */
  checksums?: {
    project?: string;
    elements?: string;
    media?: string;
  };
}
```

**Example:**

```json
{
  "version": 1,
  "exportedAt": "2026-01-30T15:30:00.000Z",
  "projectTitle": "My Novel",
  "originalSlug": "my-novel"
}
```

### project.json

Project metadata and settings.

```typescript
interface ArchiveProject {
  /** Project title */
  title: string;
  /** Project description */
  description?: string;
  /** Original URL slug */
  slug: string;
  /** Whether project has a cover image */
  hasCover?: boolean;
  /** The project's own home page; absent when it uses the default one */
  homePage?: HomePage;
}
```

`homePage` is `{ blocks: HomeBlock[] }`, defined in `frontend/src/app/models/home-page.ts`. Its blocks refer to elements by ID and to images as `media://<filename>`. Import keeps the blocks it understands and drops the rest.

### elements.json

Array of project elements (folders, documents, worldbuilding entries).

```typescript
interface ArchiveElement {
  /** Element ID (kept on import) */
  id: string;
  /** Display name */
  name: string;
  /** Element type: FOLDER, ITEM, or WORLDBUILDING */
  type: ElementType;
  /** Schema ID for worldbuilding elements */
  schemaId?: string | null;
  /** Sort order within parent */
  order: number;
  /** Nesting level (0 = root) */
  level: number;
  /** Parent element ID (null for root) */
  parentId: string | null;
  /** Can contain children */
  expandable?: boolean;
  /** Element version for optimistic locking */
  version?: number;
  /** Additional metadata */
  metadata: Record<string, string>;
}
```

Elements in the project Trash are not exported, and neither are the
relationships, element tags and media tags that involve them: an archive holds
the project as it stands. Leaving them out keeps the format at version 1, so
archives stay importable everywhere.

### documents.json

Document content for ITEM elements, stored as ProseMirror JSON.

```typescript
interface ArchiveDocumentContent {
  /** Element ID this content belongs to */
  elementId: string;
  /** ProseMirror JSON content */
  content: unknown;
}
```

The `content` field contains the ProseMirror document state, which includes the document structure with nodes like paragraphs, headings, lists, and custom nodes like element references.

### worldbuilding.json

Data for worldbuilding elements, flattened from Yjs Y.Map structures.

```typescript
interface ArchiveWorldbuildingData {
  /** Element ID */
  elementId: string;
  /** Schema ID (e.g., 'character-v1') */
  schemaId: string;
  /** Flattened field data */
  data: Record<string, unknown>;
  /** Description and picture of the element's Identity section */
  identity?: { description?: string; image?: string };
  /** The element's own schema copy, when it has one */
  schema?: ElementTypeSchema;
  /** Content hash of the shared schema this copy was last aligned to */
  schemaBaseHash?: string;
  /** Per-element background appearance (menu / content regions) */
  appearance?: ElementAppearance;
  /** Text of the element's prose tabs as Inkweld XML, by tab key */
  prose?: Record<string, string>;
}
```

`identity` holds what the element's Identity section shows. It is kept apart from `data` because schemas can use the same names there: Item has a `description` field, and Region has a `description` field group. Archives from before this field only have the two texts in `data`, and versions of Inkweld from then only read them there. So the export also writes `description` and `image` into `data` wherever the schema has no field of that name, with a field group of that name in dot notation beside it. The import leaves these copies out of the element's fields again (`archive-identity.ts`).

`appearance` is stored in the element's identity map, not in `data`, because schemas such as Character already use an `appearance` field group there.

`prose` is written only when a prose tab has text. It includes the text of tabs since removed from the template, which the element still stores. The canvases of canvas tabs are not here: like a canvas element's drawing, they are in the element's `metadata` in `elements.json`, under `canvasConfig#<tab key>` (the key URI-encoded).

Grouped fields are nested objects, the way the editor stores them as nested
Y.Maps (e.g., `"appearance": { "height": "180cm" }`). Import also accepts
dot-notation keys (`"appearance.height": "180cm"`), which the built-in
templates use, and merges both into the same group.

Each worldbuilding element carries its own copy of its schema (the `schema` Yjs
map on the element document). `schema` and `schemaBaseHash` round-trip that copy
so an element customised away from the shared project schema keeps its shape on
import. Archives written before per-element schemas omit both fields; on first
open the element copies the shared schema in, which is the same recovery path
used for elements that predate the feature.

### time-systems.json

Project-owned calendars used by the Timeline feature (`TimeSystem[]`, see `frontend/src/app/models/time-system.ts`): `id`, `name`, `isBuiltIn`, `unitLabels`, `subdivisions`, `format`, `parseSeparator` and optional per-unit aliases.

### generators.json

Random generators defined in the project (`Generator[]`, see `frontend/src/app/models/generator.ts`): `id`, `name`, `icon`, `description`, `category`, a root `template` and the `rules` it references (each rule has a `key` and weighted `entries`). Export always writes the file, possibly as `[]`.

### relationships.json and relationship-types.json

`relationships.json` holds the element-to-element links. `relationship-types.json` holds the project's `customRelationshipTypes` (`RelationshipTypeDefinition[]`); built-in types are not exported.

### media-tags.json

Assignments of media library items to worldbuilding elements (`MediaTag[]`: `id`, `mediaId`, `elementId`, `createdAt`). Export always writes it, possibly as `[]`.

### snapshots.json

Optional document version history. The file is left out when the project has no snapshots.

```typescript
interface ArchiveSnapshot {
  /** Document element ID */
  documentId: string;
  /** User-provided snapshot name */
  name: string;
  /** Optional description */
  description?: string;
  /** Document content as XML (preferred format) */
  xmlContent?: string;
  /** Worldbuilding data at snapshot time */
  worldbuildingData?: Record<string, unknown>;
  /** Word count at snapshot time */
  wordCount?: number;
  /** Additional metadata */
  metadata?: Record<string, unknown>;
  /** ISO timestamp */
  createdAt: string;
}
```

### media-index.json

Manifest of media files included in the archive.

```typescript
interface ArchiveMediaFile {
  /** Media identifier (e.g., 'cover-1767225600000', 'img-abc123') */
  mediaId: string;
  /** MIME type */
  mimeType: string;
  /** File size in bytes */
  size: number;
  /** Original filename */
  filename?: string;
  /** Path within archive: media/<mediaId> plus an extension for the MIME type */
  archivePath: string;
}
```

## Version Compatibility

### Current Version

The current archive format version is **2** (defined in `ARCHIVE_VERSION`).

| Version | Change                                                                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | Initial format                                                                                                                                                            |
| 2       | Contents of tabs: `prose` in `worldbuilding.json` and `canvasConfig#<tab key>` metadata in `elements.json`. An importer of version 1 drops them and still reports success |

An archive states the oldest version that holds all of its contents (`archiveVersionFor`), so one without written prose tabs or drawn canvas tabs still says 1 and can be imported by every version of Inkweld.

### Optional Files and Compatibility

`manifest.json`, `project.json`, `elements.json`, `documents.json` and `worldbuilding.json` are required: without one of them the import stops with `CorruptedArchive`. The other files, such as `time-systems.json`, `generators.json`, `media-tags.json` and `relationship-types.json`, are optional. Some were added later without a version bump, and a missing one is read as an empty list, so older archives still import. The same holds for the `identity`, `appearance`, `prose`, `schema` and `schemaBaseHash` fields of a worldbuilding entry.

That says nothing about the other direction: an older version of Inkweld that doesn't know a file or field drops it without a word. If that would lose something the writer made, the archive needs a new version number.

### Version Checking on Import

Import accepts archives from version 1 up to `ARCHIVE_VERSION`:

1. **Version greater than ARCHIVE_VERSION**: Rejected with `UnsupportedVersion`. The user must update Inkweld.
2. **Any other version**: Rejected with `VersionMismatch`.

### Changing the Format

When making a breaking change to the archive format:

1. Increment `ARCHIVE_VERSION` in `project-archive.ts`
2. Document the change in the version table above and the JSDoc on `ARCHIVE_VERSION`
3. Let `archiveVersionFor` state the new version only for archives that need it
4. Archives at every earlier version must still import: if the new structure
   can't be read from them, add an upgrade step to `project-import.service.ts`
   before validation, with tests

## Implementation Details

### Export Flow

The export process (`project-export.service.ts`):

1. **Project Lists**: Reads the tree, tags, relationships, schemas and publish plans of the open project. This comes before the slow steps, because another project may be open by their end
2. **Fetching** (server mode): `DocumentRefreshService` brings the documents that changed on the server, or aren't on this device, up to date without opening them. Then missing media is downloaded
3. **Data Collection**: Gathers documents, worldbuilding data and snapshots (in server mode, merged with the server's)
4. **Yjs Flattening**: Converts Yjs Y.Map/Y.Array to plain JSON
5. **ZIP Creation**: Packages everything with DEFLATE compression (level 6)
6. **Download**: Triggers browser download

A server that doesn't answer, or can't send something, doesn't stop the export.
`ProjectExportResult` says what the archive may lack, and whoever started the
export has to pass that on: `missing` names the elements without their content,
`mayBeOutdated` stands for changes and snapshots of other devices, and
`mediaIncomplete` for media files.

### Import Flow

The import process (`project-import.service.ts`):

1. **Load Archive**: Extract ZIP and parse JSON files
2. **Validation**: Check the version, structure and required fields
3. **Project Creation**: Create new project (offline or via API)
4. **Data Import**: Import elements, documents, worldbuilding, schemas, etc.
5. **Snapshot Import**: Restore version history (optional)
6. **Media Import**: Extract and store media files with the `mimeType` from
   `media-index.json` (sniffed from the bytes, then the file extension, when it
   is missing or `application/octet-stream`)
7. **Cover**: The newest `cover-<timestamp>` file (or a legacy `cover`)
   becomes the project cover the way choosing one in project settings does:
   uploaded in server mode, saved locally otherwise, and recorded as the
   project's `coverMediaId`. A cover that can't be set doesn't fail the import
8. **Sending** (server mode): Send the whole project to the server
   ([Sending a Whole Project](./architecture.md#sending-a-whole-project)). What
   doesn't arrive is named in the dialog and sent the next time the app starts;
   it doesn't fail the import

If a step before that one fails after the project was created, the partly
imported project is deleted.

### Error Handling

The services throw `ProjectArchiveError` with one of these types:

| Error Type           | Cause                                                                           |
| -------------------- | ------------------------------------------------------------------------------- |
| `CorruptedArchive`   | Missing or invalid required files                                               |
| `UnsupportedVersion` | Archive version too new                                                         |
| `VersionMismatch`    | Archive version is not the current one                                          |
| `ValidationFailed`   | Invalid data structure                                                          |
| `StorageError`       | Any other failure, including a file that isn't a ZIP or a failed server request |

`ProjectArchiveErrorType` also defines `InvalidFormat`, `SlugTaken`,
`NetworkError`, `MediaDownloadFailed`, `MediaUploadFailed` and `Cancelled`,
which nothing throws at present.

## Related Files

| File                                                           | Purpose                     |
| -------------------------------------------------------------- | --------------------------- |
| `frontend/src/app/models/project-archive.ts`                   | Archive types and constants |
| `frontend/src/app/services/project/project-export.service.ts`  | Export implementation       |
| `frontend/src/app/services/project/project-import.service.ts`  | Import implementation       |
| `frontend/src/app/services/project/document-import.service.ts` | Document content writing    |

## Best Practices

### For Users

- Export before major changes or migrations
- Store archives in cloud storage or external drives
- Verify sync status before exporting (server mode)

### For Developers

- Always increment `ARCHIVE_VERSION` for breaking changes
- Document version changes in the version history
- If previous-version archives should still import, add and test an upgrade step
