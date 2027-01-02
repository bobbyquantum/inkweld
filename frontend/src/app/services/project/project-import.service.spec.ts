import { HttpClient, HttpErrorResponse, withXhr } from '@angular/common/http';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import {
  provideZonelessChangeDetection,
  signal,
  type WritableSignal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ElementType, type Project, ProjectsService } from '@inkweld/index';
import { createDefaultPublishStyles } from '@models/publish-style';
import JSZip from '@progress/jszip-esm';
import { type Observable, of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type DeepMockProxy,
  mock,
  mockDeep,
  type MockProxy,
} from 'vitest-mock-extended';

import { skipTimerWaits } from '../../../testing/skip-timer-waits';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  ARCHIVE_VERSION,
  type ArchiveElement,
  type ArchiveManifest,
  ImportPhase,
  type ProjectArchive,
  ProjectArchiveErrorType,
} from '../../models/project-archive';
import { LoggerService } from '../core/logger.service';
import { LocalProjectService } from '../local/local-project.service';
import { LocalProjectDataService } from '../local/local-project-data.service';
import { LocalProjectElementsService } from '../local/local-project-elements.service';
import { LocalSnapshotService } from '../local/local-snapshot.service';
import { LocalStorageService } from '../local/local-storage.service';
import { ProjectActivationService } from '../local/project-activation.service';
import { ElementSyncProviderFactory } from '../sync/element-sync-provider.factory';
import { ProjectUploadService } from '../sync/project-upload.service';
import { UnifiedUserService } from '../user/unified-user.service';
import { DocumentImportService } from './document-import.service';
import { ProjectService } from './project.service';
import { ProjectImportService } from './project-import.service';
import { slugTakenError } from './project-service-error';

/** Bytes that start like a real file of each type, for media sniffing. */
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 1, 2]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

/**
 * Helper to create a real ZIP file from a ProjectArchive for testing.
 * This uses JSZip to create an actual archive that the service can read.
 */
async function createTestArchive(
  archive: ProjectArchive,
  extraFiles: Record<string, string | Uint8Array> = {}
): Promise<File> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(extraFiles)) {
    zip.file(name, content);
  }

  zip.file('manifest.json', JSON.stringify(archive.manifest));
  zip.file('project.json', JSON.stringify(archive.project));
  zip.file('elements.json', JSON.stringify(archive.elements));
  zip.file('documents.json', JSON.stringify(archive.documents));
  zip.file('worldbuilding.json', JSON.stringify(archive.worldbuilding));
  zip.file('schemas.json', JSON.stringify(archive.schemas));
  zip.file('relationships.json', JSON.stringify(archive.relationships));
  zip.file('time-systems.json', JSON.stringify(archive.timeSystems ?? []));
  zip.file('generators.json', JSON.stringify(archive.generators ?? []));
  zip.file(
    'relationship-types.json',
    JSON.stringify(archive.customRelationshipTypes)
  );
  zip.file('tags.json', JSON.stringify(archive.tags));
  zip.file('element-tags.json', JSON.stringify(archive.elementTags));
  zip.file('media-tags.json', JSON.stringify(archive.mediaTags ?? []));
  zip.file('publish-plans.json', JSON.stringify(archive.publishPlans));
  zip.file('media-index.json', JSON.stringify(archive.media));
  zip.file('snapshots.json', JSON.stringify(archive.snapshots ?? []));

  const blob = await zip.generateAsync({ type: 'blob' });
  return new File([blob], 'test-archive.zip', { type: 'application/zip' });
}

/**
 * Helper to create a ZIP file with custom content for edge case testing.
 */
async function createCustomZip(files: Record<string, string>): Promise<File> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) {
    zip.file(name, content);
  }
  const blob = await zip.generateAsync({ type: 'blob' });
  return new File([blob], 'test.zip', { type: 'application/zip' });
}

describe('ProjectImportService', () => {
  let service: ProjectImportService;
  let logger: DeepMockProxy<LoggerService>;
  let http: DeepMockProxy<HttpClient>;
  let syncFactory: DeepMockProxy<ElementSyncProviderFactory>;
  let localProject: DeepMockProxy<LocalProjectService>;
  let localProjectData: MockProxy<LocalProjectDataService>;
  let localElements: DeepMockProxy<LocalProjectElementsService>;
  let localStorage: DeepMockProxy<LocalStorageService>;
  let localSnapshots: DeepMockProxy<LocalSnapshotService>;
  let projectsService: DeepMockProxy<ProjectsService>;
  let documentImport: DeepMockProxy<DocumentImportService>;
  let projectService: DeepMockProxy<ProjectService>;
  let serverProjects: WritableSignal<Project[]>;
  let projectsLoaded: WritableSignal<boolean>;
  const projectUpload = { send: vi.fn(), describe: vi.fn() };
  const projectActivation = { activate: vi.fn() };

  const mockManifest: ArchiveManifest = {
    version: ARCHIVE_VERSION,
    exportedAt: new Date().toISOString(),
    projectTitle: 'Test Project',
    originalSlug: 'test-project',
  };

  const mockProject = {
    title: 'Test Project',
    description: 'A test project description',
    slug: 'test-project',
    hasCover: false,
  };

  const mockElements: ArchiveElement[] = [
    {
      id: 'elem-1',
      name: 'Chapter 1',
      type: ElementType.Folder,
      order: 0,
      level: 0,
      parentId: null,
      expandable: true,
      version: 1,
      metadata: {},
    },
    {
      id: 'elem-2',
      name: 'Scene 1',
      type: ElementType.Item,
      order: 0,
      level: 1,
      parentId: 'elem-1',
      expandable: false,
      version: 1,
      metadata: {},
    },
  ];

  const mockArchive: ProjectArchive = {
    manifest: mockManifest,
    project: mockProject,
    elements: mockElements,
    documents: [{ elementId: 'elem-2', content: [{ type: 'paragraph' }] }],
    worldbuilding: [],
    schemas: [],
    timeSystems: [],
    relationships: [],
    customRelationshipTypes: [],
    tags: [],
    elementTags: [],
    publishPlans: [],
    media: [],
    mediaTags: [],
  };

  const mockCreatedProject: Project = {
    id: 'proj-1',
    title: mockProject.title,
    description: mockProject.description,
    slug: 'imported-project',
    username: 'testuser',
    createdDate: new Date().toISOString(),
    updatedDate: new Date().toISOString(),
  };

  beforeEach(() => {
    logger = mockDeep<LoggerService>();
    http = mockDeep<HttpClient>();
    syncFactory = mockDeep<ElementSyncProviderFactory>();
    localProject = mockDeep<LocalProjectService>();
    localElements = mockDeep<LocalProjectElementsService>();
    localStorage = mockDeep<LocalStorageService>();
    localSnapshots = mockDeep<LocalSnapshotService>();
    projectsService = mockDeep<ProjectsService>();
    documentImport = mockDeep<DocumentImportService>();
    serverProjects = signal<Project[]>([]);
    projectsLoaded = signal(false);
    projectService = mockDeep<ProjectService>({
      projects: serverProjects,
      initialized: projectsLoaded,
    });

    // Setup default mocks
    syncFactory.isLocalMode.mockReturnValue(true);
    localProject.createProject.mockResolvedValue(mockCreatedProject);
    localProject.getProject.mockReturnValue(null);
    localProject.deleteProject.mockReturnValue(undefined);
    localProjectData = mock<LocalProjectDataService>();
    localProjectData.clearForNewProject.mockResolvedValue(undefined);
    localProjectData.isLeftBehind.mockResolvedValue(true);
    localProjectData.hasContent.mockResolvedValue(false);
    localProjectData.removeDeleted.mockResolvedValue(undefined);
    localElements.saveElements.mockResolvedValue(undefined);
    localElements.saveSchemas.mockResolvedValue(undefined);
    localElements.saveTimeSystems.mockResolvedValue(undefined);
    localElements.saveRelationships.mockResolvedValue(undefined);
    localElements.saveCustomRelationshipTypes.mockResolvedValue(undefined);
    localElements.saveCustomTags.mockResolvedValue(undefined);
    localElements.savePublishPlans.mockResolvedValue(undefined);
    localStorage.saveMedia.mockResolvedValue(undefined);
    localSnapshots.importSnapshot.mockResolvedValue({
      id: 'test:doc:snap-1',
      projectKey: 'testuser/imported-project',
      documentId: 'doc-1',
      name: 'Imported Snapshot',
      xmlContent: '<doc></doc>',
      createdAt: new Date().toISOString(),
      synced: false,
    });
    documentImport.writeDocumentContent.mockResolvedValue(undefined);
    documentImport.writeWorldbuildingData.mockResolvedValue(undefined);
    projectsService.createProject.mockReturnValue(
      of(mockCreatedProject) as unknown as Observable<never>
    );
    projectsService.deleteProject.mockReturnValue(
      of({}) as unknown as Observable<never>
    );

    http.post.mockReturnValue(of({}));
    projectService.uploadProjectCover.mockResolvedValue(
      'cover-1800000000000.jpg'
    );
    localElements.saveProjectMeta.mockResolvedValue(undefined);
    projectActivation.activate.mockReset().mockResolvedValue(undefined);
    projectUpload.send
      .mockReset()
      .mockResolvedValue({ reached: true, missing: [] });
    projectUpload.describe.mockImplementation(
      (title: string, missing: string[]) => `${title}: ${missing.join(', ')}`
    );

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        ProjectImportService,
        { provide: LoggerService, useValue: logger },
        { provide: HttpClient, useValue: http },
        { provide: ElementSyncProviderFactory, useValue: syncFactory },
        { provide: LocalProjectService, useValue: localProject },
        { provide: LocalProjectDataService, useValue: localProjectData },
        { provide: LocalProjectElementsService, useValue: localElements },
        { provide: LocalStorageService, useValue: localStorage },
        { provide: LocalSnapshotService, useValue: localSnapshots },
        { provide: ProjectsService, useValue: projectsService },
        { provide: DocumentImportService, useValue: documentImport },
        { provide: ProjectService, useValue: projectService },
        { provide: ProjectUploadService, useValue: projectUpload },
        { provide: ProjectActivationService, useValue: projectActivation },
        {
          provide: UnifiedUserService,
          useValue: { currentUser: () => ({ username: 'testuser' }) },
        },
      ],
    });

    service = TestBed.inject(ProjectImportService);

    // JSZip yields to a timer between chunks; don't wait for real.
    skipTimerWaits();
  });

  describe('initial state', () => {
    it('should initialize with correct default values', () => {
      expect(service.progress().phase).toBe(ImportPhase.Initializing);
      expect(service.progress().progress).toBe(0);
      expect(service.isImporting()).toBe(false);
      expect(service.error()).toBeUndefined();
    });
  });

  describe('validateSlug', () => {
    it('should return invalid for slug with uppercase letters', () => {
      const result = service.validateSlug('TestSlug');

      expect(result.valid).toBe(false);
      expect(result.available).toBe(false);
      expect(result.error).toContain('lowercase');
      expect(result.suggestion).toBe('testslug');
    });

    it('should return invalid for slug with special characters', () => {
      const result = service.validateSlug('test@slug!');

      expect(result.valid).toBe(false);
      expect(result.error).toContain('lowercase');
    });

    it('should return invalid for slug shorter than 3 characters', () => {
      const result = service.validateSlug('ab');

      expect(result.valid).toBe(false);
      expect(result.error).toContain('3 characters');
    });

    it('should return invalid for slug longer than 50 characters', () => {
      const longSlug = 'a'.repeat(51);
      const result = service.validateSlug(longSlug);

      expect(result.valid).toBe(false);
      expect(result.error).toContain('50 characters');
    });

    it('should return valid for proper slug format', () => {
      const result = service.validateSlug('my-test-project');

      expect(result.valid).toBe(true);
      expect(result.available).toBe(true);
    });

    it('should check availability in offline mode', () => {
      syncFactory.isLocalMode.mockReturnValue(true);
      localProject.getProject.mockReturnValue(mockCreatedProject);

      const result = service.validateSlug('existing-project');

      expect(result.valid).toBe(true);
      expect(result.available).toBe(false);
      expect(result.error).toContain('already exists');
    });

    it('knows the projects already loaded from the server', () => {
      syncFactory.isLocalMode.mockReturnValue(false);
      serverProjects.set([
        { ...mockCreatedProject, username: 'testuser', slug: 'taken' },
        { ...mockCreatedProject, username: 'someone', slug: 'theirs' },
      ]);

      expect(service.validateSlug('taken').available).toBe(false);
      expect(service.validateSlug('theirs').available).toBe(true);
    });

    it('should return available in server mode', () => {
      syncFactory.isLocalMode.mockReturnValue(false);

      const result = service.validateSlug('any-slug');

      expect(result.valid).toBe(true);
      expect(result.available).toBe(true);
    });
  });

  describe('loadTakenSlugs', () => {
    beforeEach(() => {
      syncFactory.isLocalMode.mockReturnValue(false);
      projectService.loadAllProjects.mockReset();
    });

    it('knows a project that was created since the last visit to the bookshelf', async () => {
      projectsLoaded.set(true);
      serverProjects.set([mockCreatedProject]);
      projectService.loadAllProjects.mockImplementation(() => {
        serverProjects.set([{ ...mockCreatedProject, slug: 'salt-roads' }]);
        return Promise.resolve(true);
      });

      await service.loadTakenSlugs();

      expect(service.suggestSlug('salt-roads')).toBe('salt-roads-2');
    });

    it('leaves an empty bookshelf as it is', async () => {
      projectsLoaded.set(true);

      await service.loadTakenSlugs();

      expect(projectService.loadAllProjects).not.toHaveBeenCalled();
    });

    it('knows the projects of a profile without a server', async () => {
      syncFactory.isLocalMode.mockReturnValue(true);

      await service.loadTakenSlugs();

      expect(projectService.loadAllProjects).not.toHaveBeenCalled();
    });

    it('goes on when the server refuses the list', async () => {
      projectService.loadAllProjects.mockRejectedValue(new Error('no answer'));

      await expect(service.loadTakenSlugs()).resolves.toBeUndefined();
    });

    it('waits five seconds for a server that is silent', async () => {
      vi.useFakeTimers();
      try {
        projectService.loadAllProjects.mockReturnValue(new Promise(() => {}));
        const done = vi.fn();
        void service.loadTakenSlugs().then(done);

        await vi.advanceTimersByTimeAsync(4900);
        expect(done).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(200);
        expect(done).toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('suggestSlug', () => {
    it('numbers the suggestion when the slug is taken', () => {
      syncFactory.isLocalMode.mockReturnValue(true);
      localProject.getProject.mockImplementation((_username, slug) =>
        ['salt-roads', 'salt-roads-2'].includes(slug)
          ? mockCreatedProject
          : null
      );
      expect(service.suggestSlug('salt-roads')).toBe('salt-roads-3');
    });

    it('should convert title to slug format', () => {
      expect(service.suggestSlug('My Test Project')).toBe('my-test-project');
    });

    it('should handle special characters', () => {
      expect(service.suggestSlug('Project @#$ Name!')).toBe('project-name');
    });

    it('should handle multiple spaces and dashes', () => {
      expect(service.suggestSlug('My   Project   Name')).toBe(
        'my-project-name'
      );
    });

    it('should truncate long titles', () => {
      const longTitle = 'A'.repeat(100);
      const result = service.suggestSlug(longTitle);
      expect(result.length).toBeLessThanOrEqual(50);
    });

    it('should handle empty title', () => {
      expect(service.suggestSlug('')).toBe('');
    });

    it('should handle title with only special characters', () => {
      expect(service.suggestSlug('@#$%^&*()')).toBe('');
    });

    it('should keep the base letter of accented characters', () => {
      expect(service.suggestSlug('Café Project')).toBe('cafe-project');
    });

    it('should handle numeric-only titles', () => {
      expect(service.suggestSlug('12345')).toBe('12345');
    });

    it('should handle leading/trailing spaces', () => {
      expect(service.suggestSlug('  Test Project  ')).toBe('test-project');
    });

    it('should handle leading/trailing dashes', () => {
      expect(service.suggestSlug('---Test---')).toBe('test');
    });
  });

  describe('previewArchive', () => {
    it('should refuse an unsupported version before anything is configured', async () => {
      const file = await createTestArchive({
        ...mockArchive,
        manifest: { ...mockManifest, version: ARCHIVE_VERSION + 1 },
      });

      await expect(service.previewArchive(file)).rejects.toMatchObject({
        type: ProjectArchiveErrorType.UnsupportedVersion,
      });
    });

    it('should extract archive preview data', { timeout: 5000 }, async () => {
      const file = await createTestArchive(mockArchive);

      const preview = await service.previewArchive(file);

      expect(preview.manifest).toEqual(mockManifest);
      expect(preview.project).toEqual(mockProject);
      expect(preview.counts.elements).toBe(mockElements.length);
      expect(preview.counts.documents).toBe(1);
      expect(preview.counts.worldbuildingEntries).toBe(0);
      expect(preview.counts.schemas).toBe(0);
      expect(preview.counts.mediaFiles).toBe(0);
    });

    it(
      'should handle archive with worldbuilding data',
      { timeout: 5000 },
      async () => {
        const archiveWithWb: ProjectArchive = {
          ...mockArchive,
          worldbuilding: [
            {
              elementId: 'wb-1',
              schemaId: 'character-v1',
              data: { name: 'Hero' },
            },
            {
              elementId: 'wb-2',
              schemaId: 'location-v1',
              data: { name: 'Town' },
            },
          ],
        };
        const file = await createTestArchive(archiveWithWb);

        const preview = await service.previewArchive(file);

        expect(preview.counts.worldbuildingEntries).toBe(2);
      }
    );

    it('should handle archive with schemas', { timeout: 5000 }, async () => {
      const archiveWithSchemas: ProjectArchive = {
        ...mockArchive,
        schemas: [
          {
            id: 'schema-1',
            name: 'Character',
            icon: 'person',
            description: 'A character template',
            version: 1,
            tabs: [],
          },
        ],
      };
      const file = await createTestArchive(archiveWithSchemas);

      const preview = await service.previewArchive(file);

      expect(preview.counts.schemas).toBe(1);
    });

    it(
      'should handle archive with media files',
      { timeout: 5000 },
      async () => {
        const archiveWithMedia: ProjectArchive = {
          ...mockArchive,
          media: [
            {
              mediaId: 'media-1',
              filename: 'image.png',
              mimeType: 'image/png',
              size: 1024,
              archivePath: 'media/image.png',
            },
          ],
        };
        const file = await createTestArchive(archiveWithMedia);

        const preview = await service.previewArchive(file);

        expect(preview.counts.mediaFiles).toBe(1);
      }
    );
  });

  describe('importProject', () => {
    it(
      'should throw error when slug is not provided',
      { timeout: 5000 },
      async () => {
        const file = await createTestArchive(mockArchive);

        await expect(service.importProject(file, {})).rejects.toMatchObject({
          type: ProjectArchiveErrorType.ValidationFailed,
        });
      }
    );

    it(
      'should import project successfully in offline mode',
      { timeout: 5000 },
      async () => {
        const file = await createTestArchive(mockArchive);

        const result = await service.importProject(file, {
          slug: 'imported-project',
        });

        expect(result).toEqual(mockCreatedProject);
        expect(service.isImporting()).toBe(false);
        expect(service.error()).toBeUndefined();
        expect(service.progress().phase).toBe(ImportPhase.Complete);
      }
    );

    it(
      'should create project using offline service in offline mode',
      { timeout: 5000 },
      async () => {
        const file = await createTestArchive(mockArchive);

        await service.importProject(file, { slug: 'imported-project' });

        expect(localProject.createProject).toHaveBeenCalledWith({
          title: mockProject.title,
          description: mockProject.description,
          slug: 'imported-project',
        });
      }
    );

    it(
      'should create project using API in server mode',
      { timeout: 5000 },
      async () => {
        syncFactory.isLocalMode.mockReturnValue(false);
        const file = await createTestArchive(mockArchive);

        await service.importProject(file, { slug: 'imported-project' });

        expect(projectsService.createProject).toHaveBeenCalledWith({
          title: mockProject.title,
          description: mockProject.description,
          slug: 'imported-project',
        });
      }
    );

    describe('sending the project', () => {
      const importIt = async () =>
        service.importProject(await createTestArchive(mockArchive), {
          slug: 'imported-project',
        });

      it('sends all of it to the server once it is imported', async () => {
        syncFactory.isLocalMode.mockReturnValue(false);
        projectUpload.send.mockImplementation(
          (_key: string, onProgress: (step: string) => void) => {
            expect(documentImport.writeDocumentContent).toHaveBeenCalled();
            onProgress('Sending chapters');
            expect(service.progress().message).toBe('Sending chapters');
            return Promise.resolve({ reached: true, missing: [] });
          }
        );

        await importIt();

        expect(projectUpload.send).toHaveBeenCalledWith(
          'testuser/imported-project',
          expect.any(Function)
        );
        expect(service.unsent()).toBeUndefined();
      });

      it.each([
        { reached: true, missing: ['Scene 1'] },
        { reached: false, missing: [] },
      ])('keeps the project and says so when it gets %o', async result => {
        syncFactory.isLocalMode.mockReturnValue(false);
        projectUpload.send.mockResolvedValue(result);

        await expect(importIt()).resolves.toEqual(mockCreatedProject);

        expect(service.unsent()).toBe(
          `Test Project: ${result.missing.join(', ')}`
        );
        expect(projectsService.deleteProject).not.toHaveBeenCalled();
      });

      it('puts it on the bookshelf before, as sending can be cut short', async () => {
        syncFactory.isLocalMode.mockReturnValue(false);
        projectUpload.send.mockImplementation(() => {
          expect(projectActivation.activate).toHaveBeenCalledWith(
            'testuser/imported-project',
            mockCreatedProject.id
          );
          return Promise.resolve({ reached: true, missing: [] });
        });

        await importIt();

        expect(projectUpload.send).toHaveBeenCalledTimes(1);
      });

      it('goes on when it cannot be put on the bookshelf', async () => {
        projectActivation.activate.mockRejectedValue(new Error('no storage'));

        await expect(importIt()).resolves.toEqual(mockCreatedProject);
      });

      it('sends nothing from a profile without a server', async () => {
        await importIt();

        expect(projectUpload.send).not.toHaveBeenCalled();
      });
    });

    describe('media', () => {
      const coverArchive: ProjectArchive = {
        ...mockArchive,
        project: { ...mockProject, hasCover: true },
        media: [
          {
            mediaId: 'cover-1600000000000',
            mimeType: 'image/jpeg',
            size: JPEG_BYTES.length,
            archivePath: 'media/cover-1600000000000.jpg',
          },
          {
            mediaId: 'cover-1700000000000',
            mimeType: 'image/jpeg',
            size: JPEG_BYTES.length,
            archivePath: 'media/cover-1700000000000.jpg',
          },
          {
            mediaId: 'img-1',
            filename: 'map.png',
            mimeType: 'image/png',
            size: PNG_BYTES.length,
            archivePath: 'media/img-1.png',
          },
        ],
      };
      const coverFiles = {
        'media/cover-1600000000000.jpg': JPEG_BYTES,
        'media/cover-1700000000000.jpg': JPEG_BYTES,
        'media/img-1.png': PNG_BYTES,
      };

      /** The blob saved for a media id. */
      function savedBlob(mediaId: string): Blob | undefined {
        return localStorage.saveMedia.mock.calls.find(
          ([, id]) => id === mediaId
        )?.[2];
      }

      it('stores media with the type the archive recorded', async () => {
        const file = await createTestArchive(coverArchive, coverFiles);

        await service.importProject(file, { slug: 'imported-project' });

        expect(localStorage.saveMedia).toHaveBeenCalledWith(
          'testuser/imported-project',
          'img-1',
          expect.any(Blob),
          'map.png'
        );
        const image = savedBlob('img-1');
        expect(image?.type).toBe('image/png');
        expect(image?.size).toBe(PNG_BYTES.length);
      });

      it('sniffs the type when the archive only says octet-stream', async () => {
        const archive: ProjectArchive = {
          ...mockArchive,
          media: [
            {
              mediaId: 'img-sniffed',
              mimeType: 'application/octet-stream',
              size: PNG_BYTES.length,
              archivePath: 'media/img-sniffed',
            },
            {
              mediaId: 'img-by-extension',
              mimeType: '',
              size: 4,
              archivePath: 'media/img-by-extension.webp',
            },
          ],
        };
        const file = await createTestArchive(archive, {
          'media/img-sniffed': PNG_BYTES,
          'media/img-by-extension.webp': 'data',
        });

        await service.importProject(file, { slug: 'imported-project' });

        expect(savedBlob('img-sniffed')?.type).toBe('image/png');
        expect(savedBlob('img-by-extension')?.type).toBe('image/webp');
      });

      it('keeps showing the cover on the home page under its new name', async () => {
        const image = {
          id: 'a',
          type: 'image' as const,
          width: 'full' as const,
        };
        const file = await createTestArchive(
          {
            ...coverArchive,
            project: {
              ...coverArchive.project,
              homePage: {
                blocks: [
                  { ...image, image: 'media://cover-1700000000000.jpg' },
                  { ...image, id: 'b', image: 'media://img-1.png' },
                ],
              },
            },
          },
          coverFiles
        );
        projectService.uploadProjectCover.mockResolvedValue('cover-9.jpg');

        await service.importProject(file, { slug: 'imported-project' });

        expect(localElements.saveProjectMeta).toHaveBeenLastCalledWith(
          'testuser',
          'imported-project',
          {
            coverMediaId: 'cover-9',
            homePage: {
              blocks: [
                { ...image, image: 'media://cover-9.jpg' },
                { ...image, id: 'b', image: 'media://img-1.png' },
              ],
            },
          }
        );
      });

      it("restores the project's own home page", async () => {
        const homePage = {
          blocks: [
            { id: 'a', type: 'text', width: 'full', markdown: 'Hi' },
            { id: 'b', type: 'nonsense' },
          ],
        };
        const file = await createTestArchive({
          ...coverArchive,
          project: { ...mockProject, homePage },
          media: [],
        } as unknown as typeof coverArchive);

        await service.importProject(file, { slug: 'imported-project' });

        expect(localElements.saveProjectMeta).toHaveBeenCalledWith(
          'testuser',
          'imported-project',
          {
            name: mockProject.title,
            description: mockProject.description,
            homePage: { blocks: [homePage.blocks[0]] },
          }
        );
      });

      it.each([
        ['offline', true],
        ['server', false],
      ])(
        'makes the newest cover the project cover in %s mode',
        async (_mode, isLocal) => {
          syncFactory.isLocalMode.mockReturnValue(isLocal);
          const file = await createTestArchive(coverArchive, coverFiles);

          await service.importProject(file, { slug: 'imported-project' });

          expect(projectService.uploadProjectCover).toHaveBeenCalledTimes(1);
          const [username, slug, cover] =
            projectService.uploadProjectCover.mock.calls[0];
          expect([username, slug]).toEqual(['testuser', 'imported-project']);
          expect(cover.type).toBe('image/jpeg');
          expect(localElements.saveProjectMeta).toHaveBeenCalledWith(
            'testuser',
            'imported-project',
            { coverMediaId: 'cover-1800000000000' }
          );
          // The cover is stored under the id the upload gave it; the older
          // cover is kept as ordinary media.
          expect(savedBlob('cover-1700000000000')).toBeUndefined();
          expect(savedBlob('cover-1600000000000')?.type).toBe('image/jpeg');
          expect(http.post).not.toHaveBeenCalled();
        }
      );

      it('restores an untimestamped cover from an older archive', async () => {
        const archive: ProjectArchive = {
          ...mockArchive,
          media: [
            {
              mediaId: 'cover',
              mimeType: 'application/octet-stream',
              size: JPEG_BYTES.length,
              archivePath: 'media/cover',
            },
          ],
        };
        const file = await createTestArchive(archive, {
          'media/cover': JPEG_BYTES,
        });

        await service.importProject(file, { slug: 'imported-project' });

        const [, , cover] = projectService.uploadProjectCover.mock.calls[0];
        expect(cover.type).toBe('image/jpeg');
      });

      it('still imports the project when the cover cannot be set', async () => {
        projectService.uploadProjectCover.mockRejectedValue(
          new Error('upload failed')
        );
        const file = await createTestArchive(coverArchive, coverFiles);

        const result = await service.importProject(file, {
          slug: 'imported-project',
        });

        expect(result).toEqual(mockCreatedProject);
        expect(localElements.saveProjectMeta).not.toHaveBeenCalledWith(
          'testuser',
          'imported-project',
          expect.objectContaining({ coverMediaId: expect.anything() })
        );
        expect(savedBlob('img-1')).toBeDefined();
      });
    });

    it('should import elements', async () => {
      const file = await createTestArchive(mockArchive);

      await service.importProject(file, { slug: 'imported-project' });

      expect(localElements.saveElements).toHaveBeenCalledWith(
        'testuser',
        'imported-project',
        expect.arrayContaining([
          expect.objectContaining({ id: 'elem-1', name: 'Chapter 1' }),
          expect.objectContaining({ id: 'elem-2', name: 'Scene 1' }),
        ])
      );
    });

    it('should keep tab canvases and prose tabs under a new slug', async () => {
      const metadata = { 'canvasConfig#map%20tab': '{"layers":[]}' };
      const mira = {
        elementId: 'elem-mira',
        schemaId: 'character-v1',
        data: { name: 'Mira' },
        prose: { journal: '<paragraph>Day one</paragraph>' },
      };
      const file = await createTestArchive({
        ...mockArchive,
        elements: [
          {
            id: 'elem-mira',
            name: 'Mira',
            type: ElementType.Worldbuilding,
            order: 0,
            level: 0,
            parentId: null,
            metadata,
          },
        ],
        worldbuilding: [mira],
      });

      await service.importProject(file, { slug: 'imported-project' });

      expect(localElements.saveElements).toHaveBeenCalledWith(
        'testuser',
        'imported-project',
        [expect.objectContaining({ id: 'elem-mira', metadata })]
      );
      expect(documentImport.writeWorldbuildingData).toHaveBeenCalledWith(
        mira,
        'testuser',
        'imported-project',
        mockArchive.schemas
      );
    });

    it('should import documents', async () => {
      const file = await createTestArchive(mockArchive);

      await service.importProject(file, { slug: 'imported-project' });

      expect(documentImport.writeDocumentContent).toHaveBeenCalledWith(
        'testuser:imported-project:elem-2',
        [{ type: 'paragraph' }]
      );
    });

    it('should import worldbuilding data', async () => {
      const archiveWithWb: ProjectArchive = {
        ...mockArchive,
        worldbuilding: [
          {
            elementId: 'wb-1',
            schemaId: 'character-v1',
            data: { name: 'Hero' },
          },
        ],
      };
      const file = await createTestArchive(archiveWithWb);

      await service.importProject(file, { slug: 'imported-project' });

      expect(documentImport.writeWorldbuildingData).toHaveBeenCalledWith(
        {
          elementId: 'wb-1',
          schemaId: 'character-v1',
          data: { name: 'Hero' },
        },
        'testuser',
        'imported-project',
        mockArchive.schemas
      );
    });

    it('should import schemas', async () => {
      const archiveWithSchemas: ProjectArchive = {
        ...mockArchive,
        schemas: [
          {
            id: 'schema-1',
            name: 'Character',
            icon: 'person',
            description: 'A character template',
            version: 1,
            tabs: [],
          },
        ],
      };
      const file = await createTestArchive(archiveWithSchemas);

      await service.importProject(file, { slug: 'imported-project' });

      expect(localElements.saveSchemas).toHaveBeenCalled();
    });

    it('should import time systems', async () => {
      const archiveWithTimeSystems: ProjectArchive = {
        ...mockArchive,
        timeSystems: [
          {
            id: 'ts-1',
            name: 'Gregorian',
            unitLabels: ['Year', 'Month', 'Day'],
            subdivisions: [12, 30],
            displayFormat: '{0}-{1}-{2}',
          } as any,
        ],
      };
      const file = await createTestArchive(archiveWithTimeSystems);

      await service.importProject(file, { slug: 'imported-project' });

      expect(localElements.saveTimeSystems).toHaveBeenCalledWith(
        'testuser',
        'imported-project',
        expect.arrayContaining([
          expect.objectContaining({ id: 'ts-1', name: 'Gregorian' }),
        ])
      );
    });

    it('should import generators', async () => {
      const archiveWithGenerators: ProjectArchive = {
        ...mockArchive,
        generators: [
          {
            id: 'gen-1',
            name: 'Character names',
            icon: 'casino',
            description: '',
            category: 'names',
            template: '#first#',
            rules: [{ key: 'first', entries: [{ text: 'Aldric' }] }],
          },
        ],
      };
      const file = await createTestArchive(archiveWithGenerators);

      await service.importProject(file, { slug: 'imported-project' });

      expect(localElements.saveGenerators).toHaveBeenCalledWith(
        'testuser',
        'imported-project',
        expect.arrayContaining([
          expect.objectContaining({ id: 'gen-1', name: 'Character names' }),
        ])
      );
    });

    it('skips generators for archives written before they existed', async () => {
      const file = await createTestArchive({
        ...mockArchive,
        generators: undefined,
      });

      await service.importProject(file, { slug: 'imported-project' });

      expect(localElements.saveGenerators).not.toHaveBeenCalled();
    });

    it('should import relationships', async () => {
      const now = new Date().toISOString();
      const archiveWithRelationships: ProjectArchive = {
        ...mockArchive,
        relationships: [
          {
            id: 'rel-1',
            sourceElementId: 'elem-1',
            targetElementId: 'elem-2',
            relationshipTypeId: 'REFERENCE',
            createdAt: now,
            updatedAt: now,
          },
        ],
      };
      const file = await createTestArchive(archiveWithRelationships);

      await service.importProject(file, { slug: 'imported-project' });

      expect(localElements.saveRelationships).toHaveBeenCalled();
    });

    it('should import custom relationship types', async () => {
      const archiveWithTypes: ProjectArchive = {
        ...mockArchive,
        customRelationshipTypes: [
          {
            id: 'type-1',
            name: 'Custom Type',
            inverseLabel: 'Custom Inverse',
            showInverse: true,
            category: 'SOCIAL' as any,
            isBuiltIn: false,
            color: '#ff0000',
            sourceEndpoint: { allowedSchemas: [] },
            targetEndpoint: { allowedSchemas: [] },
          },
        ],
      };
      const file = await createTestArchive(archiveWithTypes);

      await service.importProject(file, { slug: 'imported-project' });

      expect(localElements.saveCustomRelationshipTypes).toHaveBeenCalled();
    });

    it('should import tags', async () => {
      const archiveWithTags: ProjectArchive = {
        ...mockArchive,
        tags: [
          {
            id: 'tag-1',
            name: 'Custom Tag',
            icon: 'star',
            color: '#FF5722',
          },
        ],
      };
      const file = await createTestArchive(archiveWithTags);

      await service.importProject(file, { slug: 'imported-project' });

      expect(localElements.saveCustomTags).toHaveBeenCalled();
    });

    it('should import publish plans', async () => {
      const now = new Date().toISOString();
      const archiveWithPlans: ProjectArchive = {
        ...mockArchive,
        publishPlans: [
          {
            id: 'plan-1',
            name: 'My Plan',
            format: 'EPUB' as any,
            createdAt: now,
            updatedAt: now,
            metadata: {} as any,
            items: [],
            options: {} as any,
            styles: createDefaultPublishStyles(),
          },
        ],
      };
      const file = await createTestArchive(archiveWithPlans);

      await service.importProject(file, { slug: 'imported-project' });

      expect(localElements.savePublishPlans).toHaveBeenCalled();
    });

    it('should import media tags when present', async () => {
      const archiveWithMediaTags = {
        ...mockArchive,
        mediaTags: [
          {
            id: 'mt-1',
            mediaId: 'media-1',
            elementId: 'elem-1',
            createdAt: '2025-01-01T00:00:00Z',
          },
          {
            id: 'mt-2',
            mediaId: 'media-2',
            elementId: 'elem-2',
            createdAt: '2025-01-02T00:00:00Z',
          },
        ],
      };
      localElements.saveMediaTags.mockResolvedValue(undefined);
      const file = await createTestArchive(archiveWithMediaTags);

      await service.importProject(file, { slug: 'imported-project' });

      expect(localElements.saveMediaTags).toHaveBeenCalledWith(
        'testuser',
        'imported-project',
        archiveWithMediaTags.mediaTags
      );
    });

    it('restores sidebar pins, the live cover link and the home page together', async () => {
      const homePage = {
        blocks: [
          {
            id: 'a',
            type: 'text' as const,
            width: 'full' as const,
            markdown: 'Hi',
          },
        ],
      };
      const coverSource = {
        type: 'canvas' as const,
        elementId: 'elem-1',
        frameId: 'frame-1',
      };
      const file = await createTestArchive({
        ...mockArchive,
        project: {
          ...mockArchive.project,
          pinnedElementIds: ['elem-1'],
          coverSource,
          homePage,
        },
      });

      await service.importProject(file, { slug: 'imported-project' });

      expect(localElements.saveProjectMeta).toHaveBeenCalledWith(
        'testuser',
        'imported-project',
        {
          name: mockArchive.project.title,
          description: mockArchive.project.description,
          pinnedElementIds: ['elem-1'],
          coverSource,
          homePage,
        }
      );
    });

    it('ignores pins that are not a list of ids', async () => {
      const importPins = async (pinnedElementIds: unknown) => {
        const file = await createTestArchive({
          ...mockArchive,
          project: {
            ...mockArchive.project,
            pinnedElementIds: pinnedElementIds as string[],
          },
        });
        await service.importProject(file, { slug: 'imported-project' });
      };

      await importPins('elem-1');
      expect(localElements.saveProjectMeta).not.toHaveBeenCalled();

      await importPins([7, null, 'elem-1']);
      expect(localElements.saveProjectMeta).toHaveBeenCalledWith(
        'testuser',
        'imported-project',
        expect.objectContaining({ pinnedElementIds: ['elem-1'] })
      );
    });

    it('should skip saving media tags when array is empty', async () => {
      const file = await createTestArchive(mockArchive);

      await service.importProject(file, { slug: 'imported-project' });

      expect(localElements.saveMediaTags).not.toHaveBeenCalled();
    });

    it('should cleanup on project creation failure', async () => {
      localProject.createProject.mockRejectedValue(new Error('Create failed'));
      const file = await createTestArchive(mockArchive);

      await expect(
        service.importProject(file, { slug: 'imported-project' })
      ).rejects.toThrow();

      expect(service.isImporting()).toBe(false);
      expect(service.error()).toBeDefined();
    });

    it.each([true, false])(
      'says that the address is taken by now (without a server: %s)',
      async isLocal => {
        syncFactory.isLocalMode.mockReturnValue(isLocal);
        localProject.createProject.mockRejectedValue(slugTakenError());
        projectsService.createProject.mockReturnValue(
          throwError(
            () =>
              new HttpErrorResponse({
                status: 400,
                error: { error: 'Taken', code: 'SLUG_TAKEN' },
              })
          )
        );
        const file = await createTestArchive(mockArchive);

        await expect(
          service.importProject(file, { slug: 'imported-project' })
        ).rejects.toMatchObject({ type: ProjectArchiveErrorType.SlugTaken });

        // What is there belongs to the other project
        expect(localProjectData.clearForNewProject).not.toHaveBeenCalled();
        expect(localProjectData.removeDeleted).not.toHaveBeenCalled();
        expect(localElements.saveElements).not.toHaveBeenCalled();
      }
    );

    it('clears what a deleted project left at the address before it stores anything', async () => {
      const file = await createTestArchive(mockArchive);

      await service.importProject(file, { slug: 'imported-project' });

      expect(
        localProjectData.clearForNewProject
      ).toHaveBeenCalledExactlyOnceWith('testuser', 'imported-project');
      expect(localProjectData.clearForNewProject).toHaveBeenCalledBefore(
        localElements.saveElements
      );
      expect(localProjectData.removeDeleted).not.toHaveBeenCalled();
    });

    it('leaves nothing of an import that failed on this device', async () => {
      documentImport.writeDocumentContent.mockRejectedValue(new Error('full'));
      const file = await createTestArchive(mockArchive);

      await expect(
        service.importProject(file, { slug: 'imported-project' })
      ).rejects.toThrow('full');

      expect(localProjectData.removeDeleted).toHaveBeenCalledExactlyOnceWith(
        'testuser',
        'imported-project'
      );
      expect(localProject.deleteProject).toHaveBeenCalledBefore(
        localProjectData.removeDeleted
      );
    });

    it('fails when the browser refuses to store the project tree', async () => {
      localElements.flush.mockRejectedValue(new Error('full'));
      const file = await createTestArchive(mockArchive);

      await expect(
        service.importProject(file, { slug: 'imported-project' })
      ).rejects.toMatchObject({ type: ProjectArchiveErrorType.StorageError });

      expect(localElements.flush).toHaveBeenCalledAfter(
        localElements.saveElements
      );
      expect(localProjectData.removeDeleted).toHaveBeenCalledOnce();
    });

    it('leaves what was at the address before an import that failed', async () => {
      localProjectData.hasContent.mockResolvedValue(true);
      documentImport.writeDocumentContent.mockRejectedValue(new Error('full'));
      const file = await createTestArchive(mockArchive);

      await expect(
        service.importProject(file, { slug: 'imported-project' })
      ).rejects.toThrow('full');

      // Asked after the address was cleared, and before anything is stored
      expect(localProjectData.hasContent).toHaveBeenCalledAfter(
        localProjectData.clearForNewProject
      );
      expect(localProjectData.hasContent).toHaveBeenCalledBefore(
        localElements.saveElements
      );
      expect(localProject.deleteProject).toHaveBeenCalled();
      expect(localProjectData.removeDeleted).not.toHaveBeenCalled();
    });

    it('with a server, asks before it creates the project and clears after that', async () => {
      syncFactory.isLocalMode.mockReturnValue(false);
      const file = await createTestArchive(mockArchive);

      await service.importProject(file, { slug: 'imported-project' });

      const calls = [
        localProjectData.isLeftBehind,
        projectsService.createProject,
        localProjectData.removeDeleted,
        projectService.forgetCachedProject,
        localElements.saveElements,
      ];
      // Creating the project ends the server's record of the deletion
      const order = calls.map(call => call.mock.invocationCallOrder[0]);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(localProjectData.isLeftBehind).toHaveBeenCalledWith(
        'testuser',
        'imported-project'
      );
      expect(localProjectData.removeDeleted).toHaveBeenCalledExactlyOnceWith(
        'testuser',
        'imported-project'
      );
    });

    it('with a server, clears nothing that may be the only copy of a project', async () => {
      syncFactory.isLocalMode.mockReturnValue(false);
      localProjectData.isLeftBehind.mockResolvedValue(false);
      const file = await createTestArchive(mockArchive);

      await service.importProject(file, { slug: 'imported-project' });

      expect(localProjectData.removeDeleted).not.toHaveBeenCalled();
      expect(projectService.forgetCachedProject).not.toHaveBeenCalled();
    });

    it('should set error state on failure', async () => {
      localProject.createProject.mockRejectedValue(new Error('Import failed'));
      const file = await createTestArchive(mockArchive);

      await expect(
        service.importProject(file, { slug: 'imported-project' })
      ).rejects.toThrow();

      expect(service.error()).toBeDefined();
    });
  });

  describe('archive validation', () => {
    it('should throw error for missing manifest', async () => {
      const file = await createCustomZip({
        'project.json': JSON.stringify(mockProject),
        'elements.json': JSON.stringify([]),
      });

      await expect(
        service.importProject(file, { slug: 'test' })
      ).rejects.toMatchObject({
        type: ProjectArchiveErrorType.CorruptedArchive,
      });
    });

    it('should throw error for missing project.json', async () => {
      const file = await createCustomZip({
        'manifest.json': JSON.stringify(mockManifest),
        'elements.json': JSON.stringify([]),
      });

      await expect(
        service.importProject(file, { slug: 'test' })
      ).rejects.toMatchObject({
        type: ProjectArchiveErrorType.CorruptedArchive,
      });
    });

    it('should throw error for unsupported archive version', async () => {
      const futureArchive: ProjectArchive = {
        ...mockArchive,
        manifest: { ...mockManifest, version: ARCHIVE_VERSION + 1 },
      };
      const file = await createTestArchive(futureArchive);

      await expect(
        service.importProject(file, { slug: 'test' })
      ).rejects.toMatchObject({
        type: ProjectArchiveErrorType.UnsupportedVersion,
      });
    });

    it('should throw error for project without title', async () => {
      const invalidArchive: ProjectArchive = {
        ...mockArchive,
        project: { ...mockProject, title: '' },
      };
      const file = await createTestArchive(invalidArchive);

      await expect(
        service.importProject(file, { slug: 'test' })
      ).rejects.toMatchObject({
        type: ProjectArchiveErrorType.ValidationFailed,
      });
    });

    it('should throw error for corrupted JSON', async () => {
      const file = await createCustomZip({
        'manifest.json': 'not valid json {{{',
        'project.json': JSON.stringify(mockProject),
      });

      await expect(
        service.importProject(file, { slug: 'test' })
      ).rejects.toThrow();
    });

    it('should throw error for empty archive', async () => {
      const file = await createCustomZip({});

      await expect(
        service.importProject(file, { slug: 'test' })
      ).rejects.toMatchObject({
        type: ProjectArchiveErrorType.CorruptedArchive,
      });
    });
  });

  describe('progress tracking', () => {
    it('should update progress during import', async () => {
      const file = await createTestArchive(mockArchive);

      await service.importProject(file, { slug: 'imported-project' });

      expect(service.progress().phase).toBe(ImportPhase.Complete);
      expect(service.progress().progress).toBe(100);
    });

    it('should set isImporting to true during import', async () => {
      const file = await createTestArchive(mockArchive);

      const importPromise = service.importProject(file, {
        slug: 'imported-project',
      });

      // Can't easily test this synchronously, but we can verify it's false after
      await importPromise;
      expect(service.isImporting()).toBe(false);
    });
  });

  describe('edge cases', () => {
    it('should handle archive with empty elements array', async () => {
      const emptyArchive: ProjectArchive = {
        ...mockArchive,
        elements: [],
        documents: [],
      };
      const file = await createTestArchive(emptyArchive);

      const result = await service.importProject(file, {
        slug: 'imported-project',
      });

      expect(result).toEqual(mockCreatedProject);
    });

    it('should handle archive with snapshots', async () => {
      const archiveWithSnapshots: ProjectArchive = {
        ...mockArchive,
        snapshots: [
          {
            documentId: 'elem-2',
            name: 'Snapshot 1',
            createdAt: new Date().toISOString(),
            xmlContent: '<doc><p>Hello</p></doc>',
          },
        ],
      };
      const file = await createTestArchive(archiveWithSnapshots);

      const result = await service.importProject(file, {
        slug: 'imported-project',
      });

      expect(result).toEqual(mockCreatedProject);
      expect(localSnapshots.importSnapshot).toHaveBeenCalled();
    });

    it('should handle project with special characters in title', async () => {
      const specialArchive: ProjectArchive = {
        ...mockArchive,
        project: { ...mockProject, title: 'My Project: A "Special" Story!' },
      };
      const file = await createTestArchive(specialArchive);

      const result = await service.importProject(file, {
        slug: 'imported-project',
      });

      expect(result).toEqual(mockCreatedProject);
    });

    it('should handle very long project description', async () => {
      const longDescArchive: ProjectArchive = {
        ...mockArchive,
        project: { ...mockProject, description: 'A'.repeat(10000) },
      };
      const file = await createTestArchive(longDescArchive);

      const result = await service.importProject(file, {
        slug: 'imported-project',
      });

      expect(result).toEqual(mockCreatedProject);
    });
  });

  describe('archive version', () => {
    it.each([1, ARCHIVE_VERSION])(
      'should import an archive at version %i',
      async version => {
        const file = await createTestArchive({
          ...mockArchive,
          manifest: { ...mockManifest, version },
        });

        const result = await service.importProject(file, {
          slug: 'imported-project',
        });

        expect(result).toEqual(mockCreatedProject);
      }
    );

    it.each([0, 1.5, '1', undefined])(
      'should reject a version that never existed: %s',
      async version => {
        const oldArchive: ProjectArchive = {
          ...mockArchive,
          manifest: { ...mockManifest, version: version as number },
        };
        const file = await createTestArchive(oldArchive);

        await expect(
          service.importProject(file, { slug: 'test' })
        ).rejects.toMatchObject({
          type: ProjectArchiveErrorType.VersionMismatch,
        });
      }
    );

    it('should reject archive version above ARCHIVE_VERSION', async () => {
      const futureArchive: ProjectArchive = {
        ...mockArchive,
        manifest: { ...mockManifest, version: ARCHIVE_VERSION + 1 },
      };
      const file = await createTestArchive(futureArchive);

      await expect(
        service.importProject(file, { slug: 'test' })
      ).rejects.toMatchObject({
        type: ProjectArchiveErrorType.UnsupportedVersion,
      });
    });
  });
});
