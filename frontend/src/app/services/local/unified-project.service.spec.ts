import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Project } from '@inkweld/index';
import {
  beforeEach,
  describe,
  expect,
  it,
  type MockedObject,
  vi,
} from 'vitest';
import { mock, type MockProxy } from 'vitest-mock-extended';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { DocumentImportService } from '../project/document-import.service';
import { ProjectService } from '../project/project.service';
import {
  ProjectServiceError,
  slugTakenError,
} from '../project/project-service-error';
import { ProjectTemplateService } from '../project/project-template.service';
import { ProjectUploadService } from '../sync/project-upload.service';
import { UnifiedUserService } from '../user/unified-user.service';
import { LocalProjectService } from './local-project.service';
import { LocalProjectDataService } from './local-project-data.service';
import { LocalProjectElementsService } from './local-project-elements.service';
import { LocalStorageService } from './local-storage.service';
import { ProjectSyncService } from './project-sync.service';
import { UnifiedProjectService } from './unified-project.service';

describe('UnifiedProjectService', () => {
  let service: UnifiedProjectService;
  let setupService: MockedObject<SetupService>;
  let projectService: MockedObject<ProjectService>;
  let localProjectService: MockedObject<LocalProjectService>;
  let localProjectData: MockProxy<LocalProjectDataService>;

  const mockProject1: Project = {
    id: '1',
    title: 'Test Project 1',
    description: 'A test project',
    slug: 'test-project-1',
    username: 'testuser',
    createdDate: '2024-01-01T00:00:00Z',
    updatedDate: '2024-01-01T00:00:00Z',
  };

  const mockProject2: Project = {
    id: '2',
    title: 'Test Project 2',
    description: 'Another test project',
    slug: 'test-project-2',
    username: 'testuser',
    createdDate: '2024-01-01T00:00:00Z',
    updatedDate: '2024-01-01T00:00:00Z',
  };

  const mockOfflineProject: Project = {
    id: 'offline-1',
    title: 'Offline Project',
    description: 'An offline project',
    slug: 'offline-project',
    username: 'offlineuser',
    createdDate: '2024-01-01T00:00:00Z',
    updatedDate: '2024-01-01T00:00:00Z',
  };

  beforeEach(() => {
    const projectsSignal = signal([mockProject1, mockProject2]);
    const isLoadingSignal = signal(false);
    const initializedSignal = signal(true);
    const errorSignal = signal(null);

    const localProjectsSignal = signal([mockOfflineProject]);
    const offlineIsLoadingSignal = signal(true);
    const offlineInitializedSignal = signal(false);

    setupService = {
      getMode: vi.fn().mockReturnValue('server'),
    } as unknown as MockedObject<SetupService>;

    projectService = {
      projects: projectsSignal,
      isLoading: isLoadingSignal,
      initialized: initializedSignal,
      error: errorSignal,
      loadAllProjects: vi.fn().mockResolvedValue(true),
      getProjectByUsernameAndSlug: vi.fn().mockResolvedValue(mockProject1),
      createProject: vi.fn().mockResolvedValue(mockProject1),
      createLocalProject: vi.fn().mockResolvedValue(mockProject1),
      updateProject: vi.fn().mockResolvedValue(mockProject1),
      deleteProject: vi.fn().mockResolvedValue(undefined),
    } as unknown as MockedObject<ProjectService>;

    localProjectService = {
      projects: localProjectsSignal,
      isLoading: offlineIsLoadingSignal,
      initialized: offlineInitializedSignal,
      loadProjects: vi.fn(),
      reloadProjects: vi.fn(),
      getProject: vi.fn().mockResolvedValue(mockOfflineProject),
      createProject: vi.fn().mockResolvedValue(mockOfflineProject),
      updateProject: vi.fn().mockResolvedValue(mockOfflineProject),
      deleteProject: vi.fn().mockResolvedValue(undefined),
      getProjectsByUsername: vi.fn().mockReturnValue([mockOfflineProject]),
      importProjects: vi.fn(),
    } as unknown as MockedObject<LocalProjectService>;

    localProjectData = mock<LocalProjectDataService>();
    localProjectData.clearForNewProject.mockResolvedValue(undefined);
    localProjectData.isLeftBehind.mockResolvedValue(true);
    localProjectData.removeDeleted.mockResolvedValue(undefined);

    const mockUserService = {
      currentUser: vi.fn().mockReturnValue({ username: 'testuser' }),
    };

    const mockProjectSyncService = {
      markPendingCreation: vi.fn().mockResolvedValue(undefined),
      setCreationTried: vi.fn().mockResolvedValue(undefined),
      clearPendingCreation: vi.fn().mockResolvedValue(undefined),
    };

    const mockLoggerService = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    };

    const mockProjectUploadService = {
      send: vi.fn().mockResolvedValue({ reached: true, missing: [] }),
    };

    const mockTemplateService = {
      loadTemplate: vi.fn().mockResolvedValue({
        manifest: {},
        project: {},
        elements: [],
        documents: [],
        worldbuilding: [],
        schemas: [],
        relationships: [],
        customRelationshipTypes: [],
        tags: [],
        elementTags: [],
        publishPlans: [],
        timeSystems: [],
        snapshots: [],
        media: [],
      }),
    };

    const mockDocumentImportService = {
      writeDocumentContent: vi.fn().mockResolvedValue(undefined),
      writeWorldbuildingData: vi.fn().mockResolvedValue(undefined),
    };

    const mockLocalElements = {
      saveElements: vi.fn().mockResolvedValue(undefined),
      saveSchemas: vi.fn().mockResolvedValue(undefined),
      saveRelationships: vi.fn().mockResolvedValue(undefined),
      saveCustomRelationshipTypes: vi.fn().mockResolvedValue(undefined),
      savePublishPlans: vi.fn().mockResolvedValue(undefined),
      saveTimeSystems: vi.fn().mockResolvedValue(undefined),
      saveCustomTags: vi.fn().mockResolvedValue(undefined),
      saveElementTags: vi.fn().mockResolvedValue(undefined),
      saveMediaTags: vi.fn().mockResolvedValue(undefined),
    };

    const mockLocalStorage = {
      saveMedia: vi.fn().mockResolvedValue(undefined),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        UnifiedProjectService,
        { provide: SetupService, useValue: setupService },
        { provide: ProjectService, useValue: projectService },
        { provide: LocalProjectService, useValue: localProjectService },
        { provide: UnifiedUserService, useValue: mockUserService },
        { provide: ProjectSyncService, useValue: mockProjectSyncService },
        { provide: LoggerService, useValue: mockLoggerService },
        { provide: ProjectUploadService, useValue: mockProjectUploadService },
        { provide: ProjectTemplateService, useValue: mockTemplateService },
        { provide: DocumentImportService, useValue: mockDocumentImportService },
        {
          provide: LocalProjectElementsService,
          useValue: mockLocalElements,
        },
        { provide: LocalStorageService, useValue: mockLocalStorage },
        { provide: LocalProjectDataService, useValue: localProjectData },
      ],
    });

    service = TestBed.inject(UnifiedProjectService);
  });

  describe('server mode', () => {
    beforeEach(() => {
      setupService.getMode.mockReturnValue('server');
    });

    it('should return server projects', () => {
      const projects = service.projects();
      expect(projects).toEqual([mockProject1, mockProject2]);
    });

    it('should return server isLoading', () => {
      expect(service.isLoading()).toBe(false);
    });

    it('should return server initialized', () => {
      expect(service.initialized()).toBe(true);
    });

    it('should return server error', () => {
      expect(service.error()).toBeNull();
    });

    it('should compute hasProjects correctly', () => {
      expect(service.hasProjects()).toBe(true);
    });

    it.each([true, false])(
      'should load projects from server, and say whether they are its own (%s)',
      async isCurrent => {
        projectService.loadAllProjects.mockResolvedValue(isCurrent);

        await expect(service.loadProjects()).resolves.toBe(isCurrent);
        expect(projectService.loadAllProjects).toHaveBeenCalledOnce();

        // It asks the server each time
        await expect(service.reloadProjects()).resolves.toBe(isCurrent);
        expect(projectService.loadAllProjects).toHaveBeenCalledTimes(2);
      }
    );

    it('should get project from server', async () => {
      const project = await service.getProject('testuser', 'test-project-1');
      expect(project).toEqual(mockProject1);
      expect(projectService.getProjectByUsernameAndSlug).toHaveBeenCalledWith(
        'testuser',
        'test-project-1'
      );
    });

    it('should create project on server', async () => {
      const projectData: Partial<Project> = {
        title: 'New Project',
        slug: 'new-project',
      };
      const result = await service.createProject(projectData);
      expect(result).toEqual(mockProject1);
      expect(projectService.createProject).toHaveBeenCalled();
    });

    it('clears what a deleted project left at the address, before the template', async () => {
      const calls = [
        localProjectData.isLeftBehind,
        projectService.createProject,
        localProjectData.removeDeleted,
        vi.mocked(TestBed.inject(ProjectTemplateService)).loadTemplate,
      ];

      await service.createProject(
        { title: 'New Project', slug: 'new-project' },
        'novel-empty'
      );

      expect(localProjectData.removeDeleted).toHaveBeenCalledExactlyOnceWith(
        'testuser',
        'new-project'
      );
      // Asked before, because creating a project replaces the record that tells
      const order = calls.map(call => call.mock.invocationCallOrder[0]);
      expect(order).toEqual([...order].sort((a, b) => a - b));
    });

    it('clears nothing that may be the only copy of a project', async () => {
      localProjectData.isLeftBehind.mockResolvedValue(false);

      await service.createProject({ title: 'New', slug: 'new-project' });

      expect(localProjectData.removeDeleted).not.toHaveBeenCalled();
    });

    it('clears nothing when the address turns out to be taken', async () => {
      projectService.createProject.mockRejectedValue(slugTakenError());

      await expect(
        service.createProject({ title: 'New', slug: 'new-project' })
      ).rejects.toMatchObject({ code: 'SLUG_TAKEN' });

      expect(localProjectData.removeDeleted).not.toHaveBeenCalled();
    });

    it('should create project with default values', async () => {
      const projectData: Partial<Project> = {};
      await service.createProject(projectData);
      expect(projectService.createProject).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Untitled Project',
          slug: 'untitled-project',
          username: 'testuser', // From mock user service
        })
      );
    });

    it('should update project on server', async () => {
      const updates: Partial<Project> = { title: 'Updated Title' };
      const result = await service.updateProject(
        'testuser',
        'test-project-1',
        updates
      );
      expect(result).toEqual(mockProject1);
      expect(projectService.getProjectByUsernameAndSlug).not.toHaveBeenCalled();
      expect(projectService.updateProject).toHaveBeenCalledWith(
        'testuser',
        'test-project-1',
        updates,
        undefined
      );
    });

    it('should delete project from server', async () => {
      await service.deleteProject('testuser', 'test-project-1');
      expect(projectService.deleteProject).toHaveBeenCalledWith(
        'testuser',
        'test-project-1'
      );
    });

    it('should filter projects by username', () => {
      const projects = service.getProjectsByUsername('testuser');
      expect(projects).toEqual([mockProject1, mockProject2]);
    });

    it('should throw error when importing in server mode', () => {
      expect(() => service.importProjects([mockProject1])).toThrow(
        'Import not yet supported in server mode'
      );
    });
  });

  describe('offline mode', () => {
    beforeEach(() => {
      setupService.getMode.mockReturnValue('local');
    });

    it('should return offline projects', () => {
      const projects = service.projects();
      expect(projects).toEqual([mockOfflineProject]);
    });

    it('should return offline isLoading', () => {
      expect(service.isLoading()).toBe(true);
    });

    it('should return offline initialized', () => {
      expect(service.initialized()).toBe(false);
    });

    it('should return undefined error in offline mode', () => {
      expect(service.error()).toBeUndefined();
    });

    it('should load projects from offline service', async () => {
      await expect(service.loadProjects()).resolves.toBe(true);
      expect(localProjectService.loadProjects).toHaveBeenCalled();
    });

    it('should force a re-read of storage on reload', async () => {
      await expect(service.reloadProjects()).resolves.toBe(true);
      // Not loadProjects(): that no-ops once initialized, so a refresh wired
      // to it would never pick up projects added in another tab.
      expect(localProjectService.reloadProjects).toHaveBeenCalled();
      expect(localProjectService.loadProjects).not.toHaveBeenCalled();
    });

    it('should get project from offline service', async () => {
      const project = await service.getProject(
        'offlineuser',
        'offline-project'
      );
      expect(project).toEqual(mockOfflineProject);
      expect(localProjectService.getProject).toHaveBeenCalledWith(
        'offlineuser',
        'offline-project'
      );
    });

    it('should create project in offline mode', async () => {
      const projectData: Partial<Project> = {
        title: 'New Offline Project',
        slug: 'new-offline-project',
      };
      const result = await service.createProject(projectData);
      expect(result).toEqual(mockOfflineProject);
      expect(localProjectService.createProject).toHaveBeenCalledWith(
        projectData
      );
    });

    it('clears what a deleted project left at the address, before the template', async () => {
      await service.createProject({ title: 'Offline Project' }, 'novel-empty');

      expect(
        localProjectData.clearForNewProject
      ).toHaveBeenCalledExactlyOnceWith('offlineuser', 'offline-project');
      expect(localProjectData.clearForNewProject).toHaveBeenCalledBefore(
        vi.mocked(TestBed.inject(ProjectTemplateService)).loadTemplate
      );
    });

    it('should update project in offline mode', async () => {
      const updates: Partial<Project> = { title: 'Updated Offline Title' };
      const result = await service.updateProject(
        'offlineuser',
        'offline-project',
        updates
      );
      expect(result).toEqual(mockOfflineProject);
      expect(localProjectService.updateProject).toHaveBeenCalledWith(
        'offlineuser',
        'offline-project',
        updates
      );
    });

    it('rejects when the offline update throws', async () => {
      vi.mocked(localProjectService.updateProject).mockImplementation(() => {
        throw new Error('Project not found');
      });

      await expect(
        service.updateProject('offlineuser', 'missing', { title: 'x' })
      ).rejects.toThrow('Project not found');
    });

    it('should delete project from offline service', async () => {
      await service.deleteProject('offlineuser', 'offline-project');
      expect(localProjectService.deleteProject).toHaveBeenCalledWith(
        'offlineuser',
        'offline-project'
      );
    });

    it('should get projects by username from offline service', () => {
      const projects = service.getProjectsByUsername('offlineuser');
      expect(projects).toEqual([mockOfflineProject]);
      expect(localProjectService.getProjectsByUsername).toHaveBeenCalledWith(
        'offlineuser'
      );
    });

    it('should import projects in offline mode', () => {
      service.importProjects([mockProject1]);
      expect(localProjectService.importProjects).toHaveBeenCalledWith([
        mockProject1,
      ]);
    });
  });

  describe('no mode configured', () => {
    beforeEach(() => {
      setupService.getMode.mockReturnValue(null);
    });

    it('should return null when getting project', async () => {
      const project = await service.getProject('user', 'slug');
      expect(project).toBeNull();
    });

    it('should throw error when creating project', async () => {
      await expect(service.createProject({})).rejects.toThrow(
        'No mode configured'
      );
    });

    it('should throw error when updating project', async () => {
      await expect(service.updateProject('user', 'slug', {})).rejects.toThrow(
        'No mode configured'
      );
    });

    it('should return empty array when getting projects by username', () => {
      const projects = service.getProjectsByUsername('user');
      expect(projects).toEqual([]);
    });
  });

  describe('while the server is away', () => {
    const projectData = { title: 'Test Project 1', slug: 'test-project-1' };

    beforeEach(() => {
      projectService.createProject.mockRejectedValue(
        new ProjectServiceError('SERVER_ERROR', 'Unavailable', true)
      );
    });

    it('keeps a new project here and creates it on the server later', async () => {
      const created = await service.createProject(projectData, 'novel-empty');

      expect(created).toEqual(mockProject1);
      expect(
        vi.mocked(TestBed.inject(ProjectSyncService)).markPendingCreation
      ).toHaveBeenCalledWith(
        'testuser/test-project-1',
        { ...projectData, description: '' },
        'novel-empty'
      );
    });

    it('clears what a deleted project left at the address', async () => {
      await service.createProject(projectData, 'novel-empty');

      expect(localProjectData.removeDeleted).toHaveBeenCalledExactlyOnceWith(
        'testuser',
        'test-project-1'
      );
      // It also forgets what waits to be sent.
      expect(localProjectData.removeDeleted).toHaveBeenCalledBefore(
        vi.mocked(TestBed.inject(ProjectSyncService)).markPendingCreation
      );
    });

    it('clears nothing that may be the only copy of a project', async () => {
      localProjectData.isLeftBehind.mockResolvedValue(false);

      await service.createProject(projectData, 'novel-empty');

      expect(localProjectData.removeDeleted).not.toHaveBeenCalled();
    });

    it('leaves the project alone that already has the address', async () => {
      projectService.createLocalProject.mockRejectedValue(slugTakenError());

      await expect(
        service.createProject(projectData, 'novel-empty')
      ).rejects.toMatchObject({ code: 'SLUG_TAKEN' });

      expect(
        vi.mocked(TestBed.inject(ProjectSyncService)).markPendingCreation
      ).not.toHaveBeenCalled();
      expect(localProjectData.removeDeleted).not.toHaveBeenCalled();
      // The template would replace the tree of the other project.
      expect(
        vi.mocked(TestBed.inject(ProjectTemplateService)).loadTemplate
      ).not.toHaveBeenCalled();
    });
  });

  describe('template sync in server mode', () => {
    it('sends the project completely once the template is applied', async () => {
      setupService.getMode.mockReturnValue('server');

      const mockTemplateService = TestBed.inject(
        ProjectTemplateService
      ) as unknown as MockedObject<ProjectTemplateService>;
      (
        mockTemplateService.loadTemplate as ReturnType<typeof vi.fn>
      ).mockResolvedValue({
        manifest: {},
        project: {},
        elements: [],
        documents: [{ elementId: 'el-1', content: '<doc/>' }],
        worldbuilding: [{ elementId: 'wb-1', data: {} }],
        schemas: [],
        relationships: [],
        customRelationshipTypes: [],
        tags: [],
        elementTags: [],
        publishPlans: [],
        timeSystems: [],
        snapshots: [],
        media: [],
      });
      const documentImport = vi.mocked(TestBed.inject(DocumentImportService));
      const upload = vi.mocked(TestBed.inject(ProjectUploadService));

      const { username, slug } = await service.createProject(
        { title: 'New Project', slug: 'new-project' },
        'worldbuilding-demo'
      );

      expect(upload.send).toHaveBeenCalledWith(`${username}/${slug}`);
      expect(
        documentImport.writeWorldbuildingData.mock.invocationCallOrder[0]
      ).toBeLessThan(upload.send.mock.invocationCallOrder[0]);
    });
  });

  describe('applyTemplate with media', () => {
    it('should save media blobs to local storage', async () => {
      setupService.getMode.mockReturnValue('local');

      const mockBlob = new Blob(['image-data'], { type: 'image/png' });
      const mockTemplateService = TestBed.inject(
        ProjectTemplateService
      ) as unknown as MockedObject<ProjectTemplateService>;
      (
        mockTemplateService.loadTemplate as ReturnType<typeof vi.fn>
      ).mockResolvedValue({
        manifest: {},
        project: {},
        elements: [],
        documents: [],
        worldbuilding: [],
        schemas: [],
        relationships: [],
        customRelationshipTypes: [],
        tags: [],
        elementTags: [],
        publishPlans: [],
        timeSystems: [],
        snapshots: [],
        media: [
          {
            mediaId: 'img-hero',
            filename: 'hero.png',
            archivePath: 'media/hero.png',
            mimeType: 'image/png',
            blob: mockBlob,
          },
          {
            mediaId: 'img-villain',
            filename: 'villain.jpg',
            archivePath: 'media/villain.jpg',
            mimeType: 'image/jpeg',
            // No blob - should be skipped
          },
        ],
      });

      const mockLocalStorage = TestBed.inject(
        LocalStorageService
      ) as unknown as MockedObject<LocalStorageService>;

      await service.createProject(
        { title: 'New Project', slug: 'new-project' },
        'worldbuilding-demo'
      );

      // Only the entry with a blob should be saved
      expect(mockLocalStorage.saveMedia).toHaveBeenCalledTimes(1);
      expect(mockLocalStorage.saveMedia).toHaveBeenCalledWith(
        'offlineuser/offline-project',
        'img-hero',
        mockBlob,
        'hero.png'
      );
    });

    describe('template cover', () => {
      const coverBlob = new Blob(['cover-data'], { type: 'image/jpeg' });
      const templateWithCover = {
        manifest: {},
        project: { hasCover: true },
        elements: [],
        documents: [],
        worldbuilding: [],
        schemas: [],
        relationships: [],
        customRelationshipTypes: [],
        tags: [],
        elementTags: [],
        publishPlans: [],
        timeSystems: [],
        snapshots: [],
        media: [
          {
            mediaId: 'cover-the-drowned-lantern',
            filename: 'cover.jpg',
            archivePath: 'media/cover.jpg',
            mimeType: 'image/jpeg',
            blob: coverBlob,
          },
          {
            mediaId: 'img-hero',
            filename: 'hero.jpg',
            archivePath: 'media/hero.jpg',
            mimeType: 'image/jpeg',
            blob: new Blob(['hero'], { type: 'image/jpeg' }),
          },
        ],
      };

      beforeEach(() => {
        setupService.getMode.mockReturnValue('local');
        (
          TestBed.inject(
            ProjectTemplateService
          ) as unknown as MockedObject<ProjectTemplateService>
        ).loadTemplate.mockResolvedValue(templateWithCover as never);
        (
          projectService as unknown as { uploadProjectCover: unknown }
        ).uploadProjectCover = vi.fn().mockResolvedValue('cover-123.jpg');
        (
          TestBed.inject(LocalProjectElementsService) as unknown as Record<
            string,
            unknown
          >
        )['saveProjectMeta'] = vi.fn().mockResolvedValue(undefined);
      });

      it('sets the project cover through the cover upload and records it', async () => {
        const elements = TestBed.inject(
          LocalProjectElementsService
        ) as unknown as { saveProjectMeta: ReturnType<typeof vi.fn> };
        const storage = TestBed.inject(
          LocalStorageService
        ) as unknown as MockedObject<LocalStorageService>;

        await service.createProject(
          { title: 'New Project', slug: 'new-project' },
          'ttrpg-demo'
        );

        expect(
          (projectService as unknown as { uploadProjectCover: unknown })
            .uploadProjectCover
        ).toHaveBeenCalledWith('offlineuser', 'offline-project', coverBlob);
        expect(elements.saveProjectMeta).toHaveBeenCalledWith(
          'offlineuser',
          'offline-project',
          { coverMediaId: 'cover-123' }
        );
        // The cover is stored under the name the upload gives it, not twice
        expect(storage.saveMedia).toHaveBeenCalledTimes(1);
        expect(storage.saveMedia).toHaveBeenCalledWith(
          'offlineuser/offline-project',
          'img-hero',
          expect.any(Blob),
          'hero.jpg'
        );
      });

      it('still creates the project when the cover cannot be set', async () => {
        (
          projectService as unknown as {
            uploadProjectCover: ReturnType<typeof vi.fn>;
          }
        ).uploadProjectCover.mockRejectedValue(new Error('upload failed'));

        const project = await service.createProject(
          { title: 'New Project', slug: 'new-project' },
          'ttrpg-demo'
        );

        expect(project).toBeTruthy();
      });
    });

    it('should not call saveMedia when template has no media', async () => {
      setupService.getMode.mockReturnValue('local');

      const mockLocalStorage = TestBed.inject(
        LocalStorageService
      ) as unknown as MockedObject<LocalStorageService>;

      await service.createProject(
        { title: 'New Project', slug: 'new-project' },
        'worldbuilding-empty'
      );

      expect(mockLocalStorage.saveMedia).not.toHaveBeenCalled();
    });
  });

  describe('empty template', () => {
    it('should apply the empty template so the project starts with its README', async () => {
      setupService.getMode.mockReturnValue('local');

      const mockTemplateService = TestBed.inject(
        ProjectTemplateService
      ) as unknown as MockedObject<ProjectTemplateService>;
      const readme = {
        id: 'readme-001',
        name: 'README',
        type: 'ITEM',
        order: 0,
        level: 0,
        parentId: null,
        expandable: false,
        version: 0,
        metadata: {},
      };
      const mediaTags = [
        { id: 'mt-1', mediaId: 'img-readme', elementId: 'readme-001' },
      ];
      (
        mockTemplateService.loadTemplate as ReturnType<typeof vi.fn>
      ).mockResolvedValue({
        manifest: {},
        project: {},
        elements: [readme],
        documents: [],
        worldbuilding: [],
        schemas: [],
        relationships: [],
        customRelationshipTypes: [],
        tags: [],
        elementTags: [],
        publishPlans: [],
        timeSystems: [],
        snapshots: [],
        media: [],
        mediaTags,
      });

      const mockLocalElements = TestBed.inject(
        LocalProjectElementsService
      ) as unknown as MockedObject<LocalProjectElementsService>;

      await service.createProject(
        { title: 'New Project', slug: 'new-project' },
        'empty'
      );

      expect(mockTemplateService.loadTemplate).toHaveBeenCalledWith('empty');
      expect(mockLocalElements.saveElements).toHaveBeenCalledWith(
        'offlineuser',
        'offline-project',
        [expect.objectContaining({ id: 'readme-001', name: 'README' })]
      );
      expect(mockLocalElements.saveMediaTags).toHaveBeenCalledWith(
        'offlineuser',
        'offline-project',
        mediaTags
      );
    });
  });

  describe('applyTemplate with time systems', () => {
    it('should save time systems from the template archive', async () => {
      setupService.getMode.mockReturnValue('local');

      const mockTemplateService = TestBed.inject(
        ProjectTemplateService
      ) as unknown as MockedObject<ProjectTemplateService>;
      const timeSystems = [
        {
          id: 'moonveil-reckoning',
          name: 'Moonveil Reckoning',
          unitLabels: ['Cycle', 'Moon', 'Night'],
          subdivisions: [13, 28],
          format: 'C{u0} M{u1} N{u2}',
          parseSeparator: '-',
        },
      ];
      (
        mockTemplateService.loadTemplate as ReturnType<typeof vi.fn>
      ).mockResolvedValue({
        manifest: {},
        project: {},
        elements: [],
        documents: [],
        worldbuilding: [],
        schemas: [],
        relationships: [],
        customRelationshipTypes: [],
        tags: [],
        elementTags: [],
        publishPlans: [],
        timeSystems,
        snapshots: [],
        media: [],
      });

      const mockLocalElements = TestBed.inject(
        LocalProjectElementsService
      ) as unknown as MockedObject<LocalProjectElementsService>;

      await service.createProject(
        { title: 'New Project', slug: 'new-project' },
        'worldbuilding-demo'
      );

      expect(mockLocalElements.saveTimeSystems).toHaveBeenCalledTimes(1);
      expect(mockLocalElements.saveTimeSystems).toHaveBeenCalledWith(
        'offlineuser',
        'offline-project',
        timeSystems
      );
    });

    it('should not call saveTimeSystems when template has no time systems', async () => {
      setupService.getMode.mockReturnValue('local');

      const mockLocalElements = TestBed.inject(
        LocalProjectElementsService
      ) as unknown as MockedObject<LocalProjectElementsService>;

      await service.createProject(
        { title: 'New Project', slug: 'new-project' },
        'worldbuilding-empty'
      );

      expect(mockLocalElements.saveTimeSystems).not.toHaveBeenCalled();
    });
  });
});
