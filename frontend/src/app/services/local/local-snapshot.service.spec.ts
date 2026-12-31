import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { forEachSequential } from '@inkweld/async';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type DeepMockProxy, mockDeep } from 'vitest-mock-extended';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { LoggerService } from '../core/logger.service';
import { StorageContextService } from '../core/storage-context.service';
import {
  LocalSnapshotService,
  type StoredSnapshot,
} from './local-snapshot.service';
import { StorageService } from './storage.service';

/**
 * Tests for LocalSnapshotService.
 *
 * These tests mock IndexedDB through the StorageService to test
 * snapshot CRUD operations and sync status management.
 */
describe('LocalSnapshotService', () => {
  let service: LocalSnapshotService;
  let storageService: DeepMockProxy<StorageService>;
  let logger: DeepMockProxy<LoggerService>;
  let mockDb: IDBDatabase;
  const real = new StorageService();

  const mockSnapshot: StoredSnapshot = {
    id: 'testuser/test-project:doc-1:snap-uuid-1',
    projectKey: 'testuser/test-project',
    documentId: 'doc-1',
    name: 'Test Snapshot',
    description: 'A test snapshot',
    xmlContent: '<doc><p>Hello World</p></doc>',
    wordCount: 2,
    createdAt: '2024-01-01T00:00:00.000Z',
    synced: false,
  };

  const snapshotsOfThreeProjects = [
    'testuser/test-project:doc-1:snap-1',
    'testuser/test-project:doc-2:snap-2',
    'testuser/test-project-2:doc-1:snap-3',
    'other/project:doc-1:snap-4',
  ];

  /** Use a real database that holds a snapshot for each id. */
  async function storeForReal(ids: string[]): Promise<IDBDatabase> {
    const db = await real.initializeDatabase({
      dbName: 'stored-snapshots',
      version: 1,
      stores: { snapshots: 'id' },
    });
    // Sequential: the same database for each
    await forEachSequential(ids, id =>
      real.put(db, 'snapshots', { ...mockSnapshot, id })
    );
    storageService.initializeDatabase.mockResolvedValue(db);
    storageService.get.mockImplementation((...args) => real.get(...args));
    storageService.getAll.mockImplementation((...args) => real.getAll(...args));
    storageService.getAllKeys.mockImplementation((...args) =>
      real.getAllKeys(...args)
    );
    storageService.delete.mockImplementation((...args) => real.delete(...args));
    storageService.update.mockImplementation((...args) => real.update(...args));
    return db;
  }

  beforeEach(() => {
    logger = mockDeep<LoggerService>();
    storageService = mockDeep<StorageService>();

    // Create a mock IDBDatabase
    mockDb = {
      transaction: vi.fn(),
      objectStoreNames: { contains: vi.fn(() => true) },
      close: vi.fn(),
    } as unknown as IDBDatabase;

    // Mock database initialization
    storageService.initializeDatabase.mockResolvedValue(mockDb);

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        LocalSnapshotService,
        { provide: LoggerService, useValue: logger },
        { provide: StorageService, useValue: storageService },
      ],
    });

    service = TestBed.inject(LocalSnapshotService);
  });

  afterEach(() => {
    real.closeAll();
    vi.restoreAllMocks();
  });

  describe('createSnapshot', () => {
    it('should create a new snapshot and store it', async () => {
      storageService.put.mockResolvedValue(undefined);
      storageService.getAll.mockResolvedValue([]);

      const result = await service.createSnapshot(
        'testuser/test-project',
        'doc-1',
        {
          name: 'New Snapshot',
          xmlContent: '<doc><p>Content</p></doc>',
          wordCount: 1,
        }
      );

      expect(result.projectKey).toBe('testuser/test-project');
      expect(result.documentId).toBe('doc-1');
      expect(result.name).toBe('New Snapshot');
      expect(result.xmlContent).toBe('<doc><p>Content</p></doc>');
      expect(result.synced).toBe(false);
      expect(storageService.put).toHaveBeenCalled();
    });
  });

  describe('getSnapshot', () => {
    it('should return a snapshot by composite key', async () => {
      storageService.get.mockResolvedValue(mockSnapshot);

      const result = await service.getSnapshot(
        'testuser/test-project',
        'doc-1',
        'snap-uuid-1'
      );

      expect(result).toEqual(mockSnapshot);
      expect(storageService.get).toHaveBeenCalledWith(
        mockDb,
        'snapshots',
        'testuser/test-project:doc-1:snap-uuid-1'
      );
    });

    it('should return undefined when snapshot not found', async () => {
      storageService.get.mockResolvedValue(undefined);

      const result = await service.getSnapshot(
        'testuser/test-project',
        'doc-1',
        'non-existent'
      );

      expect(result).toBeUndefined();
    });
  });

  describe('getSnapshotById', () => {
    it('should return a snapshot by ID', async () => {
      storageService.get.mockResolvedValue(mockSnapshot);

      const result = await service.getSnapshotById(mockSnapshot.id);

      expect(result).toEqual(mockSnapshot);
      expect(storageService.get).toHaveBeenCalledWith(
        mockDb,
        'snapshots',
        mockSnapshot.id
      );
    });
  });

  describe('deleteSnapshot', () => {
    it('should delete a snapshot by composite key', async () => {
      storageService.delete.mockResolvedValue(undefined);
      storageService.getAll.mockResolvedValue([]);

      await service.deleteSnapshot(
        'testuser/test-project',
        'doc-1',
        'snap-uuid-1'
      );

      expect(storageService.delete).toHaveBeenCalledWith(
        mockDb,
        'snapshots',
        'testuser/test-project:doc-1:snap-uuid-1'
      );
    });
  });

  describe('importSnapshot', () => {
    it('should import a snapshot from archive data', async () => {
      storageService.put.mockResolvedValue(undefined);
      storageService.getAll.mockResolvedValue([]);

      const result = await service.importSnapshot('testuser/test-project', {
        documentId: 'doc-1',
        name: 'Imported Snapshot',
        xmlContent: '<doc><p>Imported</p></doc>',
        createdAt: '2024-01-01T00:00:00.000Z',
      });

      expect(result.documentId).toBe('doc-1');
      expect(result.name).toBe('Imported Snapshot');
      expect(result.xmlContent).toBe('<doc><p>Imported</p></doc>');
      expect(result.synced).toBe(false);
      expect(storageService.put).toHaveBeenCalled();
    });

    it.each([
      ['another:address:doc-1', 'testuser:test-project:doc-1'],
      ['character-1', 'character-1'],
      ['template:character-v1', 'template:character-v1'],
    ])('should list %s under %s', async (documentId, expected) => {
      storageService.getAll.mockResolvedValue([]);

      const result = await service.importSnapshot('testuser/test-project', {
        documentId,
        name: 'Imported Snapshot',
        createdAt: '2024-01-01T00:00:00.000Z',
      });

      expect(result.documentId).toBe(expected);
      expect(result.id).toMatch(`testuser/test-project:${expected}:`);
    });
  });

  describe('copyFromProfile', () => {
    it('should copy a project under its new address, to be sent from there', async () => {
      const source = await storeForReal(['writer/draft-2:doc-1:c']);
      const chapterSnapshot = (uuid: string): StoredSnapshot => ({
        ...mockSnapshot,
        id: `writer/draft:writer:draft:doc-1:${uuid}`,
        projectKey: 'writer/draft',
        documentId: 'writer:draft:doc-1',
        synced: true,
        serverId: 'id-on-the-old-server',
      });
      await real.put(source, 'snapshots', chapterSnapshot('a'));
      await real.put(source, 'snapshots', chapterSnapshot('b'));
      storageService.initializeDatabase.mockImplementation(({ dbName }) =>
        Promise.resolve(
          dbName === 'cloud-1:inkweld-snapshots' ? source : mockDb
        )
      );
      vi.spyOn(
        TestBed.inject(StorageContextService),
        'getPrefixForConfig'
      ).mockImplementation(configId => `${configId}:`);
      storageService.getAllKeys.mockResolvedValue([
        'jane/book:jane:book:doc-1:b',
      ]);

      await service.copyFromProfile('cloud-1', 'writer/draft', 'jane/book');

      expect(storageService.put).toHaveBeenCalledTimes(1);
      const [db, , copy] = storageService.put.mock.calls[0];
      expect(db).toBe(mockDb);
      expect(copy).toMatchObject({
        id: 'jane/book:jane:book:doc-1:a',
        projectKey: 'jane/book',
        documentId: 'jane:book:doc-1',
        name: mockSnapshot.name,
        createdAt: mockSnapshot.createdAt,
        synced: false,
      });
      expect(copy).not.toHaveProperty('serverId');
    });
  });

  describe('markSynced', () => {
    it('should mark a snapshot as synced with server ID', async () => {
      const [id, other] = snapshotsOfThreeProjects;
      const db = await storeForReal([id, other]);

      await expect(service.markSynced(id, 'server-id-123')).resolves.toBe(true);

      expect(await real.getAll(db, 'snapshots')).toEqual([
        { ...mockSnapshot, id, synced: true, serverId: 'server-id-123' },
        { ...mockSnapshot, id: other },
      ]);
    });

    it('should not bring back one that was deleted meanwhile', async () => {
      const [id, other] = snapshotsOfThreeProjects;
      const db = await storeForReal([other]);

      await expect(service.markSynced(id, 'server-id-123')).resolves.toBe(
        false
      );

      expect(await real.getAll(db, 'snapshots')).toEqual([
        { ...mockSnapshot, id: other },
      ]);
    });
  });

  describe('markAllUnsent', () => {
    it('should forget that the server has the snapshots of a project', async () => {
      const db = await storeForReal(snapshotsOfThreeProjects);
      const [first, second, ofAnother] = snapshotsOfThreeProjects;
      await service.markSynced(first, 'server-1');
      await service.markSynced(second, 'server-2');
      await service.markSynced(ofAnother, 'server-3');

      await service.markAllUnsent('testuser/test-project');

      const stored = await real.getAll<StoredSnapshot>(db, 'snapshots');
      expect(stored.map(s => [s.id, s.synced, s.serverId])).toEqual([
        ['other/project:doc-1:snap-4', false, undefined],
        ['testuser/test-project-2:doc-1:snap-3', true, 'server-3'],
        ['testuser/test-project:doc-1:snap-1', false, undefined],
        ['testuser/test-project:doc-2:snap-2', false, undefined],
      ]);
      expect(stored[2]).toMatchObject({ xmlContent: mockSnapshot.xmlContent });
    });
  });

  describe('listSnapshotsForDocument', () => {
    it('should load only the snapshots of the document', async () => {
      await storeForReal(snapshotsOfThreeProjects);

      const result = await service.listSnapshotsForDocument(
        'testuser/test-project',
        'doc-1'
      );

      const [id] = snapshotsOfThreeProjects;
      expect(result.map(s => s.id)).toEqual([id]);
      expect(result[0]).not.toHaveProperty('xmlContent');
      // Each holds a whole text, and there can be thousands
      expect(storageService.getAll).not.toHaveBeenCalled();
      expect(storageService.get.mock.calls.map(([, , key]) => key)).toEqual([
        id,
      ]);
    });

    it('finds what is filed under any id of the element', async () => {
      await storeForReal([
        'ann/tides:ch1:snap',
        'ann/tides:ann:tides:ch1:snap',
        // From before the project was renamed
        'ann/tides:ann:waves:ch1:snap',
        'ann/tides:ch11:snap',
        'ann/tides:ann:tides:ch2:snap',
        'ann/tides-2:ch1:snap',
      ]);

      for (const documentId of ['ch1', 'ann:tides:ch1']) {
        const result = await service.listSnapshotsForDocument(
          'ann/tides',
          documentId
        );
        expect(result.map(s => s.id)).toEqual([
          'ann/tides:ann:tides:ch1:snap',
          'ann/tides:ann:waves:ch1:snap',
          'ann/tides:ch1:snap',
        ]);
      }
    });

    it('should list the newest first, without one that is deleted meanwhile', async () => {
      const ids = ['a', 'b', 'c'].map(snap => `ann/tides:ch1:${snap}`);
      storageService.getAllKeys.mockResolvedValue(ids);
      storageService.get.mockImplementation((_db, _store, key) =>
        Promise.resolve(
          key === ids[1]
            ? undefined
            : {
                ...mockSnapshot,
                id: key as string,
                createdAt: `2024-01-0${ids.indexOf(key as string) + 1}T00:00:00.000Z`,
              }
        )
      );

      const result = await service.listSnapshotsForDocument('ann/tides', 'ch1');

      expect(result.map(s => s.id)).toEqual([ids[2], ids[0]]);
    });

    it('should handle request errors', async () => {
      storageService.getAllKeys.mockRejectedValue(new Error('Test error'));

      await expect(
        service.listSnapshotsForDocument('testuser/test-project', 'doc-1')
      ).rejects.toThrow('Test error');
    });
  });

  describe('listIdsForProject', () => {
    it('should return the ids of a project without loading the texts', async () => {
      await storeForReal(snapshotsOfThreeProjects);

      expect(await service.listIdsForProject('testuser/test-project')).toEqual([
        'testuser/test-project:doc-1:snap-1',
        'testuser/test-project:doc-2:snap-2',
      ]);
      expect(storageService.getAll).not.toHaveBeenCalled();
    });
  });

  describe('getUnsyncedSnapshots', () => {
    it('should return only unsynced snapshots', async () => {
      const snapshots: StoredSnapshot[] = [
        { ...mockSnapshot, id: 'snap-1', synced: false },
        { ...mockSnapshot, id: 'snap-2', synced: true },
        { ...mockSnapshot, id: 'snap-3', synced: false },
      ];

      storageService.getAll.mockResolvedValue(snapshots);

      const result = await service.getUnsyncedSnapshots(
        'testuser/test-project'
      );

      expect(result).toHaveLength(2);
      expect(result.every(s => !s.synced)).toBe(true);
    });

    it('should leave out those of other projects', async () => {
      await storeForReal(snapshotsOfThreeProjects);

      const result = await service.getUnsyncedSnapshots(
        'testuser/test-project'
      );

      expect(result.map(({ id }) => id)).toEqual([
        'testuser/test-project:doc-1:snap-1',
        'testuser/test-project:doc-2:snap-2',
      ]);
    });
  });

  describe('deleteSnapshotById', () => {
    it('should delete a snapshot by its ID', async () => {
      storageService.delete.mockResolvedValue(undefined);
      storageService.getAll.mockResolvedValue([]);

      await service.deleteSnapshotById('testuser/test-project:doc-1:snap-uuid');

      expect(storageService.delete).toHaveBeenCalledWith(
        mockDb,
        'snapshots',
        'testuser/test-project:doc-1:snap-uuid'
      );
      expect(logger.debug).toHaveBeenCalledWith(
        'LocalSnapshot',
        'Deleted snapshot testuser/test-project:doc-1:snap-uuid'
      );
    });
  });

  describe('deleteAllForProject', () => {
    it('should delete all snapshots for a project', async () => {
      const db = await storeForReal(snapshotsOfThreeProjects);

      await service.deleteAllForProject('testuser/test-project');

      const left = await real.getAll<StoredSnapshot>(db, 'snapshots');
      expect(left.map(({ id }) => id)).toEqual([
        'other/project:doc-1:snap-4',
        'testuser/test-project-2:doc-1:snap-3',
      ]);
    });
  });

  describe('getSnapshotsForExport', () => {
    it('should return all snapshots of a project, the oldest first', async () => {
      const [first, second] = snapshotsOfThreeProjects;
      const db = await storeForReal(snapshotsOfThreeProjects);
      await real.put(db, 'snapshots', {
        ...mockSnapshot,
        id: first,
        createdAt: '2024-01-02T00:00:00.000Z',
      });

      const result = await service.getSnapshotsForExport(
        'testuser/test-project'
      );

      expect(result.map(s => s.id)).toEqual([second, first]);
      expect(result[0].xmlContent).toBe(mockSnapshot.xmlContent);
    });
  });
});
