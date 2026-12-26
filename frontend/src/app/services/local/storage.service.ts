import { Injectable, signal } from '@angular/core';

export interface StorageConfig {
  dbName: string;
  version: number;
  stores: { [key: string]: string | null }; // null means no keyPath
}

export class StorageError extends Error {
  constructor(
    message: string,
    public readonly code: 'UNAVAILABLE' | 'TRANSACTION_ERROR' | 'REQUEST_ERROR'
  ) {
    super(message);
    this.name = 'StorageError';
  }
}

@Injectable({
  providedIn: 'root',
})
export class StorageService {
  readonly isAvailable = signal(typeof indexedDB !== 'undefined');
  private readonly dbConnections = new Map<string, Promise<IDBDatabase>>();

  async initializeDatabase(config: StorageConfig): Promise<IDBDatabase> {
    if (!this.isAvailable()) {
      throw new StorageError(
        'IndexedDB is not available in this environment',
        'UNAVAILABLE'
      );
    }

    if (this.dbConnections.has(config.dbName)) {
      return await this.dbConnections.get(config.dbName)!;
    }

    const dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(config.dbName, config.version);

      request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
        const db = (event.target as IDBOpenDBRequest).result;

        // Create or update stores
        for (const [storeName, keyPath] of Object.entries(config.stores)) {
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName, keyPath ? { keyPath } : undefined);
          }
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(
          new StorageError(
            `Failed to open database: ${request.error?.message}`,
            'REQUEST_ERROR'
          )
        );
    });

    this.dbConnections.set(config.dbName, dbPromise);
    return await dbPromise;
  }

  get<T>(
    db: IDBDatabase,
    storeName: string,
    key: IDBValidKey
  ): Promise<T | undefined> {
    return new Promise<T | undefined>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readonly');
      const store = transaction.objectStore(storeName);
      const request = store.get(key);

      request.onsuccess = () => resolve(request.result as T | undefined);
      request.onerror = () =>
        reject(
          new StorageError(
            `Failed to get value: ${request.error?.message}`,
            'REQUEST_ERROR'
          )
        );

      transaction.onerror = () =>
        reject(
          new StorageError(
            `Transaction failed: ${transaction.error?.message}`,
            'TRANSACTION_ERROR'
          )
        );
    });
  }

  put<T>(
    db: IDBDatabase,
    storeName: string,
    value: T,
    key?: IDBValidKey
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      const request = key ? store.put(value, key) : store.put(value);

      // Not on the request's success: when the storage is full, the browser
      // takes the write back only while the transaction completes.
      transaction.oncomplete = () => resolve();
      transaction.onabort = () =>
        reject(
          transaction.error ??
            new StorageError('Transaction aborted', 'TRANSACTION_ERROR')
        );
      request.onerror = () =>
        reject(
          new StorageError(
            `Failed to put value: ${request.error?.message}`,
            'REQUEST_ERROR'
          )
        );

      transaction.onerror = () =>
        reject(
          new StorageError(
            `Transaction failed: ${transaction.error?.message}`,
            'TRANSACTION_ERROR'
          )
        );
    });
  }

  /**
   * Read a value, change it and write it back in one transaction, so that
   * nothing written meanwhile, here or in another window, is lost. Resolves
   * to the new value once it is stored.
   */
  update<T>(
    db: IDBDatabase,
    storeName: string,
    key: IDBValidKey,
    change: (stored: T | undefined) => T
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      const request = store.get(key);
      let updated: T;

      request.onsuccess = () => {
        updated = change(request.result as T | undefined);
        store.put(updated);
      };
      transaction.oncomplete = () => resolve(updated);
      transaction.onabort = () =>
        reject(
          transaction.error ??
            new StorageError('Transaction aborted', 'TRANSACTION_ERROR')
        );
    });
  }

  delete(
    db: IDBDatabase,
    storeName: string,
    key: IDBValidKey | IDBKeyRange
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      const request = store.delete(key);

      request.onsuccess = () => resolve();
      request.onerror = () =>
        reject(
          new StorageError(
            `Failed to delete value: ${request.error?.message}`,
            'REQUEST_ERROR'
          )
        );

      transaction.onerror = () =>
        reject(
          new StorageError(
            `Transaction failed: ${transaction.error?.message}`,
            'TRANSACTION_ERROR'
          )
        );
    });
  }

  getAll<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
    return new Promise<T[]>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readonly');
      const store = transaction.objectStore(storeName);
      const request = store.getAll();

      request.onsuccess = () => resolve(request.result as T[]);
      request.onerror = () =>
        reject(
          new StorageError(
            `Failed to get all values: ${request.error?.message}`,
            'REQUEST_ERROR'
          )
        );

      transaction.onerror = () =>
        reject(
          new StorageError(
            `Transaction failed: ${transaction.error?.message}`,
            'TRANSACTION_ERROR'
          )
        );
    });
  }

  clear(db: IDBDatabase, storeName: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      const request = store.clear();

      request.onsuccess = () => resolve();
      request.onerror = () =>
        reject(
          new StorageError(
            `Failed to clear store: ${request.error?.message}`,
            'REQUEST_ERROR'
          )
        );

      transaction.onerror = () =>
        reject(
          new StorageError(
            `Transaction failed: ${transaction.error?.message}`,
            'TRANSACTION_ERROR'
          )
        );
    });
  }

  closeDatabase(dbName: string): void {
    const dbPromise = this.dbConnections.get(dbName);
    if (dbPromise) {
      void dbPromise.then(db => db.close());
      this.dbConnections.delete(dbName);
    }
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
    for (const [dbName] of this.dbConnections) {
      this.closeDatabase(dbName);
    }
  }
}
