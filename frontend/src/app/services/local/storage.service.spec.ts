import 'fake-indexeddb/auto';

import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  closeLikeSystem,
  refuseWrites,
} from '../../../testing/document-database';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { isStorageFull } from '../../utils/storage-full';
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
    const KEYED = 'keyedStore';
    const TEST_VALUE = { data: 'test' };

    beforeEach(async () => {
      db = await service.initializeDatabase({
        dbName: TEST_DB,
        version: 1,
        stores: {
          [STORE_NAME]: null,
          [KEYED]: 'id',
        },
      });
    });

    it('should put and get data', async () => {
      await service.put(db, STORE_NAME, TEST_VALUE, TEST_KEY);
      const result = await service.get(db, STORE_NAME, TEST_KEY);
      expect(result).toEqual(TEST_VALUE);
    });

    it.each([
      ['put', () => service.put(db, STORE_NAME, 'new', TEST_KEY)],
      ['update', () => service.update(db, KEYED, 'a', () => ({ id: 'a' }))],
      ['delete', () => service.delete(db, STORE_NAME, TEST_KEY)],
      ['clear', () => service.clear(db, STORE_NAME)],
    ])('should fail when a full disk undoes a %s', async (_, write) => {
      await service.put(db, STORE_NAME, 'old', TEST_KEY);
      const full = refuseWrites();

      const error: unknown = await write().catch((reason: unknown) => reason);

      full.mockRestore();
      expect(isStorageFull(error)).toBe(true);
      expect(await service.getAll(db, STORE_NAME)).toEqual(['old']);
      expect(await service.getAll(db, KEYED)).toEqual([]);
    });

    it('should change a value on what is stored', async () => {
      const count = (stored?: { id: string; n: number }) => ({
        id: 'a',
        n: (stored?.n ?? 0) + 1,
      });
      await Promise.all([
        service.update(db, KEYED, 'a', count),
        service.update(db, KEYED, 'a', count),
      ]);
      expect(await service.get(db, KEYED, 'a')).toEqual({ id: 'a', n: 2 });
    });

    it('should leave nothing where a change says so', async () => {
      await service.put(db, KEYED, { id: 'a' });

      await expect(
        service.update(db, KEYED, 'a', () => undefined)
      ).resolves.toBeUndefined();
      await service.update(db, KEYED, 'b', stored => stored);

      expect(await service.getAll(db, KEYED)).toEqual([]);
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

    it('should get the values in a range of keys', async () => {
      await service.put(db, STORE_NAME, 'one', 'a:1');
      await service.put(db, STORE_NAME, 'two', 'b:1');

      const range = IDBKeyRange.bound('a:', 'a:\uffff');
      expect(await service.getAll(db, STORE_NAME, range)).toEqual(['one']);
    });

    it('should get the keys in a range without the values', async () => {
      await service.put(db, STORE_NAME, 'one', 'a:1');
      await service.put(db, STORE_NAME, 'two', 'b:1');
      const range = IDBKeyRange.bound('a:', 'a:\uffff');

      expect(await service.getAllKeys(db, STORE_NAME, range)).toEqual(['a:1']);
      expect(await service.getAllKeys(db, STORE_NAME)).toEqual(['a:1', 'b:1']);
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

  describe('a browser that fails for a moment', () => {
    const config = {
      dbName: TEST_DB,
      version: 1,
      stores: { testStore: null },
    };

    it('opens a database again that the system has closed', async () => {
      const closed = await service.initializeDatabase(config);
      await service.put(closed, 'testStore', 'text', 'key');
      closeLikeSystem(closed);

      const db = await service.initializeDatabase(config);

      expect(await service.get(db, 'testStore', 'key')).toBe('text');
      expect(await service.initializeDatabase(config)).toBe(db);
    });

    it('keeps the newer connection when an older one closes late', async () => {
      const older = await service.initializeDatabase(config);
      service.closeDatabase(TEST_DB);
      const newer = await service.initializeDatabase(config);

      closeLikeSystem(older);

      expect(await service.initializeDatabase(config)).toBe(newer);
    });

    it('tries again after it could not open a database', async () => {
      const reason = new DOMException('Internal error', 'UnknownError');
      vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
        const request = { error: reason } as IDBOpenDBRequest;
        queueMicrotask(() => request.onerror!(new Event('error')));
        return request;
      });

      await expect(service.initializeDatabase(config)).rejects.toMatchObject({
        name: 'StorageError',
        message: 'Failed to open database: Internal error',
        cause: reason,
      });
      await expect(service.initializeDatabase(config)).resolves.toBeDefined();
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
