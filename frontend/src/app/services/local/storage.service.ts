import { Injectable, signal } from '@angular/core';
import { commit, openInTime, whenComplete } from '@utils/indexed-db';

export interface StorageConfig {
  dbName: string;
  version: number;
  stores: { [key: string]: string | null }; // null means no keyPath
}

export class StorageError extends Error {
  constructor(
    message: string,
    public readonly code: 'UNAVAILABLE' | 'TRANSACTION_ERROR' | 'REQUEST_ERROR',
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = 'StorageError';
  }
}

@Injectable({
  providedIn: 'root',
})
export class StorageService {
  readonly isAvailable = signal(typeof indexedDB !== 'undefined');
  private readonly dbConnections = new Map<string, Promise<IDBDatabase>>();

  /**
   * Open a database, or get the connection that is open already. Ask again
   * before each use instead of keeping the connection: the browser may close
   * it, as iOS does in the background, or fail to open it. The next call then
   * opens it again.
   */
  async initializeDatabase(config: StorageConfig): Promise<IDBDatabase> {
    if (!this.isAvailable()) {
      throw new StorageError(
        'IndexedDB is not available in this environment',
        'UNAVAILABLE'
      );
    }

    const known = this.dbConnections.get(config.dbName);
    if (known) return await known;

    const connection = openInTime(openDatabase(config)).catch(
      (error: unknown) => {
        throw failure('open database', 'REQUEST_ERROR', error);
      }
    );
    const forget = () => {
      if (this.dbConnections.get(config.dbName) === connection) {
        this.dbConnections.delete(config.dbName);
      }
    };
    connection.then(db => (db.onclose = forget), forget);
    this.dbConnections.set(config.dbName, connection);
    return await connection;
  }

  get<T>(
    db: IDBDatabase,
    storeName: string,
    key: IDBValidKey
  ): Promise<T | undefined> {
    return this.read<T | undefined>(db, storeName, 'get value', store =>
      store.get(key)
    );
  }

  getAll<T>(
    db: IDBDatabase,
    storeName: string,
    range?: IDBKeyRange
  ): Promise<T[]> {
    return this.read<T[]>(db, storeName, 'get all values', store =>
      store.getAll(range)
    );
  }

  /** The keys alone, for a store whose values are large. */
  getAllKeys<K extends IDBValidKey>(
    db: IDBDatabase,
    storeName: string,
    range?: IDBKeyRange
  ): Promise<K[]> {
    return this.read<K[]>(db, storeName, 'get all keys', store =>
      store.getAllKeys(range)
    );
  }

  put<T>(
    db: IDBDatabase,
    storeName: string,
    value: T,
    key?: IDBValidKey
  ): Promise<void> {
    return this.write(db, storeName, 'put value', store =>
      key ? store.put(value, key) : store.put(value)
    );
  }

  /**
   * Read a value, change it and write it back in one transaction, so that
   * nothing written meanwhile, here or in another window, is lost. Resolves
   * to the new value once it is stored. With `undefined` as the new value
   * nothing is stored under the key afterwards.
   */
  async update<T>(
    db: IDBDatabase,
    storeName: string,
    key: IDBValidKey,
    change: (stored: T | undefined) => T
  ): Promise<T> {
    let updated: T;
    const transaction = db.transaction(storeName, 'readwrite');
    const store = transaction.objectStore(storeName);
    const request = store.get(key);
    request.onsuccess = () => {
      updated = change(request.result as T | undefined);
      if (updated === undefined) store.delete(key);
      else store.put(updated);
      transaction.commit();
    };
    await stored('update value', whenComplete(transaction));
    return updated!;
  }

  delete(
    db: IDBDatabase,
    storeName: string,
    key: IDBValidKey | IDBKeyRange
  ): Promise<void> {
    return this.write(db, storeName, 'delete value', store =>
      store.delete(key)
    );
  }

  clear(db: IDBDatabase, storeName: string): Promise<void> {
    return this.write(db, storeName, 'clear store', store => store.clear());
  }

  closeDatabase(dbName: string): void {
    const connection = this.dbConnections.get(dbName);
    connection?.then(db => db.close()).catch(() => undefined);
    this.dbConnections.delete(dbName);
  }

  /**
   * Close every cached connection to a database whose name starts with
   * `prefix` (one profile's databases), so deleting them isn't blocked
   */
  closeDatabasesWithPrefix(prefix: string): void {
    for (const dbName of this.dbConnections.keys()) {
      if (dbName.startsWith(prefix)) this.closeDatabase(dbName);
    }
  }

  closeAll(): void {
    this.closeDatabasesWithPrefix('');
  }

  private read<T>(
    db: IDBDatabase,
    storeName: string,
    action: string,
    ask: (store: IDBObjectStore) => IDBRequest
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readonly');
      const request = ask(transaction.objectStore(storeName));
      request.onsuccess = () => resolve(request.result as T);
      request.onerror = () =>
        reject(failure(action, 'REQUEST_ERROR', request.error));
    });
  }

  /** Resolves when the change is stored. */
  private async write(
    db: IDBDatabase,
    storeName: string,
    action: string,
    change: (store: IDBObjectStore) => void
  ): Promise<void> {
    const transaction = db.transaction(storeName, 'readwrite');
    change(transaction.objectStore(storeName));
    await stored(action, commit(transaction));
  }
}

async function stored(
  action: string,
  completion: Promise<void>
): Promise<void> {
  try {
    await completion;
  } catch (error) {
    throw failure(action, 'TRANSACTION_ERROR', error);
  }
}

/** Open a database, and make the stores that it doesn't have yet. */
function openDatabase(config: StorageConfig): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(config.dbName, config.version);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const [storeName, keyPath] of Object.entries(config.stores)) {
        if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName, keyPath ? { keyPath } : undefined);
        }
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error!);
  });
}

function failure(
  action: string,
  code: StorageError['code'],
  cause: unknown
): StorageError {
  const reason = (cause as Error | null)?.message;
  return new StorageError(`Failed to ${action}: ${reason}`, code, { cause });
}
