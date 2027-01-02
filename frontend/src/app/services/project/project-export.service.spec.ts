import { provideHttpClient, withXhr } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element, ElementType, SnapshotsService } from '@inkweld/index';
import {
  type ElementRelationship,
  RelationshipCategory,
  type RelationshipTypeDefinition,
} from '@models/element-ref.model';
import { createDefaultPublishStyles } from '@models/publish-style';
import JSZip from '@progress/jszip-esm';
import { writeProseTabs } from '@utils/prose-tabs';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type DeepMockProxy, mockDeep } from 'vitest-mock-extended';
import * as Y from 'yjs';

import { skipTimerWaits } from '../../../testing/skip-timer-waits';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { DocumentSyncState } from '../../models/document-sync-state';
import {
  type ArchiveManifest,
  type ArchiveProject,
  type ArchiveWorldbuildingData,
  ExportPhase,
  ProjectArchiveError,
  ProjectArchiveErrorType,
} from '../../models/project-archive';
import {
  DEFAULT_PUBLISH_METADATA,
  DEFAULT_PUBLISH_OPTIONS,
  PublishFormat,
  type PublishPlan,
} from '../../models/publish-plan';
import { type ElementTypeSchema } from '../../models/schema-types';
import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { LocalProjectElementsService } from '../local/local-project-elements.service';
import { LocalSnapshotService } from '../local/local-snapshot.service';
import { LocalStorageService } from '../local/local-storage.service';
import { MediaSyncService } from '../local/media-sync.service';
import {
  type DocumentRefresh,
  DocumentRefreshService,
  type RefreshedDocument,
} from '../sync/document-refresh.service';
import { ElementSyncProviderFactory } from '../sync/element-sync-provider.factory';
import { type IElementSyncProvider } from '../sync/element-sync-provider.interface';
import { WorldbuildingService } from '../worldbuilding/worldbuilding.service';
import { DocumentService } from './document.service';
import { ProjectExportService } from './project-export.service';
import { ProjectStateService } from './project-state.service';

/** The result of an export that lacks nothing. */
const COMPLETE = { missing: [], mayBeOutdated: false, mediaIncomplete: false };

/**
 * Tests for ProjectExportService.
 *
 * These tests use real JSZip to verify the export functionality.
 * We intercept the download mechanism to capture the generated ZIP and verify its contents.
 */
describe('ProjectExportService', () => {
  let service: ProjectExportService;
  let logger: DeepMockProxy<LoggerService>;
  let projectState: DeepMockProxy<ProjectStateService>;
  let documentService: DeepMockProxy<DocumentService>;
  let worldbuildingService: DeepMockProxy<WorldbuildingService>;
  let localElements: DeepMockProxy<LocalProjectElementsService>;
  let localStorage: DeepMockProxy<LocalStorageService>;
  let localSnapshots: DeepMockProxy<LocalSnapshotService>;
  let syncFactory: DeepMockProxy<ElementSyncProviderFactory>;
  let openProject: DeepMockProxy<IElementSyncProvider>;
  let snapshotsApi: DeepMockProxy<SnapshotsService>;
  let httpMock: HttpTestingController;
  let mediaSync: DeepMockProxy<MediaSyncService>;
  let documentRefresh: DeepMockProxy<DocumentRefreshService>;

  // Capture the generated ZIP blob for verification
  let capturedBlob: Blob | null = null;

  const mockProject = {
    id: 'proj-1',
    title: 'Test Project',
    description: 'A test project',
    slug: 'test-project',
    username: 'testuser',
    createdDate: new Date().toISOString(),
    updatedDate: new Date().toISOString(),
  };

  const mockElements: Element[] = [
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
    {
      id: 'elem-3',
      name: 'Hero Character',
      type: ElementType.Worldbuilding,
      schemaId: 'character-v1',
      order: 0,
      level: 0,
      parentId: null,
      expandable: false,
      version: 1,
      metadata: {},
    },
  ];

  /**
   * Helper to read the captured ZIP and parse a JSON file from it.
   */
  async function readJsonFromZip<T>(filename: string): Promise<T> {
    if (!capturedBlob) {
      throw new Error('No ZIP blob captured');
    }
    const zip = new JSZip();
    await zip.loadAsync(capturedBlob);
    const file = zip.file(filename);
    if (!file) {
      throw new Error(`File ${filename} not found in ZIP`);
    }
    const content = await file.async('string');
    return JSON.parse(content) as T;
  }

  /**
   * Helper to check if a file exists in the captured ZIP.
   */
  async function fileExistsInZip(filename: string): Promise<boolean> {
    if (!capturedBlob) {
      return false;
    }
    const zip = new JSZip();
    await zip.loadAsync(capturedBlob);
    return zip.file(filename) !== null;
  }

  /**
   * Helper to get a blob from the captured ZIP.
   */
  async function getBlobFromZip(filename: string): Promise<Blob | null> {
    if (!capturedBlob) {
      return null;
    }
    const zip = new JSZip();
    await zip.loadAsync(capturedBlob);
    const file = zip.file(filename);
    if (!file) {
      return null;
    }
    return await file.async('blob');
  }

  /** What a refresh found out about the documents with these ids. */
  function refreshed(
    reached: boolean,
    documentIds: string[],
    stateOf: (documentId: string) => RefreshedDocument['state']
  ): DocumentRefresh {
    return {
      reached,
      documents: new Map(documentIds.map(id => [id, { state: stateOf(id) }])),
    };
  }

  beforeEach(() => {
    capturedBlob = null;

    logger = mockDeep<LoggerService>();
    projectState = mockDeep<ProjectStateService>();
    projectState.trashedElementIds.mockReturnValue(new Set());
    projectState.homePage.mockReturnValue(undefined);
    documentService = mockDeep<DocumentService>();
    worldbuildingService = mockDeep<WorldbuildingService>();
    localElements = mockDeep<LocalProjectElementsService>();
    localElements.relationships.mockReturnValue([]);
    localElements.elementTags.mockReturnValue([]);
    localElements.mediaTags.mockReturnValue([]);
    localStorage = mockDeep<LocalStorageService>();
    localSnapshots = mockDeep<LocalSnapshotService>();
    syncFactory = mockDeep<ElementSyncProviderFactory>();
    snapshotsApi = mockDeep<SnapshotsService>();
    snapshotsApi.listProjectSnapshots.mockReturnValue(of([]) as never);
    mediaSync = mockDeep<MediaSyncService>();
    documentRefresh = mockDeep<DocumentRefreshService>();
    documentRefresh.refresh.mockImplementation((_username, _slug, ids) =>
      Promise.resolve(refreshed(true, ids, () => 'current'))
    );

    // Setup default mocks
    projectState.project.mockReturnValue(mockProject);
    projectState.elements.mockReturnValue(mockElements);
    projectState.pinnedElementIds.mockReturnValue([]);
    projectState.listCanvasIds.mockReturnValue([]);
    projectState.coverSource.mockReturnValue(undefined);
    projectState.getSyncState.mockReturnValue(DocumentSyncState.Synced);
    syncFactory.isLocalMode.mockReturnValue(true);
    syncFactory.isCloudMode.mockReturnValue(false);
    openProject = mockDeep<IElementSyncProvider>();
    openProject.getSchemas.mockReturnValue([]);
    openProject.getRelationships.mockReturnValue([]);
    openProject.getElementTags.mockReturnValue([]);
    openProject.getMediaTags.mockReturnValue([]);
    syncFactory.getProvider.mockReturnValue(openProject);
    localElements.elements.mockReturnValue(mockElements);
    localElements.schemas.mockReturnValue([]);
    localElements.timeSystems.mockReturnValue([]);
    localElements.relationships.mockReturnValue([]);
    localElements.customRelationshipTypes.mockReturnValue([]);
    localElements.publishPlans.mockReturnValue([]);
    localElements.loadElements.mockResolvedValue(true);
    localStorage.listMedia.mockResolvedValue([]);
    localSnapshots.getSnapshotsForExport.mockResolvedValue([]);
    documentService.getDocumentContent.mockResolvedValue(null);
    worldbuildingService.getWorldbuildingData.mockResolvedValue(null);
    worldbuildingService.getIdentityData.mockResolvedValue({});
    worldbuildingService.isContentKnown.mockResolvedValue(true);

    // Mock DOM methods to capture the generated blob
    vi.spyOn(URL, 'createObjectURL').mockImplementation(
      (obj: Blob | MediaSource) => {
        if (obj instanceof Blob) {
          capturedBlob = obj;
        }
        return 'blob:test';
      }
    );
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    // Mock the anchor element for download
    const mockAnchor = {
      href: '',
      download: '',
      click: vi.fn(),
      remove: vi.fn(),
    };
    vi.spyOn(document, 'createElement').mockReturnValue(
      mockAnchor as unknown as HTMLElement
    );
    vi.spyOn(document.body, 'appendChild').mockImplementation(
      () => null as unknown as Node
    );

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        ProjectExportService,
        { provide: LoggerService, useValue: logger },
        { provide: ProjectStateService, useValue: projectState },
        { provide: DocumentService, useValue: documentService },
        { provide: WorldbuildingService, useValue: worldbuildingService },
        { provide: LocalProjectElementsService, useValue: localElements },
        { provide: LocalStorageService, useValue: localStorage },
        { provide: LocalSnapshotService, useValue: localSnapshots },
        { provide: ElementSyncProviderFactory, useValue: syncFactory },
        { provide: SnapshotsService, useValue: snapshotsApi },
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        {
          provide: SetupService,
          useValue: { getServerUrl: () => 'https://ink.example' },
        },
        { provide: MediaSyncService, useValue: mediaSync },
        { provide: DocumentRefreshService, useValue: documentRefresh },
      ],
    });

    service = TestBed.inject(ProjectExportService);
    httpMock = TestBed.inject(HttpTestingController);

    // JSZip yields to a timer between chunks; don't wait for real.
    skipTimerWaits();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('initial state', () => {
    it('should initialize with correct default values', () => {
      expect(service.progress().phase).toBe(ExportPhase.Initializing);
      expect(service.progress().progress).toBe(0);
      expect(service.isExporting()).toBe(false);
      expect(service.error()).toBeUndefined();
    });
  });

  describe('exportProject', () => {
    it('should throw error when no project is loaded', async () => {
      projectState.project.mockReturnValue(undefined);

      await expect(service.exportProject()).rejects.toThrow(
        ProjectArchiveError
      );
      await expect(service.exportProject()).rejects.toMatchObject({
        type: ProjectArchiveErrorType.ValidationFailed,
      });
    });

    it('should throw error when project has no username', async () => {
      projectState.project.mockReturnValue({ ...mockProject, username: '' });

      await expect(service.exportProject()).rejects.toThrow(
        ProjectArchiveError
      );
    });

    it('should throw error when project has no slug', async () => {
      projectState.project.mockReturnValue({ ...mockProject, slug: '' });

      await expect(service.exportProject()).rejects.toThrow(
        ProjectArchiveError
      );
    });

    it('should export project successfully in offline mode', async () => {
      await service.exportProject();

      expect(service.isExporting()).toBe(false);
      expect(service.error()).toBeUndefined();
      expect(service.progress().phase).toBe(ExportPhase.Complete);
      expect(service.progress().progress).toBe(100);
    });

    it('keeps the sidebar pins and the live cover link', async () => {
      const coverSource = {
        type: 'canvas' as const,
        elementId: 'elem-1',
        frameId: 'frame-1',
      };
      projectState.pinnedElementIds.mockReturnValue(['elem-1']);
      projectState.coverSource.mockReturnValue(coverSource);

      await service.exportProject();

      expect(await readJsonFromZip('project.json')).toMatchObject({
        pinnedElementIds: ['elem-1'],
        coverSource,
      });
    });

    it('should set isExporting during export', async () => {
      let wasExporting = false;

      // Check isExporting is set during export
      localStorage.listMedia.mockImplementation(() => {
        wasExporting = service.isExporting();
        return Promise.resolve([]);
      });

      await service.exportProject();

      expect(wasExporting).toBe(true);
      expect(service.isExporting()).toBe(false);
    });

    it('should create ZIP with all required JSON files', async () => {
      await service.exportProject();

      expect(capturedBlob).not.toBeNull();

      // Verify all required files exist in the ZIP
      expect(await fileExistsInZip('manifest.json')).toBe(true);
      expect(await fileExistsInZip('project.json')).toBe(true);
      expect(await fileExistsInZip('elements.json')).toBe(true);
      expect(await fileExistsInZip('documents.json')).toBe(true);
      expect(await fileExistsInZip('worldbuilding.json')).toBe(true);
      expect(await fileExistsInZip('schemas.json')).toBe(true);
      expect(await fileExistsInZip('generators.json')).toBe(true);
      expect(await fileExistsInZip('relationships.json')).toBe(true);
      expect(await fileExistsInZip('relationship-types.json')).toBe(true);
      expect(await fileExistsInZip('tags.json')).toBe(true);
      expect(await fileExistsInZip('publish-plans.json')).toBe(true);
      expect(await fileExistsInZip('media-index.json')).toBe(true);
    });

    it('should include correct manifest data', async () => {
      await service.exportProject();

      const manifest = await readJsonFromZip<ArchiveManifest>('manifest.json');
      // Importable everywhere, as it holds nothing that older versions drop
      expect(manifest.version).toBe(1);
      expect(manifest.projectTitle).toBe(mockProject.title);
      expect(manifest.originalSlug).toBe(mockProject.slug);
      expect(manifest.exportedAt).toBeDefined();
    });

    it('should include correct project data', async () => {
      await service.exportProject();

      const project = await readJsonFromZip<ArchiveProject>('project.json');
      expect(project.title).toBe(mockProject.title);
      expect(project.description).toBe(mockProject.description);
      expect(project.slug).toBe(mockProject.slug);
    });

    it('should include all elements in archive', async () => {
      await service.exportProject();

      const elements =
        await readJsonFromZip<Array<{ id: string; name: string }>>(
          'elements.json'
        );
      expect(elements).toHaveLength(mockElements.length);
      expect(elements[0].id).toBe('elem-1');
      expect(elements[0].name).toBe('Chapter 1');
    });

    it('should export document content for ITEM elements', async () => {
      const docContent = [
        { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] },
      ];
      documentService.getDocumentContent.mockResolvedValue(docContent);

      await service.exportProject();

      expect(documentService.getDocumentContent).toHaveBeenCalledWith(
        'testuser:test-project:elem-2'
      );

      const documents =
        await readJsonFromZip<Array<{ elementId: string; content: unknown }>>(
          'documents.json'
        );
      expect(documents).toHaveLength(1);
      expect(documents[0].elementId).toBe('elem-2');
      expect(documents[0].content).toEqual(docContent);
    });

    it('should export worldbuilding data for CHARACTER elements', async () => {
      const wbData = { name: 'Hero', traits: ['brave'] };
      worldbuildingService.getWorldbuildingData.mockResolvedValue(wbData);

      await service.exportProject();

      expect(worldbuildingService.getWorldbuildingData).toHaveBeenCalledWith(
        'elem-3',
        'testuser',
        'test-project'
      );

      const worldbuilding =
        await readJsonFromZip<Array<{ elementId: string }>>(
          'worldbuilding.json'
        );
      expect(worldbuilding).toHaveLength(1);
      expect(worldbuilding[0].elementId).toBe('elem-3');
    });

    it('should handle document content retrieval errors gracefully', async () => {
      documentService.getDocumentContent.mockRejectedValue(new Error('Failed'));

      await service.exportProject();

      expect(logger.warn).toHaveBeenCalled();
      expect(service.error()).toBeUndefined();
    });

    it('should handle worldbuilding data retrieval errors gracefully', async () => {
      worldbuildingService.getWorldbuildingData.mockRejectedValue(
        new Error('Failed')
      );

      await service.exportProject();

      expect(logger.warn).toHaveBeenCalled();
      expect(service.error()).toBeUndefined();
    });

    it('should include media files in archive', async () => {
      const mediaInfo = {
        mediaId: 'cover',
        mimeType: 'image/jpeg',
        size: 1024,
        filename: 'cover.jpg',
        createdAt: new Date().toISOString(),
      };
      localStorage.listMedia.mockResolvedValue([mediaInfo]);
      localStorage.getMedia.mockResolvedValue(
        new Blob(['test-image-data'], { type: 'image/jpeg' })
      );

      await service.exportProject();

      expect(localStorage.getMedia).toHaveBeenCalledWith(
        'testuser/test-project',
        'cover'
      );

      // Verify the media file exists in the ZIP
      expect(await fileExistsInZip('media/cover.jpg')).toBe(true);
      const mediaBlob = await getBlobFromZip('media/cover.jpg');
      expect(mediaBlob).not.toBeNull();
    });

    it('packs the project it started with when another is opened meanwhile', async () => {
      const lists = {
        'schemas.json': localElements.schemas,
        'time-systems.json': localElements.timeSystems,
        'generators.json': localElements.generators,
        'relationships.json': localElements.relationships,
        'relationship-types.json': localElements.customRelationshipTypes,
        'tags.json': localElements.customTags,
        'element-tags.json': localElements.elementTags,
        'media-tags.json': localElements.mediaTags,
        'publish-plans.json': localElements.publishPlans,
      };
      const open = (id: string) => {
        for (const list of Object.values(lists))
          list.mockReturnValue([{ id }] as never);
        projectState.homePage.mockReturnValue({ id } as never);
      };
      open('mine');
      documentService.getDocumentContent.mockImplementation(() => {
        open('other');
        return Promise.resolve(null);
      });

      await service.exportProject();

      for (const file of Object.keys(lists)) {
        expect(await readJsonFromZip(file), file).toEqual([{ id: 'mine' }]);
      }
      expect(
        await readJsonFromZip<ArchiveProject>('project.json')
      ).toMatchObject({ homePage: { id: 'mine' } });
    });

    it.each([
      ['are of another project', () => Promise.resolve(false)],
      ['could not be read', () => Promise.reject(new Error('Storage error'))],
    ])('makes no archive of lists that %s', async (_what, load) => {
      localElements.loadElements.mockImplementation(load);

      await expect(service.exportProject()).rejects.toMatchObject({
        type: ProjectArchiveErrorType.StorageError,
      });

      expect(capturedBlob).toBeNull();
    });

    it('should set error on failure', async () => {
      localStorage.listMedia.mockRejectedValue(new Error('Storage error'));

      await expect(service.exportProject()).rejects.toThrow();

      expect(service.error()).toBe('Storage error');
    });

    it('should wrap non-ProjectArchiveError in ProjectArchiveError', async () => {
      localStorage.listMedia.mockRejectedValue(new Error('Generic error'));

      await expect(service.exportProject()).rejects.toMatchObject({
        type: ProjectArchiveErrorType.StorageError,
      });
    });

    it('should pass through ProjectArchiveError unchanged', async () => {
      const error = new ProjectArchiveError(
        ProjectArchiveErrorType.NetworkError,
        'No network'
      );
      localStorage.listMedia.mockRejectedValue(error);

      await expect(service.exportProject()).rejects.toMatchObject({
        type: ProjectArchiveErrorType.NetworkError,
      });
    });
  });

  describe('server mode export', () => {
    beforeEach(() => {
      syncFactory.isLocalMode.mockReturnValue(false);
    });

    it('packs what the open project has, not an earlier copy on this device', async () => {
      const lists = {
        'schemas.json': openProject.getSchemas,
        'time-systems.json': openProject.getTimeSystems,
        'generators.json': openProject.getGenerators,
        'relationships.json': openProject.getRelationships,
        'relationship-types.json': openProject.getCustomRelationshipTypes,
        'tags.json': openProject.getCustomTags,
        'element-tags.json': openProject.getElementTags,
        'media-tags.json': openProject.getMediaTags,
        'publish-plans.json': openProject.getPublishPlans,
      };
      for (const list of Object.values(lists))
        list.mockReturnValue([{ id: 'added just now' }] as never);

      await service.exportProject();

      for (const file of Object.keys(lists)) {
        expect(await readJsonFromZip(file), file).toEqual([
          { id: 'added just now' },
        ]);
      }
    });

    it('makes no archive of a project that is still loading', async () => {
      projectState.isLoading.mockReturnValue(true);

      await expect(service.exportProject()).rejects.toMatchObject({
        type: ProjectArchiveErrorType.StorageError,
      });

      expect(capturedBlob).toBeNull();
    });

    it('fetches newer chapters before it packs them', async () => {
      documentService.getDocumentContent.mockResolvedValue(['first draft']);
      documentRefresh.refresh.mockImplementation((_username, _slug, ids) => {
        documentService.getDocumentContent.mockResolvedValue(['second draft']);
        return Promise.resolve(refreshed(true, ids, () => 'current'));
      });

      expect(await service.exportProject()).toEqual(COMPLETE);

      expect(documentRefresh.refresh).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        ['testuser:test-project:elem-2']
      );
      expect(await readJsonFromZip('documents.json')).toEqual([
        { elementId: 'elem-2', content: ['second draft'] },
      ]);
    });

    it('names chapters and entries whose text it cannot get', async () => {
      const chapter = mockElements[1];
      projectState.elements.mockReturnValue([
        { ...chapter, id: 'here', name: 'Here' },
        { ...chapter, id: 'elsewhere', name: 'On another device' },
        { ...chapter, id: 'broken', name: 'Unreadable' },
        mockElements[2],
      ]);
      documentRefresh.refresh.mockImplementation((_username, _slug, ids) =>
        Promise.resolve(
          refreshed(true, ids, id =>
            id.endsWith(':elsewhere') ? 'missing' : 'stored'
          )
        )
      );
      documentService.getDocumentContent.mockImplementation(id =>
        id.endsWith(':broken')
          ? Promise.reject(new Error('storage failed'))
          : Promise.resolve([id])
      );
      worldbuildingService.openElementDocument.mockResolvedValue({
        ydoc: new Y.Doc(),
        provider: null,
        onProvider: () => () => true,
      });
      worldbuildingService.isContentKnown.mockResolvedValue(false);

      expect(await service.exportProject()).toEqual({
        missing: ['On another device', 'Unreadable', 'Hero Character'],
        mayBeOutdated: true,
        mediaIncomplete: false,
      });

      expect(await readJsonFromZip('documents.json')).toEqual([
        { elementId: 'here', content: ['testuser:test-project:here'] },
      ]);
      expect(await readJsonFromZip('worldbuilding.json')).toEqual([]);
    });

    it('takes an entry that the server has nothing for as an empty one', async () => {
      worldbuildingService.getWorldbuildingData.mockResolvedValue({});
      worldbuildingService.openElementDocument.mockResolvedValue({
        ydoc: new Y.Doc(),
        provider: null,
        onProvider: () => () => true,
      });
      worldbuildingService.isContentKnown.mockResolvedValue(true);

      expect(await service.exportProject()).toEqual(COMPLETE);

      expect(await readJsonFromZip('worldbuilding.json')).toHaveLength(1);
    });

    it.each([
      [
        'the project is not connected',
        () =>
          projectState.getSyncState.mockReturnValue(DocumentSyncState.Local),
      ],
      [
        'a chapter could not be fetched',
        () =>
          documentRefresh.refresh.mockImplementation((_username, _slug, ids) =>
            Promise.resolve(refreshed(true, ids, () => 'stored'))
          ),
      ],
      [
        'the versions could not be fetched',
        () =>
          snapshotsApi.listProjectSnapshots.mockReturnValue(
            throwError(() => new Error('500'))
          ),
      ],
    ])('says that changes may be missing when %s', async (_when, happens) => {
      happens();

      expect(await service.exportProject()).toEqual({
        ...COMPLETE,
        mayBeOutdated: true,
      });
    });

    it('asks a server that is out of reach for nothing more', async () => {
      documentRefresh.refresh.mockImplementation((_username, _slug, ids) =>
        Promise.resolve(refreshed(false, ids, () => 'stored'))
      );

      expect(await service.exportProject()).toEqual({
        missing: [],
        mayBeOutdated: true,
        mediaIncomplete: true,
      });

      expect(mediaSync.checkSyncStatus).not.toHaveBeenCalled();
      expect(snapshotsApi.listProjectSnapshots).not.toHaveBeenCalled();
    });

    it('does not look for a cover when the project has none', async () => {
      await service.exportProject();

      expect(localStorage.hasMedia).not.toHaveBeenCalled();
      httpMock.expectNone(({ url }) => url.includes('/cover'));
    });

    it('packs media that was only on the server', async () => {
      const image = new Blob(['png'], { type: 'image/png' });
      mediaSync.downloadAllFromServer.mockImplementation(() => {
        localStorage.listMedia.mockResolvedValue([
          {
            mediaId: 'map',
            mimeType: 'image/png',
            size: 3,
            createdAt: '2024-01-01',
            filename: 'map.png',
          },
        ]);
        localStorage.getMedia.mockResolvedValue(image);
        return Promise.resolve();
      });

      const result = await service.exportProject();

      expect(mediaSync.checkSyncStatus).toHaveBeenCalledWith(
        'testuser/test-project'
      );
      const index =
        await readJsonFromZip<Array<{ mediaId: string }>>('media-index.json');
      expect(index.map(m => m.mediaId)).toEqual(['map']);
      expect(result).toEqual(COMPLETE);
    });

    it('still exports, and says so, when media cannot be downloaded', async () => {
      mediaSync.downloadAllFromServer.mockRejectedValue(new Error('404'));

      const result = await service.exportProject();

      expect(service.progress().phase).toBe(ExportPhase.Complete);
      expect(result).toEqual({ ...COMPLETE, mediaIncomplete: true });
    });

    it('packs the project it started with when another is opened meanwhile', async () => {
      projectState.pinnedElementIds.mockReturnValue(['mine']);
      projectState.elements.mockReturnValue([
        { ...mockElements[0], id: 'mine' },
      ]);
      mediaSync.downloadAllFromServer.mockImplementation(() => {
        projectState.pinnedElementIds.mockReturnValue(['other']);
        projectState.elements.mockReturnValue([
          { ...mockElements[0], id: 'other' },
        ]);
        return Promise.resolve();
      });

      await service.exportProject();

      const project = await readJsonFromZip<{ pinnedElementIds: string[] }>(
        'project.json'
      );
      expect(project.pinnedElementIds).toEqual(['mine']);
      const elements = await readJsonFromZip<Element[]>('elements.json');
      expect(elements.map(e => e.id)).toEqual(['mine']);
    });

    it("packs a canvas's current drawing, not the copy in its metadata", async () => {
      const saved = JSON.stringify({ layers: [{ id: 'saved' }], objects: [] });
      const canvas = (id: string): Element => ({
        ...mockElements[0],
        id,
        type: ElementType.Canvas,
        metadata: { canvasConfig: saved },
      });
      projectState.elements.mockReturnValue([
        canvas('drawn'),
        canvas('never-opened'),
        { ...mockElements[0], id: 'town', type: ElementType.Worldbuilding },
      ]);
      projectState.listCanvasIds.mockReturnValue([
        'drawn',
        'never-opened',
        'town#map',
      ]);
      projectState.getCanvasContents.mockImplementation((id: string) =>
        id === 'never-opened'
          ? null
          : ({ layers: [{ id: `live ${id}` }], objects: [] } as never)
      );

      await service.exportProject();

      const elements = await readJsonFromZip<Element[]>('elements.json');
      const live = (id: string) =>
        JSON.stringify({ layers: [{ id: `live ${id}` }], objects: [] });
      expect(elements.map(e => e.metadata)).toEqual([
        { canvasConfig: live('drawn') },
        { canvasConfig: saved },
        { 'canvasConfig#map': live('town#map') },
      ]);
    });

    it('downloads a missing cover under its media id', async () => {
      projectState.project.mockReturnValue({
        ...mockProject,
        coverImage: 'cover-123.jpg',
      });
      localStorage.hasMedia.mockResolvedValue(false);
      const cover = new Blob(['jpeg'], { type: 'image/jpeg' });

      const isExported = service.exportProject();
      await vi.waitFor(() =>
        httpMock
          .expectOne(
            'https://ink.example/api/v1/projects/testuser/test-project/cover?v=cover-123'
          )
          .flush(cover)
      );
      await isExported;

      expect(localStorage.hasMedia).toHaveBeenCalledWith(
        'testuser/test-project',
        'cover-123'
      );
      expect(localStorage.saveMedia).toHaveBeenCalledWith(
        'testuser/test-project',
        'cover-123',
        cover,
        'cover-123.jpg'
      );
    });
  });

  describe('progress tracking', () => {
    it('should update progress through all phases', async () => {
      await service.exportProject();

      expect(service.progress().phase).toBe(ExportPhase.Complete);
    });
  });

  describe('getExtensionFromMimeType', () => {
    it('should return correct extensions for known mime types', async () => {
      const mediaList = [
        {
          mediaId: 'img1',
          mimeType: 'image/jpeg',
          size: 100,
          filename: 'test.jpg',
          createdAt: new Date().toISOString(),
        },
        {
          mediaId: 'img2',
          mimeType: 'image/png',
          size: 100,
          filename: 'test.png',
          createdAt: new Date().toISOString(),
        },
        {
          mediaId: 'img3',
          mimeType: 'image/gif',
          size: 100,
          filename: 'test.gif',
          createdAt: new Date().toISOString(),
        },
        {
          mediaId: 'img4',
          mimeType: 'image/webp',
          size: 100,
          filename: 'test.webp',
          createdAt: new Date().toISOString(),
        },
        {
          mediaId: 'published-book',
          mimeType: 'text/markdown',
          size: 100,
          filename: 'book.md',
          createdAt: new Date().toISOString(),
        },
      ];
      localStorage.listMedia.mockResolvedValue(mediaList);
      localStorage.getMedia.mockResolvedValue(
        new Blob(['test-image'], { type: 'image/jpeg' })
      );

      await service.exportProject();

      // Verify all media files have correct extensions in the ZIP
      expect(await fileExistsInZip('media/img1.jpg')).toBe(true);
      expect(await fileExistsInZip('media/img2.png')).toBe(true);
      expect(await fileExistsInZip('media/img3.gif')).toBe(true);
      expect(await fileExistsInZip('media/img4.webp')).toBe(true);
      expect(await fileExistsInZip('media/published-book.md')).toBe(true);
    });
  });

  describe('snapshots export', () => {
    it('should include snapshots in archive when present', async () => {
      const mockSnapshots = [
        {
          id: 'testuser/test-project:elem-2:snap-uuid',
          projectKey: 'testuser/test-project',
          documentId: 'elem-2',
          name: 'Draft 1',
          xmlContent: '<doc><p>Hello World</p></doc>',
          createdAt: new Date().toISOString(),
          synced: false,
        },
      ];
      localSnapshots.getSnapshotsForExport.mockResolvedValue(mockSnapshots);

      await service.exportProject();

      expect(await fileExistsInZip('snapshots.json')).toBe(true);
      const snapshots =
        await readJsonFromZip<Array<{ documentId: string }>>('snapshots.json');
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0].documentId).toBe('elem-2');
    });

    it('leaves out the snapshots of what is in the Trash or was deleted', async () => {
      openProject.getSchemas.mockReturnValue([
        { id: 'character-v1', name: 'Character' },
      ] as never);
      syncFactory.isLocalMode.mockReturnValue(false);
      // An imported id that looks like the address of another element
      const imported = 'from:an:archive';
      projectState.elements.mockReturnValue([
        ...mockElements,
        { ...mockElements[1], id: imported },
      ]);
      const importedInTrash = 'from:an:elem-2';
      projectState.trashedElementIds.mockReturnValue(
        new Set([importedInTrash])
      );
      const snapshotOf = (documentId: string) => ({
        id: `testuser/test-project:${documentId}:uuid`,
        projectKey: 'testuser/test-project',
        documentId,
        name: `Version of ${documentId}`,
        xmlContent: `<doc><p>${documentId}</p></doc>`,
        createdAt: '2026-01-01T00:00:00.000Z',
        synced: false,
      });
      // The app files its own snapshots under the whole address
      localSnapshots.getSnapshotsForExport.mockResolvedValue([
        snapshotOf('deleted'),
        snapshotOf('testuser:test-project:deleted'),
        snapshotOf('elem-2'),
        snapshotOf('testuser:test-project:elem-3'),
        snapshotOf(imported),
        snapshotOf(importedInTrash),
        snapshotOf('template:character-v1'),
        snapshotOf('template:deleted'),
      ]);
      snapshotsApi.listProjectSnapshots.mockReturnValue(
        of([
          { ...snapshotOf('testuser:test-project:deleted'), id: 'srv-1' },
        ]) as never
      );

      await service.exportProject();

      expect(snapshotsApi.getProjectSnapshot).not.toHaveBeenCalled();
      const snapshots =
        await readJsonFromZip<{ documentId: string }[]>('snapshots.json');
      expect(snapshots.map(s => s.documentId)).toEqual([
        'elem-2',
        'testuser:test-project:elem-3',
        imported,
        'template:character-v1',
      ]);
    });

    it('should not include snapshots.json when no snapshots exist', async () => {
      localSnapshots.getSnapshotsForExport.mockResolvedValue([]);

      await service.exportProject();

      expect(await fileExistsInZip('snapshots.json')).toBe(false);
    });

    it.each([
      ['Cloud Sync has not brought yet', true],
      ['this browser cannot read', false],
    ])('names an entry that %s', async (_what, isCloudMode) => {
      syncFactory.isCloudMode.mockReturnValue(isCloudMode);
      worldbuildingService.openElementDocument.mockResolvedValue({
        ydoc: new Y.Doc(),
        provider: null,
        onProvider: () => () => true,
      });
      worldbuildingService.isContentKnown.mockResolvedValue(false);

      expect(await service.exportProject()).toEqual({
        ...COMPLETE,
        missing: ['Hero Character'],
      });
    });

    it('does not ask the server for snapshots in local mode', async () => {
      syncFactory.isLocalMode.mockReturnValue(true);
      localSnapshots.getSnapshotsForExport.mockResolvedValue([]);

      await service.exportProject();

      expect(snapshotsApi.listProjectSnapshots).not.toHaveBeenCalled();
    });

    it('merges server-only snapshots in server mode and skips ones already local', async () => {
      syncFactory.isLocalMode.mockReturnValue(false);
      localSnapshots.getSnapshotsForExport.mockResolvedValue([
        {
          id: 'testuser/test-project:elem-2:local-uuid',
          projectKey: 'testuser/test-project',
          documentId: 'elem-2',
          name: 'Local and synced',
          xmlContent: '<doc/>',
          createdAt: '2026-01-02T00:00:00.000Z',
          synced: true,
          serverId: 'srv-1',
        },
      ]);
      snapshotsApi.listProjectSnapshots.mockReturnValue(
        of([
          {
            id: 'srv-1',
            documentId: 'elem-2',
            name: 'Local and synced',
            createdAt: '2026-01-02T00:00:00.000Z',
          },
          {
            id: 'srv-2',
            documentId: 'elem-3',
            name: 'Taken on another device',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ]) as never
      );
      snapshotsApi.getProjectSnapshot.mockReturnValue(
        of({
          id: 'srv-2',
          documentId: 'elem-3',
          name: 'Taken on another device',
          description: 'from server',
          xmlContent: '<doc><p>Server</p></doc>',
          wordCount: 1,
          createdAt: '2026-01-01T00:00:00.000Z',
        }) as never
      );

      await service.exportProject();

      expect(snapshotsApi.getProjectSnapshot).toHaveBeenCalledTimes(1);
      expect(snapshotsApi.getProjectSnapshot).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        'srv-2'
      );
      const snapshots =
        await readJsonFromZip<
          Array<{ documentId: string; name: string; xmlContent: string }>
        >('snapshots.json');
      expect(snapshots.map(s => s.documentId)).toEqual(['elem-3', 'elem-2']);
      expect(snapshots[0].xmlContent).toBe('<doc><p>Server</p></doc>');
    });

    it('falls back to local snapshots when the server is unreachable', async () => {
      syncFactory.isLocalMode.mockReturnValue(false);
      localSnapshots.getSnapshotsForExport.mockResolvedValue([
        {
          id: 'testuser/test-project:elem-2:local-uuid',
          projectKey: 'testuser/test-project',
          documentId: 'elem-2',
          name: 'Local only',
          xmlContent: '<doc/>',
          createdAt: '2026-01-02T00:00:00.000Z',
          synced: false,
        },
      ]);
      snapshotsApi.listProjectSnapshots.mockReturnValue(
        throwError(() => new Error('offline'))
      );

      await service.exportProject();

      const snapshots =
        await readJsonFromZip<Array<{ name: string }>>('snapshots.json');
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0].name).toBe('Local only');
    });
  });

  describe('schemas and relationships export', () => {
    it('should include schemas in archive', async () => {
      const mockSchemas = [
        {
          id: 'schema-1',
          name: 'Character Template',
          icon: 'person',
          description: 'A character',
          version: 1,
          tabs: [],
        },
      ] as ElementTypeSchema[];
      localElements.schemas.mockReturnValue(mockSchemas);

      await service.exportProject();

      const schemas =
        await readJsonFromZip<Array<{ id: string }>>('schemas.json');
      expect(schemas).toHaveLength(1);
      expect(schemas[0].id).toBe('schema-1');
    });

    it('should include relationships in archive', async () => {
      const now = new Date().toISOString();
      const mockRelationships = [
        {
          id: 'rel-1',
          sourceElementId: 'elem-1',
          targetElementId: 'elem-2',
          relationshipTypeId: 'REFERENCE',
          createdAt: now,
          updatedAt: now,
        },
      ] as ElementRelationship[];
      localElements.relationships.mockReturnValue(mockRelationships);

      await service.exportProject();

      const relationships =
        await readJsonFromZip<Array<{ id: string }>>('relationships.json');
      expect(relationships).toHaveLength(1);
      expect(relationships[0].id).toBe('rel-1');
    });

    it('reads the Trash once, before gathering, and keeps exported elements', async () => {
      const now = new Date().toISOString();
      // elem-1 has a stale Trash entry (an older build restored it); the
      // Trash changes while the export runs.
      projectState.trashedElementIds
        .mockReturnValueOnce(new Set(['elem-1', 'trashed-1']))
        .mockReturnValue(new Set(['elem-2']));
      localElements.relationships.mockReturnValue([
        {
          id: 'rel-live',
          sourceElementId: 'elem-1',
          targetElementId: 'elem-2',
          relationshipTypeId: 'REFERENCE',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'rel-trashed',
          sourceElementId: 'elem-2',
          targetElementId: 'trashed-1',
          relationshipTypeId: 'REFERENCE',
          createdAt: now,
          updatedAt: now,
        },
      ] as ElementRelationship[]);

      await service.exportProject();

      expect(projectState.trashedElementIds).toHaveBeenCalledTimes(1);
      const relationships =
        await readJsonFromZip<Array<{ id: string }>>('relationships.json');
      expect(relationships.map(r => r.id)).toEqual(['rel-live']);
    });

    it("includes the project's own home page", async () => {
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
      projectState.homePage.mockReturnValue(homePage);

      await service.exportProject();

      const project = await readJsonFromZip<{ homePage?: unknown }>(
        'project.json'
      );
      expect(project.homePage).toEqual(homePage);
    });

    it('leaves out relationships and tags of elements in the Trash', async () => {
      const now = new Date().toISOString();
      projectState.trashedElementIds.mockReturnValue(new Set(['trashed-1']));
      localElements.relationships.mockReturnValue([
        {
          id: 'rel-live',
          sourceElementId: 'elem-1',
          targetElementId: 'elem-2',
          relationshipTypeId: 'REFERENCE',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'rel-trashed',
          sourceElementId: 'elem-1',
          targetElementId: 'trashed-1',
          relationshipTypeId: 'REFERENCE',
          createdAt: now,
          updatedAt: now,
        },
      ] as ElementRelationship[]);
      localElements.elementTags.mockReturnValue([
        { id: 't1', elementId: 'elem-1', tagId: 'tag', createdAt: now },
        { id: 't2', elementId: 'trashed-1', tagId: 'tag', createdAt: now },
      ]);
      localElements.mediaTags.mockReturnValue([
        { id: 'm1', mediaId: 'img', elementId: 'trashed-1', createdAt: now },
      ]);

      await service.exportProject();

      const relationships =
        await readJsonFromZip<Array<{ id: string }>>('relationships.json');
      expect(relationships.map(r => r.id)).toEqual(['rel-live']);
      const elementTags =
        await readJsonFromZip<Array<{ id: string }>>('element-tags.json');
      expect(elementTags.map(t => t.id)).toEqual(['t1']);
      const mediaTags =
        await readJsonFromZip<Array<{ id: string }>>('media-tags.json');
      expect(mediaTags).toEqual([]);
    });

    it('should include custom relationship types in archive', async () => {
      const mockTypes = [
        {
          id: 'type-1',
          name: 'Custom Type',
          inverseLabel: 'Custom Inverse',
          showInverse: true,
          category: RelationshipCategory.Social,
          isBuiltIn: false,
          sourceEndpoint: { allowedSchemas: [] },
          targetEndpoint: { allowedSchemas: [] },
        },
      ] as RelationshipTypeDefinition[];
      localElements.customRelationshipTypes.mockReturnValue(mockTypes);

      await service.exportProject();

      const types = await readJsonFromZip<Array<{ id: string }>>(
        'relationship-types.json'
      );
      expect(types).toHaveLength(1);
      expect(types[0].id).toBe('type-1');
    });

    it('should include tags in archive', async () => {
      const mockTags = [
        {
          id: 'tag-1',
          name: 'Custom Tag',
          icon: 'star',
          color: '#FF5722',
        },
      ];
      localElements.customTags.mockReturnValue(mockTags);

      await service.exportProject();

      const tags = await readJsonFromZip<Array<{ id: string }>>('tags.json');
      expect(tags).toHaveLength(1);
      expect(tags[0].id).toBe('tag-1');
    });

    it('should include publish plans in archive', async () => {
      const now = new Date().toISOString();
      const mockPlans: PublishPlan[] = [
        {
          id: 'plan-1',
          name: 'Blog Post',
          format: PublishFormat.EPUB,
          createdAt: now,
          updatedAt: now,
          metadata: { ...DEFAULT_PUBLISH_METADATA, title: 'Test' },
          items: [],
          options: DEFAULT_PUBLISH_OPTIONS,
          styles: createDefaultPublishStyles(),
        },
      ];
      localElements.publishPlans.mockReturnValue(mockPlans);

      await service.exportProject();

      const plans =
        await readJsonFromZip<Array<{ id: string }>>('publish-plans.json');
      expect(plans).toHaveLength(1);
      expect(plans[0].id).toBe('plan-1');
    });
  });

  describe('identity merge error handling', () => {
    it('should still export worldbuilding data when getIdentityData fails', async () => {
      const wbData = { name: 'Hero', traits: ['brave'] };
      worldbuildingService.getWorldbuildingData.mockResolvedValue(wbData);
      worldbuildingService.getIdentityData.mockRejectedValue(
        new Error('Identity fetch failed')
      );

      await service.exportProject();

      const worldbuilding =
        await readJsonFromZip<
          Array<{ elementId: string; data: Record<string, unknown> }>
        >('worldbuilding.json');
      expect(worldbuilding).toHaveLength(1);
      expect(worldbuilding[0].elementId).toBe('elem-3');
      expect(worldbuilding[0].data).toHaveProperty('name', 'Hero');
      expect(logger.warn).toHaveBeenCalledWith(
        'ProjectExport',
        expect.stringContaining('Failed to get identity data'),
        expect.any(Error)
      );
    });

    it('should merge identity image into worldbuilding data when available', async () => {
      const wbData = { name: 'Hero' };
      worldbuildingService.getWorldbuildingData.mockResolvedValue(wbData);
      worldbuildingService.getIdentityData.mockResolvedValue({
        image: 'media://hero-portrait',
        description: 'A brave hero',
      });

      await service.exportProject();

      const worldbuilding =
        await readJsonFromZip<
          Array<{ elementId: string; data: Record<string, unknown> }>
        >('worldbuilding.json');
      expect(worldbuilding).toHaveLength(1);
      expect(worldbuilding[0].data).toHaveProperty(
        'image',
        'media://hero-portrait'
      );
      expect(worldbuilding[0].data).toHaveProperty(
        'description',
        'A brave hero'
      );
    });

    it('should export the identity appearance alongside the element data', async () => {
      const appearance = {
        content: {
          type: 'gradient' as const,
          mode: 'manual' as const,
          light: 'linear-gradient(160deg, #ffffff 0%, #eeeeee 100%)',
          dark: 'linear-gradient(160deg, #000000 0%, #111111 100%)',
        },
      };
      worldbuildingService.getWorldbuildingData.mockResolvedValue({
        name: 'Hero',
      });
      worldbuildingService.getIdentityData.mockResolvedValue({ appearance });

      await service.exportProject();

      const worldbuilding =
        await readJsonFromZip<
          Array<{ data: Record<string, unknown>; appearance?: unknown }>
        >('worldbuilding.json');
      expect(worldbuilding[0].appearance).toEqual(appearance);
      expect(worldbuilding[0].data).not.toHaveProperty('appearance');
    });

    it('should export the text of prose tabs', async () => {
      const ydoc = new Y.Doc();
      const prose = { journal: '<paragraph>Day one</paragraph>' };
      writeProseTabs(ydoc, prose);
      worldbuildingService.getWorldbuildingData.mockResolvedValue({
        name: 'Hero',
      });
      worldbuildingService.openElementDocument.mockResolvedValue({
        ydoc,
        provider: null,
        onProvider: () => () => {},
      });

      await service.exportProject();

      const worldbuilding =
        await readJsonFromZip<Array<{ prose?: unknown }>>('worldbuilding.json');
      expect(worldbuilding[0].prose).toEqual(prose);
      const manifest = await readJsonFromZip<ArchiveManifest>('manifest.json');
      expect(manifest.version).toBe(2);
    });

    it('should omit the prose key when no prose tab has text', async () => {
      worldbuildingService.getWorldbuildingData.mockResolvedValue({
        name: 'Hero',
      });
      worldbuildingService.openElementDocument.mockResolvedValue({
        ydoc: new Y.Doc(),
        provider: null,
        onProvider: () => () => {},
      });

      await service.exportProject();

      const worldbuilding =
        await readJsonFromZip<Array<Record<string, unknown>>>(
          'worldbuilding.json'
        );
      expect(worldbuilding[0]).not.toHaveProperty('prose');
    });

    it('should carry tab canvases in the element metadata', async () => {
      const metadata = { 'canvasConfig#map%20tab': '{"layers":[]}' };
      localElements.elements.mockReturnValue([
        { ...mockElements[2], metadata },
      ]);
      worldbuildingService.getWorldbuildingData.mockResolvedValue({});

      await service.exportProject();

      const elements =
        await readJsonFromZip<Array<{ metadata: unknown }>>('elements.json');
      expect(elements[0].metadata).toEqual(metadata);
      const manifest = await readJsonFromZip<ArchiveManifest>('manifest.json');
      expect(manifest.version).toBe(2);
    });

    it('should omit the appearance key when the element has none', async () => {
      worldbuildingService.getWorldbuildingData.mockResolvedValue({
        name: 'Hero',
      });
      worldbuildingService.getIdentityData.mockResolvedValue({});

      await service.exportProject();

      const worldbuilding =
        await readJsonFromZip<Array<Record<string, unknown>>>(
          'worldbuilding.json'
        );
      expect(worldbuilding[0]).not.toHaveProperty('appearance');
    });

    it('should keep the identity apart from a field with the same name', async () => {
      const identity = { description: 'Identity description' };
      worldbuildingService.getWorldbuildingData.mockResolvedValue({
        name: 'Hero',
        description: 'Original description',
      });
      worldbuildingService.getIdentityData.mockResolvedValue(identity);

      await service.exportProject();

      const [entry] =
        await readJsonFromZip<ArchiveWorldbuildingData[]>('worldbuilding.json');
      expect(entry.data['description']).toBe('Original description');
      expect(entry.identity).toEqual(identity);
    });

    it.each(['the project', 'its own copy'])(
      'should replace old copies of the identity by the template of %s',
      async where => {
        const template: ElementTypeSchema = {
          id: 'hero-v1',
          name: 'Hero',
          icon: 'person',
          description: '',
          version: 1,
          tabs: [],
        };
        if (where === 'the project') {
          localElements.schemas.mockReturnValue([template]);
        } else {
          worldbuildingService.getElementSchemaCopy.mockResolvedValue({
            schema: template,
            baseHash: 'hash',
          });
        }
        worldbuildingService.getWorldbuildingData.mockResolvedValue({
          schemaId: 'hero-v1',
          description: 'From the day it was imported',
          image: 'media://taken-off',
        });
        worldbuildingService.getIdentityData.mockResolvedValue({
          description: 'Rewritten since',
        });

        await service.exportProject();

        const [entry] =
          await readJsonFromZip<ArchiveWorldbuildingData[]>(
            'worldbuilding.json'
          );
        expect(entry.data).toEqual({
          schemaId: 'hero-v1',
          description: 'Rewritten since',
        });
        expect(entry.identity).toEqual({ description: 'Rewritten since' });
      }
    );
  });
});
