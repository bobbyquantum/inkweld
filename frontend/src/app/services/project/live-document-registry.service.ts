import { inject, Injectable } from '@angular/core';
import { Subject } from 'rxjs';
import type * as Y from 'yjs';

import { StorageContextService } from '../core/storage-context.service';
import { DocumentStorageService } from '../local/document-storage.service';

/**
 * ProseMirror-free view of the documents that currently have a live
 * connection, plus the local-edit stream.
 *
 * `DocumentService` owns connections and the editor (ProseMirror, y-prosemirror
 * and every editor plugin hang off it). Anything that only needs to know
 * "is this document open, and if so which Y.Doc is it?" — Cloud Sync, the
 * auto-snapshot scheduler — must depend on this registry instead, otherwise
 * the whole editor stack becomes statically reachable from `main.ts` and
 * ships in the initial bundle. `DocumentService` writes here; nothing else
 * does.
 */
@Injectable({
  providedIn: 'root',
})
export class LiveDocumentRegistryService {
  private readonly storageContext = inject(StorageContextService);
  private readonly documentStorage = inject(DocumentStorageService);
  private readonly liveDocs = new Map<string, Y.Doc>();

  /**
   * Emits the document ID whenever a document receives a local edit (from
   * ProseMirror or programmatically), excluding IndexedDB loads and remote
   * WebSocket updates.
   */
  readonly localEdit$ = new Subject<string>();

  /** Called by DocumentService when a connection is created. */
  register(documentId: string, ydoc: Y.Doc): void {
    this.liveDocs.set(documentId, ydoc);
  }

  /** Called by DocumentService when a connection is torn down. */
  unregister(documentId: string): void {
    this.liveDocs.delete(documentId);
  }

  /** Called by DocumentService when every connection is torn down. */
  clear(): void {
    this.liveDocs.clear();
  }

  /** Whether an editor currently has this document open. */
  hasConnection(documentId: string): boolean {
    return this.liveDocs.has(documentId);
  }

  /**
   * The live Y.Doc for a document that currently has an open connection
   * (an editor is showing it), or null. Cloud sync applies remote updates to
   * the live doc so open editors reflect them immediately, and falls back to
   * a headless IndexedDB load otherwise.
   */
  getConnectedYDoc(documentId: string): Y.Doc | null {
    return this.liveDocs.get(documentId) ?? null;
  }

  /**
   * Whether a document has persisted content available locally, either via an
   * active collaboration connection or Yjs updates in IndexedDB. Never creates
   * an empty database shell, so it is safe to call for documents that have not
   * been synced to this device.
   */
  hasLocalContent(
    documentId: string,
    unreadable: 'empty' | 'reject' = 'empty'
  ): Promise<boolean> {
    if (this.liveDocs.has(documentId)) {
      return Promise.resolve(true);
    }
    return this.databaseHasContent(
      this.storageContext.prefixDocumentId(documentId),
      unreadable
    );
  }

  /**
   * Whether the document database named `dbName` holds at least one persisted
   * update, or gets one as soon as the browser accepts it. Takes the database
   * name as-is (no profile prefix is added), for docs whose storage name is not
   * a prose document id.
   *
   * A database that can't be read counts as empty, unless the caller has to
   * know the difference and asks for a rejection.
   */
  databaseHasContent(
    dbName: string,
    unreadable: 'empty' | 'reject' = 'empty'
  ): Promise<boolean> {
    if (this.documentStorage.heldText(dbName)) return Promise.resolve(true);
    return new Promise((resolve, reject) => {
      const fail = () => {
        if (unreadable === 'empty') resolve(false);
        else reject(new Error(`Could not read ${dbName}`));
      };
      let isMissing = false;
      try {
        const request = indexedDB.open(dbName);

        // onupgradeneeded fires when the DB doesn't exist (version 0 → 1)
        // Aborting prevents creating an empty shell database
        request.onupgradeneeded = event => {
          isMissing = true;
          (event.target as IDBOpenDBRequest).transaction?.abort();
        };

        request.onsuccess = () => {
          const db = request.result;

          // No object stores means no schema - definitely empty
          if (db.objectStoreNames.length === 0) {
            db.close();
            resolve(false);
            return;
          }

          // Persisted updates are in the 'updates' store.
          // A schema-only database (created but never synced) has the store
          // but zero records. Check for at least one record.
          const storeName = 'updates';
          if (!db.objectStoreNames.contains(storeName)) {
            // Unexpected schema - treat as having content to be safe
            db.close();
            resolve(true);
            return;
          }

          try {
            const tx = db.transaction(storeName, 'readonly');
            const store = tx.objectStore(storeName);
            const countRequest = store.count();

            countRequest.onsuccess = () => {
              db.close();
              resolve(countRequest.result > 0);
            };
            countRequest.onerror = () => {
              db.close();
              fail();
            };
          } catch {
            db.close();
            fail();
          }
        };

        // Covers both real errors and the AbortError from onupgradeneeded
        request.onerror = () => (isMissing ? resolve(false) : fail());
      } catch {
        fail();
      }
    });
  }
}
