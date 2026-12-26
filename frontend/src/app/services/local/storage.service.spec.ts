import 'fake-indexeddb/auto';

import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { StorageService } from './storage.service';

// Polyfill structuredClone for test environment
function createStructuredClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

if (!globalThis.structuredClone) {
  globalThis.structuredClone = createStructuredClone;
}

describe('StorageService', () => {
  let service: StorageService;
  const TEST_DB = 'testDb';

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [provideZonelessChangeDetection(), StorageService],
    });
    service = TestBed.inject(StorageService);
  });

  afterEach(() => {
    service?.closeAll();
    indexedDB = new IDBFactory();
  });

  it('should initialize database with stores', async () => {
    const db = await service.initializeDatabase({
      dbName: TEST_DB,
      version: 1,
      stores: {
        testStore: null,
      },
    });

    expect(db).toBeTruthy();
    expect(db.objectStoreNames.contains('testStore')).toBe(true);
  });

  it('should reuse existing database connection', async () => {
    const config = {
      dbName: TEST_DB,
      version: 1,
      stores: { testStore: null },
    };

    const db1 = await service.initializeDatabase(config);
    const db2 = await service.initializeDatabase(config);

    expect(db1).toBe(db2);
  });

  describe('CRUD operations', () => {
    let db: IDBDatabase;
    const STORE_NAME = 'testStore';
    const TEST_KEY = 'testKey';
    const TEST_VALUE = { data: 'test' };

    beforeEach(async () => {
      db = await service.initializeDatabase({
        dbName: TEST_DB,
        version: 1,
        stores: {
          [STORE_NAME]: null,
        },
      });
    });

    it('should put and get data', async () => {
      await service.put(db, STORE_NAME, TEST_VALUE, TEST_KEY);
      const result = await service.get(db, STORE_NAME, TEST_KEY);
      expect(result).toEqual(TEST_VALUE);
    });

    it('should fail when the browser takes the write back', async () => {
      // As with a full storage: the request succeeds, the commit doesn't.
      const put = IDBObjectStore.prototype.put;
      const spy = vi
        .spyOn(IDBObjectStore.prototype, 'put')
        .mockImplementation(function (
          this: IDBObjectStore,
          ...args: Parameters<IDBObjectStore['put']>
        ) {
          const request = put.apply(this, args);
          request.addEventListener('success', () => this.transaction.abort());
          return request;
        });

      try {
        await expect(
          service.put(db, STORE_NAME, TEST_VALUE, TEST_KEY)
        ).rejects.toThrow();
      } finally {
        spy.mockRestore();
      }
      expect(await service.get(db, STORE_NAME, TEST_KEY)).toBeUndefined();
    });

    it('should delete data', async () => {
      await service.put(db, STORE_NAME, TEST_VALUE, TEST_KEY);
      await service.delete(db, STORE_NAME, TEST_KEY);
      const result = await service.get(db, STORE_NAME, TEST_KEY);
      expect(result).toBeUndefined();
    });

    it('should clear store', async () => {
      await service.put(db, STORE_NAME, TEST_VALUE, TEST_KEY);
      await service.put(db, STORE_NAME, TEST_VALUE, 'otherKey');
      await service.clear(db, STORE_NAME);
      const result = await service.get(db, STORE_NAME, TEST_KEY);
      expect(result).toBeUndefined();
    });

    it('should get all values from a store', async () => {
      await service.put(db, STORE_NAME, { data: 'one' }, 'key1');
      await service.put(db, STORE_NAME, { data: 'two' }, 'key2');
      await service.put(db, STORE_NAME, { data: 'three' }, 'key3');

      const results = await service.getAll<{ data: string }>(db, STORE_NAME);

      expect(results).toHaveLength(3);
      expect(results.map(r => r.data).sort()).toEqual(['one', 'three', 'two']);
    });

    it('should return empty array when store has no values', async () => {
      const results = await service.getAll(db, STORE_NAME);
      expect(results).toEqual([]);
    });

    it('should handle non-existent keys', async () => {
      const result = await service.get(db, STORE_NAME, 'nonexistent');
      expect(result).toBeUndefined();
    });
  });

  describe('error handling', () => {
    it('should handle unavailable IndexedDB', () => {
      // Mock isAvailable signal
      service.isAvailable.set(false);

      return expect(
        service.initializeDatabase({
          dbName: TEST_DB,
          version: 1,
          stores: { testStore: null },
        })
      ).rejects.toThrow('IndexedDB is not available in this environment');
    });
  });

  describe('closeDatabase', () => {
    it('should close a specific database connection', async () => {
      const config = {
        dbName: TEST_DB,
        version: 1,
        stores: { testStore: null },
      };

      const closed = await service.initializeDatabase(config);
      service.closeDatabase(TEST_DB);

      // Reinitialize should create a new connection
      const db = await service.initializeDatabase(config);
      expect(db).not.toBe(closed);
    });

    it('should handle closing non-existent database', () => {
      // Should not throw
      expect(() => service.closeDatabase('nonexistent')).not.toThrow();
    });
  });

  describe('closeDatabasesWithPrefix', () => {
    const stores = { media: 'id' };

    function deleteDb(name: string): Promise<string> {
      return new Promise(resolve => {
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = () => resolve('deleted');
        request.onblocked = () => resolve('blocked');
      });
    }

    it("closes one profile's connections, so its databases can be deleted", async () => {
      const gone = await service.initializeDatabase({
        dbName: 'srv:gone:inkweld-media',
        version: 1,
        stores,
      });
      const kept = await service.initializeDatabase({
        dbName: 'local:inkweld-media',
        version: 1,
        stores,
      });

      service.closeDatabasesWithPrefix('srv:gone:');
      await Promise.resolve();

      expect(await deleteDb('srv:gone:inkweld-media')).toBe('deleted');
      expect(gone).toBeTruthy();
      // Another profile's connection stays usable
      expect(() => kept.transaction('media', 'readonly')).not.toThrow();
      // The next caller gets a fresh connection, not the closed one
      const reopened = await service.initializeDatabase({
        dbName: 'srv:gone:inkweld-media',
        version: 1,
        stores,
      });
      expect(reopened).not.toBe(gone);
    });
  });
});
