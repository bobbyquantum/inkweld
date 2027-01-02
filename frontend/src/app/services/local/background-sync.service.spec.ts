import 'fake-indexeddb/auto';

import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ProjectsService } from '@inkweld/index';
import { defer, of, throwError } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { AuthTokenService } from '../auth/auth-token.service';
import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import {
  type ServerConfig,
  StorageContextService,
} from '../core/storage-context.service';
import { ProjectService } from '../project/project.service';
import { ProjectUploadService } from '../sync/project-upload.service';
import { SyncQueueService } from '../sync/sync-queue.service';
import { UserService } from '../user/user.service';
import { BackgroundSyncService } from './background-sync.service';
import { type ProjectCopy } from './copy-plan';
import { LocalProjectService } from './local-project.service';
import { ProjectActivationService } from './project-activation.service';
import { ProjectCopiesService } from './project-copies.service';
import { ProjectSyncService } from './project-sync.service';
import { StorageService } from './storage.service';

describe('BackgroundSyncService', () => {
  let service: BackgroundSyncService;
  let _setupService: SetupService;
  let projectSyncService: ProjectSyncService;
  let _projectService: ProjectService;
  let _projectsApi: ProjectsService;
  let _loggerService: LoggerService;

  const mockProjectsApi = {
    createProject: vi.fn(),
    updateProject: vi.fn(),
    checkTombstones: vi.fn(),
  };

  const mockProjectService = {
    updateLocalProjectWithServerData: vi.fn(),
    getProjectByUsernameAndSlug: vi.fn(),
    updateProject: vi.fn(),
    syncPendingCoverUpload: vi.fn(),
  };

  const mockLocalProjectService = {
    deleteProject: vi.fn(),
    getMigratedProjectsInConfig: vi.fn(),
  };

  const mockProjectUpload = {
    send: vi.fn(),
    sendChanges: vi.fn(),
    findCreated: vi.fn(),
  };

  const mockUserService = { isAuthenticated: signal(true) };

  const copies = signal<ProjectCopy[]>([]);
  const mockActivationService = {
    activate: vi.fn().mockResolvedValue(undefined),
    initialize: vi.fn().mockResolvedValue(undefined),
    reload: vi.fn<ProjectActivationService['reload']>(),
    copies,
  };

  const mockSyncQueue = {
    syncAllProjects: vi.fn<SyncQueueService['syncAllProjects']>(),
  };

  const mockProjectCopies = {
    check: vi.fn<ProjectCopiesService['check']>(),
    isMisplaced: vi.fn<ProjectCopiesService['isMisplaced']>(),
  };

  const mockSetupService = {
    getMode: vi.fn(),
  };

  const mockLoggerService = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();

    // Default to server mode
    mockSetupService.getMode.mockReturnValue('server');

    // Default mock for tombstones check - no tombstones by default
    mockProjectsApi.checkTombstones.mockReturnValue(of({ tombstones: [] }));
    mockLocalProjectService.getMigratedProjectsInConfig.mockReturnValue([]);
    mockProjectCopies.check.mockReset().mockResolvedValue(true);
    mockProjectCopies.isMisplaced.mockReset().mockReturnValue(false);
    mockUserService.isAuthenticated.set(true);
    copies.set([]);
    mockSyncQueue.syncAllProjects.mockReset().mockResolvedValue(undefined);

    // Mock navigator.onLine
    Object.defineProperty(navigator, 'onLine', {
      value: true,
      configurable: true,
    });

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        StorageService,
        ProjectSyncService,
        BackgroundSyncService,
        { provide: SetupService, useValue: mockSetupService },
        { provide: ProjectsService, useValue: mockProjectsApi },
        { provide: ProjectService, useValue: mockProjectService },
        { provide: LocalProjectService, useValue: mockLocalProjectService },
        { provide: ProjectActivationService, useValue: mockActivationService },
        { provide: ProjectCopiesService, useValue: mockProjectCopies },
        { provide: ProjectUploadService, useValue: mockProjectUpload },
        { provide: SyncQueueService, useValue: mockSyncQueue },
        { provide: UserService, useValue: mockUserService },
        { provide: LoggerService, useValue: mockLoggerService },
      ],
    });

    service = TestBed.inject(BackgroundSyncService);
    _setupService = TestBed.inject(SetupService);
    projectSyncService = TestBed.inject(ProjectSyncService);
    _projectService = TestBed.inject(ProjectService);
    _projectsApi = TestBed.inject(ProjectsService);
    _loggerService = TestBed.inject(LoggerService);
  });

  afterEach(() => {
    service.ngOnDestroy();
    const storageService = TestBed.inject(StorageService);
    storageService.closeAll();
    // Reset IndexedDB for clean state
    indexedDB = new IDBFactory();
  });

  describe('initialize', () => {
    it('should skip initialization in offline mode', () => {
      mockSetupService.getMode.mockReturnValue('local');

      service.initialize();

      expect(mockLoggerService.debug).toHaveBeenCalledWith(
        'BackgroundSync',
        'Skipping initialization - not in server mode'
      );
    });

    it('should only initialize once', () => {
      service.initialize();
      service.initialize();

      // Only one initialization log
      const initCalls = (mockLoggerService.info as Mock).mock.calls.filter(
        (call: unknown[]) => call[1] === 'Background sync service initialized'
      );
      expect(initCalls).toHaveLength(1);
    });
  });

  describe('syncPendingItems', () => {
    it('should skip sync when offline', async () => {
      Object.defineProperty(navigator, 'onLine', {
        value: false,
        configurable: true,
      });

      const result = await service.syncPendingItems();

      expect(result).toBe(false);
      expect(mockLoggerService.debug).toHaveBeenCalledWith(
        'BackgroundSync',
        'Offline, skipping sync'
      );
    });

    it('should return true when no pending items', async () => {
      const result = await service.syncPendingItems();

      expect(result).toBe(true);
    });

    it('should sync what was queued during another sync after it', async () => {
      const queue = (slug: string) =>
        projectSyncService.markPendingCreation(`alice/${slug}`, {
          title: slug,
          slug,
        });
      let late: Promise<boolean> | undefined;
      mockProjectsApi.createProject
        .mockImplementationOnce(({ slug }) =>
          defer(async () => {
            await queue('late');
            late = service.syncPendingItems();
            return { slug, username: 'alice' };
          })
        )
        .mockImplementationOnce(({ slug }) => of({ slug, username: 'alice' }));
      await queue('early');

      await expect(service.syncPendingItems()).resolves.toBe(true);
      expect(mockProjectsApi.createProject).toHaveBeenCalledTimes(1);
      await expect(late).resolves.toBe(true);
      expect(mockProjectsApi.createProject).toHaveBeenCalledTimes(2);
      expect(projectSyncService.hasPendingCreation('alice/late')).toBe(false);
    });
  });

  describe('syncPendingCreations', () => {
    it('should sync pending project creations', async () => {
      // Set up a pending creation
      const projectKey = 'alice/my-project';
      await projectSyncService.markPendingCreation(projectKey, {
        title: 'My Project',
        slug: 'my-project',
        description: 'Test project',
      });

      // Mock successful API call
      mockProjectsApi.createProject.mockReturnValue(
        of({
          id: 'server-id-123',
          title: 'My Project',
          slug: 'my-project',
          description: 'Test project',
          username: 'alice',
        })
      );
      mockProjectService.updateLocalProjectWithServerData.mockResolvedValue(
        undefined
      );

      const result = await service.syncPendingItems();

      expect(result).toBe(true);
      expect(mockProjectsApi.createProject).toHaveBeenCalledWith({
        title: 'My Project',
        slug: 'my-project',
        description: 'Test project',
      });
      expect(
        mockProjectService.updateLocalProjectWithServerData
      ).toHaveBeenCalledWith('alice', 'my-project', expect.any(Object));
      expect(mockLoggerService.info).toHaveBeenCalledWith(
        'BackgroundSync',
        `Successfully synced project creation: ${projectKey}`
      );
    });

    it('should handle API errors during creation sync', async () => {
      // Set up a pending creation
      const projectKey = 'alice/failing-project';
      await projectSyncService.markPendingCreation(projectKey, {
        title: 'Failing Project',
        slug: 'failing-project',
      });

      // Mock failed API call
      mockProjectsApi.createProject.mockReturnValue(
        throwError(() => new Error('Server error'))
      );

      const result = await service.syncPendingItems();

      expect(result).toBe(false);
      expect(mockLoggerService.error).toHaveBeenCalledWith(
        'BackgroundSync',
        `Failed to sync project creation: ${projectKey}`,
        expect.any(Error)
      );

      // Should have marked sync error
      const state = projectSyncService.getSyncState(projectKey);
      expect(state().lastError).toBe('Server error');
    });

    describe('when the server says that the address is taken', () => {
      const projectKey = 'alice/novel';

      beforeEach(async () => {
        await projectSyncService.markPendingCreation(projectKey, {
          title: 'Novel',
          slug: 'novel',
        });
        mockProjectsApi.createProject.mockReturnValue(
          throwError(() => new HttpErrorResponse({ status: 400 }))
        );
      });

      it('leaves a project alone that it never tried to create', async () => {
        await expect(service.syncPendingItems()).resolves.toBe(false);
        // The refusal doesn't count as a try either.
        await expect(service.syncPendingItems()).resolves.toBe(false);

        expect(mockProjectUpload.findCreated).not.toHaveBeenCalled();
        const state = projectSyncService.getSyncState(projectKey);
        expect(state().pendingCreation).toBeDefined();
      });

      it('goes on with the project that an earlier try created', async () => {
        mockProjectsApi.createProject.mockReturnValueOnce(
          throwError(() => new HttpErrorResponse({ status: 0 }))
        );
        await expect(service.syncPendingItems()).resolves.toBe(false);
        const created = { id: 'server-1', title: 'Novel', slug: 'novel' };
        mockProjectUpload.findCreated.mockResolvedValue(created);

        await expect(service.syncPendingItems()).resolves.toBe(true);

        expect(mockProjectUpload.findCreated).toHaveBeenCalledWith(
          projectKey,
          'Novel'
        );
        expect(
          mockProjectService.updateLocalProjectWithServerData
        ).toHaveBeenCalledWith('alice', 'novel', created);
        const state = projectSyncService.getSyncState(projectKey);
        expect(state().pendingCreation).toBeUndefined();
        expect(state().createdAs).toBe('server-1');
      });

      it('leaves another project alone and keeps waiting', async () => {
        await projectSyncService.setCreationTried(projectKey, {});
        mockProjectUpload.findCreated.mockResolvedValue(null);

        await expect(service.syncPendingItems()).resolves.toBe(false);

        const state = projectSyncService.getSyncState(projectKey);
        expect(state().pendingCreation).toBeDefined();
      });
    });
  });

  describe('while another project may have an address', () => {
    const novel = {
      id: 'novel-id',
      username: 'bob',
      slug: 'novel',
      title: 'Old title',
    };

    beforeEach(async () => {
      mockProjectService.getProjectByUsernameAndSlug.mockImplementation(
        (username: string, slug: string) =>
          Promise.resolve({ ...novel, username, slug })
      );
      mockProjectService.updateProject.mockResolvedValue(undefined);
      mockProjectService.syncPendingCoverUpload.mockResolvedValue(undefined);
      await projectSyncService.markPendingMetadata('bob/novel', {
        title: 'New title',
      });
      await projectSyncService.markPendingUpload('bob/essay', 'cover-1');
    });

    it('asks where the projects are before it sends a title or a cover', async () => {
      mockProjectCopies.check.mockImplementation(() => {
        expect(mockProjectService.updateProject).not.toHaveBeenCalled();
        expect(
          mockProjectService.syncPendingCoverUpload
        ).not.toHaveBeenCalled();
        return Promise.resolve(true);
      });

      await expect(service.syncPendingItems()).resolves.toBe(true);

      expect(mockProjectCopies.check).toHaveBeenCalledTimes(1);
      expect(new Set(mockProjectCopies.check.mock.calls[0][0])).toEqual(
        new Set(['bob/novel', 'bob/essay'])
      );
      expect(mockProjectService.updateProject).toHaveBeenCalledTimes(1);
      expect(mockProjectService.syncPendingCoverUpload).toHaveBeenCalledTimes(
        1
      );
    });

    it('sends neither when that is not known', async () => {
      mockProjectCopies.check.mockResolvedValue(false);

      await expect(service.syncPendingItems()).resolves.toBe(false);

      expect(mockProjectService.updateProject).not.toHaveBeenCalled();
      expect(mockProjectService.syncPendingCoverUpload).not.toHaveBeenCalled();
      await expect(
        projectSyncService.getProjectsWithPendingChanges()
      ).resolves.toContain('bob/novel');
    });

    it('holds back only what belongs to a project that is elsewhere', async () => {
      mockProjectCopies.isMisplaced.mockImplementation(
        key => key === 'bob/novel'
      );

      await expect(service.syncPendingItems()).resolves.toBe(false);

      expect(mockProjectService.updateProject).not.toHaveBeenCalled();
      expect(
        mockProjectService.syncPendingCoverUpload
      ).toHaveBeenCalledExactlyOnceWith('bob/essay');
      await expect(
        projectSyncService.getProjectsWithPendingChanges()
      ).resolves.toContain('bob/novel');
    });

    it('sends the title that a project has when its turn comes', async () => {
      await projectSyncService.markPendingMetadata('bob/poem', {
        title: 'Early',
      });
      const titles: unknown[] = [];
      mockProjectService.updateProject.mockImplementation(
        async (_: string, slug: string, { title }: { title: string }) => {
          titles.push([slug, title]);
          const other = slug === 'novel' ? 'bob/poem' : 'bob/novel';
          if (titles.length === 1) {
            await projectSyncService.markPendingMetadata(other, {
              title: 'Late',
            });
          }
        }
      );

      await service.syncPendingItems();

      expect(titles).toHaveLength(2);
      expect((titles[1] as string[])[1]).toBe('Late');
    });

    it('leaves a title in the queue that was changed while it was sent', async () => {
      mockProjectService.updateProject.mockImplementation(() =>
        projectSyncService.markPendingMetadata('bob/novel', { title: 'Newest' })
      );

      await service.syncPendingItems();

      expect(
        projectSyncService.getSyncState('bob/novel')().pendingMetadata
      ).toEqual({ title: 'Newest' });
    });

    it('sends a title to the address that its project has by now', async () => {
      mockProjectCopies.check.mockImplementation(async () => {
        await projectSyncService.moveState('bob/novel', 'bob/my-novel');
        return true;
      });

      await service.syncPendingItems();

      expect(mockProjectService.updateProject).toHaveBeenCalledExactlyOnceWith(
        'bob',
        'my-novel',
        { title: 'New title' },
        { queueIfOffline: false }
      );
    });

    it('sends nothing of a copy that was set aside', async () => {
      mockProjectCopies.check.mockImplementation(async () => {
        await projectSyncService.moveState('bob/novel', 'bob/~novel-id');
        return true;
      });

      await service.syncPendingItems();

      expect(mockProjectService.updateProject).not.toHaveBeenCalled();
    });

    it('asks only about what it was told to send', async () => {
      await service.syncPendingItems('bob/novel');

      expect(mockProjectCopies.check).toHaveBeenCalledExactlyOnceWith([
        'bob/novel',
      ]);
    });

    it('does not ask about a project that the server never had', async () => {
      await projectSyncService.markPendingCreation('bob/essay', {
        title: 'Essay',
        slug: 'essay',
      });
      mockProjectsApi.createProject.mockReturnValue(
        throwError(() => new Error('offline'))
      );

      await service.syncPendingItems();

      expect(mockProjectCopies.check).toHaveBeenCalledExactlyOnceWith([
        'bob/novel',
      ]);
    });
  });

  describe('syncPendingMetadata', () => {
    it('replays a visibility-only revocation without resending unrelated fields', async () => {
      const projectKey = 'bob/existing-project';
      await projectSyncService.markPendingMetadata(projectKey, {
        isPublic: false,
      });
      mockProjectService.getProjectByUsernameAndSlug.mockResolvedValue({
        id: 'existing-id',
        username: 'bob',
        slug: 'existing-project',
        title: 'Title',
        isPublic: true,
      });
      mockProjectService.updateProject.mockResolvedValue(undefined);
      expect(await service.syncPendingItems()).toBe(true);
      expect(mockProjectService.updateProject).toHaveBeenCalledWith(
        'bob',
        'existing-project',
        { isPublic: false },
        { queueIfOffline: false }
      );
    });

    it('sends what was queued before the app was started', async () => {
      await projectSyncService.markPendingMetadata('bob/novel', {
        title: 'New title',
      });
      await projectSyncService.markPendingUpload('bob/essay', 'cover-1');
      mockProjectService.getProjectByUsernameAndSlug.mockResolvedValue({
        id: 'novel-id',
      });
      // As after a start: nothing of it is in memory yet
      const started = TestBed.runInInjectionContext(
        () => new ProjectSyncService()
      );
      service['projectSync' as never] = started as never;

      await expect(service.syncPendingItems()).resolves.toBe(true);

      expect(mockProjectService.updateProject).toHaveBeenCalledExactlyOnceWith(
        'bob',
        'novel',
        { title: 'New title' },
        { queueIfOffline: false }
      );
      expect(
        mockProjectService.syncPendingCoverUpload
      ).toHaveBeenCalledExactlyOnceWith('bob/essay');
    });

    it('keeps a title in the queue that the server did not take', async () => {
      await projectSyncService.markPendingMetadata('bob/novel', {
        title: 'New title',
      });
      mockProjectService.getProjectByUsernameAndSlug.mockResolvedValue({
        id: 'novel-id',
      });
      mockProjectService.updateProject.mockRejectedValue(new Error('offline'));

      await expect(service.syncPendingItems()).resolves.toBe(false);

      await expect(
        projectSyncService.getProjectsWithPendingChanges()
      ).resolves.toEqual(['bob/novel']);
    });

    it('should sync pending metadata updates', async () => {
      // Set up pending metadata
      const projectKey = 'bob/existing-project';
      await projectSyncService.markPendingMetadata(projectKey, {
        title: 'Updated Title',
      });

      // Mock getting existing project
      mockProjectService.getProjectByUsernameAndSlug.mockResolvedValue({
        id: 'existing-id',
        title: 'Old Title',
        slug: 'existing-project',
        description: 'Some description',
        username: 'bob',
      });
      mockProjectService.updateProject.mockResolvedValue(undefined);

      const result = await service.syncPendingItems();

      expect(result).toBe(true);
      expect(
        mockProjectService.getProjectByUsernameAndSlug
      ).toHaveBeenCalledWith('bob', 'existing-project');
      expect(mockProjectService.updateProject).toHaveBeenCalledWith(
        'bob',
        'existing-project',
        expect.objectContaining({
          title: 'Updated Title',
        }),
        { queueIfOffline: false }
      );
    });

    it('should handle missing project during metadata sync', async () => {
      // Set up pending metadata
      const projectKey = 'bob/missing-project';
      await projectSyncService.markPendingMetadata(projectKey, {
        title: 'New Title',
      });

      // Mock project not found
      mockProjectService.getProjectByUsernameAndSlug.mockResolvedValue(null);

      const result = await service.syncPendingItems();

      // Should still succeed since we just skip missing projects
      expect(result).toBe(true);
      expect(mockProjectService.updateProject).not.toHaveBeenCalled();
    });
  });

  describe('syncPendingCoverUploads', () => {
    it('uploads covers that were saved while offline', async () => {
      await projectSyncService.markPendingUpload(
        'bob/novel',
        'cover-1700000000000'
      );
      // A non-cover pending upload must not trigger the cover path.
      await projectSyncService.markPendingUpload('bob/other', 'img-abc');
      mockProjectService.syncPendingCoverUpload.mockResolvedValue(
        'cover-1700000000001.jpg'
      );

      const result = await service.syncPendingItems();

      expect(result).toBe(true);
      expect(mockProjectService.syncPendingCoverUpload).toHaveBeenCalledTimes(
        1
      );
      expect(mockProjectService.syncPendingCoverUpload).toHaveBeenCalledWith(
        'bob/novel'
      );
    });

    it('reports failure but keeps going when a cover upload fails', async () => {
      await projectSyncService.markPendingUpload('bob/a', 'cover-1');
      await projectSyncService.markPendingUpload('bob/b', 'cover-2');
      mockProjectService.syncPendingCoverUpload
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce('cover-3.jpg');

      const result = await service.syncPendingItems();

      expect(result).toBe(false);
      expect(mockProjectService.syncPendingCoverUpload).toHaveBeenCalledTimes(
        2
      );
    });
  });

  describe('unfinished projects', () => {
    let signedIn: boolean;
    const sent = () => mockProjectUpload.send.mock.calls.map(([key]) => key);

    /** Start the app and wait until the queue and what follows it is done. */
    async function start(): Promise<void> {
      const lookup = vi.spyOn(service as any, 'sendUnfinishedProjects');
      service.initialize();
      await vi.waitFor(() => expect(lookup).toHaveBeenCalled());
      await lookup.mock.results[0].value;
    }

    beforeEach(() => {
      signedIn = true;
      vi.spyOn(TestBed.inject(AuthTokenService), 'hasToken').mockImplementation(
        () => signedIn
      );
      const context = TestBed.inject(StorageContextService);
      vi.spyOn(context, 'getServerUrl').mockReturnValue('https://ink.test');
      vi.spyOn(context, 'getConfigurations').mockReturnValue([
        { id: 'local', type: 'local' } as ServerConfig,
      ]);
      mockProjectUpload.send.mockImplementation(async (key: string) => {
        await projectSyncService.setContentPending(key, false);
        return { reached: true, missing: [] };
      });
    });

    it('are sent when the app starts', async () => {
      await projectSyncService.setContentPending('ada/half', true);
      await projectSyncService.setContentPending('ada/whole', false);

      await start();

      expect(sent()).toEqual(['ada/half']);
    });

    it('are sent once more when the connection comes back often meanwhile', async () => {
      await projectSyncService.setContentPending('ada/half', true);
      let finish = () => {};
      const running = new Promise<void>(resolve => (finish = resolve));
      mockProjectUpload.send.mockImplementation(async () => {
        await running;
        return { reached: true, missing: ['pictures and files (1)'] };
      });
      service.initialize();
      await vi.waitFor(() => expect(sent()).toHaveLength(1));

      for (let i = 0; i < 4; i++) window.dispatchEvent(new Event('online'));
      // Longer than a pass takes to get to the project
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(sent()).toHaveLength(1);

      finish();
      await vi.waitFor(() => expect(sent()).toHaveLength(2));
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(sent()).toHaveLength(2);
    });

    it('include one that was just created from this device', async () => {
      await projectSyncService.markPendingCreation('ada/offline', {
        title: 'Offline',
        slug: 'offline',
      });
      mockProjectsApi.createProject.mockReturnValue(of({ id: 'p1' }));

      await start();

      expect(sent()).toEqual(['ada/offline']);
    });

    it('include those an earlier version moved to this server, once', async () => {
      const moved = {
        originalSlug: 'road',
        migratedSlug: 'the-road',
        migratedUsername: 'ada',
      };
      mockLocalProjectService.getMigratedProjectsInConfig.mockReturnValue([
        { ...moved, serverUrl: 'https://ink.test' },
        { ...moved, migratedSlug: 'sea', serverUrl: 'https://other.test' },
      ]);

      await start();
      expect(sent()).toEqual(['ada/the-road']);

      await service['sendUnfinishedProjects']();
      expect(sent()).toEqual(['ada/the-road']);
    });

    describe('and downloads that were cut short', () => {
      const incomplete: ProjectCopy = {
        projectKey: 'ada/half-here',
        projectId: 'p1',
        activatedAt: '2026-12-24T12:00:00.000Z',
        incompleteSince: '2026-12-24T12:00:00.000Z',
      };

      it('go on once everything that waits here has been sent', async () => {
        await projectSyncService.setContentPending('ada/half', true);
        mockSyncQueue.syncAllProjects.mockImplementation(() => {
          expect(sent()).toEqual(['ada/half']);
          return Promise.resolve();
        });
        copies.set([
          { ...incomplete, projectKey: 'ada/here', incompleteSince: undefined },
          incomplete,
          {
            ...incomplete,
            projectKey: 'ada/~p2',
            projectId: 'p2',
            aside: {
              projectKey: 'ada/gone',
              title: 'Gone',
              reason: 'deleted',
            },
          },
          { ...incomplete, projectKey: 'ada/unknown', projectId: undefined },
        ]);

        service.initialize();

        await vi.waitFor(() =>
          expect(mockSyncQueue.syncAllProjects).toHaveBeenCalledExactlyOnceWith(
            [{ id: 'p1', username: 'ada', slug: 'half-here' }]
          )
        );
        expect(mockLoggerService.error).not.toHaveBeenCalled();
      });

      it('hold up nothing that is written meanwhile', async () => {
        copies.set([incomplete]);
        mockSyncQueue.syncAllProjects.mockReturnValue(new Promise(() => {}));
        service.initialize();
        await vi.waitFor(() =>
          expect(mockSyncQueue.syncAllProjects).toHaveBeenCalled()
        );

        await projectSyncService.setContentPending('ada/written', true);
        window.dispatchEvent(new Event('online'));

        await vi.waitFor(() => expect(sent()).toEqual(['ada/written']));
      });

      it('stay as they are if another window has cancelled them', async () => {
        copies.set([incomplete]);
        mockActivationService.reload.mockImplementationOnce(() => {
          copies.set([{ ...incomplete, incompleteSince: undefined }]);
          return Promise.resolve();
        });
        const resume = vi.spyOn(service as any, 'resumeDownloads');

        service.initialize();
        await vi.waitFor(() => expect(resume).toHaveBeenCalled());
        await resume.mock.results[0].value;

        expect(mockSyncQueue.syncAllProjects).not.toHaveBeenCalled();
      });

      it('are nothing to do when all of them are complete', async () => {
        copies.set([{ ...incomplete, incompleteSince: undefined }]);
        const resume = vi.spyOn(service as any, 'resumeDownloads');

        service.initialize();
        await vi.waitFor(() => expect(resume).toHaveBeenCalled());
        await resume.mock.results[0].value;

        expect(mockSyncQueue.syncAllProjects).not.toHaveBeenCalled();
      });

      it('wait until somebody is signed in', async () => {
        copies.set([incomplete]);
        signedIn = false;
        mockUserService.isAuthenticated.set(false);
        const resume = vi.spyOn(service as any, 'resumeDownloads');
        service.initialize();
        await vi.waitFor(() => expect(resume).toHaveBeenCalled());
        await resume.mock.results[0].value;
        expect(mockSyncQueue.syncAllProjects).not.toHaveBeenCalled();

        signedIn = true;
        mockUserService.isAuthenticated.set(true);
        TestBed.tick();

        await vi.waitFor(() =>
          expect(mockSyncQueue.syncAllProjects).toHaveBeenCalledOnce()
        );
      });
    });

    describe('while nobody is signed in', () => {
      let activeProfile: string;

      beforeEach(async () => {
        activeProfile = 'srv-1';
        vi.spyOn(
          TestBed.inject(StorageContextService),
          'getActiveConfig'
        ).mockImplementation(() => ({ id: activeProfile }) as ServerConfig);
        await projectSyncService.setContentPending('ada/half', true);
        signedIn = false;
        mockUserService.isAuthenticated.set(false);
        await start();
      });

      const signIn = () => {
        signedIn = true;
        mockUserService.isAuthenticated.set(true);
        TestBed.tick();
      };

      it('wait, and are sent after the sign-in', async () => {
        expect(sent()).toEqual([]);

        signIn();

        await vi.waitFor(() => expect(sent()).toEqual(['ada/half']));
      });

      it('stay when the sign-in belongs to another profile', async () => {
        activeProfile = 'srv-2';
        const sync = vi.spyOn(service, 'syncPendingItems');

        signIn();
        await Promise.resolve();

        expect(sync).not.toHaveBeenCalled();
      });
    });
  });

  describe('sendChanges', () => {
    const signedIn = vi.fn<() => boolean>();

    beforeEach(() => {
      signedIn.mockReturnValue(true);
      vi.spyOn(TestBed.inject(AuthTokenService), 'hasToken').mockImplementation(
        signedIn
      );
    });

    it('sends what the server lacks of a project', async () => {
      await service.sendChanges('alice/novel');

      expect(mockProjectUpload.sendChanges).toHaveBeenCalledExactlyOnceWith(
        'alice/novel'
      );
    });

    it('does nothing while the device is offline', async () => {
      Object.defineProperty(navigator, 'onLine', {
        value: false,
        configurable: true,
      });

      await service.sendChanges('alice/novel');

      expect(mockProjectUpload.sendChanges).not.toHaveBeenCalled();
    });

    it('does nothing while nobody is signed in', async () => {
      signedIn.mockReturnValue(false);

      await service.sendChanges('alice/novel');

      expect(mockProjectUpload.sendChanges).not.toHaveBeenCalled();
    });

    it('never rejects', async () => {
      mockProjectUpload.sendChanges.mockRejectedValueOnce(
        new Error('no chunk')
      );

      await expect(service.sendChanges('alice/novel')).resolves.toBeUndefined();
      expect(mockLoggerService.warn).toHaveBeenCalled();
    });
  });

  describe('ngOnDestroy', () => {
    it('should clean up event listeners', () => {
      const removeEventListenerSpy = vi.spyOn(window, 'removeEventListener');

      service.initialize();
      service.ngOnDestroy();

      expect(removeEventListenerSpy).toHaveBeenCalledWith(
        'online',
        expect.any(Function)
      );
    });
  });

  describe('network event handling', () => {
    it('should sync when coming online', async () => {
      service.initialize();

      // Create a pending creation to sync
      await projectSyncService.markPendingCreation('test/project', {
        title: 'Test',
        slug: 'project',
      });
      mockProjectsApi.createProject.mockReturnValue(
        of({ id: '1', title: 'Test', slug: 'project' })
      );
      mockProjectService.updateLocalProjectWithServerData.mockResolvedValue(
        undefined
      );

      // Simulate coming online
      window.dispatchEvent(new Event('online'));

      // Wait for async sync
      await new Promise(resolve => setTimeout(resolve, 100));

      expect(mockLoggerService.info).toHaveBeenCalledWith(
        'BackgroundSync',
        'Network connectivity restored, syncing pending items...'
      );
    });
  });

  describe('checkAndRemoveTombstonedProjects', () => {
    it('should check tombstones before syncing pending creations', async () => {
      // Set up a pending creation
      const projectKey = 'alice/my-project';
      await projectSyncService.markPendingCreation(projectKey, {
        title: 'My Project',
        slug: 'my-project',
      });

      // Mock no tombstones
      mockProjectsApi.checkTombstones.mockReturnValue(of({ tombstones: [] }));

      // Mock successful API call for creation
      mockProjectsApi.createProject.mockReturnValue(
        of({
          id: 'server-id-123',
          title: 'My Project',
          slug: 'my-project',
          username: 'alice',
        })
      );
      mockProjectService.updateLocalProjectWithServerData.mockResolvedValue(
        undefined
      );

      await service.syncPendingItems();

      // Should have called checkTombstones with projectKeys
      expect(mockProjectsApi.checkTombstones).toHaveBeenCalledWith({
        projectKeys: ['alice/my-project'],
      });
    });

    it('should handle multiple projects with mixed tombstones', async () => {
      // Set up two pending creations
      await projectSyncService.markPendingCreation('alice/existing-project', {
        title: 'Existing Project',
        slug: 'existing-project',
      });
      await projectSyncService.markPendingCreation('alice/deleted-project', {
        title: 'Deleted Project',
        slug: 'deleted-project',
      });

      await projectSyncService.setCreationTried('alice/deleted-project', {
        earlierDeletion: null,
      });

      // Mock one tombstone found (for deleted-project)
      mockProjectsApi.checkTombstones.mockReturnValue(
        of({
          tombstones: [
            {
              username: 'alice',
              slug: 'deleted-project',
              deletedAt: new Date(Date.now() + 60_000).toISOString(),
            },
          ],
        })
      );

      // Mock successful API call for existing project
      mockProjectsApi.createProject.mockReturnValue(
        of({
          id: 'server-id-456',
          title: 'Existing Project',
          slug: 'existing-project',
          username: 'alice',
        })
      );
      mockProjectService.updateLocalProjectWithServerData.mockResolvedValue(
        undefined
      );

      await service.syncPendingItems();

      // Should have deleted only the tombstoned project
      expect(mockLocalProjectService.deleteProject).toHaveBeenCalledWith(
        'alice',
        'deleted-project',
        { createTombstone: false }
      );
      expect(mockLocalProjectService.deleteProject).toHaveBeenCalledTimes(1);

      // Should have created only the existing project
      expect(mockProjectsApi.createProject).toHaveBeenCalledWith({
        title: 'Existing Project',
        slug: 'existing-project',
        description: undefined,
      });
      expect(mockProjectsApi.createProject).toHaveBeenCalledTimes(1);
    });

    it('should keep a project whose address belonged to a deleted one', async () => {
      const earlier = new Date(Date.now() - 60_000).toISOString();
      vi.spyOn(projectSyncService, 'getAllTombstones').mockResolvedValue([
        { projectKey: 'alice/reused', deletedAt: earlier },
      ]);
      mockProjectsApi.checkTombstones.mockReturnValue(
        of({
          tombstones: [
            { username: 'alice', slug: 'reused', deletedAt: earlier },
          ],
        })
      );
      mockProjectsApi.createProject.mockReturnValue(
        of({ slug: 'reused', username: 'alice' })
      );
      await projectSyncService.markPendingCreation('alice/reused', {
        title: 'Another book',
        slug: 'reused',
      });

      await service.syncPendingItems();

      expect(mockLocalProjectService.deleteProject).not.toHaveBeenCalled();
      expect(mockProjectsApi.createProject).toHaveBeenCalledTimes(1);
    });

    it('should not go by the clock of this device', async () => {
      // It is behind the server's, which deleted another project before.
      const deletedAt = new Date(Date.now() + 60_000).toISOString();
      mockProjectsApi.checkTombstones.mockReturnValue(
        of({ tombstones: [{ username: 'alice', slug: 'reused', deletedAt }] })
      );
      mockProjectsApi.createProject.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 0 }))
      );
      await projectSyncService.markPendingCreation('alice/reused', {
        title: 'Another book',
        slug: 'reused',
      });

      await service.syncPendingItems();
      await service.syncPendingItems();

      expect(mockLocalProjectService.deleteProject).not.toHaveBeenCalled();
      expect(mockProjectsApi.createProject).toHaveBeenCalledTimes(2);
    });

    it('should send only what waits of one project when asked to', async () => {
      for (const slug of ['wanted', 'other']) {
        await projectSyncService.markPendingCreation(`alice/${slug}`, {
          title: slug,
          slug,
        });
        await projectSyncService.markPendingMetadata(`alice/${slug}`, {
          isPublic: true,
        });
        await projectSyncService.markPendingUpload(`alice/${slug}`, 'cover');
      }
      mockProjectsApi.createProject.mockReturnValue(of({ id: 'server-1' }));
      mockProjectService.getProjectByUsernameAndSlug.mockResolvedValue({});

      await service.syncPendingItems('alice/wanted');

      expect(mockProjectsApi.createProject.mock.calls).toEqual([
        [expect.objectContaining({ slug: 'wanted' })],
      ]);
      expect(mockProjectService.updateProject.mock.calls).toEqual([
        ['alice', 'wanted', { isPublic: true }, { queueIfOffline: false }],
      ]);
      expect(mockProjectService.syncPendingCoverUpload.mock.calls).toEqual([
        ['alice/wanted'],
      ]);
    });

    it('should continue syncing even if tombstone check fails', async () => {
      // Set up a pending creation
      await projectSyncService.markPendingCreation('alice/my-project', {
        title: 'My Project',
        slug: 'my-project',
      });

      // Mock tombstone check failure
      mockProjectsApi.checkTombstones.mockReturnValue(
        throwError(() => new Error('Network error'))
      );

      // Mock successful API call for creation
      mockProjectsApi.createProject.mockReturnValue(
        of({
          id: 'server-id-789',
          title: 'My Project',
          slug: 'my-project',
          username: 'alice',
        })
      );
      mockProjectService.updateLocalProjectWithServerData.mockResolvedValue(
        undefined
      );

      const result = await service.syncPendingItems();

      // Should still succeed
      expect(result).toBe(true);

      // Should have logged the error
      expect(mockLoggerService.error).toHaveBeenCalledWith(
        'BackgroundSync',
        'Failed to check server tombstones',
        expect.any(Error)
      );

      // Should have still tried to create the project
      expect(mockProjectsApi.createProject).toHaveBeenCalled();
    });

    it('should not check tombstones when no pending creations', async () => {
      // No pending creations

      await service.syncPendingItems();

      // Should not have called checkTombstones
      expect(mockProjectsApi.checkTombstones).not.toHaveBeenCalled();
    });

    it('should auto-activate project after successful creation sync', async () => {
      const projectKey = 'alice/auto-activate-project';
      await projectSyncService.markPendingCreation(projectKey, {
        title: 'Auto Activate',
        slug: 'auto-activate-project',
        description: 'Test',
      });

      mockProjectsApi.createProject.mockReturnValue(
        of({
          id: 'server-id-auto',
          title: 'Auto Activate',
          slug: 'auto-activate-project',
          description: 'Test',
          username: 'alice',
        })
      );
      mockProjectService.updateLocalProjectWithServerData.mockResolvedValue(
        undefined
      );

      await service.syncPendingItems();

      expect(mockActivationService.activate).toHaveBeenCalledWith(
        projectKey,
        'server-id-auto'
      );
    });
  });
});
