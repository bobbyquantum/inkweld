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
    storageService.getAll.mockImplementation((...args) => real.getAll(...args));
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
    const sourceDb = {} as IDBDatabase;
    const chapterSnapshot = (uuid: string): StoredSnapshot => ({
      ...mockSnapshot,
      id: `writer/draft:writer:draft:doc-1:${uuid}`,
      projectKey: 'writer/draft',
      documentId: 'writer:draft:doc-1',
      synced: true,
      serverId: 'id-on-the-old-server',
    });

    it('should copy a project under its new address, to be sent from there', async () => {
      storageService.initializeDatabase.mockImplementation(({ dbName }) =>
        Promise.resolve(
          dbName === 'cloud-1:inkweld-snapshots' ? sourceDb : mockDb
        )
      );
      vi.spyOn(
        TestBed.inject(StorageContextService),
        'getPrefixForConfig'
      ).mockImplementation(configId => `${configId}:`);
      storageService.getAll.mockImplementation(db =>
        Promise.resolve(
          db === sourceDb
            ? [chapterSnapshot('a'), chapterSnapshot('b'), mockSnapshot]
            : [{ ...mockSnapshot, id: 'jane/book:jane:book:doc-1:b' }]
        )
      );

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

  describe('listSnapshotsForDocument', () => {
    it('should return snapshots filtered by document', async () => {
      const snapshots: StoredSnapshot[] = [
        { ...mockSnapshot, id: 'testuser/test-project:doc-1:snap-1' },
        {
          ...mockSnapshot,
          id: 'testuser/test-project:doc-1:snap-2',
          name: 'Second Snapshot',
        },
        {
          ...mockSnapshot,
          id: 'testuser/test-project:doc-2:snap-3',
          documentId: 'doc-2',
        },
      ];

      storageService.getAll.mockResolvedValue(snapshots);

      const result = await service.listSnapshotsForDocument(
        'testuser/test-project',
        'doc-1'
      );

      expect(result).toHaveLength(2);
      expect(result[0].id).toContain('doc-1');
      expect(result[1].id).toContain('doc-1');
    });

    it('finds what is filed under any id of the element', async () => {
      const filedAs = (documentId: string, projectKey = 'ann/tides') => ({
        ...mockSnapshot,
        id: `${projectKey}:${documentId}:snap`,
        projectKey,
        documentId,
      });
      storageService.getAll.mockResolvedValue([
        filedAs('ch1'),
        filedAs('ann:tides:ch1'),
        // From before the project was renamed
        filedAs('ann:waves:ch1'),
        filedAs('ch11'),
        filedAs('ann:tides:ch2'),
        filedAs('ch1', 'ann/tides-2'),
      ]);

      for (const documentId of ['ch1', 'ann:tides:ch1']) {
        const result = await service.listSnapshotsForDocument(
          'ann/tides',
          documentId
        );
        expect(result.map(s => s.documentId)).toEqual([
          'ch1',
          'ann:tides:ch1',
          'ann:waves:ch1',
        ]);
      }
    });

    it('should handle request errors', async () => {
      storageService.getAll.mockRejectedValue(new Error('Test error'));

      await expect(
        service.listSnapshotsForDocument('testuser/test-project', 'doc-1')
      ).rejects.toThrow('Test error');
    });
  });

  describe('listSnapshotsForProject', () => {
    it('should return all snapshots for a project', async () => {
      const snapshots: StoredSnapshot[] = [
        { ...mockSnapshot, id: 'testuser/test-project:doc-1:snap-1' },
        { ...mockSnapshot, id: 'testuser/test-project:doc-2:snap-2' },
        { ...mockSnapshot, id: 'other/project:doc-1:snap-3' },
      ];

      storageService.getAll.mockResolvedValue(snapshots);

      const result = await service.listSnapshotsForProject(
        'testuser/test-project'
      );

      expect(result).toHaveLength(2);
      expect(result.every(s => s.id.startsWith('testuser/test-project:'))).toBe(
        true
      );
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
    it('should return all snapshots for export', async () => {
      const snapshots: StoredSnapshot[] = [
        {
          ...mockSnapshot,
          id: 'testuser/test-project:doc-1:snap-1',
          createdAt: '2024-01-02T00:00:00.000Z',
        },
        {
          ...mockSnapshot,
          id: 'testuser/test-project:doc-1:snap-2',
          createdAt: '2024-01-01T00:00:00.000Z',
        },
        { ...mockSnapshot, id: 'other/project:doc-1:snap-3' },
      ];

      const mockRequest = {
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
        result: snapshots,
      };
      const mockStore = {
        getAll: vi.fn(() => mockRequest),
      };
      const mockTransaction = {
        objectStore: vi.fn(() => mockStore),
        onerror: null as ((ev: Event) => void) | null,
      };
      (mockDb.transaction as ReturnType<typeof vi.fn>).mockReturnValue(
        mockTransaction
      );

      const promise = service.getSnapshotsForExport('testuser/test-project');

      setTimeout(() => {
        if (mockRequest.onsuccess) {
          mockRequest.onsuccess({} as Event);
        }
      }, 0);

      const result = await promise;

      expect(result).toHaveLength(2);
      // Should be sorted by createdAt ascending (oldest first for export)
      expect(result[0].createdAt).toBe('2024-01-01T00:00:00.000Z');
      expect(result[1].createdAt).toBe('2024-01-02T00:00:00.000Z');
    });
  });
});
