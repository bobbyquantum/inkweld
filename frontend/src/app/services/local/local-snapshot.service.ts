import { inject, Injectable } from '@angular/core';
import { forEachSequential } from '@inkweld/async';

import { LoggerService } from '../core/logger.service';
import { StorageContextService } from '../core/storage-context.service';
import { type StorageConfig, StorageService } from './storage.service';

/**
 * Stored snapshot record in IndexedDB
 *
 * Snapshots store document CONTENT (not Yjs state), enabling proper
 * CRDT-compliant restore operations using forward-only updates.
 */
export interface StoredSnapshot {
  /** Composite key: "projectKey:documentId:snapshotId" */
  id: string;
  /** Project key: "username/slug" */
  projectKey: string;
  /** Document element ID */
  documentId: string;
  /** User-provided snapshot name */
  name: string;
  /** Optional description */
  description?: string;
  /**
   * Document content as XML string.
   * This is the serialized ProseMirror/Yjs content that can be
   * restored using forward CRDT operations.
   */
  xmlContent: string;
  /**
   * Worldbuilding data as plain JSON (for worldbuilding elements).
   * Stored as JSON, restored using forward CRDT map operations.
   */
  worldbuildingData?: Record<string, unknown>;
  /** Word count at time of snapshot */
  wordCount?: number;
  /** Arbitrary metadata */
  metadata?: Record<string, unknown>;
  /** When this snapshot was created (ISO string) */
  createdAt: string;
  /** Whether this snapshot has been synced to server */
  synced: boolean;
  /** Server-assigned ID (once synced) */
  serverId?: string;
}

/**
 * Lightweight snapshot info (without blob data) for listing
 */
export interface SnapshotInfo {
  id: string;
  documentId: string;
  name: string;
  description?: string;
  wordCount?: number;
  createdAt: string;
  synced: boolean;
  serverId?: string;
}

/**
 * Options for creating a snapshot
 */
export interface CreateSnapshotOptions {
  name: string;
  description?: string;
  /** Document content as XML string */
  xmlContent: string;
  /** Worldbuilding data as plain JSON (for worldbuilding elements) */
  worldbuildingData?: Record<string, unknown>;
  /** Word count at time of snapshot */
  wordCount?: number;
  /** Arbitrary metadata */
  metadata?: Record<string, unknown>;
}

const SNAPSHOT_DB_BASE_NAME = 'inkweld-snapshots';

const STORE_NAME = 'snapshots';

function toSnapshotInfo(s: StoredSnapshot): SnapshotInfo {
  return {
    id: s.id,
    documentId: s.documentId,
    name: s.name,
    description: s.description,
    wordCount: s.wordCount,
    createdAt: s.createdAt,
    synced: s.synced,
    serverId: s.serverId,
  };
}

/**
 * The element that a snapshot's `documentId` names. Some are filed under the
 * element's id alone, others under `username:slug:elementId`: those that the
 * editor takes of a chapter and those that the app takes of any element by
 * itself. That address can also be one that the project had before. Compare
 * this and not the `documentId`, or some of an element's snapshots are missing.
 */
export function snapshotElementId(documentId: string): string {
  const parts = documentId.split(':');
  return parts.length < 3 ? documentId : parts.slice(2).join(':');
}

/**
 * Whether a snapshot's `documentId` names the element. An element of an
 * imported project can have colons in its id, which look like an address.
 */
export function isSnapshotOf(documentId: string, elementId: string): boolean {
  return (
    documentId === elementId || snapshotElementId(documentId) === elementId
  );
}

/** The same id, with the address of `projectKey` if it carries one. */
function documentIdIn(projectKey: string, documentId: string): string {
  const elementId = snapshotElementId(documentId);
  return elementId === documentId
    ? documentId
    : [...projectKey.split('/'), elementId].join(':');
}

/** The last part of a snapshot's composite id. */
function uuidOf(snapshot: { id: string }): string {
  return snapshot.id.slice(snapshot.id.lastIndexOf(':') + 1);
}

function byCreatedAtDesc(a: SnapshotInfo, b: SnapshotInfo): number {
  return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
}

/**
 * Service for storing and retrieving document snapshots in IndexedDB.
 *
 * Snapshots are stored locally and can be synced to the server when online.
 * This enables local snapshot creation and restoration.
 *
 * Key format: "projectKey:documentId:snapshotId" where:
 * - projectKey = "username/slug"
 * - documentId = element ID of the document
 * - snapshotId = UUID generated on creation
 *
 * @example
 * ```typescript
 * // Create a snapshot
 * const snapshot = await localSnapshot.createSnapshot('alice/my-novel', 'doc-123', {
 *   name: 'Chapter 1 draft',
 *   xmlContent: '<article>...</article>',
 *   wordCount: 1500,
 * });
 *
 * // List snapshots for a document
 * const snapshots = await localSnapshot.listSnapshots('alice/my-novel', 'doc-123');
 *
 * // Get full snapshot for restore
 * const full = await localSnapshot.getSnapshot('alice/my-novel', 'doc-123', snapshotId);
 *
 * // Delete a snapshot
 * await localSnapshot.deleteSnapshot('alice/my-novel', 'doc-123', snapshotId);
 * ```
 */
@Injectable({
  providedIn: 'root',
})
export class LocalSnapshotService {
  private readonly storageService = inject(StorageService);
  private readonly storageContext = inject(StorageContextService);
  private readonly logger = inject(LoggerService);

  /**
   * Get the database config with the prefixed database name
   */
  private get dbConfig(): StorageConfig {
    return {
      dbName: this.storageContext.prefixDbName(SNAPSHOT_DB_BASE_NAME),
      version: 1,
      stores: {
        snapshots: 'id', // Primary store, keyed by composite "projectKey:documentId:snapshotId"
      },
    };
  }

  /**
   * The active profile's snapshot database. StorageService keeps the
   * connection: the move to a server changes the profile without a reload.
   */
  private ensureDb(): Promise<IDBDatabase> {
    return this.storageService.initializeDatabase(this.dbConfig);
  }

  /**
   * Generate a composite key for a snapshot
   */
  private makeKey(
    projectKey: string,
    documentId: string,
    snapshotId: string
  ): string {
    return `${projectKey}:${documentId}:${snapshotId}`;
  }

  /**
   * Create a new snapshot for a document.
   *
   * @param projectKey Project key in format "username/slug"
   * @param documentId Document element ID
   * @param options Snapshot data
   * @returns The created snapshot
   */
  async createSnapshot(
    projectKey: string,
    documentId: string,
    options: CreateSnapshotOptions
  ): Promise<StoredSnapshot> {
    const db = await this.ensureDb();
    const snapshotId = crypto.randomUUID();
    const id = this.makeKey(projectKey, documentId, snapshotId);

    const snapshot: StoredSnapshot = {
      id,
      projectKey,
      documentId,
      name: options.name,
      description: options.description,
      xmlContent: options.xmlContent,
      worldbuildingData: options.worldbuildingData,
      wordCount: options.wordCount,
      metadata: options.metadata,
      createdAt: new Date().toISOString(),
      synced: false,
    };

    await this.storageService.put(db, STORE_NAME, snapshot);
    this.logger.debug(
      'LocalSnapshot',
      `Created snapshot ${snapshotId} for ${projectKey}/${documentId}`
    );

    return snapshot;
  }

  /**
   * Get a single snapshot by ID.
   *
   * @param projectKey Project key
   * @param documentId Document element ID
   * @param snapshotId Snapshot UUID
   * @returns The snapshot or undefined
   */
  async getSnapshot(
    projectKey: string,
    documentId: string,
    snapshotId: string
  ): Promise<StoredSnapshot | undefined> {
    const db = await this.ensureDb();
    const id = this.makeKey(projectKey, documentId, snapshotId);
    return this.storageService.get<StoredSnapshot>(db, STORE_NAME, id);
  }

  /**
   * Get a snapshot by its composite ID directly.
   *
   * @param id Composite snapshot ID
   * @returns The snapshot or undefined
   */
  async getSnapshotById(id: string): Promise<StoredSnapshot | undefined> {
    const db = await this.ensureDb();
    return this.storageService.get<StoredSnapshot>(db, STORE_NAME, id);
  }

  /**
   * List all snapshots for a specific document.
   *
   * @param projectKey Project key
   * @param documentId Document element ID
   * @returns Array of snapshot info (without blob data)
   */
  async listSnapshotsForDocument(
    projectKey: string,
    documentId: string
  ): Promise<SnapshotInfo[]> {
    const db = await this.ensureDb();
    const all = await this.storageService.getAll<StoredSnapshot>(
      db,
      STORE_NAME
    );
    const prefix = `${projectKey}:`;
    const elementId = snapshotElementId(documentId);

    return all
      .filter(
        s =>
          s.id.startsWith(prefix) &&
          snapshotElementId(s.documentId) === elementId
      )
      .map(toSnapshotInfo)
      .sort(byCreatedAtDesc);
  }

  /**
   * List all snapshots for a project.
   *
   * @param projectKey Project key
   * @returns Array of snapshot info
   */
  async listSnapshotsForProject(projectKey: string): Promise<SnapshotInfo[]> {
    const db = await this.ensureDb();
    const all = await this.storageService.getAll<StoredSnapshot>(
      db,
      STORE_NAME
    );
    const prefix = `${projectKey}:`;

    return all
      .filter(s => s.id.startsWith(prefix))
      .map(toSnapshotInfo)
      .sort(byCreatedAtDesc);
  }

  /**
   * Get all unsynced snapshots (for sync to server).
   *
   * @returns Array of full snapshot records that need syncing
   */
  async getUnsyncedSnapshots(): Promise<StoredSnapshot[]> {
    const db = await this.ensureDb();
    const all = await this.storageService.getAll<StoredSnapshot>(
      db,
      STORE_NAME
    );
    return all.filter(s => !s.synced);
  }

  /**
   * Mark a snapshot as synced to server.
   *
   * @param id Composite snapshot ID
   * @param serverId Server-assigned ID
   */
  async markSynced(id: string, serverId: string): Promise<void> {
    const db = await this.ensureDb();
    const snapshot = await this.storageService.get<StoredSnapshot>(
      db,
      STORE_NAME,
      id
    );

    if (snapshot) {
      snapshot.synced = true;
      snapshot.serverId = serverId;
      await this.storageService.put(db, STORE_NAME, snapshot);
    }
  }

  /**
   * Delete a snapshot.
   *
   * @param projectKey Project key
   * @param documentId Document element ID
   * @param snapshotId Snapshot UUID
   */
  async deleteSnapshot(
    projectKey: string,
    documentId: string,
    snapshotId: string
  ): Promise<void> {
    const db = await this.ensureDb();
    const id = this.makeKey(projectKey, documentId, snapshotId);
    await this.storageService.delete(db, STORE_NAME, id);
    this.logger.debug('LocalSnapshot', `Deleted snapshot ${snapshotId}`);
  }

  /**
   * Delete a snapshot by its composite ID.
   *
   * @param id Composite snapshot ID
   */
  async deleteSnapshotById(id: string): Promise<void> {
    const db = await this.ensureDb();
    await this.storageService.delete(db, STORE_NAME, id);
    this.logger.debug('LocalSnapshot', `Deleted snapshot ${id}`);
  }

  /**
   * Delete all snapshots for a project.
   *
   * @param projectKey Project key
   */
  async deleteAllForProject(projectKey: string): Promise<void> {
    const db = await this.ensureDb();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.getAll();

      request.onsuccess = () => {
        const all = request.result as StoredSnapshot[];
        const prefix = `${projectKey}:`;
        const toDelete = all.filter(s => s.id.startsWith(prefix));

        this.deleteSnapshots(store, toDelete)
          .then(() => {
            this.logger.debug(
              'LocalSnapshot',
              `Deleted ${toDelete.length} snapshots for ${projectKey}`
            );
            resolve();
          })
          .catch(reject);
      };

      request.onerror = () =>
        reject(new Error(request.error?.message ?? 'Request failed'));
      transaction.onerror = () =>
        reject(new Error(transaction.error?.message ?? 'Transaction failed'));
    });
  }

  private deleteSnapshots(
    store: IDBObjectStore,
    snapshots: StoredSnapshot[]
  ): Promise<void[]> {
    return Promise.all(
      snapshots.map(
        s =>
          new Promise<void>((res, rej) => {
            const deleteReq = store.delete(s.id);
            deleteReq.onsuccess = () => res();
            deleteReq.onerror = () =>
              rej(new Error(deleteReq.error?.message ?? 'Delete failed'));
          })
      )
    );
  }

  /**
   * Import a snapshot from archive data (e.g., during project import).
   *
   * @param projectKey Project key
   * @param snapshot Snapshot data from archive
   */
  async importSnapshot(
    projectKey: string,
    snapshot: {
      documentId: string;
      name: string;
      description?: string;
      /** XML content string */
      xmlContent?: string;
      /** Worldbuilding data as JSON */
      worldbuildingData?: Record<string, unknown>;
      wordCount?: number;
      metadata?: Record<string, unknown>;
      createdAt: string;
    },
    options: {
      /**
       * Keep a known snapshot id instead of minting one. Cloud Sync uses this
       * so the same snapshot lands under the same key on every device.
       */
      snapshotId?: string;
    } = {}
  ): Promise<StoredSnapshot> {
    const db = await this.ensureDb();
    const snapshotId = options.snapshotId ?? crypto.randomUUID();
    // The snapshots may come from another address: lists look for this one
    const documentId = documentIdIn(projectKey, snapshot.documentId);
    const id = this.makeKey(projectKey, documentId, snapshotId);

    const stored: StoredSnapshot = {
      id,
      projectKey,
      documentId,
      name: snapshot.name,
      description: snapshot.description,
      xmlContent: snapshot.xmlContent ?? '',
      worldbuildingData: snapshot.worldbuildingData,
      wordCount: snapshot.wordCount,
      metadata: snapshot.metadata,
      createdAt: snapshot.createdAt,
      synced: false, // Will need to sync to server when online
    };

    await this.storageService.put(db, STORE_NAME, stored);
    this.logger.debug(
      'LocalSnapshot',
      `Imported snapshot ${snapshotId} for ${projectKey}/${snapshot.documentId}`
    );

    return stored;
  }

  /**
   * Copy one project's snapshots from another profile into the active one,
   * under the project's new address. One that is here already is left alone:
   * the server may have it by now.
   */
  async copyFromProfile(
    configId: string,
    fromProjectKey: string,
    toProjectKey: string
  ): Promise<void> {
    const dbName = `${this.storageContext.getPrefixForConfig(configId)}${SNAPSHOT_DB_BASE_NAME}`;
    const source = await this.storageService.initializeDatabase({
      ...this.dbConfig,
      dbName,
    });
    const all = await this.storageService.getAll<StoredSnapshot>(
      source,
      STORE_NAME
    );
    const here = new Set(
      (await this.listSnapshotsForProject(toProjectKey)).map(uuidOf)
    );
    // Sequential: one IndexedDB write at a time; the first failure stops it.
    await forEachSequential(all, async snapshot => {
      const snapshotId = uuidOf(snapshot);
      if (!snapshot.id.startsWith(`${fromProjectKey}:`)) return;
      if (here.has(snapshotId)) return;
      await this.importSnapshot(toProjectKey, snapshot, { snapshotId });
    });
  }

  /**
   * Get all snapshots for export (full data).
   *
   * @param projectKey Project key
   * @returns Array of full snapshot records
   */
  async getSnapshotsForExport(projectKey: string): Promise<StoredSnapshot[]> {
    const db = await this.ensureDb();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.getAll();

      request.onsuccess = () => {
        const all = request.result as StoredSnapshot[];
        const prefix = `${projectKey}:`;
        const filtered = all
          .filter(s => s.id.startsWith(prefix))
          .sort(
            (a, b) =>
              new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
          );
        resolve(filtered);
      };

      request.onerror = () =>
        reject(new Error(request.error?.message ?? 'Request failed'));
      transaction.onerror = () =>
        reject(new Error(transaction.error?.message ?? 'Transaction failed'));
    });
  }
}
