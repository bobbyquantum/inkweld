import { STORY_NODE_NAMES } from '@inkweld/prosemirror';
import { canvasIdsInMetadata } from '@models/canvas-edit';
import { type ElementAppearance } from '@models/element-appearance';
import {
  type ElementRelationship,
  type RelationshipTypeDefinition,
} from '@models/element-ref.model';
import { type ElementTag, type TagDefinition } from '@models/tag.model';

import { ElementType } from '../../api-client';
import { type CoverSource } from './cover-source';
import { type Generator } from './generator';
import { type HomePage } from './home-page';
import { type MediaTag } from './media-tag.model';
import { type PublishPlan } from './publish-plan';
import { type ElementTypeSchema } from './schema-types';
import { type TimeSystem } from './time-system';

/**
 * Current archive format version. Import accepts it and every earlier one.
 *
 * When making a breaking change to the archive structure, increment it,
 * document the change below, and add an upgrade step to the import for
 * archives at the previous version.
 *
 * ## Version History
 *
 * ### Version 1 - Initial Format
 * - manifest.json: Archive metadata (version, timestamp, appVersion)
 * - project.json: Project settings (title, description, slug, cover flag,
 *   sidebar pins, live cover link)
 * - elements.json: Element tree structure (folders, documents, worldbuilding)
 * - documents.json: ProseMirror JSON content for ITEM elements
 * - worldbuilding.json: Flattened Yjs data for WORLDBUILDING elements, each
 *   with its per-element schema copy (`schema`, `schemaBaseHash`)
 * - schemas.json: Worldbuilding schema/template definitions
 * - relationships.json: Element-to-element connections
 * - relationship-types.json: Custom relationship type definitions
 * - tags.json: Tag definitions
 * - element-tags.json: Element-to-tag assignments
 * - publish-plans.json: Export configuration plans
 * - time-systems.json: Project-owned calendars for the Timeline feature
 * - snapshots.json: Document version history (optional)
 * - media-index.json: Media file manifest
 * - media/: Cover and inline images
 *
 * ### Version 2 - Prose and canvas tabs
 * - worldbuilding.json: `prose`, the text of prose tabs
 * - elements.json: `canvasConfig#<tab>` metadata, the drawings of canvas tabs
 *
 * ### Version 3 - Visual novels
 * - elements.json: elements of the type `VISUAL_NOVEL`
 * - documents.json and `prose` in worldbuilding.json: the story blocks
 *   `choice`, `passage` and `story_step`
 *
 * An importer of an earlier version leaves out what it doesn't know and reports
 * success. Everything else is as before, so archives of earlier versions need no
 * upgrade step, and an archive states the oldest version that holds all of it
 * (`archiveVersionFor`).
 */
export const ARCHIVE_VERSION = 3;

const STORY_BLOCK_TAG = new RegExp(
  String.raw`<(?:${STORY_NODE_NAMES.join('|')})[\s/>]`
);

/** Whether a document (ProseMirror JSON) holds a block of a branching story. */
function hasStoryBlock(content: unknown): boolean {
  if (Array.isArray(content)) return content.some(hasStoryBlock);
  if (typeof content !== 'object' || content === null) return false;
  const node = content as { type?: string; content?: unknown };
  return (
    STORY_NODE_NAMES.includes(node.type ?? '') || hasStoryBlock(node.content)
  );
}

/** The oldest format version that holds all of an archive's contents. */
export function archiveVersionFor({
  elements,
  documents,
  worldbuilding,
}: Pick<ProjectArchive, 'elements' | 'documents' | 'worldbuilding'>): number {
  const hasStory =
    elements.some(({ type }) => type === ElementType.VisualNovel) ||
    documents.some(({ content }) => hasStoryBlock(content)) ||
    worldbuilding.some(({ prose }) =>
      Object.values(prose ?? {}).some(xml => STORY_BLOCK_TAG.test(xml))
    );
  if (hasStory) return 3;

  const hasTabContents =
    worldbuilding.some(({ prose }) => prose) ||
    elements.some(({ id, metadata }) =>
      canvasIdsInMetadata(id, metadata).some(canvasId => canvasId !== id)
    );
  return hasTabContents ? 2 : 1;
}

// ─────────────────────────────────────────────────────────────────────────────
// Archive Structure
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Top-level manifest for a project archive.
 * Contains metadata about the archive itself.
 */
export interface ArchiveManifest {
  /** Archive format version */
  version: number;
  /** ISO timestamp when the archive was created */
  exportedAt: string;
  /** Inkweld version that created this archive (for debugging) */
  appVersion?: string;
  /** Project title (for display without parsing project.json) */
  projectTitle: string;
  /** Original project slug (may differ from imported slug) */
  originalSlug: string;
  /** Checksums for validation */
  checksums?: {
    project?: string;
    elements?: string;
    media?: string;
  };
}

/**
 * Project metadata stored in the archive.
 */
export interface ArchiveProject {
  /** Project title */
  title: string;
  /** Project description */
  description?: string;
  /** Original slug (user may choose different on import) */
  slug: string;
  /** Whether project has a cover image (stored in media/) */
  hasCover?: boolean;
  /** Elements pinned in the sidebar, in order */
  pinnedElementIds?: string[];
  /** Canvas frame the cover is drawn from, when it is a live cover */
  coverSource?: CoverSource;
  /**
   * The project's own home page. Optional, so archives from before it existed
   * import cleanly without an archive-version bump; absent for the default.
   */
  homePage?: HomePage;
}

/**
 * An element in the project tree.
 */
export interface ArchiveElement {
  /** Element ID (new IDs generated on import) */
  id: string;
  /** Display name */
  name: string;
  /** Element type */
  type: ElementType;
  /** Schema ID for WORLDBUILDING elements */
  schemaId?: string | null;
  /** Sort order within parent */
  order: number;
  /** Nesting level (0 = root) */
  level: number;
  /** Parent element ID (null for root elements) */
  parentId: string | null;
  /** Whether this element can contain children */
  expandable?: boolean;
  /** Element version (for optimistic locking) */
  version?: number;
  /** Additional metadata (e.g., schemaType for worldbuilding) */
  metadata: Record<string, string>;
}

/**
 * Document content for an ITEM element.
 * Stored as ProseMirror JSON.
 */
export interface ArchiveDocumentContent {
  /** Element ID this content belongs to */
  elementId: string;
  /** ProseMirror JSON content */
  content: unknown;
}

/**
 * Worldbuilding data for a worldbuilding element.
 * Stored as plain JSON (flattened from Yjs Y.Map).
 */
export interface ArchiveWorldbuildingData {
  /** Element ID this data belongs to */
  elementId: string;
  /** Schema ID (e.g., 'character-v1', 'location-v1') */
  schemaId: string;
  /** Flattened data from Y.Map */
  data: Record<string, unknown>;
  /**
   * Per-element background appearance (menu / content regions), stored in
   * the element's identity map rather than its data map. Kept separate from
   * `data` because schemas such as Character already use an `appearance`
   * field group there.
   */
  appearance?: ElementAppearance;
  /** The element's own schema copy, when it has one (added with per-element schemas) */
  schema?: ElementTypeSchema;
  /** Content hash of the shared schema this copy was last aligned to */
  schemaBaseHash?: string;
  /**
   * Text of the element's prose tabs as Inkweld XML, by tab key. Present only
   * when there is any, since version 2. Includes tabs the schema no
   * longer has, whose text is kept in case the tab comes back.
   */
  prose?: Record<string, string>;
}

/**
 * Media file reference in the archive.
 */
export interface ArchiveMediaFile {
  /** Media ID (e.g., 'cover', 'img-abc123') */
  mediaId: string;
  /** MIME type */
  mimeType: string;
  /** File size in bytes */
  size: number;
  /** Original filename if known */
  filename?: string;
  /** Path within the archive (e.g., 'media/cover.jpg') */
  archivePath: string;
  /** Pre-loaded blob data (present when loaded from templates, not from ZIP archives) */
  blob?: Blob;
}

/**
 * Document snapshot in the archive.
 * Snapshots preserve document history and can be used for restore.
 */
export interface ArchiveSnapshot {
  /** Document element ID this snapshot belongs to */
  documentId: string;
  /** User-provided name for the snapshot */
  name: string;
  /** Optional description */
  description?: string;
  /** Document content as XML string (used for CRDT-correct restore) */
  xmlContent?: string;
  /** Worldbuilding data as JSON */
  worldbuildingData?: Record<string, unknown>;
  /** Word count at time of snapshot */
  wordCount?: number;
  /** Additional metadata */
  metadata?: Record<string, unknown>;
  /** When this snapshot was created (ISO string) */
  createdAt: string;
}

/**
 * Complete project archive structure.
 * This is what gets serialized to JSON files within the ZIP.
 */
export interface ProjectArchive {
  /** Archive manifest */
  manifest: ArchiveManifest;
  /** Project metadata */
  project: ArchiveProject;
  /** Project elements tree */
  elements: ArchiveElement[];
  /** Document content for ITEM elements */
  documents: ArchiveDocumentContent[];
  /** Worldbuilding data for WB elements */
  worldbuilding: ArchiveWorldbuildingData[];
  /** Worldbuilding schemas/templates */
  schemas: ElementTypeSchema[];
  /** Time systems (calendars) installed in the project */
  timeSystems: TimeSystem[];
  /**
   * Random generators defined in the project. Optional so that archives
   * written before generators existed still import cleanly, without needing
   * an archive-version bump.
   */
  generators?: Generator[];
  /** Element relationships */
  relationships: ElementRelationship[];
  /** Custom relationship types */
  customRelationshipTypes: RelationshipTypeDefinition[];
  /** Tag definitions for this project */
  tags: TagDefinition[];
  /** Element tag assignments */
  elementTags: ElementTag[];
  /** Media-to-element tag associations */
  mediaTags?: MediaTag[];
  /** Publish plans */
  publishPlans: PublishPlan[];
  /** Media file manifest */
  media: ArchiveMediaFile[];
  /** Document snapshots (optional, for version history) */
  snapshots?: ArchiveSnapshot[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Export/Import Progress & State
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Progress phases for export operation.
 */
export enum ExportPhase {
  Initializing = 'initializing',
  SyncingDocuments = 'syncing-documents',
  DownloadingMedia = 'downloading-media',
  PackagingElements = 'packaging-elements',
  PackagingDocuments = 'packaging-documents',
  PackagingWorldbuilding = 'packaging-worldbuilding',
  PackagingSnapshots = 'packaging-snapshots',
  PackagingMedia = 'packaging-media',
  CreatingArchive = 'creating-archive',
  Complete = 'complete',
}

/**
 * Progress phases for import operation.
 */
export enum ImportPhase {
  Initializing = 'initializing',
  LoadingArchive = 'loading-archive',
  ValidatingArchive = 'validating-archive',
  CheckingSlug = 'checking-slug',
  CreatingProject = 'creating-project',
  CreatingBackupSnapshots = 'creating-backup-snapshots',
  ImportingElements = 'importing-elements',
  ImportingDocuments = 'importing-documents',
  ImportingWorldbuilding = 'importing-worldbuilding',
  ImportingSchemas = 'importing-schemas',
  ImportingRelationships = 'importing-relationships',
  ImportingSnapshots = 'importing-snapshots',
  ImportingData = 'importing-data',
  ImportingMedia = 'importing-media',
  UploadingMedia = 'uploading-media',
  Finalizing = 'finalizing',
  Complete = 'complete',
}

/**
 * Progress update during export/import operations.
 */
export interface ArchiveProgress {
  /** Current phase */
  phase: ExportPhase | ImportPhase;
  /** Overall progress (0-100) */
  progress: number;
  /** Human-readable message */
  message: string;
  /** Detailed sub-message */
  detail?: string;
  /** Current item index */
  currentItem?: number;
  /** Total items in current phase */
  totalItems?: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Error Types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Error types that can occur during import/export operations.
 */
export enum ProjectArchiveErrorType {
  /** Archive format is invalid or corrupted */
  InvalidFormat = 'INVALID_FORMAT',
  /** Archive is corrupted (missing or invalid files) */
  CorruptedArchive = 'CORRUPTED_ARCHIVE',
  /** Archive version is not supported */
  VersionMismatch = 'VERSION_MISMATCH',
  /** Archive version is newer than we support */
  UnsupportedVersion = 'UNSUPPORTED_VERSION',
  /** Slug already exists (user needs to choose another) */
  SlugTaken = 'SLUG_TAKEN',
  /** Validation failed */
  ValidationFailed = 'VALIDATION_FAILED',
  /** File system or IndexedDB error */
  StorageError = 'STORAGE_ERROR',
  /** Network error (e.g., failed to upload media) */
  NetworkError = 'NETWORK_ERROR',
  /** Documents not synced (export in server mode) */
  SyncRequired = 'SYNC_REQUIRED',
  /** Media download failed */
  MediaDownloadFailed = 'MEDIA_DOWNLOAD_FAILED',
  /** Media upload failed */
  MediaUploadFailed = 'MEDIA_UPLOAD_FAILED',
  /** User cancelled operation */
  Cancelled = 'CANCELLED',
}

/**
 * Error that occurred during import/export operations.
 */
export class ProjectArchiveError extends Error {
  constructor(
    public type: ProjectArchiveErrorType,
    message: string,
    public details?: unknown
  ) {
    super(message);
    this.name = 'ProjectArchiveError';
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Import Options
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Options for importing a project archive.
 */
export interface ImportOptions {
  /** Slug to use for the imported project */
  slug: string;
  /** Title override (defaults to archive's title) */
  title?: string;
  /** Whether to import in offline mode (no server sync) */
  offlineMode: boolean;
}

/**
 * Result of slug availability check.
 */
export interface SlugCheckResult {
  /** The slug that was checked */
  slug: string;
  /** Whether the slug is available */
  available: boolean;
  /** Suggested alternative if not available */
  suggestion?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Validation Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Validates that an object is a valid ArchiveManifest.
 */
export function isValidManifest(obj: unknown): obj is ArchiveManifest {
  if (!obj || typeof obj !== 'object') return false;
  const m = obj as Partial<ArchiveManifest>;
  return (
    typeof m.version === 'number' &&
    typeof m.exportedAt === 'string' &&
    typeof m.projectTitle === 'string' &&
    typeof m.originalSlug === 'string'
  );
}

/**
 * Validates that an object is a valid ArchiveProject.
 */
export function isValidProject(obj: unknown): obj is ArchiveProject {
  if (!obj || typeof obj !== 'object') return false;
  const p = obj as Partial<ArchiveProject>;
  return (
    typeof p.title === 'string' &&
    typeof p.slug === 'string' &&
    (p.description === undefined || typeof p.description === 'string')
  );
}

/**
 * Validates that an object is a valid ArchiveElement.
 */
export function isValidElement(obj: unknown): obj is ArchiveElement {
  if (!obj || typeof obj !== 'object') return false;
  const e = obj as Partial<ArchiveElement>;
  return (
    typeof e.id === 'string' &&
    typeof e.name === 'string' &&
    typeof e.type === 'string' &&
    typeof e.order === 'number' &&
    typeof e.level === 'number' &&
    (e.parentId === null || typeof e.parentId === 'string') &&
    (e.metadata === undefined ||
      (typeof e.metadata === 'object' && e.metadata !== null))
  );
}
