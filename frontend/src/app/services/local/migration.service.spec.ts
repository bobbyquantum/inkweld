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
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { skipTimerWaits } from '../../../testing/skip-timer-waits';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { AuthTokenService } from '../auth/auth-token.service';
import { CloudSyncStateService } from '../cloud-sync/cloud-sync-state.service';
import { LoggerService } from '../core/logger.service';
import { StorageContextService } from '../core/storage-context.service';
import { UserService } from '../user/user.service';
import { LocalProjectService } from './local-project.service';
import { LocalProjectElementsService } from './local-project-elements.service';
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
    getServerUrl: ReturnType<typeof vi.fn>;
    getActiveConfig: ReturnType<typeof vi.fn>;
    updateConfigUserProfile: ReturnType<typeof vi.fn>;
    getPrefixForConfig: ReturnType<typeof vi.fn>;
    getConfigById: ReturnType<typeof vi.fn>;
    storagePrefix: ReturnType<typeof signal>;
  };
  let localProjectService: {
    projects: ReturnType<typeof signal<Project[]>>;
    getNonMigratedProjects: ReturnType<typeof vi.fn>;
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
  };
  let projectActivationMock: {
    isActivatedInConfig: ReturnType<typeof vi.fn>;
    activateInConfig: ReturnType<typeof vi.fn>;
  };
  let cloudSyncStateMock: {
    hasRecordInConfig: ReturnType<typeof vi.fn>;
  };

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
    };
    projectActivationMock = {
      isActivatedInConfig: vi.fn().mockResolvedValue(false),
      activateInConfig: vi.fn().mockResolvedValue(undefined),
    };
    cloudSyncStateMock = {
      hasRecordInConfig: vi.fn().mockResolvedValue(true),
    };

    storageContextServiceMock = {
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
      storagePrefix: signal('local'),
    };

    localProjectService = {
      projects: signal<Project[]>([]),
      getNonMigratedProjects: vi.fn().mockReturnValue([]),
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
      ],
    });

    service = TestBed.inject(MigrationService);

    // Copies wait for debounced writes; don't wait for real.
    skipTimerWaits();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  // Helper to set mock projects (updates signal, getNonMigratedProjects, and getProjectsInConfig mocks)
  const setMockProjects = (projects: Project[]) => {
    localProjectService.projects.set(projects);
    localProjectService.getNonMigratedProjects.mockReturnValue(projects);
    localProjectService.getProjectsInConfig.mockReturnValue(projects);
  };

  describe('initial state', () => {
    it('should have initial migration state', () => {
      const state = service.migrationState();
      expect(state.status).toBe(MigrationStatus.NotStarted);
      expect(state.totalProjects).toBe(0);
      expect(state.completedProjects).toBe(0);
      expect(state.failedProjects).toBe(0);
      expect(state.projectStatuses).toEqual([]);
    });

    it('should return false when no offline projects exist', () => {
      expect(service.hasLocalProjects('local')).toBe(false);
      expect(service.getLocalProjectsCount('local')).toBe(0);
    });

    it('should detect offline projects when they exist', () => {
      setMockProjects(mockProjects);
      expect(service.hasLocalProjects('local')).toBe(true);
      expect(service.getLocalProjectsCount('local')).toBe(2);
    });

    it('should return empty array from getLocalProjects when no projects exist', () => {
      expect(service.getLocalProjects('local')).toEqual([]);
    });

    it('should return local projects from getLocalProjects', () => {
      setMockProjects(mockProjects);
      expect(service.getLocalProjects('local')).toEqual(mockProjects);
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
      expect(localProjectService.markProjectAsMigrated).toHaveBeenCalledWith(
        'local-abc',
        'test-project-1',
        'test-project-1',
        'http://localhost:8333',
        'mover'
      );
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

    it('marks the project migrated only after it is registered for sync', async () => {
      setMockProjects([mockProjects[0]]);

      await service.migrateToServerMode('local', 'config-123', 'testuser');

      const registered =
        projectSyncServiceMock.markPendingCreation.mock.invocationCallOrder[0];
      const marked =
        localProjectService.markProjectAsMigrated.mock.invocationCallOrder[0];
      expect(registered).toBeLessThan(marked);
    });

    it("queues the project's cover for upload before marking it migrated", async () => {
      setMockProjects([{ ...mockProjects[0], coverImage: 'cover-123.jpg' }]);

      await service.migrateToServerMode('local', 'config-123', 'testuser');

      expect(projectSyncServiceMock.markPendingUpload).toHaveBeenCalledWith(
        'testuser/test-project-1',
        'cover-123'
      );
      expect(
        projectSyncServiceMock.markPendingUpload.mock.invocationCallOrder[0]
      ).toBeLessThan(
        localProjectService.markProjectAsMigrated.mock.invocationCallOrder[0]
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
      expect(localProjectService.markProjectAsMigrated).toHaveBeenCalled();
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
      expect(localProjectService.markProjectAsMigrated).toHaveBeenCalledWith(
        'cloud-dropbox-1',
        'test-project-1',
        'test-project-1',
        'http://localhost:8333',
        'testuser'
      );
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

    it('should mark projects as migrated after successful migration', async () => {
      setMockProjects([mockProjects[0]]);

      await service.migrateToServerMode('local', 'config-123', 'testuser');

      // markProjectAsMigrated(sourceConfigId, slug, targetSlug, serverUrl, targetUsername)
      expect(localProjectService.markProjectAsMigrated).toHaveBeenCalledWith(
        'local',
        'test-project-1',
        'test-project-1',
        'http://localhost:8333',
        'testuser'
      );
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

      expect(localProjectService.markProjectAsMigrated).toHaveBeenCalledTimes(
        1
      );
      // markProjectAsMigrated(sourceConfigId, slug, targetSlug, serverUrl, targetUsername)
      expect(localProjectService.markProjectAsMigrated).toHaveBeenCalledWith(
        'local',
        'test-project-1',
        'test-project-1',
        'http://localhost:8333',
        'testuser'
      );

      const state = service.migrationState();
      expect(state.totalProjects).toBe(1);
      expect(state.completedProjects).toBe(1);
    });

    it('should do nothing when projectSlugs is empty array', async () => {
      setMockProjects(mockProjects);

      await service.migrateToServerMode('local', 'config-123', 'testuser', []);

      expect(localProjectService.markProjectAsMigrated).not.toHaveBeenCalled();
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

      expect(localProjectService.markProjectAsMigrated).not.toHaveBeenCalled();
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

      // markProjectAsMigrated(sourceConfigId, slug, targetSlug, serverUrl, targetUsername)
      // The renamed slug should be used for targetSlug
      expect(localProjectService.markProjectAsMigrated).toHaveBeenCalledWith(
        'local',
        'test-project-1',
        'renamed-project-1',
        'http://localhost:8333',
        'testuser'
      );
    });

    it('should mark project for sync with renamed slug', async () => {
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

  describe('migrateToServer', () => {
    it('should call migrateToServerMode with current config', async () => {
      setMockProjects([mockProjects[0]]);

      await service.migrateToServer('local');

      // markProjectAsMigrated(sourceConfigId, slug, targetSlug, serverUrl, targetUsername)
      expect(localProjectService.markProjectAsMigrated).toHaveBeenCalledWith(
        'local',
        'test-project-1',
        'test-project-1',
        'http://localhost:8333',
        'testuser'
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

    it('should log cleanup operation', () => {
      service.cleanupLocalData('local');

      expect(loggerMock.warn).toHaveBeenCalledWith(
        'MigrationService',
        'Cleaning up all local data (projects, elements, user)'
      );
      expect(loggerMock.info).toHaveBeenCalledWith(
        'MigrationService',
        'Local data cleanup completed'
      );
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

    it('should log selective cleanup when projectSlugs is provided', () => {
      setMockProjects(mockProjects);

      service.cleanupLocalData('local', ['test-project-1', 'test-project-2']);

      expect(loggerMock.warn).toHaveBeenCalledWith(
        'MigrationService',
        'Cleaning up 2 migrated project(s)'
      );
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

    it('should log the count of documents to copy', async () => {
      const copyDocumentFiles = getCopyDocumentFiles();
      const elements = [
        { id: 'doc1', type: 'ITEM' },
        { id: 'doc2', type: 'ITEM' },
        { id: 'wb1', type: 'WORLDBUILDING' },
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

      expect(loggerMock.info).toHaveBeenCalledWith(
        'MigrationService',
        'Copying 2 document files and 1 worldbuilding elements'
      );
    });

    it('should handle elements with no content gracefully', async () => {
      const copyDocumentFiles = getCopyDocumentFiles();
      const elements = [{ id: 'doc1', type: 'ITEM' }];

      // Should not throw
      await copyDocumentFiles(
        'local',
        'olduser',
        'old-slug',
        'cfg1',
        'newuser',
        'new-slug',
        elements
      );

      expect(loggerMock.debug).toHaveBeenCalledWith(
        'MigrationService',
        'Document files copied successfully'
      );
    });

    it('should handle FOLDER elements (skip them)', async () => {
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

      // Empty docs are skipped - this verifies the method completes without error
      await expect(
        copySingleDocument('empty:source:doc', 'empty:target:doc')
      ).resolves.toBeUndefined();
    });
  });
});
