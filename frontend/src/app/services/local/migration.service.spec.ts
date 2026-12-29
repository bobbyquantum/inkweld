import {
  HttpErrorResponse,
  provideHttpClient,
  withXhr,
} from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthenticationService } from '@inkweld/api/authentication.service';
import { ProjectsService } from '@inkweld/api/projects.service';
import { type Project } from '@inkweld/model/project';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { skipTimerWaits } from '../../../testing/skip-timer-waits';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { AuthTokenService } from '../auth/auth-token.service';
import { CloudSyncStateService } from '../cloud-sync/cloud-sync-state.service';
import { LoggerService } from '../core/logger.service';
import {
  type DatabaseRemoval,
  StorageContextService,
} from '../core/storage-context.service';
import { ProjectUploadService } from '../sync/project-upload.service';
import { UserService } from '../user/user.service';
import { LocalProjectService } from './local-project.service';
import { LocalProjectElementsService } from './local-project-elements.service';
import { LocalSnapshotService } from './local-snapshot.service';
import { LocalStorageService } from './local-storage.service';
import {
  MigrationService,
  MigrationStatus,
  ServerApprovalRequiredError,
} from './migration.service';
import { ProjectActivationService } from './project-activation.service';
import { ProjectSyncService } from './project-sync.service';

describe('MigrationService', () => {
  let service: MigrationService;
  let storageContextServiceMock: {
    databaseRemoval$: Subject<DatabaseRemoval>;
    getServerUrl: ReturnType<typeof vi.fn>;
    getActiveConfig: ReturnType<typeof vi.fn>;
    updateConfigUserProfile: ReturnType<typeof vi.fn>;
    getPrefixForConfig: ReturnType<typeof vi.fn>;
    getConfigById: ReturnType<typeof vi.fn>;
    listDatabasesForContext: ReturnType<typeof vi.fn>;
    removeProjectInContext: ReturnType<typeof vi.fn>;
    hasProjectInContext: ReturnType<typeof vi.fn>;
    storagePrefix: ReturnType<typeof signal>;
  };
  let localProjectService: {
    projects: ReturnType<typeof signal<Project[]>>;
    getProjectsInConfig: ReturnType<typeof vi.fn>;
    markProjectAsMigrated: ReturnType<typeof vi.fn>;
    createProjectInConfig: ReturnType<typeof vi.fn>;
    deleteProject: ReturnType<typeof vi.fn>;
    deleteProjectInConfig: ReturnType<typeof vi.fn>;
  };
  let localElementsServiceMock: {
    loadElements: ReturnType<typeof vi.fn>;
    elements: ReturnType<typeof signal>;
  };
  let authServiceMock: {
    getCurrentUser: ReturnType<typeof vi.fn>;
    registerUser: ReturnType<typeof vi.fn>;
    login: ReturnType<typeof vi.fn>;
  };
  let authTokenServiceMock: {
    setToken: ReturnType<typeof vi.fn>;
    getToken: ReturnType<typeof vi.fn>;
    hasToken: ReturnType<typeof vi.fn>;
    clearToken: ReturnType<typeof vi.fn>;
  };
  let userServiceMock: {
    currentUser: ReturnType<typeof signal>;
    loadCurrentUser: ReturnType<typeof vi.fn>;
    setCurrentUser: ReturnType<typeof vi.fn>;
  };
  let loggerMock: {
    info: ReturnType<typeof vi.fn>;
    debug: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };
  let localStorageMock: {
    listMedia: ReturnType<typeof vi.fn>;
    getMedia: ReturnType<typeof vi.fn>;
    saveMedia: ReturnType<typeof vi.fn>;
    deleteMedia: ReturnType<typeof vi.fn>;
    copyProjectMediaBetweenProfiles: ReturnType<typeof vi.fn>;
  };
  let projectsApiMock: {
    createProject: ReturnType<typeof vi.fn>;
  };
  let projectSyncServiceMock: {
    markPendingCreation: ReturnType<typeof vi.fn>;
    markPendingUpload: ReturnType<typeof vi.fn>;
    deleteSyncState: ReturnType<typeof vi.fn>;
  };
  let projectActivationMock: {
    isActivatedInConfig: ReturnType<typeof vi.fn>;
    activateInConfig: ReturnType<typeof vi.fn>;
  };
  let cloudSyncStateMock: {
    hasRecordInConfig: ReturnType<typeof vi.fn>;
  };
  const removeProjectInContext = vi.fn();
  const hasProjectInContext = vi.fn();
  const localSnapshotsMock = { copyFromProfile: vi.fn() };
  const projectUploadMock = { sendAll: vi.fn(), describe: vi.fn() };

  const mockProjects: Project[] = [
    {
      id: 'offline-1',
      title: 'Test Project 1',
      slug: 'test-project-1',
      description: 'Test description 1',
      username: 'testuser',
      createdDate: '2024-01-01',
      updatedDate: '2024-01-01',
    },
    {
      id: 'offline-2',
      title: 'Test Project 2',
      slug: 'test-project-2',
      description: 'Test description 2',
      username: 'testuser',
      createdDate: '2024-01-02',
      updatedDate: '2024-01-02',
    },
  ];

  beforeEach(() => {
    // Clear localStorage before each test
    localStorage.clear();

    authServiceMock = {
      getCurrentUser: vi.fn().mockReturnValue(of({ username: 'testuser' })),
      registerUser: vi.fn(),
      login: vi.fn(),
    };

    authTokenServiceMock = {
      setToken: vi.fn(),
      getToken: vi.fn().mockReturnValue(null),
      hasToken: vi.fn().mockReturnValue(false),
      clearToken: vi.fn(),
    };

    userServiceMock = {
      currentUser: signal(null),
      loadCurrentUser: vi.fn().mockResolvedValue(false),
      setCurrentUser: vi.fn().mockResolvedValue(undefined),
    };

    loggerMock = {
      info: vi.fn(),
      debug: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    localStorageMock = {
      listMedia: vi.fn().mockResolvedValue([]),
      getMedia: vi.fn().mockResolvedValue(null),
      saveMedia: vi.fn().mockResolvedValue(undefined),
      deleteMedia: vi.fn().mockResolvedValue(undefined),
      copyProjectMediaBetweenProfiles: vi.fn().mockResolvedValue(0),
    };

    projectsApiMock = {
      createProject: vi.fn().mockReturnValue(
        of({
          id: 'server-project-1',
          title: 'Test Project',
          slug: 'test-project',
          username: 'testuser',
        })
      ),
    };

    projectSyncServiceMock = {
      markPendingCreation: vi.fn().mockResolvedValue(undefined),
      markPendingUpload: vi.fn().mockResolvedValue(undefined),
      deleteSyncState: vi.fn().mockResolvedValue(undefined),
    };
    projectActivationMock = {
      isActivatedInConfig: vi.fn().mockResolvedValue(false),
      activateInConfig: vi.fn().mockResolvedValue(undefined),
    };
    cloudSyncStateMock = {
      hasRecordInConfig: vi.fn().mockResolvedValue(true),
    };
    localSnapshotsMock.copyFromProfile.mockReset().mockResolvedValue(undefined);
    projectUploadMock.describe.mockImplementation(
      (title: string, missing: string[]) => `${title}: ${missing.join(', ')}`
    );

    storageContextServiceMock = {
      databaseRemoval$: new Subject(),
      getServerUrl: vi.fn().mockReturnValue('http://localhost:8333'),
      getActiveConfig: vi.fn().mockReturnValue({
        id: 'test-config-123',
        serverUrl: 'http://localhost:8333',
        displayName: 'Test Server',
        userProfile: {
          name: 'Test User',
          username: 'testuser',
        },
      }),
      updateConfigUserProfile: vi.fn(),
      getPrefixForConfig: vi.fn((id: string) =>
        id === 'local' || id.startsWith('local-') || id.startsWith('cloud-')
          ? `${id}:`
          : `srv:${id}:`
      ),
      getConfigById: vi.fn((id: string) => {
        if (id.startsWith('cloud-')) return { id, type: 'cloud' };
        if (id === 'local' || id.startsWith('local-')) {
          return { id, type: 'local' };
        }
        return { id, type: 'server' };
      }),
      listDatabasesForContext: vi.fn().mockResolvedValue([]),
      hasProjectInContext: hasProjectInContext
        .mockReset()
        .mockResolvedValue(false),
      removeProjectInContext: removeProjectInContext
        .mockReset()
        .mockResolvedValue(undefined),
      storagePrefix: signal('local'),
    };

    localProjectService = {
      projects: signal<Project[]>([]),
      getProjectsInConfig: vi.fn().mockReturnValue([]),
      markProjectAsMigrated: vi.fn(),
      createProjectInConfig: vi.fn(),
      deleteProject: vi.fn(),
      deleteProjectInConfig: vi.fn(),
    };

    localElementsServiceMock = {
      loadElements: vi.fn().mockResolvedValue(undefined),
      elements: signal([]),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withXhr()),
        MigrationService,
        { provide: LocalProjectService, useValue: localProjectService },
        { provide: AuthenticationService, useValue: authServiceMock },
        { provide: AuthTokenService, useValue: authTokenServiceMock },
        { provide: UserService, useValue: userServiceMock },
        { provide: LoggerService, useValue: loggerMock },
        { provide: StorageContextService, useValue: storageContextServiceMock },
        {
          provide: LocalProjectElementsService,
          useValue: localElementsServiceMock,
        },
        { provide: LocalStorageService, useValue: localStorageMock },
        { provide: ProjectsService, useValue: projectsApiMock },
        { provide: ProjectSyncService, useValue: projectSyncServiceMock },
        { provide: ProjectActivationService, useValue: projectActivationMock },
        { provide: CloudSyncStateService, useValue: cloudSyncStateMock },
        { provide: LocalSnapshotService, useValue: localSnapshotsMock },
        { provide: ProjectUploadService, useValue: projectUploadMock },
      ],
    });

    service = TestBed.inject(MigrationService);

    // Copies wait for debounced writes; don't wait for real.
    skipTimerWaits();
  });

  // Helper to set mock projects (updates signal and getProjectsInConfig mock)
  const setMockProjects = (projects: Project[]) => {
    localProjectService.projects.set(projects);
    localProjectService.getProjectsInConfig.mockReturnValue(projects);
  };

  describe('initial state', () => {
    it('should return false when no offline projects exist', () => {
      expect(service.hasLocalProjects('local')).toBe(false);
      expect(service.getLocalProjectsCount('local')).toBe(0);
    });

    it('should detect offline projects when they exist', () => {
      setMockProjects(mockProjects);
      expect(service.hasLocalProjects('local')).toBe(true);
      expect(service.getLocalProjectsCount('local')).toBe(2);
    });
  });

  describe('resetMigrationState', () => {
    it('should reset migration state to initial values', () => {
      service.migrationState.set({
        status: MigrationStatus.Completed,
        totalProjects: 5,
        completedProjects: 3,
        failedProjects: 2,
        projectStatuses: [
          {
            sourceSlug: 'test',
            projectSlug: 'test',
            projectTitle: 'Test',
            status: MigrationStatus.Completed,
          },
        ],
        currentProject: 'test-project',
        error: 'Some error',
      });

      service.resetMigrationState();

      const state = service.migrationState();
      expect(state.status).toBe(MigrationStatus.NotStarted);
      expect(state.totalProjects).toBe(0);
      expect(state.completedProjects).toBe(0);
      expect(state.failedProjects).toBe(0);
      expect(state.projectStatuses).toEqual([]);
      expect(state.currentProject).toBeUndefined();
      expect(state.error).toBeUndefined();
    });
  });

  describe('migrateToServerMode', () => {
    it('moves the projects of the profile it is given, not the first Browser profile', async () => {
      localProjectService.getProjectsInConfig.mockImplementation(
        (id: string) =>
          id === 'local-abc' ? [mockProjects[0]] : [mockProjects[1]]
      );
      const copyElements = vi
        .spyOn(
          service as unknown as {
            copyElementsDocument: (...args: string[]) => Promise<unknown[]>;
          },
          'copyElementsDocument'
        )
        .mockResolvedValue([]);

      await service.migrateToServerMode('local-abc', 'config-123', 'mover');

      expect(localProjectService.getProjectsInConfig).toHaveBeenCalledWith(
        'local-abc'
      );
      expect(copyElements).toHaveBeenCalledWith(
        'local-abc',
        'testuser',
        'test-project-1',
        'config-123',
        'mover',
        'test-project-1'
      );
      expect(
        localStorageMock.copyProjectMediaBetweenProfiles
      ).toHaveBeenCalledWith(
        'local-abc',
        'config-123',
        'testuser/test-project-1',
        'mover/test-project-1'
      );
      expect(localProjectService.createProjectInConfig).toHaveBeenCalledWith(
        mockProjects[0],
        'config-123',
        'mover',
        'test-project-1'
      );
      // It counts as moved only once the server has it
      expect(localProjectService.markProjectAsMigrated).not.toHaveBeenCalled();
      expect(
        service.migrationState().projectStatuses.map(p => p.projectSlug)
      ).toEqual(['test-project-1']);
    });

    it('fails the project, leaving it unmigrated, when its media cannot be copied', async () => {
      setMockProjects([mockProjects[0]]);
      localStorageMock.copyProjectMediaBetweenProfiles.mockRejectedValue(
        new Error('quota')
      );

      await service.migrateToServerMode('local', 'config-123', 'testuser');

      const state = service.migrationState();
      expect(state.failedProjects).toBe(1);
      expect(localProjectService.markProjectAsMigrated).not.toHaveBeenCalled();
      expect(projectSyncServiceMock.markPendingCreation).not.toHaveBeenCalled();
    });

    it('says in plain words when the browser has no room for the copy', async () => {
      setMockProjects([mockProjects[0]]);
      localStorageMock.copyProjectMediaBetweenProfiles.mockRejectedValue(
        new DOMException('disk', 'QuotaExceededError')
      );

      await service.migrateToServerMode('local', 'config-123', 'testuser');

      expect(service.migrationState().projectStatuses[0].error).toBe(
        'This browser’s storage is full.'
      );
    });

    describe('when a copy stops in the middle', () => {
      const migrate = () =>
        service.migrateToServerMode('local', 'config-123', 'testuser');

      beforeEach(() => {
        setMockProjects([mockProjects[0]]);
        localStorageMock.copyProjectMediaBetweenProfiles.mockRejectedValue(
          new DOMException('full', 'QuotaExceededError')
        );
      });

      it('removes what it has copied, which would keep the storage full', async () => {
        await migrate();

        expect(removeProjectInContext).toHaveBeenCalledExactlyOnceWith(
          'config-123',
          'testuser',
          'test-project-1'
        );
        expect(localProjectService.deleteProjectInConfig.mock.calls).toEqual([
          ['config-123', 'testuser', 'test-project-1'],
        ]);
        expect(projectSyncServiceMock.deleteSyncState).toHaveBeenCalledWith(
          'testuser/test-project-1'
        );
      });

      it('leaves what was there before, in which somebody may have written', async () => {
        hasProjectInContext.mockResolvedValue(true);

        await migrate();

        expect(service.migrationState().failedProjects).toBe(1);
        expect(removeProjectInContext).not.toHaveBeenCalled();
        expect(
          localProjectService.deleteProjectInConfig
        ).not.toHaveBeenCalled();
      });

      it('still says what went wrong when it cannot be removed', async () => {
        removeProjectInContext.mockRejectedValue(new Error('closed'));

        await migrate();

        expect(service.migrationState().projectStatuses[0].error).toContain(
          'storage is full'
        );
      });
    });

    it('takes snapshots and the list of published files along', async () => {
      setMockProjects([mockProjects[0]]);
      const list = (key: string) => localStorage.getItem(key);
      localStorage.setItem(
        'local:testuser/test-project-1:published-files',
        JSON.stringify([{ id: 'f1', projectId: 'testuser/test-project-1' }])
      );

      await service.migrateToServerMode(
        'local',
        'config-123',
        'mover',
        ['test-project-1'],
        new Map([['test-project-1', 'road']])
      );

      expect(localSnapshotsMock.copyFromProfile).toHaveBeenCalledWith(
        'local',
        'testuser/test-project-1',
        'mover/road'
      );
      expect(
        JSON.parse(list('srv:config-123:mover/road:published-files')!)
      ).toEqual([{ id: 'f1', projectId: 'mover/road' }]);
    });

    it('copies on a second try only what the first one could not', async () => {
      setMockProjects(mockProjects);
      localProjectService.createProjectInConfig.mockImplementationOnce(() => {
        throw new Error('storage full');
      });
      await service.migrateToServerMode('local', 'config-123', 'testuser');
      expect(service.migrationState().status).toBe(MigrationStatus.Failed);
      projectSyncServiceMock.markPendingCreation.mockClear();

      await service.migrateToServerMode('local', 'config-123', 'testuser');

      const queued = projectSyncServiceMock.markPendingCreation.mock.calls;
      expect(queued.map(([key]) => String(key))).toEqual([
        'testuser/test-project-1',
      ]);
      expect(service.migrationState()).toMatchObject({
        status: MigrationStatus.Completed,
        totalProjects: 2,
        completedProjects: 2,
        failedProjects: 0,
      });
    });

    it("queues the project's cover for upload", async () => {
      setMockProjects([{ ...mockProjects[0], coverImage: 'cover-123.jpg' }]);

      await service.migrateToServerMode('local', 'config-123', 'testuser');

      expect(projectSyncServiceMock.markPendingUpload).toHaveBeenCalledWith(
        'testuser/test-project-1',
        'cover-123'
      );
    });

    it('queues no cover for a project without one', async () => {
      setMockProjects([mockProjects[0]]);

      await service.migrateToServerMode('local', 'config-123', 'testuser');

      expect(projectSyncServiceMock.markPendingUpload).not.toHaveBeenCalled();
    });

    it('activates the moved project in the server profile, so it opens before the server has it', async () => {
      setMockProjects([mockProjects[0]]);

      await service.migrateToServerMode('local', 'config-123', 'mover');

      expect(projectActivationMock.activateInConfig).toHaveBeenCalledWith(
        'config-123',
        'mover/test-project-1'
      );
    });

    it('still moves the project when activating it fails', async () => {
      setMockProjects([mockProjects[0]]);
      projectActivationMock.activateInConfig.mockRejectedValue(
        new Error('IndexedDB closed')
      );

      await service.migrateToServerMode('local', 'config-123', 'testuser');

      expect(service.migrationState().completedProjects).toBe(1);
    });

    it('leaves the project to pick again when it cannot be registered for sync', async () => {
      setMockProjects([mockProjects[0]]);
      projectSyncServiceMock.markPendingCreation.mockRejectedValue(
        new Error('IndexedDB closed')
      );

      await service.migrateToServerMode('local', 'config-123', 'testuser');

      expect(service.migrationState().failedProjects).toBe(1);
      expect(localProjectService.markProjectAsMigrated).not.toHaveBeenCalled();
    });

    it('leaves the project to pick again when the target entry cannot be made', async () => {
      setMockProjects([mockProjects[0]]);
      localProjectService.createProjectInConfig.mockImplementation(() => {
        throw new Error('storage full');
      });

      await service.migrateToServerMode('local', 'config-123', 'testuser');

      expect(service.migrationState().failedProjects).toBe(1);
      expect(localProjectService.markProjectAsMigrated).not.toHaveBeenCalled();
      expect(projectSyncServiceMock.markPendingCreation).not.toHaveBeenCalled();
    });

    it('refuses a Cloud Sync project that is not downloaded to this device', async () => {
      localProjectService.getProjectsInConfig.mockReturnValue([
        mockProjects[0],
      ]);
      const copyElements = vi.spyOn(
        service as unknown as {
          copyElementsDocument: (...args: string[]) => Promise<unknown[]>;
        },
        'copyElementsDocument'
      );

      await service.migrateToServerMode(
        'cloud-dropbox-1',
        'config-123',
        'testuser'
      );

      expect(projectActivationMock.isActivatedInConfig).toHaveBeenCalledWith(
        'cloud-dropbox-1',
        'testuser/test-project-1'
      );
      const state = service.migrationState();
      expect(state.failedProjects).toBe(1);
      expect(state.projectStatuses[0].error).toContain(
        "hasn't finished syncing"
      );
      expect(copyElements).not.toHaveBeenCalled();
      expect(localProjectService.markProjectAsMigrated).not.toHaveBeenCalled();
      expect(projectSyncServiceMock.markPendingCreation).not.toHaveBeenCalled();
    });

    it('refuses a Cloud Sync project whose download did not finish', async () => {
      // Opening the project records the activation before the download, so
      // an interrupted download leaves it activated with partial data
      localProjectService.getProjectsInConfig.mockReturnValue([
        mockProjects[0],
      ]);
      projectActivationMock.isActivatedInConfig.mockResolvedValue(true);
      cloudSyncStateMock.hasRecordInConfig.mockResolvedValue(false);
      const copyElements = vi.spyOn(
        service as unknown as {
          copyElementsDocument: (...args: string[]) => Promise<unknown[]>;
        },
        'copyElementsDocument'
      );

      await service.migrateToServerMode(
        'cloud-dropbox-1',
        'config-123',
        'testuser'
      );

      expect(cloudSyncStateMock.hasRecordInConfig).toHaveBeenCalledWith(
        'cloud-dropbox-1',
        '/projects/testuser/test-project-1/.sync-complete'
      );
      expect(service.migrationState().failedProjects).toBe(1);
      expect(copyElements).not.toHaveBeenCalled();
      expect(localProjectService.markProjectAsMigrated).not.toHaveBeenCalled();
    });

    it('moves a Cloud Sync project that is downloaded to this device', async () => {
      localProjectService.getProjectsInConfig.mockReturnValue([
        mockProjects[0],
      ]);
      projectActivationMock.isActivatedInConfig.mockResolvedValue(true);
      vi.spyOn(
        service as unknown as {
          copyElementsDocument: (...args: string[]) => Promise<unknown[]>;
        },
        'copyElementsDocument'
      ).mockResolvedValue([]);

      await service.migrateToServerMode(
        'cloud-dropbox-1',
        'config-123',
        'testuser'
      );

      expect(service.migrationState().completedProjects).toBe(1);
    });

    it('does not ask about downloads for a Browser profile', async () => {
      setMockProjects([mockProjects[0]]);

      await service.migrateToServerMode('local', 'config-123', 'testuser');

      expect(projectActivationMock.isActivatedInConfig).not.toHaveBeenCalled();
      expect(service.migrationState().completedProjects).toBe(1);
    });

    it('should do nothing when no local projects exist', async () => {
      await service.migrateToServerMode('local', 'config-123', 'testuser');

      expect(loggerMock.info).toHaveBeenCalledWith(
        'MigrationService',
        'No local projects to migrate'
      );
    });

    it('should migrate local projects to server mode storage', async () => {
      setMockProjects(mockProjects);

      await service.migrateToServerMode('local', 'config-123', 'testuser');

      const state = service.migrationState();
      expect(state.status).toBe(MigrationStatus.Completed);
      expect(state.totalProjects).toBe(2);
      expect(state.completedProjects).toBe(2);
      expect(state.failedProjects).toBe(0);
    });

    it('fails the project, leaving it unmigrated, when a document copy fails', async () => {
      setMockProjects([mockProjects[0]]);
      vi.spyOn(
        service as unknown as { copyDocumentFiles: () => Promise<void> },
        'copyDocumentFiles'
      ).mockRejectedValue(new Error('Failed to copy document x'));

      await service.migrateToServerMode('local', 'config-123', 'testuser');

      const state = service.migrationState();
      expect(state.failedProjects).toBe(1);
      expect(state.completedProjects).toBe(0);
      expect(state.projectStatuses[0].status).toBe(MigrationStatus.Failed);
      expect(localProjectService.markProjectAsMigrated).not.toHaveBeenCalled();
    });

    it('should update project statuses during migration', async () => {
      setMockProjects([mockProjects[0]]);

      await service.migrateToServerMode('local', 'config-123', 'testuser');

      const state = service.migrationState();
      expect(state.projectStatuses).toHaveLength(1);
      expect(state.projectStatuses[0].projectSlug).toBe('test-project-1');
      expect(state.projectStatuses[0].projectTitle).toBe('Test Project 1');
      expect(state.projectStatuses[0].status).toBe(MigrationStatus.Completed);
    });

    it('should only migrate selected projects when projectSlugs is provided', async () => {
      setMockProjects(mockProjects);

      await service.migrateToServerMode('local', 'config-123', 'testuser', [
        'test-project-1',
      ]);

      expect(localProjectService.createProjectInConfig.mock.calls).toEqual([
        [mockProjects[0], 'config-123', 'testuser', 'test-project-1'],
      ]);

      const state = service.migrationState();
      expect(state.totalProjects).toBe(1);
      expect(state.completedProjects).toBe(1);
    });

    it('should do nothing when projectSlugs is empty array', async () => {
      setMockProjects(mockProjects);

      await service.migrateToServerMode('local', 'config-123', 'testuser', []);

      expect(localProjectService.createProjectInConfig).not.toHaveBeenCalled();
      expect(loggerMock.info).toHaveBeenCalledWith(
        'MigrationService',
        'No local projects to migrate'
      );
    });

    it('should do nothing when projectSlugs contains no matching slugs', async () => {
      setMockProjects(mockProjects);

      await service.migrateToServerMode('local', 'config-123', 'testuser', [
        'non-existent-project',
      ]);

      expect(localProjectService.createProjectInConfig).not.toHaveBeenCalled();
      expect(loggerMock.info).toHaveBeenCalledWith(
        'MigrationService',
        'No local projects to migrate'
      );
    });

    it('should use renamed slug when slugRenames map is provided', async () => {
      setMockProjects([mockProjects[0]]);

      const renames = new Map([['test-project-1', 'renamed-project-1']]);

      await service.migrateToServerMode(
        'local',
        'config-123',
        'testuser',
        ['test-project-1'],
        renames
      );

      // markPendingCreation should be called with the RENAMED slug
      expect(projectSyncServiceMock.markPendingCreation).toHaveBeenCalledWith(
        'testuser/renamed-project-1', // projectKey uses renamed slug
        {
          title: mockProjects[0].title,
          slug: 'renamed-project-1', // Should use renamed slug
          description: mockProjects[0].description,
        }
      );
    });
  });

  describe('findUsedSlugs', () => {
    it('names the slugs where another project is still stored', async () => {
      setMockProjects(mockProjects);
      const target = 'srv:test-config-123:testuser';
      const writers: Record<string, number[]> = {
        'local:testuser:test-project-1:elements': [1, 2],
        'local:testuser:test-project-2:elements': [3],
        // Left there by an earlier try, and written in since
        [`${target}:test-project-1:elements`]: [2, 9],
        [`${target}:test-project-2:elements`]: [7],
        [`${target}:test-project-2:chapter`]: [7],
        [`${target}:never-opened:elements`]: [],
        'srv:test-config-123:somebody:novel:elements': [8],
      };
      // The storage of documents is mocked
      vi.spyOn(
        service as unknown as {
          readWriters: (database: string) => Promise<number[]>;
        },
        'readWriters'
      ).mockImplementation(name => Promise.resolve(writers[name]));
      storageContextServiceMock.listDatabasesForContext.mockResolvedValue(
        Object.keys(writers).filter(name => name.startsWith('srv:'))
      );

      expect(await service.findUsedSlugs('local')).toEqual(['test-project-2']);
      expect(
        storageContextServiceMock.listDatabasesForContext
      ).toHaveBeenCalledWith('test-config-123');
    });
  });

  describe('sendCopiedProjects', () => {
    /** Say for each project what the server doesn't have afterwards. */
    const serverMisses = (...missing: string[][]) =>
      projectUploadMock.sendAll.mockImplementation((projects: object[]) =>
        Promise.resolve(
          projects.map((project, i) => ({
            ...project,
            reached: true,
            missing: missing[i],
          }))
        )
      );

    beforeEach(async () => {
      setMockProjects(mockProjects);
      await service.migrateToServerMode(
        'local',
        'config-123',
        'testuser',
        undefined,
        new Map([['test-project-1', 'road']])
      );
    });

    it('counts a project as moved only when the server has all of it', async () => {
      serverMisses([], ['Chapter 5']);

      const unfinished = await service.sendCopiedProjects('local', vi.fn());

      expect(unfinished).toEqual(['Test Project 2: Chapter 5']);
      expect(localProjectService.markProjectAsMigrated.mock.calls).toEqual([
        [
          'local',
          'test-project-1',
          'road',
          'http://localhost:8333',
          'testuser',
        ],
      ]);
      expect(localProjectService.deleteProjectInConfig.mock.calls).toEqual([
        ['local', 'testuser', 'test-project-1'],
      ]);
    });

    it('sends both to the address they have on the server', async () => {
      serverMisses([], []);

      await service.sendCopiedProjects('local', vi.fn());

      const [projects] = projectUploadMock.sendAll.mock.calls.at(-1)!;
      expect(projects).toMatchObject([
        { projectKey: 'testuser/road', title: 'Test Project 1' },
        { projectKey: 'testuser/test-project-2', title: 'Test Project 2' },
      ]);
    });

    it('keeps a project in its profile when the server could not be asked', async () => {
      projectUploadMock.sendAll.mockImplementation((projects: object[]) =>
        Promise.resolve(
          projects.map(p => ({ ...p, reached: false, missing: [] }))
        )
      );

      const unfinished = await service.sendCopiedProjects('local', vi.fn());

      expect(unfinished).toHaveLength(2);
      expect(localProjectService.markProjectAsMigrated).not.toHaveBeenCalled();
      expect(localProjectService.deleteProjectInConfig).not.toHaveBeenCalled();
    });
  });

  describe('migrateToServer', () => {
    it('should call migrateToServerMode with current config', async () => {
      setMockProjects([mockProjects[0]]);

      await service.migrateToServer('local');

      expect(localProjectService.createProjectInConfig).toHaveBeenCalledWith(
        mockProjects[0],
        'test-config-123',
        'testuser',
        'test-project-1'
      );
    });

    it('should throw error when no current config exists', async () => {
      storageContextServiceMock.getActiveConfig.mockReturnValue(null);

      await expect(service.migrateToServer('local')).rejects.toThrow(
        'No server configuration found'
      );
    });

    it('should throw error when no current user exists', async () => {
      storageContextServiceMock.getActiveConfig.mockReturnValue({
        id: 'test-config-123',
        serverUrl: 'http://localhost:8333',
        displayName: 'Test Server',
        userProfile: undefined, // No user profile
      });

      await expect(service.migrateToServer('local')).rejects.toThrow(
        'No current user found'
      );
    });
  });

  describe('registerOnServer', () => {
    it('should register user and store token', async () => {
      authServiceMock.registerUser.mockReturnValue(
        of({
          token: 'test-token-123',
          user: { id: '1', username: 'testuser', name: 'Test User' },
          requiresApproval: false,
        })
      );

      await service.registerOnServer('testuser', 'password123');

      expect(authServiceMock.registerUser).toHaveBeenCalledWith({
        username: 'testuser',
        password: 'password123',
      });
      expect(authTokenServiceMock.setToken).toHaveBeenCalledWith(
        'test-token-123'
      );
      expect(userServiceMock.setCurrentUser).toHaveBeenCalledWith({
        id: '1',
        username: 'testuser',
        name: 'Test User',
      });
      expect(loggerMock.info).toHaveBeenCalledWith(
        'MigrationService',
        'Authentication token stored'
      );
    });

    it('should throw error when no token is returned', async () => {
      authServiceMock.registerUser.mockReturnValue(
        of({
          user: { id: '1', username: 'testuser' },
          requiresApproval: false,
        })
      );

      await expect(
        service.registerOnServer('testuser', 'password')
      ).rejects.toThrow('Registration succeeded but no token was returned');
    });

    it('registers without a password on a passwordless server', async () => {
      authServiceMock.registerUser.mockReturnValue(
        of({
          token: 'test-token-123',
          user: { id: '1', username: 'testuser', name: 'Test User' },
          requiresApproval: false,
        })
      );

      await service.registerOnServer('testuser', undefined, {
        name: 'Test User',
        email: 'test@example.com',
      });

      expect(authServiceMock.registerUser).toHaveBeenCalledWith({
        username: 'testuser',
        name: 'Test User',
        email: 'test@example.com',
      });
      expect(authTokenServiceMock.setToken).toHaveBeenCalledWith(
        'test-token-123'
      );
    });

    it('hands over the enrolment token when approval is required', async () => {
      authServiceMock.registerUser.mockReturnValue(
        of({
          user: { id: '1', username: 'testuser' },
          requiresApproval: true,
          enrolmentToken: 'enrol-token',
        })
      );

      const error: unknown = await service
        .registerOnServer('testuser')
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ServerApprovalRequiredError);
      expect((error as ServerApprovalRequiredError).enrolmentToken).toBe(
        'enrol-token'
      );
      expect(authTokenServiceMock.setToken).not.toHaveBeenCalled();
    });

    it('should throw error when approval is required', async () => {
      authServiceMock.registerUser.mockReturnValue(
        of({
          token: 'test-token',
          user: { id: '1', username: 'testuser' },
          requiresApproval: true,
        })
      );

      await expect(
        service.registerOnServer('testuser', 'password')
      ).rejects.toThrow(
        'This server requires admin approval. Migration cannot proceed.'
      );
    });

    it('should handle registration failure', async () => {
      authServiceMock.registerUser.mockReturnValue(
        throwError(() => new Error('Username already exists'))
      );

      await expect(
        service.registerOnServer('testuser', 'password')
      ).rejects.toThrow('Username already exists');
      expect(loggerMock.error).toHaveBeenCalled();
    });

    it('should extract error message from HttpErrorResponse', async () => {
      const httpError = new HttpErrorResponse({
        status: 400,
        statusText: 'Bad Request',
        error: { message: 'Username is already taken' },
      });
      authServiceMock.registerUser.mockReturnValue(throwError(() => httpError));

      await expect(
        service.registerOnServer('testuser', 'password')
      ).rejects.toThrow('Username is already taken');
      expect(loggerMock.error).toHaveBeenCalled();
    });

    it('should extract error from HttpErrorResponse error field', async () => {
      const httpError = new HttpErrorResponse({
        status: 400,
        statusText: 'Bad Request',
        error: { error: 'Validation failed' },
      });
      authServiceMock.registerUser.mockReturnValue(throwError(() => httpError));

      await expect(
        service.registerOnServer('testuser', 'password')
      ).rejects.toThrow('Validation failed');
    });

    it('should handle HttpErrorResponse with string error', async () => {
      const httpError = new HttpErrorResponse({
        status: 500,
        statusText: 'Internal Server Error',
        error: 'Server error message',
      });
      authServiceMock.registerUser.mockReturnValue(throwError(() => httpError));

      await expect(
        service.registerOnServer('testuser', 'password')
      ).rejects.toThrow('Server error message');
    });

    it('should fallback to status message for unknown error format', async () => {
      const httpError = new HttpErrorResponse({
        status: 500,
        statusText: 'Internal Server Error',
        url: '/api/v1/auth/register',
      });
      authServiceMock.registerUser.mockReturnValue(throwError(() => httpError));

      await expect(
        service.registerOnServer('testuser', 'password')
      ).rejects.toThrow(
        'Http failure response for /api/v1/auth/register: 500 Internal Server Error'
      );
    });
  });

  describe('loginToServer', () => {
    it('should login user and store token', async () => {
      authServiceMock.login.mockReturnValue(
        of({
          token: 'login-token-456',
          user: { id: '1', username: 'testuser', name: 'Test User' },
        })
      );

      await service.loginToServer('testuser', 'password123');

      expect(authServiceMock.login).toHaveBeenCalledWith({
        username: 'testuser',
        password: 'password123',
      });
      expect(authTokenServiceMock.setToken).toHaveBeenCalledWith(
        'login-token-456'
      );
      expect(userServiceMock.setCurrentUser).toHaveBeenCalledWith({
        id: '1',
        username: 'testuser',
        name: 'Test User',
      });
    });

    it('should throw error when no token is returned', async () => {
      authServiceMock.login.mockReturnValue(
        of({
          user: { id: '1', username: 'testuser' },
        })
      );

      await expect(
        service.loginToServer('testuser', 'password')
      ).rejects.toThrow('Login succeeded but no token was returned');
    });

    it('should handle login failure', async () => {
      authServiceMock.login.mockReturnValue(
        throwError(() => new Error('Invalid credentials'))
      );

      await expect(
        service.loginToServer('testuser', 'wrong-password')
      ).rejects.toThrow('Invalid credentials');
      expect(loggerMock.error).toHaveBeenCalledWith(
        'MigrationService',
        'Failed to login user testuser',
        'Invalid credentials'
      );
    });

    it('should not set user when response has no user', async () => {
      authServiceMock.login.mockReturnValue(
        of({
          token: 'token-only',
        })
      );

      await service.loginToServer('testuser', 'password');

      expect(authTokenServiceMock.setToken).toHaveBeenCalledWith('token-only');
      expect(userServiceMock.setCurrentUser).not.toHaveBeenCalled();
    });
  });

  describe('cleanupLocalData', () => {
    it('should delete all offline projects', () => {
      setMockProjects(mockProjects);

      service.cleanupLocalData('local');

      expect(localProjectService.deleteProjectInConfig).toHaveBeenCalledTimes(
        2
      );
      expect(localProjectService.deleteProjectInConfig).toHaveBeenCalledWith(
        'local',
        'testuser',
        'test-project-1'
      );
      expect(localProjectService.deleteProjectInConfig).toHaveBeenCalledWith(
        'local',
        'testuser',
        'test-project-2'
      );
    });

    it('should clear offline localStorage items', () => {
      localStorage.setItem('inkweld-local-user', 'test-user');

      service.cleanupLocalData('local');

      expect(localStorage.getItem('inkweld-local-user')).toBeNull();
    });

    it('should handle empty projects list', () => {
      setMockProjects([]);

      service.cleanupLocalData('local');

      expect(localProjectService.deleteProjectInConfig).not.toHaveBeenCalled();
      expect(loggerMock.info).toHaveBeenCalledWith(
        'MigrationService',
        'Local data cleanup completed'
      );
    });

    it('should only delete selected projects when projectSlugs is provided', () => {
      setMockProjects(mockProjects);

      service.cleanupLocalData('local', ['test-project-1']);

      expect(localProjectService.deleteProjectInConfig).toHaveBeenCalledTimes(
        1
      );
      expect(localProjectService.deleteProjectInConfig).toHaveBeenCalledWith(
        'local',
        'testuser',
        'test-project-1'
      );
    });

    it('should not clear the local user when cleaning up specific projects', () => {
      localStorage.setItem('inkweld-local-user', 'test-user');
      setMockProjects(mockProjects);

      service.cleanupLocalData('local', ['test-project-1']);

      // The local user should still exist after selective cleanup
      expect(localStorage.getItem('inkweld-local-user')).toBe('test-user');
    });
  });

  describe('copyDocumentFiles (private method)', () => {
    // Access private method for testing
    const getCopyDocumentFiles = () =>
      (
        service as unknown as {
          copyDocumentFiles: (
            sourceConfigId: string,
            sourceUsername: string,
            sourceSlug: string,
            targetConfigId: string,
            targetUsername: string,
            targetSlug: string,
            elements: { id: string; type: string }[]
          ) => Promise<void>;
        }
      ).copyDocumentFiles.bind(service);

    const spyOnCopySingleDocument = () =>
      vi
        .spyOn(
          service as unknown as {
            copySingleDocument: (a: string, b: string) => Promise<void>;
          },
          'copySingleDocument'
        )
        .mockResolvedValue(undefined);

    it('copies prose and worldbuilding documents between profile prefixes even when the name is unchanged', async () => {
      const copySingle = spyOnCopySingleDocument();
      const copyDocumentFiles = getCopyDocumentFiles();

      await copyDocumentFiles(
        'local',
        'testuser',
        'my-slug',
        'cfg1',
        'testuser',
        'my-slug',
        [
          { id: 'doc1', type: 'ITEM' },
          { id: 'wb1', type: 'WORLDBUILDING' },
        ]
      );

      expect(copySingle.mock.calls).toEqual([
        ['local:testuser:my-slug:doc1', 'srv:cfg1:testuser:my-slug:doc1'],
        [
          'local:worldbuilding:testuser:my-slug:wb1',
          'srv:cfg1:worldbuilding:testuser:my-slug:wb1',
        ],
      ]);
      expect(loggerMock.info).toHaveBeenCalledWith(
        'MigrationService',
        'Copying 1 document files and 1 worldbuilding elements'
      );
    });

    it('copies prose and worldbuilding documents when renamed', async () => {
      const copySingle = spyOnCopySingleDocument();
      const copyDocumentFiles = getCopyDocumentFiles();

      await copyDocumentFiles(
        'local',
        'olduser',
        'old-slug',
        'cfg1',
        'newuser',
        'new-slug',
        [
          { id: 'doc1', type: 'ITEM' },
          { id: 'wb1', type: 'WORLDBUILDING' },
        ]
      );

      expect(copySingle.mock.calls).toEqual([
        ['local:olduser:old-slug:doc1', 'srv:cfg1:newuser:new-slug:doc1'],
        [
          'local:worldbuilding:olduser:old-slug:wb1',
          'srv:cfg1:worldbuilding:newuser:new-slug:wb1',
        ],
      ]);
    });

    it('should handle FOLDER elements (skip them)', async () => {
      const copySingle = spyOnCopySingleDocument();
      const copyDocumentFiles = getCopyDocumentFiles();
      const elements = [
        { id: 'folder1', type: 'FOLDER' },
        { id: 'folder2', type: 'FOLDER' },
      ];

      await copyDocumentFiles(
        'local',
        'olduser',
        'old-slug',
        'cfg1',
        'newuser',
        'new-slug',
        elements
      );

      // Should report 0 documents and 0 worldbuilding (folders are skipped)
      expect(loggerMock.info).toHaveBeenCalledWith(
        'MigrationService',
        'Copying 0 document files and 0 worldbuilding elements'
      );
      expect(copySingle).not.toHaveBeenCalled();
    });
  });

  describe('copySingleDocument (private method)', () => {
    // Access private method for testing
    const getCopySingleDocument = () =>
      (
        service as unknown as {
          copySingleDocument: (
            sourceKey: string,
            targetKey: string
          ) => Promise<void>;
        }
      ).copySingleDocument.bind(service);

    const SOURCE = 'local:u:s:e1';
    const TARGET = 'srv:cfg:u:s:e1';

    const open = (name: string) =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onupgradeneeded = () =>
          request.result.createObjectStore('updates', { autoIncrement: true });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error!);
      });

    /** The updates in a document's database, after storing one if given */
    async function updatesIn(name: string, added?: string): Promise<unknown[]> {
      const db = await open(name);
      const store = db
        .transaction('updates', 'readwrite')
        .objectStore('updates');
      if (added) store.add(added);
      const request = store.getAll();
      return new Promise(resolve => {
        request.onsuccess = () => {
          db.close();
          resolve(request.result);
        };
      });
    }

    const databaseNames = async () =>
      (await indexedDB.databases()).map(({ name }) => name);

    afterEach(() => {
      vi.restoreAllMocks();
      indexedDB.deleteDatabase(SOURCE);
      indexedDB.deleteDatabase(TARGET);
    });

    it('copies what is stored', async () => {
      await updatesIn(SOURCE, 'words');

      await getCopySingleDocument()(SOURCE, TARGET);

      expect(await updatesIn(TARGET)).toEqual(['words']);
    });

    it('fails when the browser takes the copy back because its storage is full', async () => {
      await updatesIn(SOURCE, 'words');
      // The browser accepts the write and gives up while it commits.
      const put = IDBObjectStore.prototype.put;
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<IDBObjectStore['put']>
      ) {
        const request = put.apply(this, args);
        request.onsuccess = () => this.transaction.abort();
        return request;
      });

      await expect(getCopySingleDocument()(SOURCE, TARGET)).rejects.toThrow(
        `Failed to copy document ${SOURCE}`
      );
    });

    it('rethrows a failed copy after logging it', async () => {
      const copySingleDocument = getCopySingleDocument();
      // Fail inside the copy via the spec's own logger mock: in CI specs share
      // one module graph, so spying on y-indexeddb may miss the service's copy
      loggerMock.debug.mockImplementationOnce(() => {
        throw new Error('boom');
      });

      await expect(
        copySingleDocument('local:u:s:e1', 'srv:cfg:u:s:e1')
      ).rejects.toThrow('Failed to copy document local:u:s:e1: boom');
      expect(loggerMock.warn).toHaveBeenCalledWith(
        'MigrationService',
        'Failed to copy document local:u:s:e1: boom'
      );
    });

    it('should skip empty documents', async () => {
      const copySingleDocument = getCopySingleDocument();

      await copySingleDocument('empty:source:doc', 'empty:target:doc');

      expect(loggerMock.debug.mock.calls).toEqual([
        ['MigrationService', 'Skipping empty document: empty:source:doc'],
      ]);
      // A database without stores would keep the chapter from being saved.
      expect(await databaseNames()).not.toContain('empty:source:doc');
      expect(await databaseNames()).not.toContain('empty:target:doc');
    });
  });
});
