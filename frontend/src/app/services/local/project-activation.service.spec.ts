import 'fake-indexeddb/auto';

import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { closeLikeSystem } from '../../../testing/document-database';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { ProjectActivationService } from './project-activation.service';
import { StorageService } from './storage.service';

describe('ProjectActivationService', () => {
  let service: ProjectActivationService;
  let storageService: StorageService;

  const TEST_PROJECT_KEY = 'alice/my-novel';

  const mockSetupService = {
    getMode: vi.fn().mockReturnValue('server'),
  };

  const mockStorageContext = {
    prefixDbName: vi.fn((name: string) => `srv:test:${name}`),
    getPrefixForConfig: vi.fn((id: string) =>
      id === 'test' ? 'srv:test:' : `${id}:`
    ),
  };

  const mockLogger = {
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockSetupService.getMode.mockReturnValue('server');
    mockStorageContext.prefixDbName.mockImplementation(
      (name: string) => `srv:test:${name}`
    );

    createService();
  });

  function createService(): void {
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        StorageService,
        ProjectActivationService,
        { provide: SetupService, useValue: mockSetupService },
        { provide: StorageContextService, useValue: mockStorageContext },
        { provide: LoggerService, useValue: mockLogger },
      ],
    });

    storageService = TestBed.inject(StorageService);
    service = TestBed.inject(ProjectActivationService);
  }

  afterEach(() => {
    storageService.closeAll();

    Object.defineProperty(globalThis, 'indexedDB', {
      value: new IDBFactory(),
      configurable: true,
      writable: true,
    });
  });

  describe('server mode', () => {
    it('should report activation required in server mode', () => {
      expect(service.isActivationRequired()).toBe(true);
    });

    it('should not be activated by default', async () => {
      await service.initialize();
      expect(service.isActivated(TEST_PROJECT_KEY)).toBe(false);
    });

    it('should deactivate a project', async () => {
      await service.initialize();
      await service.activate(TEST_PROJECT_KEY);
      expect(service.isActivated(TEST_PROJECT_KEY)).toBe(true);

      await service.deactivate(TEST_PROJECT_KEY);
      expect(service.isActivated(TEST_PROJECT_KEY)).toBe(false);
    });

    it('should persist activations across re-initialize', async () => {
      await service.initialize();
      await service.activate(TEST_PROJECT_KEY);
      await service.activate('bob/other');

      // A new session starts from what was stored
      storageService.closeAll();
      TestBed.resetTestingModule();
      createService();
      expect(service.isActivated(TEST_PROJECT_KEY)).toBe(false);
      await service.initialize();

      expect(service.isActivated(TEST_PROJECT_KEY)).toBe(true);
      expect(service.isActivated('bob/other')).toBe(true);
    });

    it('should only read from IndexedDB once (idempotent initialize)', async () => {
      await service.initialize();
      await service.activate(TEST_PROJECT_KEY);

      // Second initialize returns cached promise — does not re-read
      await service.initialize();
      expect(service.isActivated(TEST_PROJECT_KEY)).toBe(true);
    });

    it('goes on after the system has closed the database', async () => {
      await service.initialize();
      closeLikeSystem(
        await storageService.initializeDatabase({
          dbName: 'srv:test:inkweld-activations',
          version: 1,
          stores: {},
        })
      );

      await service.activate(TEST_PROJECT_KEY);

      expect(await service.isActivatedInConfig('test', TEST_PROJECT_KEY)).toBe(
        true
      );
    });

    it('fails when the list cannot be read, and reads it on the next call', async () => {
      await service.activate(TEST_PROJECT_KEY);
      TestBed.resetTestingModule();
      createService();
      vi.spyOn(storageService, 'getAll').mockRejectedValueOnce(
        new Error('no answer')
      );

      await expect(service.initialize()).rejects.toThrow('no answer');
      expect(service.isActivated(TEST_PROJECT_KEY)).toBe(false);

      await service.initialize();
      expect(service.isActivated(TEST_PROJECT_KEY)).toBe(true);
    });

    it('should return activated project keys', async () => {
      await service.initialize();
      await service.activate('alice/proj-a');
      await service.activate('bob/proj-b');

      const keys = service.copies().map(({ projectKey }) => projectKey);
      expect(keys).toContain('alice/proj-a');
      expect(keys).toContain('bob/proj-b');
      expect(keys).toHaveLength(2);
    });

    it('should increment activationVersion on activate', async () => {
      await service.initialize();
      const v1 = service.activationVersion();
      await service.activate(TEST_PROJECT_KEY);
      expect(service.activationVersion()).toBe(v1 + 1);
    });

    it('should increment activationVersion on deactivate', async () => {
      await service.initialize();
      await service.activate(TEST_PROJECT_KEY);
      const v1 = service.activationVersion();
      await service.deactivate(TEST_PROJECT_KEY);
      expect(service.activationVersion()).toBe(v1 + 1);
    });

    it('should not double-activate', async () => {
      await service.initialize();
      await service.activate(TEST_PROJECT_KEY, 'project-1');
      const v1 = service.activationVersion();
      await service.activate(TEST_PROJECT_KEY);
      await service.activate(TEST_PROJECT_KEY, 'project-1');
      // Version should not have changed
      expect(service.activationVersion()).toBe(v1);
    });
  });

  describe('which project a copy is of', () => {
    const NOTED = {
      projectKey: TEST_PROJECT_KEY,
      activatedAt: '2026-11-08T00:00:00.000Z',
    };

    /** A record of an earlier version, which didn't note the project. */
    async function putOldRecord(): Promise<void> {
      const db = await storageService.initializeDatabase({
        dbName: 'srv:test:inkweld-activations',
        version: 1,
        stores: { activations: 'projectKey' },
      });
      await storageService.put(db, 'activations', NOTED);
    }

    function startAnew(): Promise<void> {
      storageService.closeAll();
      TestBed.resetTestingModule();
      createService();
      return service.initialize();
    }

    it('is noted with the activation, and still known in the next session', async () => {
      await service.activate(TEST_PROJECT_KEY, 'project-1');
      await service.activate('bob/other');
      await startAnew();

      expect(service.projectIdOf(TEST_PROJECT_KEY)).toBe('project-1');
      expect(service.projectIdOf('bob/other')).toBeUndefined();
      expect(service.projectIdOf('bob/not-here')).toBeUndefined();
      expect(service.copies()).toEqual([
        {
          projectKey: TEST_PROJECT_KEY,
          projectId: 'project-1',
          activatedAt: expect.any(String),
          notesEdits: true,
        },
        {
          projectKey: 'bob/other',
          activatedAt: expect.any(String),
          notesEdits: true,
        },
      ]);
    });

    it('is noted later for a copy from before it was noted', async () => {
      await putOldRecord();

      await service.noteProjectId(TEST_PROJECT_KEY, 'project-1');
      // The first one that is known stays: another one means another project
      await service.noteProjectId(TEST_PROJECT_KEY, 'project-2');
      await startAnew();

      expect(service.copies()).toEqual([{ ...NOTED, projectId: 'project-1' }]);
    });

    it('is not noted for what is not on this device', async () => {
      await service.noteProjectId(TEST_PROJECT_KEY, 'project-1');
      expect(service.copies()).toEqual([]);
    });

    it('changes when another project is made at the address', async () => {
      await service.activate(TEST_PROJECT_KEY, 'project-1');
      await service.activate(TEST_PROJECT_KEY, 'project-2');
      expect(service.projectIdOf(TEST_PROJECT_KEY)).toBe('project-2');

      await service.activate(TEST_PROJECT_KEY);
      expect(service.projectIdOf(TEST_PROJECT_KEY)).toBe('project-2');
    });

    it.each([
      'local-pending-3f2a5b0e',
      'local-alice-my-novel',
      'cloud-3f2a5b0e',
      '',
      undefined,
    ])('is not noted as an id that this device made up (%s)', async id => {
      await service.activate(TEST_PROJECT_KEY, id);
      await service.noteProjectId(TEST_PROJECT_KEY, id);
      expect(service.projectIdOf(TEST_PROJECT_KEY)).toBeUndefined();
    });

    it('is not taken from another profile', async () => {
      await service.activate(TEST_PROJECT_KEY, 'project-1');
      // The sign-in of a move to a server switches profiles without a reload
      mockStorageContext.prefixDbName.mockImplementation(
        (name: string) => `srv:other:${name}`
      );
      expect(service.projectIdOf(TEST_PROJECT_KEY)).toBeUndefined();
    });

    it('goes on without a note when it cannot be stored', async () => {
      await service.activate(TEST_PROJECT_KEY);
      vi.spyOn(storageService, 'update').mockRejectedValue(new Error('full'));

      await service.noteProjectId(TEST_PROJECT_KEY, 'project-1');

      expect(service.projectIdOf(TEST_PROJECT_KEY)).toBeUndefined();
      expect(service.isActivated(TEST_PROJECT_KEY)).toBe(true);
    });

    it('is not asked for where each device has everything', async () => {
      mockSetupService.getMode.mockReturnValue('local');
      const open = vi.spyOn(storageService, 'initializeDatabase');
      await service.noteProjectId(TEST_PROJECT_KEY, 'project-1');
      await service.reload();
      expect(open).not.toHaveBeenCalled();
    });

    it('is read again after another window has changed it', async () => {
      await service.activate(TEST_PROJECT_KEY, 'project-1');
      const db = await storageService.initializeDatabase({
        dbName: 'srv:test:inkweld-activations',
        version: 1,
        stores: { activations: 'projectKey' },
      });
      await storageService.delete(db, 'activations', TEST_PROJECT_KEY);
      await storageService.put(db, 'activations', {
        ...NOTED,
        projectKey: 'alice/new-address',
        projectId: 'project-1',
      });

      await service.reload();

      expect(service.copies()).toEqual([
        expect.objectContaining({ projectKey: 'alice/new-address' }),
      ]);
    });
  });

  describe('a copy that gets another address', () => {
    const ASIDE_KEY = 'alice/~project-1';
    const aside = {
      projectKey: TEST_PROJECT_KEY,
      title: 'My Diary',
      reason: 'deleted' as const,
    };

    const recordAt = (key: string) =>
      service.copies().find(({ projectKey }) => projectKey === key);

    it('is noted at both until it has left the old one', async () => {
      await service.activate(TEST_PROJECT_KEY, 'project-1');

      await service.activateMoved(TEST_PROJECT_KEY, 'alice/new-address', {
        projectId: 'project-1',
      });

      expect(service.isActivated(TEST_PROJECT_KEY)).toBe(true);
      expect(service.isActivated('alice/new-address')).toBe(true);
      expect(service.projectIdOf('alice/new-address')).toBe('project-1');
    });

    it('is not all there until that is noted', async () => {
      const to = 'alice/new-address';
      await service.activate(TEST_PROJECT_KEY, 'project-1');
      expect(service.isBeingLeft(TEST_PROJECT_KEY)).toBe(false);

      await service.activateMoved(TEST_PROJECT_KEY, to, {});
      await service.reload();
      expect(recordAt(to)).toMatchObject({
        movedFrom: TEST_PROJECT_KEY,
        isArriving: true,
      });
      expect(service.isBeingLeft(TEST_PROJECT_KEY)).toBe(true);
      expect(service.isBeingLeft(to)).toBe(false);

      await service.noteArrived(to);
      await service.reload();
      expect(recordAt(to)).toMatchObject({ movedFrom: TEST_PROJECT_KEY });
      expect(recordAt(to)?.isArriving).toBeUndefined();
      expect(service.isBeingLeft(TEST_PROJECT_KEY)).toBe(false);
    });

    it('is noted once as arrived', async () => {
      await service.activate(TEST_PROJECT_KEY, 'project-1');
      const store = vi.spyOn(storageService, 'update');

      await service.noteArrived(TEST_PROJECT_KEY);
      await service.noteArrived('alice/nothing-here');

      expect(store).not.toHaveBeenCalled();
    });

    it('cannot be opened while it is set aside, and can again after that', async () => {
      await service.activate(TEST_PROJECT_KEY, 'project-1');

      await service.activateMoved(TEST_PROJECT_KEY, ASIDE_KEY, {
        projectId: 'project-1',
        aside,
      });
      expect(service.isActivated(ASIDE_KEY)).toBe(false);
      expect(recordAt(ASIDE_KEY)).toMatchObject({ aside });

      await service.activateMoved(ASIDE_KEY, 'alice/found', {
        projectId: 'project-2',
      });
      expect(service.isActivated('alice/found')).toBe(true);
      expect(recordAt('alice/found')?.projectId).toBe('project-2');
      expect(recordAt('alice/found')?.aside).toBeUndefined();
    });

    it('still says that its edits were noted, unless one of two joined copies does not', async () => {
      await service.activate(TEST_PROJECT_KEY, 'project-1');
      expect(recordAt(TEST_PROJECT_KEY)?.notesEdits).toBe(true);

      await service.activateMoved(TEST_PROJECT_KEY, 'alice/new-address', {
        projectId: 'project-1',
      });
      expect(recordAt('alice/new-address')?.notesEdits).toBe(true);

      const db = await storageService.initializeDatabase({
        dbName: 'srv:test:inkweld-activations',
        version: 1,
        stores: { activations: 'projectKey' },
      });
      await storageService.put(db, 'activations', {
        projectKey: 'alice/earlier',
        activatedAt: '2026-01-01T00:00:00.000Z',
      });
      await service.reload();

      const joined = { projectId: 'project-1' };
      await service.activateMoved('alice/earlier', 'alice/new-address', joined);
      expect(recordAt('alice/new-address')?.notesEdits).toBeUndefined();
      await service.activateMoved(TEST_PROJECT_KEY, 'alice/earlier', joined);
      expect(recordAt('alice/earlier')?.notesEdits).toBeUndefined();
    });

    it('is nothing to note where each device has everything', async () => {
      mockSetupService.getMode.mockReturnValue('local');
      const open = vi.spyOn(storageService, 'initializeDatabase');

      await service.activateMoved(TEST_PROJECT_KEY, ASIDE_KEY, { aside });

      expect(open).not.toHaveBeenCalled();
    });
  });

  describe('a download', () => {
    const record = () =>
      service
        .copies()
        .find(({ projectKey }) => projectKey === TEST_PROJECT_KEY);
    const end = () =>
      service.endDownload(TEST_PROJECT_KEY, record()?.incompleteSince);

    it('is noted until it has ended, also for the next session', async () => {
      await service.beginDownload(TEST_PROJECT_KEY, 'project-1');
      expect(service.isActivated(TEST_PROJECT_KEY)).toBe(true);

      storageService.closeAll();
      TestBed.resetTestingModule();
      createService();
      await service.initialize();
      expect(record()).toMatchObject({
        projectId: 'project-1',
        notesEdits: true,
        incompleteSince: expect.any(String),
      });

      await end();
      await service.reload();
      expect(record()?.incompleteSince).toBeUndefined();
      expect(record()?.projectId).toBe('project-1');
    });

    it('can be that of a project which is here already', async () => {
      await service.activate(TEST_PROJECT_KEY, 'project-1');
      const before = { ...record() };

      await service.beginDownload(TEST_PROJECT_KEY, 'local-1');

      expect(record()).toEqual({
        ...before,
        incompleteSince: expect.any(String),
      });
    });

    it('goes along to another address, where a copy may be already', async () => {
      const at = (key: string) =>
        service.copies().find(({ projectKey }) => projectKey === key);
      await service.beginDownload(TEST_PROJECT_KEY, 'project-1');
      await service.activate('alice/complete', 'project-1');

      const moved = { projectId: 'project-1' };
      await service.activateMoved(TEST_PROJECT_KEY, 'alice/new', moved);
      await service.activateMoved(TEST_PROJECT_KEY, 'alice/complete', moved);
      expect(at('alice/new')?.incompleteSince).toBeDefined();
      expect(at('alice/complete')?.incompleteSince).toBeDefined();

      // What is missing there is still missing when a complete copy joins it
      await end();
      await service.activateMoved(TEST_PROJECT_KEY, 'alice/new', moved);
      expect(at('alice/new')?.incompleteSince).toBeDefined();
    });

    it('ends without a word when none was noted', async () => {
      await service.activate(TEST_PROJECT_KEY, 'project-1');
      const store = vi.spyOn(storageService, 'update');

      await end();
      await service.endDownload('alice/nothing-here', undefined);

      expect(store).not.toHaveBeenCalled();
    });

    it('goes on when an earlier one ends', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: 1_000 });
      try {
        await service.beginDownload(TEST_PROJECT_KEY, 'project-1');
        const earlier = record()?.incompleteSince;
        vi.setSystemTime(2_000);
        await service.beginDownload(TEST_PROJECT_KEY, 'project-1');

        await service.endDownload(TEST_PROJECT_KEY, earlier);

        expect(record()?.incompleteSince).toBe('1970-01-01T00:00:02.000Z');
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not bring back what another window took off this device', async () => {
      await service.beginDownload(TEST_PROJECT_KEY, 'project-1');
      const db = await storageService.initializeDatabase({
        dbName: 'srv:test:inkweld-activations',
        version: 1,
        stores: { activations: 'projectKey' },
      });
      await storageService.delete(db, 'activations', TEST_PROJECT_KEY);

      await end();

      expect(service.isActivated(TEST_PROJECT_KEY)).toBe(false);
      await service.reload();
      expect(service.copies()).toEqual([]);
    });

    it('is checked once more when its end cannot be stored', async () => {
      await service.beginDownload(TEST_PROJECT_KEY, 'project-1');
      vi.spyOn(storageService, 'update').mockRejectedValue(new Error('Full'));

      await expect(end()).resolves.toBeUndefined();
      expect(record()?.incompleteSince).toBeDefined();
    });

    it('cannot begin when that cannot be noted', async () => {
      vi.spyOn(storageService, 'update').mockRejectedValue(new Error('Full'));

      await expect(service.beginDownload(TEST_PROJECT_KEY)).rejects.toThrow(
        'Full'
      );
    });

    it('is nothing to note where each device has everything', async () => {
      mockSetupService.getMode.mockReturnValue('local');

      await service.beginDownload(TEST_PROJECT_KEY, 'project-1');

      expect(service.copies()).toEqual([]);
    });
  });

  describe('isActivatedInConfig', () => {
    const ACTIVATIONS = { version: 1, stores: { activations: 'projectKey' } };

    async function activateIn(prefix: string, projectKey: string) {
      const db = await storageService.initializeDatabase({
        ...ACTIVATIONS,
        dbName: `${prefix}inkweld-activations`,
      });
      await storageService.put(db, 'activations', {
        projectKey,
        activatedAt: '2026-11-08T00:00:00.000Z',
      });
    }

    it("reads another profile's activations while a different one is active", async () => {
      await activateIn('cloud-dropbox-1:', TEST_PROJECT_KEY);

      expect(
        await service.isActivatedInConfig('cloud-dropbox-1', TEST_PROJECT_KEY)
      ).toBe(true);
      expect(
        await service.isActivatedInConfig('cloud-dropbox-1', 'bob/other')
      ).toBe(false);
      expect(await service.isActivatedInConfig('test', TEST_PROJECT_KEY)).toBe(
        false
      );
    });

    it("closes another profile's database afterwards, so it can be deleted", async () => {
      const close = vi.spyOn(storageService, 'closeDatabase');

      await service.isActivatedInConfig('cloud-dropbox-1', TEST_PROJECT_KEY);

      expect(close).toHaveBeenCalledWith('cloud-dropbox-1:inkweld-activations');
    });

    it("keeps the active profile's database open", async () => {
      await service.initialize();
      await service.activate(TEST_PROJECT_KEY);
      const close = vi.spyOn(storageService, 'closeDatabase');

      expect(await service.isActivatedInConfig('test', TEST_PROJECT_KEY)).toBe(
        true
      );

      expect(close).not.toHaveBeenCalled();
      await service.activate('bob/other');
      expect(service.isActivated('bob/other')).toBe(true);
    });

    it('closes the connection of a profile that is no longer active', async () => {
      await service.initialize();
      await service.activate(TEST_PROJECT_KEY);
      // The sign-in of a move to a server switches profiles without a reload
      mockStorageContext.prefixDbName.mockImplementation(
        (name: string) => `srv:other:${name}`
      );
      const close = vi.spyOn(storageService, 'closeDatabase');

      expect(await service.isActivatedInConfig('test', TEST_PROJECT_KEY)).toBe(
        true
      );

      expect(close).toHaveBeenCalledWith('srv:test:inkweld-activations');
      expect(service.isActivated(TEST_PROJECT_KEY)).toBe(false);
    });

    it('reopens a profile it switched away from instead of reusing a closed connection', async () => {
      await service.initialize();
      await service.activate(TEST_PROJECT_KEY);
      mockStorageContext.prefixDbName.mockImplementation(
        (name: string) => `srv:other:${name}`
      );
      await service.initialize();

      expect(await service.isActivatedInConfig('test', TEST_PROJECT_KEY)).toBe(
        true
      );
    });
  });

  describe('activateInConfig', () => {
    it('activates in another profile and closes its database again', async () => {
      const close = vi.spyOn(storageService, 'closeDatabase');

      await service.activateInConfig('srv2', TEST_PROJECT_KEY);

      expect(close).toHaveBeenCalledWith('srv2:inkweld-activations');
      expect(await service.isActivatedInConfig('srv2', TEST_PROJECT_KEY)).toBe(
        true
      );
      // Not the active profile's
      expect(service.isActivated(TEST_PROJECT_KEY)).toBe(false);

      mockStorageContext.prefixDbName.mockImplementation(
        (name: string) => `srv2:${name}`
      );
      await service.initialize();
      expect(service.copies()).toEqual([
        expect.objectContaining({
          projectKey: TEST_PROJECT_KEY,
          notesEdits: true,
        }),
      ]);
    });

    it('activates in the active profile so it opens straight away', async () => {
      await service.activateInConfig('test', TEST_PROJECT_KEY);

      expect(service.isActivated(TEST_PROJECT_KEY)).toBe(true);
      expect(await service.isActivatedInConfig('test', TEST_PROJECT_KEY)).toBe(
        true
      );
    });
  });

  describe('local mode', () => {
    beforeEach(() => {
      mockSetupService.getMode.mockReturnValue('local');
    });

    it('should not require activation in local mode', () => {
      expect(service.isActivationRequired()).toBe(false);
    });

    it('should always report projects as activated', () => {
      expect(service.isActivated(TEST_PROJECT_KEY)).toBe(true);
      expect(service.isActivated('any/project')).toBe(true);
    });

    it('should skip initialization in local mode', async () => {
      await service.initialize();
      // Should not attempt to open IndexedDB
      expect(service.copies()).toHaveLength(0);
    });
  });
});
