import { vi } from 'vitest';
import * as Y from 'yjs';

/** Create a document's database with `records` rows in `updates`. */
export function seedDatabase(name: string, records: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('updates', { autoIncrement: true });
    };
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('updates', 'readwrite');
      const store = tx.objectStore('updates');
      const nothing = Y.encodeStateAsUpdate(new Y.Doc());
      for (let i = 0; i < records; i++) store.add(nothing);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error ?? new Error('transaction failed'));
    };
    request.onerror = () => reject(request.error ?? new Error('open failed'));
  });
}

export function deleteDatabase(name: string): Promise<void> {
  return new Promise(resolve => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}

/** Resolves with the records in the `updates` store of a database. */
export function readRecords(name: string): Promise<Uint8Array[]> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => {
      const db = request.result;
      const all = db.transaction('updates').objectStore('updates').getAll();
      all.onsuccess = () => {
        db.close();
        resolve(all.result as Uint8Array[]);
      };
    };
    request.onerror = () => reject(request.error ?? new Error('open failed'));
  });
}

/**
 * Fakes the clock, but not `setImmediate`, which the databases of the tests run
 * on: what is stored and read goes on by itself.
 */
export function fakeClock(): void {
  vi.useFakeTimers({
    toFake: [
      'Date',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
    ],
  });
}

/** The ways to change what a database holds. */
type Change = (...args: unknown[]) => IDBRequest;
const CHANGES = ['add', 'put', 'delete', 'clear'] as const;

/**
 * From now on the browser refuses changes to databases whose name matches, as
 * it does on a full disk: the request succeeds, and then the transaction is
 * aborted. `mockRestore` ends that.
 */
export function refuseWrites(name = /./): { mockRestore(): void } {
  const store = IDBObjectStore.prototype as unknown as Record<string, Change>;
  const spies = CHANGES.map(change => {
    const original = store[change];
    return vi.spyOn(store, change).mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      const request = original.apply(this, args);
      if (name.test(this.transaction.db.name)) {
        request.addEventListener('success', () => {
          const error = new DOMException('No room', 'QuotaExceededError');
          // Only the browser can abort what was asked to commit
          Object.assign(this.transaction, { error, _state: 'active' });
          this.transaction.abort();
        });
      }
      return request;
    });
  });
  return { mockRestore: () => spies.forEach(spy => spy.mockRestore()) };
}

/** What the system does to the databases of an app in the background. */
export function closeLikeSystem(db: IDBDatabase): void {
  db.close();
  db.onclose?.(new Event('close'));
}
