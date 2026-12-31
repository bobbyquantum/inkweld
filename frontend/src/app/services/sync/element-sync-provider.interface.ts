import { type Element } from '@inkweld/index';
import {
  type PresenceLocation,
  type PresenceSelection,
  type PresenceSession,
  type PresenceStatus,
  type PresenceUserIdentity,
} from '@inkweld/presence';
import { type CanvasContents, type CanvasEdit } from '@models/canvas-edit';
import type { CoverSource } from '@models/cover-source';
import {
  type ElementRelationship,
  type RelationshipTypeDefinition,
} from '@models/element-ref.model';
import { type Generator } from '@models/generator';
import type { HomePage } from '@models/home-page';
import { type ElementTag, type TagDefinition } from '@models/tag.model';
import { type TrashChange, type TrashEntry } from '@models/trash';
import { type Observable } from 'rxjs';

import { type DocumentSyncState } from '../../models/document-sync-state';
import { type MediaProjectTag } from '../../models/media-project-tag.model';
import { type MediaTag } from '../../models/media-tag.model';
import { type PublishPlan } from '../../models/publish-plan';
import { type ElementTypeSchema } from '../../models/schema-types';
import { type TimeSystem } from '../../models/time-system';

/** How a canvas edit reaches the rest of the app. */
export interface ApplyCanvasEditOptions {
  /**
   * The writer is not the editor holding this canvas (it is an agent), so
   * `canvasContents$` must report the change like another peer's edit, or an
   * open canvas tab would not show it.
   */
  external?: boolean;
}

/**
 * Local presence fields that can be set on a sync provider. These are
 * broadcast to other peers via the project-level presence protocol. Providers
 * without a real-time backend should treat `setLocalPresence` as a no-op.
 */
export interface LocalPresenceFields {
  /** Identity of the local user. Required before the initial Hello is sent. */
  user?: PresenceUserIdentity | null;
  /** Current liveness/editing state. */
  status?: PresenceStatus;
  /** Current project surface the user is focused on. */
  location?: PresenceLocation | null;
  /** Current surface/editor selection. `null` clears a previous selection. */
  selection?: PresenceSelection | null;
  /** Sender wall-clock timestamp for display/debugging. */
  lastActivityAt?: number;
}

export type {
  PresenceLocation,
  PresenceSelection,
  PresenceSession,
  PresenceStatus,
};

/**
 * Project metadata stored in Yjs for offline-first sync.
 * This includes fields that need CRDT conflict resolution.
 */
export interface ProjectMeta {
  /** Project display name/title */
  name: string;
  /** Project description */
  description: string;
  /** Media ID of the cover image (stored in local IndexedDB media library) */
  coverMediaId?: string;
  /** Ordered list of pinned element IDs (project-wide, owner-controlled) */
  pinnedElementIds?: string[];
  /**
   * Canvas frame the cover raster is generated from, when the cover is a
   * live canvas design rather than an uploaded image. Pass `undefined` with
   * the key present to clear it (see {@link IElementSyncProvider.updateProjectMeta}).
   */
  coverSource?: CoverSource;
  /**
   * The project's own home page; absent for the default one. Pass `undefined`
   * with the key present to go back to the default.
   */
  homePage?: HomePage;
  /** Last update timestamp (ISO string) for debugging */
  updatedAt: string;
}

/**
 * Configuration for connecting to a sync provider
 */
export interface SyncConnectionConfig {
  /** Project owner's username */
  username: string;
  /** Project slug */
  slug: string;
  /** WebSocket URL for server connections (optional for offline mode) */
  webSocketUrl?: string;
}

/**
 * Result of a sync connection attempt
 */
export interface SyncConnectionResult {
  success: boolean;
  error?: string;
  /** What went wrong, where the caller tells the reasons apart. */
  cause?: unknown;
}

/**
 * Abstraction for element synchronization.
 *
 * This interface allows swapping between different sync backends:
 * - YjsElementSyncProvider: Real-time sync via Yjs + WebSocket + IndexedDB
 * - OfflineElementSyncProvider: Local-only storage via IndexedDB
 * - MockElementSyncProvider: For testing
 *
 * The provider handles all the complexity of:
 * - Connection management (WebSocket, reconnection logic)
 * - Local persistence (IndexedDB)
 * - Conflict resolution (Yjs CRDTs)
 * - Sync state tracking
 */
export interface IElementSyncProvider {
  /**
   * Connect to the sync backend for a specific project.
   * Must be called before any read/write operations.
   *
   * @param config Connection configuration
   * @returns Promise resolving when initial sync is complete
   */
  connect(config: SyncConnectionConfig): Promise<SyncConnectionResult>;

  /**
   * Disconnect from the current sync session.
   * Cleans up all resources (WebSocket, IndexedDB handles, etc.)
   */
  disconnect(): void;

  /**
   * Check if currently connected to a sync session.
   */
  isConnected(): boolean;

  /**
   * Get the current sync state.
   */
  getSyncState(): DocumentSyncState;

  /**
   * Observable stream of sync state changes.
   */
  syncState$: Observable<DocumentSyncState>;

  /**
   * Emits whenever something in this document is changed on this device: the
   * elements, or anything else that the provider keeps.
   */
  localEdit$: Observable<void>;

  /**
   * Get the current elements array.
   * Returns an empty array if not connected.
   */
  getElements(): Element[];

  /**
   * Observable stream of element changes.
   * Emits whenever elements are added, removed, or modified
   * (either locally or from remote sync).
   */
  elements$: Observable<Element[]>;

  /**
   * Update the entire elements array.
   * The provider handles merging/conflict resolution.
   *
   * @param elements The new elements array
   */
  updateElements(elements: Element[]): void;

  /**
   * Observable stream of errors.
   * Emits connection errors, sync errors, etc.
   */
  errors$: Observable<string>;

  /**
   * Observable of the last connection error message.
   * Useful for displaying in tooltips. Null when no error or after successful connection.
   */
  lastConnectionError$: Observable<string | null>;

  /**
   * Emits when the user's access to the project may have changed: the
   * connection is back after a drop (the server drops it when their role
   * changes), or the server refused them.
   */
  recheckAccess$: Observable<void>;

  // ─────────────────────────────────────────────────────────────────────────────
  // Publish Plans
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Get the current publish plans array.
   * Returns an empty array if not connected.
   */
  getPublishPlans(): PublishPlan[];

  /**
   * Observable stream of publish plan changes.
   * Emits whenever plans are added, removed, or modified
   * (either locally or from remote sync).
   */
  publishPlans$: Observable<PublishPlan[]>;

  /**
   * Update the entire publish plans array.
   * The provider handles merging/conflict resolution.
   *
   * @param plans The new publish plans array
   */
  updatePublishPlans(plans: PublishPlan[]): void;

  // ─────────────────────────────────────────────────────────────────────────────
  // Relationships (stored centrally in project elements doc)
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Get the current relationships array.
   * Returns an empty array if not connected.
   */
  getRelationships(): ElementRelationship[];

  /**
   * Observable stream of relationship changes.
   * Emits whenever relationships are added, removed, or modified.
   */
  relationships$: Observable<ElementRelationship[]>;

  /**
   * Update the entire relationships array.
   * The provider handles merging/conflict resolution.
   *
   * @param relationships The new relationships array
   */
  updateRelationships(relationships: ElementRelationship[]): void;

  // ─────────────────────────────────────────────────────────────────────────────
  // Custom Relationship Types (project-specific)
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Get the current custom relationship types array.
   * Returns an empty array if not connected.
   */
  getCustomRelationshipTypes(): RelationshipTypeDefinition[];

  /**
   * Observable stream of custom relationship type changes.
   */
  customRelationshipTypes$: Observable<RelationshipTypeDefinition[]>;

  /**
   * Update the entire custom relationship types array.
   *
   * @param types The new custom relationship types array
   */
  updateCustomRelationshipTypes(types: RelationshipTypeDefinition[]): void;

  // ─────────────────────────────────────────────────────────────────────────────
  // Worldbuilding Schemas (project template library)
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Get the current worldbuilding schemas array.
   * Returns an empty array if not connected.
   */
  getSchemas(): ElementTypeSchema[];

  /**
   * Observable stream of schema changes.
   * Emits whenever schemas are added, removed, or modified.
   */
  schemas$: Observable<ElementTypeSchema[]>;

  /**
   * Update the entire schemas array.
   * The provider handles merging/conflict resolution.
   *
   * @param schemas The new schemas array
   */
  updateSchemas(schemas: ElementTypeSchema[]): void;

  // ─────────────────────────────────────────────────────────────────────────────
  // Time Systems (project calendar / time system library)
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Get the current time systems installed in the project.
   * Returns an empty array if not connected.
   */
  getTimeSystems(): TimeSystem[];

  /**
   * Observable stream of time-system changes.
   * Emits whenever time systems are installed, removed, or modified.
   */
  timeSystems$: Observable<TimeSystem[]>;

  /**
   * Update the entire time-systems array.
   * The provider handles merging/conflict resolution.
   *
   * @param systems The new time systems array
   */
  updateTimeSystems(systems: TimeSystem[]): void;

  // ─────────────────────────────────────────────────────────────────────────────
  // Random Generators (project name / place / prompt generators)
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Get the generators defined in the project.
   * Returns an empty array if not connected.
   */
  getGenerators(): Generator[];

  /**
   * Observable stream of generator changes.
   * Emits whenever generators are added, removed, or modified.
   */
  generators$: Observable<Generator[]>;

  /**
   * Update the entire generators array.
   * The provider handles merging/conflict resolution.
   *
   * @param generators The new generators array
   */
  updateGenerators(generators: Generator[]): void;

  // ─────────────────────────────────────────────────────────────────────────────
  // Tags (element tagging system)
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Get the current element tags array.
   * Returns an empty array if not connected.
   */
  getElementTags(): ElementTag[];

  /**
   * Observable stream of element tag changes.
   * Emits whenever tags are added or removed from elements.
   */
  elementTags$: Observable<ElementTag[]>;

  /**
   * Update the entire element tags array.
   * The provider handles merging/conflict resolution.
   *
   * @param tags The new element tags array
   */
  updateElementTags(tags: ElementTag[]): void;

  /**
   * Get the current custom tag definitions array.
   * Returns an empty array if not connected.
   */
  getCustomTags(): TagDefinition[];

  /**
   * Observable stream of custom tag definition changes.
   */
  customTags$: Observable<TagDefinition[]>;

  /**
   * Update the entire custom tag definitions array.
   *
   * @param tags The new custom tag definitions array
   */
  updateCustomTags(tags: TagDefinition[]): void;

  // ─────────────────────────────────────────────────────────────────────────────
  // Media Tags (media-to-element associations)
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Get the current media tags array.
   * Returns an empty array if not connected.
   */
  getMediaTags(): MediaTag[];

  /**
   * Observable stream of media tag changes.
   * Emits whenever media items are tagged/untagged from elements.
   */
  mediaTags$: Observable<MediaTag[]>;

  /**
   * Update the entire media tags array.
   * The provider handles merging/conflict resolution.
   *
   * @param tags The new media tags array
   */
  updateMediaTags(tags: MediaTag[]): void;

  // ─────────────────────────────────────────────────────────────────────────────
  // Media Project Tags (media-to-project-tag associations)
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Get the current media project tags array.
   * Returns an empty array if not connected.
   */
  getMediaProjectTags(): MediaProjectTag[];

  /**
   * Observable stream of media project tag changes.
   * Emits whenever media items are tagged/untagged with project tags.
   */
  mediaProjectTags$: Observable<MediaProjectTag[]>;

  /**
   * Update the entire media project tags array.
   * The provider handles merging/conflict resolution.
   *
   * @param tags The new media project tags array
   */
  updateMediaProjectTags(tags: MediaProjectTag[]): void;

  // ─────────────────────────────────────────────────────────────────────────────
  // Trash (deleted subtrees that can still be restored)
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Get the entries in the project Trash, newest first.
   * Returns an empty array if not connected.
   */
  getTrash(): TrashEntry[];

  /** Observable stream of the Trash entries, newest first. */
  trash$: Observable<TrashEntry[]>;

  /**
   * Add or drop Trash entries, replacing the element list in the same write
   * when `change.elements` is given. Entries are stored one per key, so two
   * writers trashing different elements at once both keep theirs.
   *
   * Applied optimistically; resolves to whether the write was stored (false
   * when not connected or the save failed, in which case the optimistic
   * state is rolled back). Callers with irreversible follow-up work, such as
   * deleting from the Trash for good, wait for it.
   */
  updateTrash(change: TrashChange): Promise<boolean>;

  // ─────────────────────────────────────────────────────────────────────────────
  // Project Metadata (name, description, cover - synced via Yjs for offline-first)
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Get the current project metadata.
   * Returns undefined if not connected or not yet loaded.
   */
  getProjectMeta(): ProjectMeta | undefined;

  /**
   * Observable stream of project metadata changes.
   * Emits whenever name, description, or cover changes.
   */
  projectMeta$: Observable<ProjectMeta | undefined>;

  /**
   * Update project metadata fields.
   * Only updates the fields provided (partial update).
   *
   * @param meta Partial metadata to update
   */
  updateProjectMeta(meta: Partial<ProjectMeta>): void;

  // ─────────────────────────────────────────────────────────────────────────────
  // Canvas contents (per-object, so concurrent drawing merges). A canvas id
  // is an element's id, or `tabCanvasId()` for a worldbuilding canvas tab.
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Read a canvas's synced contents.
   *
   * Returns `null` when the provider holds no state for that canvas yet —
   * a brand-new canvas, or one whose contents still only exist in the
   * element's `canvasConfig` metadata (after an import).
   */
  getCanvasContents(canvasId: string): CanvasContents | null;

  /**
   * Observable of one canvas's contents: the current ones, if it has any, and
   * then again whenever another peer changes it. Local edits are not echoed
   * back unless marked `external`: otherwise the caller already has that
   * state.
   */
  canvasContents$(canvasId: string): Observable<CanvasContents>;

  /**
   * Apply a granular change to a canvas.
   *
   * Real-time providers write each object separately so two people drawing at
   * once keep both strokes; single-writer providers may persist the canvas
   * however they like.
   */
  applyCanvasEdit(
    canvasId: string,
    edit: CanvasEdit,
    options?: ApplyCanvasEditOptions
  ): void;

  /**
   * Populate a canvas that has no synced contents yet, when it is created.
   * Does nothing when contents exist. Not for a canvas that is only opened:
   * its contents may exist and not have arrived on this device.
   */
  seedCanvasContents(canvasId: string, contents: CanvasContents): void;

  /**
   * Ids of every canvas the provider holds contents for. Used by
   * element-deletion cleanup to find pins that point at removed elements.
   */
  listCanvasIds(): string[];

  /**
   * Drop a canvas's synced contents when its element is deleted, so they do
   * not linger in the project document. Providers that keep the contents on
   * the element itself may treat this as a no-op.
   */
  deleteCanvas(canvasId: string): void;

  // ─────────────────────────────────────────────────────────────────────────────
  // Presence
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Set the local user's presence fields. Broadcast to other peers via the
   * project-level presence protocol so they can render presence (cursors,
   * avatars, "X is editing" indicators, etc.).
   *
   * Providers without a real-time backend MUST implement this as a no-op.
   *
   * @param fields Partial presence fields to merge into the local state.
   */
  setLocalPresence(fields: LocalPresenceFields): void;

  /**
   * Observable stream of remote presence sessions, excluding the local user by
   * username (so same-account multi-device sessions are filtered too).
   * Emits whenever any remote peer joins, leaves, or updates their presence
   * state. Providers without a real-time backend MUST emit an empty array.
   */
  remotePresence$: Observable<PresenceSession[]>;
}

/**
 * Injection token for the element sync provider.
 * Allows swapping implementations at runtime or in tests.
 */
export const ELEMENT_SYNC_PROVIDER = 'ELEMENT_SYNC_PROVIDER';
