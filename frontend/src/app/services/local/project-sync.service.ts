import { inject, Injectable, signal } from '@angular/core';
import { whenComplete } from '@utils/indexed-db';

import { StorageContextService } from '../core/storage-context.service';
import { isAside } from './copy-plan';
import { type StorageConfig, StorageService } from './storage.service';

/**
 * Pending project creation data stored for offline sync
 */
export interface PendingProjectCreation {
  /** Project data to create on server */
  projectData: {
    title: string;
    slug: string;
    description?: string;
  };
  /** Template ID to apply after creation (optional) */
  templateId?: string;
  /** When this was queued for creation */
  queuedAt: string;
  /**
   * Set once the server may have been asked to create it, until it refuses: an
   * answer can get lost. Only then can the server's project at the address, or
   * its deletion there, be of this one.
   */
  tried?: {
    /**
     * The deletion of an earlier project at the address that the server knew
     * of before, null for none. Missing when it couldn't be asked.
     */
    earlierDeletion?: string | null;
  };
}

/** What was changed of a project's record and still has to be sent. */
export interface PendingMetadata {
  title?: string;
  description?: string;
  isPublic?: boolean;
}

/**
 * Sync state for a project
 */
export interface ProjectSyncState {
  /** Project identifier: "username/slug" */
  projectKey: string;
  /** Last successful full sync timestamp (ISO string) */
  lastSync: string | null;
  /** Media IDs that were created/modified offline and need uploading */
  pendingUploads: string[];
  /** Pending metadata fields to sync (e.g., title/description) */
  pendingMetadata?: PendingMetadata;
  /** Pending project creation (project created offline, not yet synced to server) */
  pendingCreation?: PendingProjectCreation;
  /**
   * Whether the project's documents, files and snapshots still have to be
   * sent from here. Undefined when nobody ever looked.
   */
  contentPending?: boolean;
  /**
   * The id of the server's project that was created from the one here. The
   * address can be used again after a deletion, the id can't.
   */
  createdAs?: string;
  /** Current sync status */
  status: 'synced' | 'pending' | 'syncing' | 'error' | 'offline-only';
  /** Last error message if status is 'error' */
  lastError?: string;
}

/** Whether a pending upload is a project cover, which has its own upload. */
export function isCoverMediaId(mediaId: string): boolean {
  return mediaId.startsWith('cover');
}

const SYNC_DB_BASE_NAME = 'inkweld-sync';

const STORE_NAME = 'sync-state';
const TOMBSTONE_STORE_NAME = 'tombstones';

/**
 * Local tombstone record - tracks deleted projects to prevent re-upload
 */
export interface LocalTombstone {
  /** Project identifier: "username/slug" */
  projectKey: string;
  /** When the project was deleted (ISO string) */
  deletedAt: string;
}

/**
 * What waits to be sent after a later change. A field without a value says
 * nothing about it, and must not take an earlier value out of the queue.
 */
function withLater(
  earlier: PendingMetadata | undefined,
  later: PendingMetadata | undefined
): PendingMetadata {
  const changed = Object.entries(later ?? {}).filter(
    ([, value]) => value !== undefined
  );
  return { ...earlier, ...(Object.fromEntries(changed) as PendingMetadata) };
}

/** The state of a project of which this device had two copies. */
function joinStates(
  older: ProjectSyncState,
  newer: ProjectSyncState
): ProjectSyncState {
  const pendingMetadata = withLater(
    older.pendingMetadata,
    newer.pendingMetadata
  );
  return {
    ...older,
    ...newer,
    pendingUploads: [
      ...new Set([...older.pendingUploads, ...newer.pendingUploads]),
    ],
    pendingMetadata:
      Object.keys(pendingMetadata).length > 0 ? pendingMetadata : undefined,
    createdAs: newer.createdAs ?? older.createdAs,
    status: older.status === 'pending' ? 'pending' : newer.status,
  };
}

/**
 * Service for tracking sync state between offline and online storage.
 *
 * This service:
 * - Tracks which media needs to be uploaded when going online
 * - Persists sync state to IndexedDB
 * - Provides signals for reactive UI updates
 *
 * @example
 * ```typescript
 * // Mark a media item as pending upload
 * syncService.markPendingUpload('alice/my-novel', 'cover');
 *
 * // Check if project has pending changes
 * if (syncService.hasPendingChanges('alice/my-novel')) {
 *   await syncService.syncProject('alice/my-novel', 'up');
 * }
 *
 * // Get reactive sync state
 * const state = syncService.getSyncState('alice/my-novel');
 * ```
 */
@Injectable({
  providedIn: 'root',
})
export class ProjectSyncService {
  private readonly storageService = inject(StorageService);
  private readonly storageContext = inject(StorageContextService);

  /**
   * Get the database config with the prefixed database name
   */
  private get dbConfig(): StorageConfig {
    return {
      dbName: this.storageContext.prefixDbName(SYNC_DB_BASE_NAME),
      version: 2, // Bumped for tombstones store
      stores: {
        'sync-state': 'projectKey', // Keyed by "username/slug"
        [TOMBSTONE_STORE_NAME]: 'projectKey', // Keyed by "username/slug"
      },
    };
  }

  /** In-memory cache of sync states, see {@link stateKey} */
  private readonly syncStates = new Map<
    string,
    ReturnType<typeof signal<ProjectSyncState>>
  >();

  /** Changes that could not be stored yet, see {@link change} */
  private readonly unstoredChanges = new Map<
    string,
    ((current: ProjectSyncState) => ProjectSyncState)[]
  >();

  /** Reads of the stored states behind {@link syncStates} */
  private readonly loads = new Map<string, Promise<void>>();

  /**
   * States are kept per profile: the move to a server makes another profile
   * active without a reload.
   */
  private stateKey(projectKey: string): string {
    return this.storageContext.prefixDbName(projectKey);
  }

  /** The active profile's database. StorageService keeps the connection. */
  private ensureDb(): Promise<IDBDatabase> {
    return this.storageService.initializeDatabase(this.dbConfig);
  }

  /**
   * Get or create a default sync state
   */
  private createDefaultState(projectKey: string): ProjectSyncState {
    return {
      projectKey,
      lastSync: null,
      pendingUploads: [],
      pendingMetadata: undefined,
      pendingCreation: undefined,
      status: 'offline-only',
    };
  }

  // ============================================
  // PUBLIC API
  // ============================================

  /**
   * Get the sync state for a project (reactive signal).
   * Creates a default state if none exists.
   */
  getSyncState(
    projectKey: string
  ): ReturnType<typeof signal<ProjectSyncState>> {
    const key = this.stateKey(projectKey);
    let state = this.syncStates.get(key);
    if (!state) {
      state = signal(this.createDefaultState(projectKey));
      this.syncStates.set(key, state);

      // Load from IndexedDB asynchronously
      this.loads.set(key, this.loadSyncState(projectKey, state));
    }

    return state;
  }

  /**
   * The sync state once what is stored has been read. A change made to the
   * default state instead would overwrite what is stored with blanks.
   */
  async getLoadedSyncState(
    projectKey: string
  ): Promise<ReturnType<typeof signal<ProjectSyncState>>> {
    const state = this.getSyncState(projectKey);
    await this.loads.get(this.stateKey(projectKey));
    return state;
  }

  /**
   * What is stored about a project, also by other windows. Null if nothing is.
   * Rejects when that can't be read, for whoever has to be sure of it.
   */
  async readStored(projectKey: string): Promise<ProjectSyncState | null> {
    const stored = await this.storageService.get<ProjectSyncState>(
      await this.ensureDb(),
      STORE_NAME,
      projectKey
    );
    return this.withUnstoredChanges(projectKey, stored);
  }

  /**
   * Check if a project has pending changes that need syncing
   */
  hasPendingChanges(projectKey: string): boolean {
    const state = this.syncStates.get(this.stateKey(projectKey));
    const s = state?.();
    const hasUploads = (s?.pendingUploads.length ?? 0) > 0;
    const hasMetadata =
      !!s?.pendingMetadata &&
      (s.pendingMetadata.title !== undefined ||
        s.pendingMetadata.description !== undefined ||
        s.pendingMetadata.isPublic !== undefined);
    const hasPendingCreation = !!s?.pendingCreation;
    return hasUploads || hasMetadata || hasPendingCreation;
  }

  /**
   * Check if a project has a pending creation (created offline, not yet synced)
   */
  hasPendingCreation(projectKey: string): boolean {
    const state = this.syncStates.get(this.stateKey(projectKey));
    return !!state?.()?.pendingCreation;
  }

  /**
   * Mark a project as pending creation (created offline, needs to sync to server).
   * Call this when creating a project while the server is unavailable.
   */
  async markPendingCreation(
    projectKey: string,
    projectData: { title: string; slug: string; description?: string },
    templateId?: string
  ): Promise<void> {
    await this.change(projectKey, current => ({
      ...current,
      pendingCreation: {
        projectData,
        templateId,
        queuedAt: new Date().toISOString(),
      },
      status: 'pending',
    }));
  }

  /** Note that the server may have created the project, or that it didn't. */
  async setCreationTried(
    projectKey: string,
    tried: PendingProjectCreation['tried']
  ): Promise<void> {
    await this.change(projectKey, current =>
      current.pendingCreation
        ? {
            ...current,
            pendingCreation: { ...current.pendingCreation, tried },
          }
        : current
    );
  }

  /**
   * Clear pending creation after successful sync to server. The server has
   * the project's record then, but nothing that was written in it here.
   */
  async clearPendingCreation(
    projectKey: string,
    createdAs: string
  ): Promise<void> {
    await this.change(projectKey, current => ({
      ...current,
      pendingCreation: undefined,
      contentPending: true,
      createdAs,
      status:
        current.pendingUploads.length === 0 && !current.pendingMetadata
          ? 'synced'
          : current.status,
    }));
  }

  /**
   * Get all projects that have pending creations. Copies that are set aside are
   * in none of these lists: nothing of them is sent.
   */
  async getProjectsWithPendingCreations(): Promise<
    { projectKey: string; creation: PendingProjectCreation }[]
  > {
    const db = await this.ensureDb();

    return new Promise<
      { projectKey: string; creation: PendingProjectCreation }[]
    >((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      const results: {
        projectKey: string;
        creation: PendingProjectCreation;
      }[] = [];

      const request = store.openCursor();

      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          const state = cursor.value as ProjectSyncState;
          if (state.pendingCreation && !isAside(state.projectKey)) {
            results.push({
              projectKey: state.projectKey,
              creation: state.pendingCreation,
            });
          }
          cursor.continue();
        } else {
          resolve(results);
        }
      };

      request.onerror = () =>
        reject(
          new Error(
            `Failed to get projects with pending creations: ${request.error?.message}`
          )
        );
    });
  }

  /** Note whether the project's content still has to be sent from here. */
  async setContentPending(
    projectKey: string,
    contentPending: boolean
  ): Promise<void> {
    await this.change(projectKey, current => ({ ...current, contentPending }));
  }

  /** Get all projects whose content still has to be sent from here. */
  async getProjectsWithPendingContent(): Promise<string[]> {
    const states = await this.storageService.getAll<ProjectSyncState>(
      await this.ensureDb(),
      STORE_NAME
    );
    return states
      .filter(state => state.contentPending && !isAside(state.projectKey))
      .map(state => state.projectKey);
  }

  /**
   * Mark a media item as needing upload when going online.
   * Call this when creating/modifying media in offline mode.
   */
  async markPendingUpload(projectKey: string, mediaId: string): Promise<void> {
    await this.change(projectKey, current =>
      current.pendingUploads.includes(mediaId)
        ? current
        : {
            ...current,
            pendingUploads: [...current.pendingUploads, mediaId],
            status: 'pending',
          }
    );
  }

  /**
   * Remove a media item from pending uploads.
   * Call this after successfully uploading.
   */
  async clearPendingUpload(projectKey: string, mediaId: string): Promise<void> {
    await this.change(projectKey, current => ({
      ...current,
      pendingUploads: current.pendingUploads.filter(id => id !== mediaId),
      status: current.pendingUploads.length <= 1 ? 'synced' : current.status,
    }));
  }

  /**
   * Mark metadata fields as needing sync when going online.
   * Includes visibility changes made while the server is unavailable.
   */
  async markPendingMetadata(
    projectKey: string,
    metadata: PendingMetadata
  ): Promise<void> {
    await this.change(projectKey, current => ({
      ...current,
      pendingMetadata: withLater(current.pendingMetadata, metadata),
      status: 'pending',
    }));
  }

  /**
   * Take what was sent out of the queue. A field that was changed since stays.
   */
  async clearPendingMetadata(
    projectKey: string,
    sent: PendingMetadata
  ): Promise<void> {
    await this.change(projectKey, current => {
      const left: PendingMetadata = { ...current.pendingMetadata };
      for (const field of ['title', 'description', 'isPublic'] as const) {
        if (left[field] === sent[field]) delete left[field];
      }
      const isEmpty = Object.keys(left).length === 0;
      return {
        ...current,
        pendingMetadata: isEmpty ? undefined : left,
        status:
          isEmpty && current.pendingUploads.length === 0
            ? 'synced'
            : current.status,
      };
    });
  }

  /**
   * Mark all pending uploads as completed, except covers: a media sync stores
   * their files, but only the cover upload sets one as the project's cover.
   * Call this after a successful full sync.
   */
  async markSynced(projectKey: string): Promise<void> {
    await this.change(projectKey, current => {
      const pendingCovers = current.pendingUploads.filter(isCoverMediaId);
      return {
        ...current,
        lastSync: new Date().toISOString(),
        pendingUploads: pendingCovers,
        status: pendingCovers.length > 0 ? 'pending' : 'synced',
        lastError: undefined,
      };
    });
  }

  /**
   * Mark a sync as failed
   */
  async markSyncError(projectKey: string, error: string): Promise<void> {
    await this.change(projectKey, current => ({
      ...current,
      status: 'error',
      lastError: error,
    }));
  }

  /**
   * Mark a sync as in progress
   */
  markSyncing(projectKey: string): void {
    const state = this.getSyncState(projectKey);

    const updated: ProjectSyncState = {
      ...state(),
      status: 'syncing',
    };
    state.set(updated);
    // Don't persist syncing status - it's transient
  }

  /**
   * Get all projects that have pending uploads or metadata changes
   */
  async getProjectsWithPendingChanges(): Promise<string[]> {
    const db = await this.ensureDb();

    return new Promise<string[]>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      const results: string[] = [];

      const request = store.openCursor();

      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          const state = cursor.value as ProjectSyncState;
          const hasPendingUploads = state.pendingUploads.length > 0;
          const hasPendingMetadata =
            state.pendingMetadata?.title !== undefined ||
            state.pendingMetadata?.description !== undefined ||
            state.pendingMetadata?.isPublic !== undefined;
          const isPending = hasPendingUploads || hasPendingMetadata;
          if (isPending && !isAside(state.projectKey)) {
            results.push(state.projectKey);
          }
          cursor.continue();
        } else {
          resolve(results);
        }
      };

      request.onerror = () =>
        reject(
          new Error(
            `Failed to get projects with pending changes: ${request.error?.message}`
          )
        );
    });
  }

  /**
   * Take what is noted about a project along to its new address. Its content is
   * sent again there: the server refused what was written since it moved. If a
   * copy of it was there already, what waits of either is sent.
   */
  async moveState(from: string, to: string): Promise<void> {
    const db = await this.ensureDb();
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const moved = store.get(from) as IDBRequest<ProjectSyncState | undefined>;
    const there = store.get(to) as IDBRequest<ProjectSyncState | undefined>;
    // Requests are answered in order, so the other one has its result as well
    there.onsuccess = () => {
      const older = this.withUnstoredChanges(from, moved.result);
      const newer = this.withUnstoredChanges(to, there.result);
      const state =
        older && newer ? joinStates(older, newer) : (older ?? newer);
      store.delete(from);
      store.put({
        ...(state ?? this.createDefaultState(to)),
        projectKey: to,
        contentPending: true,
      });
    };
    await whenComplete(transaction);
    await Promise.all([this.reload(from), this.reload(to)]);
  }

  /** A state with what the browser refused to store. Null if there is none. */
  private withUnstoredChanges(
    projectKey: string,
    stored: ProjectSyncState | undefined
  ): ProjectSyncState | null {
    const changes = this.unstoredChanges.get(this.stateKey(projectKey)) ?? [];
    if (!stored && changes.length === 0) return null;
    return changes.reduce(
      (state, change) => change(state),
      stored ?? this.createDefaultState(projectKey)
    );
  }

  /** Read a state again that was changed where it's stored. */
  private async reload(projectKey: string): Promise<void> {
    const key = this.stateKey(projectKey);
    this.unstoredChanges.delete(key);
    const state = this.syncStates.get(key);
    if (!state) return;
    state.set(this.createDefaultState(projectKey));
    const load = this.loadSyncState(projectKey, state);
    this.loads.set(key, load);
    await load;
  }

  /**
   * Delete sync state for a project.
   * Call this when deleting a project.
   */
  async deleteSyncState(projectKey: string): Promise<void> {
    const db = await this.ensureDb();
    await this.storageService.delete(db, STORE_NAME, projectKey);
    this.syncStates.delete(this.stateKey(projectKey));
  }

  // ============================================
  // TOMBSTONES
  // ============================================

  /**
   * Create a tombstone for a deleted project.
   * Call this when deleting a project to prevent re-upload from offline devices.
   */
  async createTombstone(
    projectKey: string,
    deletedAt = new Date().toISOString()
  ): Promise<void> {
    try {
      const db = await this.ensureDb();
      const tombstone: LocalTombstone = { projectKey, deletedAt };
      await this.storageService.put(db, TOMBSTONE_STORE_NAME, tombstone);
    } catch (error) {
      console.error(`Failed to create tombstone for ${projectKey}:`, error);
    }
  }

  /**
   * Check if a project has a local tombstone (was deleted).
   */
  async hasTombstone(projectKey: string): Promise<boolean> {
    try {
      const db = await this.ensureDb();
      const tombstone = await this.storageService.get<LocalTombstone>(
        db,
        TOMBSTONE_STORE_NAME,
        projectKey
      );
      return !!tombstone;
    } catch (error) {
      console.error(`Failed to check tombstone for ${projectKey}:`, error);
      return false;
    }
  }

  /**
   * Get all local tombstones (for batch checking during sync).
   */
  async getAllTombstones(): Promise<LocalTombstone[]> {
    const db = await this.ensureDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(TOMBSTONE_STORE_NAME, 'readonly');
      const store = transaction.objectStore(TOMBSTONE_STORE_NAME);
      const request = store.getAll();

      request.onsuccess = () => resolve(request.result as LocalTombstone[]);
      request.onerror = () =>
        reject(
          new Error(`Failed to get tombstones: ${request.error?.message}`)
        );
    });
  }

  /**
   * Remove a tombstone (e.g., when intentionally recreating a project).
   */
  async removeTombstone(projectKey: string): Promise<void> {
    try {
      const db = await this.ensureDb();
      await this.storageService.delete(db, TOMBSTONE_STORE_NAME, projectKey);
    } catch (error) {
      console.error(`Failed to remove tombstone for ${projectKey}:`, error);
    }
  }

  // ============================================
  // PERSISTENCE
  // ============================================

  /**
   * Load sync state from IndexedDB
   */
  private async loadSyncState(
    projectKey: string,
    state: ReturnType<typeof signal<ProjectSyncState>>
  ): Promise<void> {
    try {
      const db = await this.ensureDb();
      const stored = await this.storageService.get<ProjectSyncState>(
        db,
        STORE_NAME,
        projectKey
      );

      if (stored) {
        state.set(stored);
      }
    } catch (error) {
      console.error(`Failed to load sync state for ${projectKey}:`, error);
    }
  }

  /**
   * Change what is stored, in one step: this and other windows note titles,
   * covers and content independently, and none may undo the note of another.
   */
  private async change(
    projectKey: string,
    apply: (current: ProjectSyncState) => ProjectSyncState
  ): Promise<void> {
    const state = await this.getLoadedSyncState(projectKey);
    const key = this.stateKey(projectKey);
    let changes = [apply];
    try {
      state.set(
        await this.storageService.update<ProjectSyncState>(
          await this.ensureDb(),
          STORE_NAME,
          projectKey,
          stored => {
            // With those that could not be stored before: what is stored
            // doesn't have them, and it replaces the state here.
            changes = [...(this.unstoredChanges.get(key) ?? []), apply];
            this.unstoredChanges.delete(key);
            return changes.reduce(
              (current, change) => change(current),
              stored ?? state()
            );
          }
        )
      );
    } catch (error) {
      console.error(`Failed to save sync state for ${projectKey}:`, error);
      const later = this.unstoredChanges.get(key) ?? [];
      this.unstoredChanges.set(key, [...later, ...changes]);
      state.update(apply);
    }
  }
}
