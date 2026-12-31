import { inject, Injectable } from '@angular/core';
import { StorageContextService } from '@services/core/storage-context.service';
import { StorageService } from '@services/local/storage.service';

const DB_BASE_NAME = 'inkweld-cloud-sync';
const STORE_NAME = 'files';

/** Every path that starts with `prefix` */
function startingWith(prefix: string): IDBKeyRange {
  return IDBKeyRange.bound(prefix, `${prefix}\uffff`);
}

/**
 * What this device last saw for one remote file.
 *
 * `remoteVersion` is the provider version tag after our last pull or push.
 * `localDigest` is the encoded Yjs state vector (or content hash for JSON)
 * of what we last pushed or merged, so "has anything changed locally since"
 * is a cheap string comparison with no remote round trip.
 * `snapshotDigest` (Yjs documents only) also covers what was deleted, which a
 * state vector leaves out. Records written by older versions have none.
 * `savedIds` (`savedFilesPath` only) are the media files and versions that were
 * both here and in the cloud after the last sync.
 */
export interface CloudFileRecord {
  path: string;
  remoteVersion: string;
  localDigest: string;
  snapshotDigest?: string;
  savedIds?: string[];
  syncedAt: string;
}

/**
 * Per-device bookkeeping for Cloud Sync, kept in a prefixed IndexedDB so each
 * connected account tracks its own remote folder.
 */
@Injectable({
  providedIn: 'root',
})
export class CloudSyncStateService {
  private readonly storage = inject(StorageService);
  private readonly storageContext = inject(StorageContextService);
  /** The database that was opened for the active profile */
  private ownDbName: string | null = null;

  async get(path: string): Promise<CloudFileRecord | null> {
    const db = await this.ensureDb();
    return (
      (await this.storage.get<CloudFileRecord>(db, STORE_NAME, path)) ?? null
    );
  }

  async set(record: CloudFileRecord): Promise<void> {
    await this.storage.put(await this.ensureDb(), STORE_NAME, record);
  }

  async delete(path: string): Promise<void> {
    await this.storage.delete(await this.ensureDb(), STORE_NAME, path);
  }

  /** All records whose path starts with `prefix` */
  async listByPrefix(prefix: string): Promise<CloudFileRecord[]> {
    const db = await this.ensureDb();
    return this.storage.getAll(db, STORE_NAME, startingWith(prefix));
  }

  /** Forget every record under a prefix (project deleted or reset) */
  async deleteByPrefix(prefix: string): Promise<void> {
    const db = await this.ensureDb();
    await this.storage.delete(db, STORE_NAME, startingWith(prefix));
  }

  /**
   * Whether a profile has a record for `path`, whichever profile is active.
   * The move to a server asks after the sign-in has switched to the server.
   * Another profile's database is closed again afterwards.
   */
  async hasRecordInConfig(configId: string, path: string): Promise<boolean> {
    const dbName = `${this.storageContext.getPrefixForConfig(configId)}${DB_BASE_NAME}`;
    if (dbName === this.storageContext.prefixDbName(DB_BASE_NAME)) {
      return (await this.get(path)) !== null;
    }
    try {
      const db = await this.open(dbName);
      return (await this.storage.get(db, STORE_NAME, path)) !== undefined;
    } finally {
      this.storage.closeDatabase(dbName);
    }
  }

  /** The active profile's database. StorageService keeps the connection. */
  private ensureDb(): Promise<IDBDatabase> {
    const dbName = this.storageContext.prefixDbName(DB_BASE_NAME);
    // Context switched (different account): drop the old connection
    if (this.ownDbName && this.ownDbName !== dbName) {
      this.storage.closeDatabase(this.ownDbName);
    }
    this.ownDbName = dbName;
    return this.open(dbName);
  }

  private open(dbName: string): Promise<IDBDatabase> {
    const stores = { [STORE_NAME]: 'path' };
    return this.storage.initializeDatabase({ dbName, version: 1, stores });
  }
}
