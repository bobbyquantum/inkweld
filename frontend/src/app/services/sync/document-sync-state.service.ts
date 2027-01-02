import { inject, Injectable } from '@angular/core';
import {
  type ProjectAddress,
  StorageContextService,
} from '@services/core/storage-context.service';
import { StorageService } from '@services/local/storage.service';
import { whenComplete } from '@utils/indexed-db';

const DB_BASE_NAME = 'inkweld-document-sync-state';
const STORE_NAME = 'documents';

/**
 * What this device last synced for one server document.
 *
 * `serverRevision` is the opaque token the server reported for the document at
 * the moment of our last successful sync (see the backend's per-document
 * revision manifest). `stateDigest` is base64 of the document's Yjs state
 * vector after that same sync, so "has anything changed locally since" is a
 * cheap string comparison with no network round trip.
 *
 * Bulk sync skips a document only when BOTH match again: the server revision is
 * unchanged (nobody else edited it) and the local state vector is unchanged
 * (this device has no unsynced edits). Missing either forces a sync.
 */
export interface DocumentSyncRecord {
  /** Server document id (`username:slug:elementId`). */
  documentId: string;
  serverRevision: string | null;
  stateDigest: string;
  /** When the sync began: what was written here until then is part of it. */
  syncedAt: string;
  /**
   * The server project (its id, not its address) that was asked and holds
   * this state. Missing in records from before the server was asked.
   */
  projectId?: string;
  /**
   * The revision with which the server held this state. Unlike
   * {@link serverRevision} it can include changes of others that this device
   * doesn't have, so it says what is safe on the server, not what can be
   * skipped. Missing where both are the same, and in older records.
   */
  heldRevision?: string | null;
  /**
   * When the document was last edited on this device. Gone as soon as a server
   * project was asked and holds the edit.
   */
  editedAt?: string;
}

const NEVER_SYNCED = { serverRevision: null, stateDigest: '', syncedAt: '' };

/** What the ids of a project's documents begin with. */
function documentIdStarts({ username, slug }: ProjectAddress): string[] {
  return [`${username}:${slug}:`, `worldbuilding:${username}:${slug}:`];
}

/** Whether the server was asked after this edit, and holds it. */
function includesEdit(record: DocumentSyncRecord, editedAt: string): boolean {
  return record.projectId !== undefined && editedAt <= record.syncedAt;
}

/**
 * Per-device bookkeeping for the bulk document-sync manifest, kept in a
 * prefixed IndexedDB so each connected account tracks its own revision map.
 *
 * This is the durable half of the sync fast path: without it, "locally clean
 * and unchanged on the server" is indistinguishable from "edited offline and
 * never pushed", so no document could ever be skipped safely.
 */
@Injectable({
  providedIn: 'root',
})
export class DocumentSyncStateService {
  private readonly storage = inject(StorageService);
  private readonly storageContext = inject(StorageContextService);

  async get(documentId: string): Promise<DocumentSyncRecord | null> {
    return (await this.getMany([documentId])).get(documentId) ?? null;
  }

  /** Read records for many documents in one transaction. */
  async getMany(
    documentIds: string[]
  ): Promise<Map<string, DocumentSyncRecord>> {
    const found = new Map<string, DocumentSyncRecord>();
    if (documentIds.length === 0) return found;

    const transaction = (await this.ensureDb()).transaction(STORE_NAME);
    const store = transaction.objectStore(STORE_NAME);
    for (const documentId of documentIds) {
      const request = store.get(documentId);
      request.onsuccess = () => {
        const record = request.result as DocumentSyncRecord | undefined;
        if (record) found.set(record.documentId, record);
      };
    }
    await whenComplete(transaction);
    return found;
  }

  async set(record: DocumentSyncRecord): Promise<void> {
    await this.storage.put(await this.ensureDb(), STORE_NAME, record);
  }

  /**
   * Write many records in a single transaction (used after a batch sync).
   * An edit stays noted unless the record says that the server holds it.
   */
  async setMany(records: DocumentSyncRecord[]): Promise<void> {
    if (records.length === 0) return;
    const byId = new Map(records.map(record => [record.documentId, record]));
    await this.update([...byId.keys()], (documentId, stored) => {
      const record = byId.get(documentId)!;
      const editedAt = stored?.editedAt;
      return editedAt === undefined || includesEdit(record, editedAt)
        ? record
        : { ...record, editedAt };
    });
  }

  /** Note that a document was edited here, until the server holds the edit. */
  async noteEdit(documentId: string, editedAt: string): Promise<void> {
    await this.update([documentId], (_, stored) => {
      if (stored && includesEdit(stored, editedAt)) return stored;
      return { ...(stored ?? { documentId, ...NEVER_SYNCED }), editedAt };
    });
  }

  /** Read and write records in a single transaction. */
  private async update(
    documentIds: string[],
    change: (
      documentId: string,
      stored: DocumentSyncRecord | undefined
    ) => DocumentSyncRecord
  ): Promise<void> {
    const db = await this.ensureDb();
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    let waiting = documentIds.length;
    for (const documentId of documentIds) {
      const request = store.get(documentId);
      request.onsuccess = () => {
        const stored = request.result as DocumentSyncRecord | undefined;
        store.put(change(documentId, stored));
        waiting--;
        if (waiting === 0) transaction.commit();
      };
    }
    await whenComplete(transaction);
  }

  /**
   * Take the records of a project along to its new address. Where there was one
   * already, two copies of a document have been joined, and no server was asked
   * about the result.
   */
  async moveProject(from: ProjectAddress, to: ProjectAddress): Promise<void> {
    const db = await this.ensureDb();
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const joinedAt = new Date().toISOString();
    const move = (record: DocumentSyncRecord, documentId: string) => {
      store.delete(record.documentId);
      const there = store.get(documentId);
      there.onsuccess = () => {
        store.put(
          there.result
            ? { documentId, ...NEVER_SYNCED, editedAt: joinedAt }
            : { ...record, documentId }
        );
      };
    };
    const newStarts = documentIdStarts(to);
    for (const [index, start] of documentIdStarts(from).entries()) {
      const records = store.getAll(IDBKeyRange.bound(start, `${start}\uffff`));
      records.onsuccess = () => {
        for (const record of records.result as DocumentSyncRecord[]) {
          move(
            record,
            newStarts[index] + record.documentId.slice(start.length)
          );
        }
      };
    }
    await whenComplete(transaction);
  }

  /** Forget a document's sync bookkeeping (e.g. after it is deleted). */
  async delete(documentId: string): Promise<void> {
    await this.storage.delete(await this.ensureDb(), STORE_NAME, documentId);
  }

  /** The active profile's database. StorageService keeps the connection. */
  private async ensureDb(): Promise<IDBDatabase> {
    const dbName = this.storageContext.prefixDbName(DB_BASE_NAME);
    const stores = { [STORE_NAME]: 'documentId' };
    const db = await this.storage.initializeDatabase({
      dbName,
      version: 1,
      stores,
    });
    // Let an account's databases be deleted (sign-out, account removal)
    // without this connection blocking it; the next call reopens.
    db.onversionchange = () => this.storage.closeDatabase(dbName);
    return db;
  }
}
