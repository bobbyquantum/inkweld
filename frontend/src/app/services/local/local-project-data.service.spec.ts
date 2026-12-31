import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CloudSyncStateService } from '@services/cloud-sync/cloud-sync-state.service';
import { LoggerService } from '@services/core/logger.service';
import { SetupService } from '@services/core/setup.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { ProjectService } from '@services/project/project.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LocalProjectDataService } from './local-project-data.service';
import { LocalProjectElementsService } from './local-project-elements.service';
import { LocalSnapshotService } from './local-snapshot.service';
import { LocalStorageService } from './local-storage.service';
import { ProjectActivationService } from './project-activation.service';
import { ProjectSyncService } from './project-sync.service';

/** What is done to a project's data on this device, in the order of a removal. */
const CONTENT = [
  'close tree',
  'close entries',
  'databases',
  'files',
  'versions',
  'sync notes',
];

describe('LocalProjectDataService', () => {
  let service: LocalProjectDataService;
  let steps: string[];
  let mode: 'local' | 'cloud' | 'server';
  let isTombstoned: boolean;
  let warn: ReturnType<typeof vi.fn>;
  let keepsProjectAt: ReturnType<typeof vi.fn>;
  let hasProjectInContext: ReturnType<typeof vi.fn>;
  let profileId: string;

  /** Stands for one step: notes its name, and what it was called with. */
  function step(name: string) {
    return vi.fn((..._args: unknown[]) => {
      steps.push(name);
      return Promise.resolve();
    });
  }

  const deactivate = step('deactivate');
  const closeTree = step('close tree');
  const closeEntries = step('close entries');
  const deleteDatabases = step('databases');
  const deleteFiles = step('files');
  const deleteVersions = step('versions');
  const deleteSyncState = step('sync notes');
  const forgetCloudFiles = step('cloud notes');
  const forgetInProfile = step('open tabs');
  const removeTombstone = step('deletion record');
  const forgetRecord = step('project record');

  beforeEach(() => {
    vi.clearAllMocks();
    steps = [];
    mode = 'local';
    isTombstoned = false;
    warn = vi.fn();
    keepsProjectAt = vi.fn().mockResolvedValue(false);
    hasProjectInContext = vi.fn().mockResolvedValue(false);
    profileId = 'profile-1';

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: SetupService, useValue: { getMode: () => mode } },
        { provide: LoggerService, useValue: { warn } },
        { provide: ProjectActivationService, useValue: { deactivate } },
        {
          provide: LocalProjectElementsService,
          useValue: { closeConnection: closeTree },
        },
        {
          provide: WorldbuildingService,
          useValue: { closeProject: closeEntries },
        },
        {
          provide: StorageContextService,
          useValue: {
            getActiveConfig: () => ({ id: profileId }),
            deleteProjectDatabases: deleteDatabases,
            forgetProjectInContext: forgetInProfile,
            hasProjectInContext,
          },
        },
        {
          provide: LocalStorageService,
          useValue: { deleteProjectMedia: deleteFiles },
        },
        {
          provide: LocalSnapshotService,
          useValue: { deleteAllForProject: deleteVersions },
        },
        {
          provide: ProjectSyncService,
          useValue: {
            deleteSyncState,
            removeTombstone,
            hasTombstone: () => Promise.resolve(isTombstoned),
          },
        },
        {
          provide: CloudSyncStateService,
          useValue: { deleteByPrefix: forgetCloudFiles },
        },
        {
          provide: ProjectService,
          useValue: { keepsProjectAt, forgetCachedProject: forgetRecord },
        },
      ],
    });
    service = TestBed.inject(LocalProjectDataService);
  });

  describe('removeContent', () => {
    it('closes the documents of a project before it deletes their databases', async () => {
      mode = 'server';

      await service.removeContent('ann', 'novel');

      expect(steps).toEqual(CONTENT);
      expect(closeTree).toHaveBeenCalledWith('ann', 'novel');
      expect(closeEntries).toHaveBeenCalledWith('ann', 'novel');
      expect(deleteDatabases).toHaveBeenCalledWith('profile-1', 'ann', 'novel');
      expect(deleteFiles).toHaveBeenCalledWith('ann/novel');
      expect(deleteVersions).toHaveBeenCalledWith('ann/novel');
      expect(deleteSyncState).toHaveBeenCalledWith('ann/novel');
    });

    it('forgets what Cloud Sync pulled, so downloading it again pulls it all', async () => {
      mode = 'cloud';

      await service.removeContent('ann', 'novel');

      expect(steps).toEqual([...CONTENT, 'cloud notes']);
      expect(forgetCloudFiles).toHaveBeenCalledWith('/projects/ann/novel/');
    });

    it('goes on after a step that fails', async () => {
      deleteDatabases.mockRejectedValueOnce(new Error('no answer'));

      await service.removeContent('ann', 'novel');

      expect(steps).toEqual(CONTENT.filter(name => name !== 'databases'));
      expect(warn).toHaveBeenCalledOnce();
    });
  });

  it('closes a project without removing anything of it', async () => {
    await service.close('ann', 'novel');

    expect(steps).toEqual(['close tree', 'close entries']);
    expect(closeTree).toHaveBeenCalledWith('ann', 'novel');
    expect(closeEntries).toHaveBeenCalledWith('ann', 'novel');
  });

  describe('removeDeleted', () => {
    it('removes everything, and the record of the deletion last', async () => {
      await service.removeDeleted('ann', 'novel');

      expect(steps).toEqual([
        'deactivate',
        ...CONTENT,
        'open tabs',
        'deletion record',
      ]);
      expect(deactivate).toHaveBeenCalledWith('ann/novel');
      expect(forgetInProfile).toHaveBeenCalledWith('profile-1', 'ann', 'novel');
      expect(removeTombstone).toHaveBeenCalledWith('ann/novel');
    });

    it('keeps the record of the deletion while something is left', async () => {
      deleteFiles.mockRejectedValueOnce(new Error('no answer'));

      await service.removeDeleted('ann', 'novel');

      expect(steps).toContain('open tabs');
      expect(removeTombstone).not.toHaveBeenCalled();
    });

    it('stops when another profile becomes active, which may have the address too', async () => {
      deleteDatabases.mockImplementationOnce(() => {
        profileId = 'profile-2';
        return Promise.resolve();
      });

      await service.removeDeleted('ann', 'novel');

      expect(steps).toEqual(['deactivate', 'close tree', 'close entries']);
    });

    it('leaves the record of the deletion to Cloud Sync, which needs it', async () => {
      mode = 'cloud';

      await service.removeDeleted('ann', 'novel');

      expect(steps).toEqual([
        'deactivate',
        ...CONTENT,
        'cloud notes',
        'open tabs',
      ]);
    });
  });

  describe('hasContent', () => {
    it.each([true, false])('looks into the active profile: %s', async found => {
      hasProjectInContext.mockResolvedValue(found);

      expect(await service.hasContent('ann', 'novel')).toBe(found);
      expect(hasProjectInContext).toHaveBeenCalledWith(
        'profile-1',
        'ann',
        'novel'
      );
    });

    it('says yes when that cannot be found out', async () => {
      hasProjectInContext.mockRejectedValue(new Error('no answer'));

      expect(await service.hasContent('ann', 'novel')).toBe(true);
      expect(warn).toHaveBeenCalledOnce();
    });
  });

  describe('clearForNewProject', () => {
    it.each(['local', 'cloud'] as const)(
      'clears what a deleted project left in a %s profile',
      async profile => {
        mode = profile;
        isTombstoned = true;

        await service.clearForNewProject('ann', 'novel');

        expect(steps).toEqual(expect.arrayContaining(CONTENT));
      }
    );

    it.each(['local', 'cloud'] as const)(
      'keeps what a %s profile has of a project that was never deleted',
      async profile => {
        mode = profile;

        await service.clearForNewProject('ann', 'novel');

        expect(steps).toEqual([]);
      }
    );

    it('clears what a deleted project left in a server profile, with its record', async () => {
      mode = 'server';

      await service.clearForNewProject('ann', 'novel');

      expect(steps).toEqual(expect.arrayContaining(CONTENT));
      expect(steps.at(-1)).toBe('project record');
      expect(keepsProjectAt).toHaveBeenCalledWith('ann', 'novel');
    });

    it('keeps a project that still waits to be created on the server', async () => {
      mode = 'server';
      keepsProjectAt.mockResolvedValue(true);

      await service.clearForNewProject('ann', 'novel');

      expect(steps).toEqual([]);
    });

    it('keeps everything when it is not certain that the project was deleted', async () => {
      mode = 'server';
      keepsProjectAt.mockRejectedValue(new Error('no answer'));

      await service.clearForNewProject('ann', 'novel');

      expect(steps).toEqual([]);
      expect(warn).toHaveBeenCalledOnce();
    });

    it('waits for the removal of the project that was at the address', async () => {
      let finish = (): void => {};
      deleteDatabases.mockImplementationOnce(
        () => new Promise<void>(resolve => (finish = resolve))
      );
      const removal = service.removeDeleted('ann', 'novel');
      await vi.waitFor(() => expect(deleteDatabases).toHaveBeenCalled());

      const cleared = vi.fn();
      const clearing = service.clearForNewProject('ann', 'novel').then(cleared);
      await service.clearForNewProject('ann', 'another');
      expect(cleared).not.toHaveBeenCalled();

      finish();
      await Promise.all([removal, clearing]);
      expect(cleared).toHaveBeenCalledOnce();
      expect(steps.at(-1)).toBe('deletion record');
    });
  });
});
