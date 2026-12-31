import 'fake-indexeddb/auto';

import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { refuseWrites } from '../../../testing/document-database';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { StorageContextService } from '../core/storage-context.service';
import { ProjectSyncService } from './project-sync.service';
import { StorageService } from './storage.service';

describe('ProjectSyncService', () => {
  let service: ProjectSyncService;
  let storageService: StorageService;

  const TEST_PROJECT_KEY = 'alice/my-novel';

  function createService(): void {
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        StorageService,
        ProjectSyncService,
      ],
    });
    storageService = TestBed.inject(StorageService);
    service = TestBed.inject(ProjectSyncService);
  }

  beforeEach(createService);

  afterEach(() => {
    storageService.closeAll();
    // Reset IndexedDB for clean state
    indexedDB = new IDBFactory();
  });

  describe('getSyncState', () => {
    it('should return default state for new project', () => {
      const state = service.getSyncState(TEST_PROJECT_KEY);

      expect(state()).toEqual({
        projectKey: TEST_PROJECT_KEY,
        lastSync: null,
        pendingUploads: [],
        status: 'offline-only',
      });
    });

    it('should return same signal for same project', () => {
      const state1 = service.getSyncState(TEST_PROJECT_KEY);
      const state2 = service.getSyncState(TEST_PROJECT_KEY);

      expect(state1).toBe(state2);
    });

    it('should return different signals for different projects', () => {
      const state1 = service.getSyncState('alice/project-1');
      const state2 = service.getSyncState('alice/project-2');

      expect(state1).not.toBe(state2);
    });
  });

  describe('hasPendingChanges', () => {
    it('persists and detects a visibility-only revocation', async () => {
      await service.markPendingMetadata(TEST_PROJECT_KEY, { isPublic: false });
      expect(service.hasPendingChanges(TEST_PROJECT_KEY)).toBe(true);
      expect(service.getSyncState(TEST_PROJECT_KEY)().pendingMetadata).toEqual({
        isPublic: false,
      });
      expect(await service.getProjectsWithPendingChanges()).toContain(
        TEST_PROJECT_KEY
      );
      await service.clearPendingMetadata(TEST_PROJECT_KEY, { isPublic: false });
      expect(service.hasPendingChanges(TEST_PROJECT_KEY)).toBe(false);
    });

    it('keeps a field in the queue that a later change does not name', async () => {
      await service.markPendingMetadata(TEST_PROJECT_KEY, {
        description: 'Long',
      });
      await service.markPendingMetadata(TEST_PROJECT_KEY, {
        title: 'New',
        description: undefined,
      });

      expect(service.getSyncState(TEST_PROJECT_KEY)().pendingMetadata).toEqual({
        title: 'New',
        description: 'Long',
      });
    });

    it('keeps what was changed since, or was not sent', async () => {
      await service.markPendingMetadata(TEST_PROJECT_KEY, {
        title: 'Newer',
        description: 'Long',
        isPublic: true,
      });

      await service.clearPendingMetadata(TEST_PROJECT_KEY, {
        title: 'Older',
        isPublic: true,
      });

      const state = service.getSyncState(TEST_PROJECT_KEY)();
      expect(state.pendingMetadata).toEqual({
        title: 'Newer',
        description: 'Long',
      });
      expect(state.status).toBe('pending');
    });

    it('should return false for new project', () => {
      expect(service.hasPendingChanges(TEST_PROJECT_KEY)).toBe(false);
    });

    it('should return true when there are pending uploads', async () => {
      await service.markPendingUpload(TEST_PROJECT_KEY, 'cover');
      expect(service.hasPendingChanges(TEST_PROJECT_KEY)).toBe(true);
    });
  });

  describe('markPendingUpload', () => {
    it('should add media to pending uploads', async () => {
      await service.markPendingUpload(TEST_PROJECT_KEY, 'cover');

      const state = service.getSyncState(TEST_PROJECT_KEY);
      expect(state().pendingUploads).toContain('cover');
      expect(state().status).toBe('pending');
    });

    it('should not duplicate media IDs', async () => {
      await service.markPendingUpload(TEST_PROJECT_KEY, 'cover');
      await service.markPendingUpload(TEST_PROJECT_KEY, 'cover');

      const state = service.getSyncState(TEST_PROJECT_KEY);
      expect(state().pendingUploads).toEqual(['cover']);
    });

    it('should add multiple different media IDs', async () => {
      await service.markPendingUpload(TEST_PROJECT_KEY, 'cover');
      await service.markPendingUpload(TEST_PROJECT_KEY, 'img-1');
      await service.markPendingUpload(TEST_PROJECT_KEY, 'img-2');

      const state = service.getSyncState(TEST_PROJECT_KEY);
      expect(state().pendingUploads).toEqual(['cover', 'img-1', 'img-2']);
    });
  });

  describe('clearPendingUpload', () => {
    it('should remove media from pending uploads', async () => {
      await service.markPendingUpload(TEST_PROJECT_KEY, 'cover');
      await service.markPendingUpload(TEST_PROJECT_KEY, 'img-1');

      await service.clearPendingUpload(TEST_PROJECT_KEY, 'cover');

      const state = service.getSyncState(TEST_PROJECT_KEY);
      expect(state().pendingUploads).toEqual(['img-1']);
    });

    it('should set status to synced when last upload cleared', async () => {
      await service.markPendingUpload(TEST_PROJECT_KEY, 'cover');
      await service.clearPendingUpload(TEST_PROJECT_KEY, 'cover');

      const state = service.getSyncState(TEST_PROJECT_KEY);
      expect(state().pendingUploads).toEqual([]);
      expect(state().status).toBe('synced');
    });

    it('should handle clearing non-existent media', async () => {
      await service.clearPendingUpload(TEST_PROJECT_KEY, 'nonexistent');

      const state = service.getSyncState(TEST_PROJECT_KEY);
      expect(state().pendingUploads).toEqual([]);
    });
  });

  describe('markSynced', () => {
    it('leaves covers to their own upload', async () => {
      await service.markPendingUpload(TEST_PROJECT_KEY, 'cover-1');
      await service.markPendingUpload(TEST_PROJECT_KEY, 'img-1');

      await service.markSynced(TEST_PROJECT_KEY);

      const state = service.getSyncState(TEST_PROJECT_KEY)();
      expect(state.pendingUploads).toEqual(['cover-1']);
      expect(state.status).toBe('pending');
    });

    it('should clear all pending uploads', async () => {
      await service.markPendingUpload(TEST_PROJECT_KEY, 'img-1');

      await service.markSynced(TEST_PROJECT_KEY);

      const state = service.getSyncState(TEST_PROJECT_KEY);
      expect(state().pendingUploads).toEqual([]);
      expect(state().status).toBe('synced');
      expect(state().lastSync).not.toBeNull();
    });

    it('should set lastSync timestamp', async () => {
      const before = new Date().toISOString();
      await service.markSynced(TEST_PROJECT_KEY);
      const after = new Date().toISOString();

      const state = service.getSyncState(TEST_PROJECT_KEY);
      expect(state().lastSync).not.toBeNull();
      expect(state().lastSync! >= before).toBe(true);
      expect(state().lastSync! <= after).toBe(true);
    });

    it('should clear lastError', async () => {
      await service.markSyncError(TEST_PROJECT_KEY, 'Some error');
      await service.markSynced(TEST_PROJECT_KEY);

      const state = service.getSyncState(TEST_PROJECT_KEY);
      expect(state().lastError).toBeUndefined();
    });
  });

  describe('markSyncError', () => {
    it('should set error status and message', async () => {
      await service.markSyncError(TEST_PROJECT_KEY, 'Network error');

      const state = service.getSyncState(TEST_PROJECT_KEY);
      expect(state().status).toBe('error');
      expect(state().lastError).toBe('Network error');
    });

    it('should preserve pending uploads', async () => {
      await service.markPendingUpload(TEST_PROJECT_KEY, 'cover');
      await service.markSyncError(TEST_PROJECT_KEY, 'Network error');

      const state = service.getSyncState(TEST_PROJECT_KEY);
      expect(state().pendingUploads).toContain('cover');
    });
  });

  describe('markSyncing', () => {
    it('should set syncing status', () => {
      service.markSyncing(TEST_PROJECT_KEY);

      const state = service.getSyncState(TEST_PROJECT_KEY);
      expect(state().status).toBe('syncing');
    });
  });

  describe('getProjectsWithPendingChanges', () => {
    it('should return empty array when no pending changes', async () => {
      const projects = await service.getProjectsWithPendingChanges();
      expect(projects).toEqual([]);
    });

    it('should return projects with pending changes', async () => {
      await service.markPendingUpload('alice/project-1', 'cover');
      await service.markPendingUpload('bob/project-2', 'img-1');

      const projects = await service.getProjectsWithPendingChanges();
      expect(projects).toContain('alice/project-1');
      expect(projects).toContain('bob/project-2');
    });

    it('should not return synced projects', async () => {
      await service.markPendingUpload('alice/project-1', 'img-2');
      await service.markSynced('alice/project-1');
      await service.markPendingUpload('bob/project-2', 'img-1');

      const projects = await service.getProjectsWithPendingChanges();
      expect(projects).not.toContain('alice/project-1');
      expect(projects).toContain('bob/project-2');
    });
  });

  describe('deleteSyncState', () => {
    it('should remove sync state from memory and storage', async () => {
      await service.markPendingUpload(TEST_PROJECT_KEY, 'cover');
      await service.deleteSyncState(TEST_PROJECT_KEY);

      // Getting state again should return default
      const state = service.getSyncState(TEST_PROJECT_KEY);
      expect(state().pendingUploads).toEqual([]);
      expect(state().status).toBe('offline-only');
    });
  });

  describe('persistence', () => {
    it('should persist sync state across service instances', async () => {
      await service.markPendingUpload(TEST_PROJECT_KEY, 'cover');

      storageService.closeAll();
      TestBed.resetTestingModule();
      createService();

      // Getting the state loads it from storage in the background
      const state = service.getSyncState(TEST_PROJECT_KEY);
      expect(state().pendingUploads).toEqual([]);
      await vi.waitFor(() => expect(state().pendingUploads).toEqual(['cover']));
    });

    it('should change what is stored, not a blank state, after a restart', async () => {
      await service.markPendingUpload(TEST_PROJECT_KEY, 'cover');
      await service.markPendingCreation(TEST_PROJECT_KEY, {
        title: 'My Novel',
        slug: 'my-novel',
      });

      storageService.closeAll();
      TestBed.resetTestingModule();
      createService();
      await service.clearPendingCreation(TEST_PROJECT_KEY, 'p1');

      await expect(service.getProjectsWithPendingChanges()).resolves.toEqual([
        TEST_PROJECT_KEY,
      ]);
      const state = await service.getLoadedSyncState(TEST_PROJECT_KEY);
      expect(state().pendingUploads).toEqual(['cover']);
      expect(state().pendingCreation).toBeUndefined();
      expect(state().createdAs).toBe('p1');
    });
  });

  it('keeps what another window noted when the content is marked', async () => {
    await service.getLoadedSyncState(TEST_PROJECT_KEY);
    const otherWindow = TestBed.runInInjectionContext(
      () => new ProjectSyncService()
    );
    await otherWindow.markPendingMetadata(TEST_PROJECT_KEY, { title: 'New' });
    await otherWindow.markPendingUpload(TEST_PROJECT_KEY, 'cover');

    await service.setContentPending(TEST_PROJECT_KEY, true);

    expect(service.hasPendingChanges(TEST_PROJECT_KEY)).toBe(true);
    expect(await service.getProjectsWithPendingChanges()).toEqual([
      TEST_PROJECT_KEY,
    ]);
    expect(await service.getProjectsWithPendingContent()).toEqual([
      TEST_PROJECT_KEY,
    ]);
  });

  it('keeps every note when several are made at once', async () => {
    await Promise.all([
      service.setContentPending(TEST_PROJECT_KEY, true),
      service.markPendingUpload(TEST_PROJECT_KEY, 'cover'),
      service.markPendingMetadata(TEST_PROJECT_KEY, { title: 'New' }),
    ]);

    const expected = {
      contentPending: true,
      pendingUploads: ['cover'],
      pendingMetadata: { title: 'New' },
    };
    expect(service.getSyncState(TEST_PROJECT_KEY)()).toMatchObject(expected);
    const [stored] = await storageService.getAll(
      await service['ensureDb'](),
      'sync-state'
    );
    expect(stored).toMatchObject(expected);
  });

  it('stores a note that could not be stored along with the next one', async () => {
    await service.setContentPending(TEST_PROJECT_KEY, true);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(storageService, 'update').mockRejectedValueOnce(new Error('full'));

    await service.markPendingUpload(TEST_PROJECT_KEY, 'cover');
    await service.setContentPending(TEST_PROJECT_KEY, false);

    const expected = { contentPending: false, pendingUploads: ['cover'] };
    expect(service.getSyncState(TEST_PROJECT_KEY)()).toMatchObject(expected);
    const [stored] = await storageService.getAll(
      await service['ensureDb'](),
      'sync-state'
    );
    expect(stored).toMatchObject(expected);
  });

  describe('after a change of profile without a reload', () => {
    let prefix: string;

    beforeEach(() => {
      prefix = 'local:';
      vi.spyOn(
        TestBed.inject(StorageContextService),
        'prefixDbName'
      ).mockImplementation(name => `${prefix}${name}`);
    });

    afterEach(() => vi.restoreAllMocks());

    it('should work for the first project too', async () => {
      await service.markPendingUpload('alice/other', 'cover');
      prefix = 'srv:1:';

      await service.markPendingCreation(TEST_PROJECT_KEY, {
        title: 'My Novel',
        slug: 'my-novel',
      });

      expect(service.hasPendingCreation(TEST_PROJECT_KEY)).toBe(true);
      const pending = await service.getProjectsWithPendingCreations();
      expect(pending.map(p => p.projectKey)).toEqual([TEST_PROJECT_KEY]);
    });

    it("should not show the other profile's states", async () => {
      await service.markPendingUpload(TEST_PROJECT_KEY, 'cover');
      prefix = 'srv:1:';

      const state = await service.getLoadedSyncState(TEST_PROJECT_KEY);
      expect(state().pendingUploads).toEqual([]);

      prefix = 'local:';
      const back = await service.getLoadedSyncState(TEST_PROJECT_KEY);
      expect(back().pendingUploads).toEqual(['cover']);
    });

    it('should not keep a connection that opened too late', async () => {
      const opening = service.getLoadedSyncState(TEST_PROJECT_KEY);
      prefix = 'srv:1:';
      const change = service.markPendingUpload('alice/other', 'map');
      await Promise.all([opening, change]);

      await expect(service.getProjectsWithPendingChanges()).resolves.toEqual([
        'alice/other',
      ]);
    });
  });

  describe('readStored', () => {
    it('resolves to null for a project that nothing was noted about', async () => {
      await expect(service.readStored(TEST_PROJECT_KEY)).resolves.toBeNull();
    });

    it('sees what another window has stored meanwhile', async () => {
      await service.getLoadedSyncState(TEST_PROJECT_KEY);
      const other = TestBed.runInInjectionContext(
        () => new ProjectSyncService()
      );
      await other.setContentPending(TEST_PROJECT_KEY, true);

      await expect(service.readStored(TEST_PROJECT_KEY)).resolves.toMatchObject(
        { contentPending: true }
      );
    });

    it('sees what the browser has refused to store', async () => {
      const full = refuseWrites();
      await service.setContentPending(TEST_PROJECT_KEY, true);
      full.mockRestore();

      await expect(service.readStored(TEST_PROJECT_KEY)).resolves.toMatchObject(
        { contentPending: true }
      );
    });

    it('rejects when the browser cannot read it', async () => {
      vi.spyOn(storageService, 'get').mockRejectedValue(new Error('damaged'));

      await expect(service.readStored(TEST_PROJECT_KEY)).rejects.toThrow(
        'damaged'
      );
    });
  });

  describe('moveState', () => {
    const NEW_KEY = 'alice/new-address';

    it('takes what waits to the new address, and has the content sent again', async () => {
      await service.markPendingMetadata(TEST_PROJECT_KEY, { title: 'New' });
      await service.markPendingUpload(TEST_PROJECT_KEY, 'cover-1');
      const [there, old] = [NEW_KEY, TEST_PROJECT_KEY].map(key =>
        service.getSyncState(key)
      );

      await service.moveState(TEST_PROJECT_KEY, NEW_KEY);

      const moved = {
        projectKey: NEW_KEY,
        pendingMetadata: { title: 'New' },
        pendingUploads: ['cover-1'],
        contentPending: true,
        status: 'pending',
      };
      expect(there()).toMatchObject(moved);
      expect(old()).toMatchObject({ pendingUploads: [] });
      expect(old().pendingMetadata).toBeUndefined();
      await expect(service.readStored(NEW_KEY)).resolves.toMatchObject(moved);
      await expect(service.readStored(TEST_PROJECT_KEY)).resolves.toBeNull();
    });

    it('has the content of a project sent that nothing was noted about', async () => {
      await service.moveState(TEST_PROJECT_KEY, NEW_KEY);

      await expect(service.getProjectsWithPendingContent()).resolves.toEqual([
        NEW_KEY,
      ]);
    });

    it('sends what waits of either of two copies, the later title last', async () => {
      await service.markPendingMetadata(TEST_PROJECT_KEY, {
        title: 'Older',
        description: 'Only there',
      });
      await service.markPendingUpload(TEST_PROJECT_KEY, 'cover-1');
      await service.clearPendingCreation(TEST_PROJECT_KEY, 'project-1');
      await service.markPendingMetadata(NEW_KEY, { title: 'Newer' });
      await service.markPendingUpload(NEW_KEY, 'cover-2');

      await service.moveState(TEST_PROJECT_KEY, NEW_KEY);

      await expect(service.readStored(NEW_KEY)).resolves.toMatchObject({
        pendingMetadata: { title: 'Newer', description: 'Only there' },
        pendingUploads: ['cover-1', 'cover-2'],
        createdAs: 'project-1',
      });
    });

    it.each([
      ['older', TEST_PROJECT_KEY],
      ['newer', NEW_KEY],
    ])('waits when something of the %s copy does', async (_, key) => {
      await service.markSynced(TEST_PROJECT_KEY);
      await service.markSynced(NEW_KEY);
      await service.markPendingUpload(key, 'cover-1');

      await service.moveState(TEST_PROJECT_KEY, NEW_KEY);

      const state = await service.readStored(NEW_KEY);
      expect(state).toMatchObject({
        status: 'pending',
        pendingUploads: ['cover-1'],
      });
      expect(state?.pendingMetadata).toBeUndefined();
    });

    it('takes along what the browser has refused to store', async () => {
      const full = refuseWrites();
      await service.markPendingUpload(TEST_PROJECT_KEY, 'cover-1');
      full.mockRestore();

      await service.moveState(TEST_PROJECT_KEY, NEW_KEY);

      await expect(service.readStored(NEW_KEY)).resolves.toMatchObject({
        pendingUploads: ['cover-1'],
      });
      expect(service.getSyncState(TEST_PROJECT_KEY)().pendingUploads).toEqual(
        []
      );
      await expect(service.readStored(TEST_PROJECT_KEY)).resolves.toBeNull();
    });
  });

  it('lists nothing of a copy that is set aside', async () => {
    const ASIDE_KEY = 'alice/~project-1';
    await service.markPendingCreation(ASIDE_KEY, {
      title: 'My Novel',
      slug: 'my-novel',
    });
    await service.markPendingUpload(ASIDE_KEY, 'cover-1');
    await service.setContentPending(ASIDE_KEY, true);

    await expect(service.getProjectsWithPendingCreations()).resolves.toEqual(
      []
    );
    await expect(service.getProjectsWithPendingChanges()).resolves.toEqual([]);
    await expect(service.getProjectsWithPendingContent()).resolves.toEqual([]);
  });

  describe('tombstones', () => {
    it('should create and retrieve a tombstone', async () => {
      await service.createTombstone(TEST_PROJECT_KEY);

      const hasTombstone = await service.hasTombstone(TEST_PROJECT_KEY);
      expect(hasTombstone).toBe(true);
    });

    it('should return false for non-existent tombstone', async () => {
      const hasTombstone = await service.hasTombstone('nonexistent/project');
      expect(hasTombstone).toBe(false);
    });

    it('should list all tombstones', async () => {
      await service.createTombstone('alice/project-1');
      await service.createTombstone('alice/project-2');

      const tombstones = await service.getAllTombstones();
      expect(tombstones).toHaveLength(2);
      expect(tombstones.map(t => t.projectKey)).toContain('alice/project-1');
      expect(tombstones.map(t => t.projectKey)).toContain('alice/project-2');
    });

    it('should remove a tombstone', async () => {
      await service.createTombstone(TEST_PROJECT_KEY);
      await service.removeTombstone(TEST_PROJECT_KEY);

      const hasTombstone = await service.hasTombstone(TEST_PROJECT_KEY);
      expect(hasTombstone).toBe(false);
    });

    it('should include deletedAt timestamp', async () => {
      const before = new Date().toISOString();
      await service.createTombstone(TEST_PROJECT_KEY);
      const after = new Date().toISOString();

      const tombstones = await service.getAllTombstones();
      expect(tombstones).toHaveLength(1);
      expect(tombstones[0].deletedAt >= before).toBe(true);
      expect(tombstones[0].deletedAt <= after).toBe(true);
    });

    it('should keep the date it is given', async () => {
      const deletedAt = '2026-03-01T00:00:00.000Z';
      await service.createTombstone(TEST_PROJECT_KEY, deletedAt);

      await expect(service.getAllTombstones()).resolves.toEqual([
        { projectKey: TEST_PROJECT_KEY, deletedAt },
      ]);
    });
  });
});
