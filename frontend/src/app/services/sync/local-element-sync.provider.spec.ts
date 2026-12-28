import {
  provideZonelessChangeDetection,
  signal,
  type WritableSignal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element, ElementType } from '@inkweld/index';
import { tabCanvasId } from '@models/canvas-edit';
import {
  type ElementRelationship,
  RelationshipCategory,
  type RelationshipTypeDefinition,
} from '@models/element-ref.model';
import { createDefaultPublishStyles } from '@models/publish-style';
import { type ElementTag, type TagDefinition } from '@models/tag.model';
import { type TrashEntry } from '@models/trash';
import { BehaviorSubject, Subject } from 'rxjs';
import { vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { DocumentSyncState } from '../../models/document-sync-state';
import { type Generator } from '../../models/generator';
import { type MediaProjectTag } from '../../models/media-project-tag.model';
import { type MediaTag } from '../../models/media-tag.model';
import {
  ChapterNumbering,
  PublishFormat,
  type PublishPlan,
} from '../../models/publish-plan';
import { type ElementTypeSchema } from '../../models/schema-types';
import { type TimeSystem } from '../../models/time-system';
import { LoggerService } from '../core/logger.service';
import { LocalProjectElementsService } from '../local/local-project-elements.service';
import { type ProjectMeta } from './element-sync-provider.interface';
import { LocalElementSyncProvider } from './local-element-sync.provider';

describe('LocalElementSyncProvider', () => {
  let provider: LocalElementSyncProvider;
  let mockOfflineElementsService: {
    loadElements: ReturnType<typeof vi.fn>;
    elements: ReturnType<typeof vi.fn>;
    publishPlans: ReturnType<typeof vi.fn>;
    relationships: ReturnType<typeof vi.fn>;
    customRelationshipTypes: ReturnType<typeof vi.fn>;
    schemas: ReturnType<typeof vi.fn>;
    timeSystems: ReturnType<typeof vi.fn>;
    generators: ReturnType<typeof vi.fn>;
    elementTags: ReturnType<typeof vi.fn>;
    customTags: ReturnType<typeof vi.fn>;
    mediaTags: ReturnType<typeof vi.fn>;
    mediaProjectTags: ReturnType<typeof vi.fn>;
    trash: ReturnType<typeof vi.fn>;
    projectMeta: ReturnType<typeof vi.fn>;
    saveElements: ReturnType<typeof vi.fn>;
    savePublishPlans: ReturnType<typeof vi.fn>;
    saveRelationships: ReturnType<typeof vi.fn>;
    saveCustomRelationshipTypes: ReturnType<typeof vi.fn>;
    saveSchemas: ReturnType<typeof vi.fn>;
    saveTimeSystems: ReturnType<typeof vi.fn>;
    saveGenerators: ReturnType<typeof vi.fn>;
    saveElementTags: ReturnType<typeof vi.fn>;
    saveCustomTags: ReturnType<typeof vi.fn>;
    saveMediaTags: ReturnType<typeof vi.fn>;
    saveMediaProjectTags: ReturnType<typeof vi.fn>;
    saveTrash: ReturnType<typeof vi.fn>;
    saveProjectMeta: ReturnType<typeof vi.fn>;
    closeConnection: ReturnType<typeof vi.fn>;
    _elementsSubject: BehaviorSubject<Element[]>;
    _publishPlansSubject: BehaviorSubject<PublishPlan[]>;
    _relationshipsSubject: BehaviorSubject<ElementRelationship[]>;
    _customTypesSubject: BehaviorSubject<RelationshipTypeDefinition[]>;
    _schemasSubject: BehaviorSubject<ElementTypeSchema[]>;
    _timeSystemsSubject: BehaviorSubject<TimeSystem[]>;
    _generatorsSubject: BehaviorSubject<Generator[]>;
    _elementTagsSubject: BehaviorSubject<ElementTag[]>;
    _customTagsSubject: BehaviorSubject<TagDefinition[]>;
    _mediaTagsSubject: BehaviorSubject<MediaTag[]>;
    _mediaProjectTagsSubject: BehaviorSubject<MediaProjectTag[]>;
    _projectMetaSubject: BehaviorSubject<ProjectMeta | undefined>;
    _errorsSubject: Subject<string>;
  };
  let mockLoggerService: {
    debug: ReturnType<typeof vi.fn>;
    info: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
    group: ReturnType<typeof vi.fn>;
  };

  const mockElement: Element = {
    id: 'elem-1',
    name: 'Test Element',
    type: ElementType.Folder,
    parentId: null,
    level: 0,
    order: 0,
    expandable: true,
    version: 0,
    metadata: {},
  };
  const mockPublishPlan: PublishPlan = {
    id: 'plan-1',
    name: 'Default Export',
    format: PublishFormat.HTML,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    metadata: {
      title: 'Default Export',
      author: 'Test Author',
      language: 'en',
    },
    items: [],
    options: {
      chapterNumbering: ChapterNumbering.None,
      sceneBreakText: '* * *',
      includeWordCounts: false,
      includeToc: true,
      includeCover: false,
    },
    styles: createDefaultPublishStyles(),
  };
  const mockRelationship: ElementRelationship = {
    id: 'relationship-1',
    sourceElementId: 'elem-1',
    targetElementId: 'elem-2',
    relationshipTypeId: 'ally',
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
  };
  const mockRelationshipType: RelationshipTypeDefinition = {
    id: 'ally',
    name: 'Ally',
    inverseLabel: 'Allied with',
    showInverse: true,
    category: RelationshipCategory.Social,
    isBuiltIn: false,
    sourceEndpoint: { allowedSchemas: [] },
    targetEndpoint: { allowedSchemas: [] },
  };
  const mockSchema: ElementTypeSchema = {
    id: 'schema-1',
    name: 'Character',
    icon: 'person',
    description: 'Character schema',
    version: 1,
    tabs: [],
  };
  const mockElementTag: ElementTag = {
    id: 'element-tag-1',
    elementId: 'elem-1',
    tagId: 'tag-1',
    createdAt: '2025-01-01T00:00:00.000Z',
  };
  const mockCustomTag: TagDefinition = {
    id: 'tag-1',
    name: 'Important',
    icon: 'label',
    color: '#ff0000',
  };
  const mockProjectMeta: ProjectMeta = {
    name: 'Project Title',
    description: 'Project Description',
    coverMediaId: 'cover-1',
    updatedAt: '2025-01-01T00:00:00.000Z',
  };

  beforeEach(() => {
    const elementsSubject = new BehaviorSubject<Element[]>([]);
    const publishPlansSubject = new BehaviorSubject<PublishPlan[]>([]);
    const relationshipsSubject = new BehaviorSubject<ElementRelationship[]>([]);
    const customTypesSubject = new BehaviorSubject<
      RelationshipTypeDefinition[]
    >([]);
    const schemasSubject = new BehaviorSubject<ElementTypeSchema[]>([]);
    const timeSystemsSubject = new BehaviorSubject<TimeSystem[]>([]);
    const generatorsSubject = new BehaviorSubject<Generator[]>([]);
    const elementTagsSubject = new BehaviorSubject<ElementTag[]>([]);
    const customTagsSubject = new BehaviorSubject<TagDefinition[]>([]);
    const mediaTagsSubject = new BehaviorSubject<MediaTag[]>([]);
    const mediaProjectTagsSubject = new BehaviorSubject<MediaProjectTag[]>([]);
    const projectMetaSubject = new BehaviorSubject<ProjectMeta | undefined>(
      undefined
    );
    const errorsSubject = new Subject<string>();

    mockOfflineElementsService = {
      loadElements: vi.fn().mockResolvedValue(undefined),
      elements: vi.fn(() => elementsSubject.getValue()),
      publishPlans: vi.fn(() => publishPlansSubject.getValue()),
      relationships: vi.fn(() => relationshipsSubject.getValue()),
      customRelationshipTypes: vi.fn(() => customTypesSubject.getValue()),
      schemas: vi.fn(() => schemasSubject.getValue()),
      timeSystems: vi.fn(() => timeSystemsSubject.getValue()),
      generators: vi.fn(() => generatorsSubject.getValue()),
      elementTags: vi.fn(() => elementTagsSubject.getValue()),
      customTags: vi.fn(() => customTagsSubject.getValue()),
      mediaTags: vi.fn(() => mediaTagsSubject.getValue()),
      mediaProjectTags: vi.fn(() => mediaProjectTagsSubject.getValue()),
      trash: vi.fn(() => []),
      projectMeta: vi.fn(() => projectMetaSubject.getValue()),
      saveElements: vi.fn().mockResolvedValue(undefined),
      savePublishPlans: vi.fn().mockResolvedValue(undefined),
      saveRelationships: vi.fn().mockResolvedValue(undefined),
      saveCustomRelationshipTypes: vi.fn().mockResolvedValue(undefined),
      saveSchemas: vi.fn().mockResolvedValue(undefined),
      saveTimeSystems: vi.fn().mockResolvedValue(undefined),
      saveGenerators: vi.fn().mockResolvedValue(undefined),
      saveElementTags: vi.fn().mockResolvedValue(undefined),
      saveCustomTags: vi.fn().mockResolvedValue(undefined),
      saveMediaTags: vi.fn().mockResolvedValue(undefined),
      saveMediaProjectTags: vi.fn().mockResolvedValue(undefined),
      saveTrash: vi.fn().mockResolvedValue(undefined),
      saveProjectMeta: vi.fn().mockResolvedValue(undefined),
      closeConnection: vi.fn().mockResolvedValue(undefined),
      _elementsSubject: elementsSubject,
      _publishPlansSubject: publishPlansSubject,
      _relationshipsSubject: relationshipsSubject,
      _customTypesSubject: customTypesSubject,
      _schemasSubject: schemasSubject,
      _timeSystemsSubject: timeSystemsSubject,
      _generatorsSubject: generatorsSubject,
      _elementTagsSubject: elementTagsSubject,
      _customTagsSubject: customTagsSubject,
      _mediaTagsSubject: mediaTagsSubject,
      _mediaProjectTagsSubject: mediaProjectTagsSubject,
      _projectMetaSubject: projectMetaSubject,
      _errorsSubject: errorsSubject,
    };

    mockLoggerService = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      group: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        LocalElementSyncProvider,
        {
          provide: LocalProjectElementsService,
          useValue: mockOfflineElementsService,
        },
        { provide: LoggerService, useValue: mockLoggerService },
      ],
    });

    provider = TestBed.inject(LocalElementSyncProvider);
  });

  describe('Initial State', () => {
    it('should start with Unavailable sync state', () => {
      expect(provider.getSyncState()).toBe(DocumentSyncState.Unavailable);
    });

    it('should start with empty elements', () => {
      expect(provider.getElements()).toEqual([]);
    });

    it('should start disconnected', () => {
      expect(provider.isConnected()).toBe(false);
    });
  });

  describe('connect()', () => {
    const config = {
      username: 'testuser',
      slug: 'test-project',
    };

    it('should connect successfully', async () => {
      const result = await provider.connect(config);

      expect(result.success).toBe(true);
      expect(result.error).toBeUndefined();
    });

    it('should load elements from offline storage', async () => {
      await provider.connect(config);

      expect(mockOfflineElementsService.loadElements).toHaveBeenCalledWith(
        'testuser',
        'test-project'
      );
    });

    it('should update sync state to Offline', async () => {
      await provider.connect(config);

      expect(provider.getSyncState()).toBe(DocumentSyncState.Local);
    });

    it('should mark as connected', async () => {
      await provider.connect(config);

      expect(provider.isConnected()).toBe(true);
    });

    it('should emit loaded elements', async () => {
      mockOfflineElementsService._elementsSubject.next([mockElement]);
      mockOfflineElementsService.elements.mockReturnValue([mockElement]);

      await provider.connect(config);

      expect(provider.getElements()).toEqual([mockElement]);
    });

    it('should handle connection errors gracefully', async () => {
      mockOfflineElementsService.loadElements.mockRejectedValue(
        new Error('Storage error')
      );

      const result = await provider.connect(config);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Storage error');
    });

    it('stays with the project that was opened during a slow load', async () => {
      let finishLoad!: () => void;
      mockOfflineElementsService.loadElements.mockReturnValueOnce(
        new Promise<void>(resolve => (finishLoad = resolve))
      );
      const slow = provider.connect({ username: 'testuser', slug: 'slow' });
      await provider.connect(config);

      finishLoad();
      expect((await slow).success).toBe(false);

      // The next change is stored in the open project, not in the slow one.
      provider.updateElements([mockElement]);
      expect(mockOfflineElementsService.saveElements).toHaveBeenCalledOnce();
      expect(mockOfflineElementsService.saveElements).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        [mockElement]
      );
    });
  });

  describe('disconnect()', () => {
    const config = {
      username: 'testuser',
      slug: 'test-project',
    };

    it('should disconnect and reset state', async () => {
      await provider.connect(config);

      provider.disconnect();

      expect(provider.isConnected()).toBe(false);
      expect(provider.getSyncState()).toBe(DocumentSyncState.Unavailable);
    });

    it('should clear elements on disconnect', async () => {
      mockOfflineElementsService._elementsSubject.next([mockElement]);
      mockOfflineElementsService.elements.mockReturnValue([mockElement]);
      await provider.connect(config);

      provider.disconnect();

      expect(provider.getElements()).toEqual([]);
    });

    it('should close the active offline connection when disconnecting', async () => {
      await provider.connect(config);

      provider.disconnect();

      expect(mockOfflineElementsService.closeConnection).toHaveBeenCalledWith(
        'testuser',
        'test-project'
      );
    });
  });

  describe('updateElements()', () => {
    const config = {
      username: 'testuser',
      slug: 'test-project',
    };

    it('should save elements to offline storage', async () => {
      await provider.connect(config);

      const elements = [mockElement];
      provider.updateElements(elements);

      expect(mockOfflineElementsService.saveElements).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        elements
      );
    });

    it('should update local state immediately (optimistic update)', async () => {
      await provider.connect(config);

      const elements = [mockElement];
      provider.updateElements(elements);

      // State should be updated synchronously (optimistic update)
      expect(provider.getElements()).toEqual(elements);
    });

    it('should warn if not connected', () => {
      provider.updateElements([mockElement]);

      expect(mockLoggerService.warn).toHaveBeenCalled();
    });

    it('should surface save errors when persisting elements fails', async () => {
      const errors: string[] = [];
      const subscription = provider.errors$.subscribe(error => {
        errors.push(error);
      });
      mockOfflineElementsService.saveElements.mockRejectedValue(
        new Error('elements failed')
      );

      await provider.connect(config);
      provider.updateElements([mockElement]);
      await Promise.resolve();
      await Promise.resolve();

      subscription.unsubscribe();

      expect(mockLoggerService.error).toHaveBeenCalledWith(
        'OfflineSync',
        'Failed to save elements',
        expect.any(Error)
      );
      expect(errors).toContain('Failed to save elements offline');
    });
  });

  describe('canvas contents', () => {
    const config = { username: 'testuser', slug: 'test-project' };

    function makePath(id: string, x = 0) {
      return {
        id,
        layerId: 'L1',
        type: 'path' as const,
        x,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        points: [0, 0, 10, 10],
        stroke: '#000',
        strokeWidth: 2,
        closed: false,
        tension: 0,
      };
    }

    const layers = [
      {
        id: 'L1',
        name: 'Layer 1',
        visible: true,
        locked: false,
        opacity: 1,
        order: 0,
      },
    ];

    /** A canvas element the provider can hold contents for. */
    const canvasElement: Element = {
      ...mockElement,
      id: 'canvas-1',
      type: ElementType.Canvas,
      metadata: {},
    };

    it('keeps the canvas of each worldbuilding tab apart', async () => {
      await provider.connect(config);
      provider.updateElements([{ ...canvasElement, id: 'hero' }]);
      const map = tabCanvasId('hero', 'map');
      const tree = tabCanvasId('hero', 'family tree');

      provider.applyCanvasEdit(map, { upserts: [makePath('a')] });
      provider.applyCanvasEdit(tree, { upserts: [makePath('b')] });

      const ids = (canvasId: string) =>
        provider.getCanvasContents(canvasId)?.objects.map(o => o.id);
      expect(new Set(provider.listCanvasIds())).toEqual(new Set([map, tree]));
      expect(ids(map)).toEqual(['a']);
      expect(ids(tree)).toEqual(['b']);
      expect(provider.getCanvasContents('hero')).toBeNull();
    });

    it('returns null for a canvas with no contents', async () => {
      await provider.connect(config);
      provider.updateElements([canvasElement]);

      expect(provider.getCanvasContents('canvas-1')).toBeNull();
    });

    it('stores contents on the owning element', async () => {
      await provider.connect(config);
      provider.updateElements([canvasElement]);

      provider.applyCanvasEdit('canvas-1', {
        layers,
        upserts: [makePath('a')],
      });

      const contents = provider.getCanvasContents('canvas-1');
      expect(contents?.objects.map(o => o.id)).toEqual(['a']);
      expect(contents?.layers).toEqual(layers);
      // Archives and the media-usage scan read this blob.
      expect(
        provider.getElements()[0].metadata?.['canvasConfig']
      ).toBeDefined();
    });

    it('echoes an external edit to an open canvas, but not its own', async () => {
      await provider.connect(config);
      provider.updateElements([canvasElement]);
      const seen: string[][] = [];
      provider
        .canvasContents$('canvas-1')
        .subscribe(contents => seen.push(contents.objects.map(o => o.id)));
      seen.length = 0;

      provider.applyCanvasEdit('canvas-1', {
        layers,
        upserts: [makePath('own')],
      });
      expect(seen).toEqual([]);

      provider.applyCanvasEdit(
        'canvas-1',
        { upserts: [makePath('agent')] },
        { external: true }
      );
      expect(seen).toEqual([['own', 'agent']]);
    });

    it('reports nothing when only the rest of the project changes', async () => {
      await provider.connect(config);
      const folder: Element = { ...mockElement, id: 'folder', name: 'Notes' };
      provider.updateElements([canvasElement, folder]);
      const seen: string[][] = [];
      provider
        .canvasContents$('canvas-1')
        .subscribe(contents => seen.push(contents.objects.map(o => o.id)));
      provider.applyCanvasEdit('canvas-1', {
        layers,
        upserts: [makePath('own')],
      });

      // An open canvas would take a report for somebody else's edit
      const rename = (id: string, name: string) =>
        provider.updateElements(
          provider.getElements().map(e => (e.id === id ? { ...e, name } : e))
        );
      rename('folder', 'Old notes');
      rename('canvas-1', 'Map');
      provider.updateElements(
        provider.getElements().filter(e => e.id !== 'folder')
      );
      expect(seen).toEqual([]);

      provider.applyCanvasEdit(
        'canvas-1',
        { deletes: ['own'] },
        { external: true }
      );
      expect(seen).toEqual([[]]);
    });

    it('applies successive edits on top of each other', async () => {
      await provider.connect(config);
      provider.updateElements([canvasElement]);

      provider.applyCanvasEdit('canvas-1', {
        layers,
        upserts: [makePath('a'), makePath('b')],
      });
      provider.applyCanvasEdit('canvas-1', { deletes: ['a'] });
      provider.applyCanvasEdit('canvas-1', { upserts: [makePath('c')] });

      expect(
        provider.getCanvasContents('canvas-1')?.objects.map(o => o.id)
      ).toEqual(['b', 'c']);
    });

    it('reads a canvas again only when it has changed since its last edit', async () => {
      await provider.connect(config);
      provider.updateElements([canvasElement]);
      const parse = vi.spyOn(JSON, 'parse');
      const draw = (id: string) =>
        provider.applyCanvasEdit('canvas-1', { upserts: [makePath(id)] });
      const ids = () =>
        provider.getCanvasContents('canvas-1')?.objects.map(o => o.id);

      draw('a');
      draw('b');
      draw('c');
      expect(parse).not.toHaveBeenCalled();
      expect(ids()).toEqual(['a', 'b', 'c']);

      // The element as it was with one stroke, say from a snapshot
      const [element] = provider.getElements();
      const metadata = {
        canvasConfig: JSON.stringify({ layers, objects: [makePath('a')] }),
      };
      provider.updateElements([{ ...element, metadata }]);
      draw('d');
      expect(ids()).toEqual(['a', 'd']);
    });

    it('warns when the element does not exist', async () => {
      await provider.connect(config);

      provider.applyCanvasEdit('missing', { upserts: [makePath('a')] });
      expect(mockLoggerService.warn).toHaveBeenCalled();
    });

    it('does not echo our own edit back to subscribers', async () => {
      await provider.connect(config);
      provider.updateElements([canvasElement]);

      const seen: number[] = [];
      const subscription = provider
        .canvasContents$('canvas-1')
        .subscribe(contents => seen.push(contents.objects.length));

      provider.applyCanvasEdit('canvas-1', {
        layers,
        upserts: [makePath('a')],
      });
      subscription.unsubscribe();

      // The editor already has this state; re-emitting it would give every
      // object a new identity and make the next edit look like a full rewrite.
      expect(seen).toEqual([]);
    });

    it('emits contents when the element changes from elsewhere', async () => {
      await provider.connect(config);
      provider.updateElements([canvasElement]);

      const seen: number[] = [];
      const subscription = provider
        .canvasContents$('canvas-1')
        .subscribe(contents => seen.push(contents.objects.length));

      // Simulates the element arriving from storage or another writer.
      provider.updateElements([
        {
          ...canvasElement,
          metadata: {
            canvasConfig: JSON.stringify({
              layers,
              objects: [makePath('a')],
            }),
          },
        },
      ]);
      subscription.unsubscribe();

      expect(seen.at(-1)).toBe(1);
    });

    it('seeds a canvas only once', async () => {
      await provider.connect(config);
      provider.updateElements([canvasElement]);

      provider.seedCanvasContents('canvas-1', {
        layers,
        objects: [makePath('seed')],
      });
      provider.seedCanvasContents('canvas-1', {
        layers,
        objects: [makePath('ignored')],
      });

      expect(
        provider.getCanvasContents('canvas-1')?.objects.map(o => o.id)
      ).toEqual(['seed']);
    });
  });

  describe('Observables', () => {
    const config = {
      username: 'testuser',
      slug: 'test-project',
    };

    it('should emit sync state changes', async () => {
      const states: DocumentSyncState[] = [];
      const sub = provider.syncState$.subscribe(state => states.push(state));

      await provider.connect(config);
      provider.disconnect();

      sub.unsubscribe();

      expect(states).toContain(DocumentSyncState.Unavailable);
      expect(states).toContain(DocumentSyncState.Local);
    });

    it('should emit element changes immediately', async () => {
      await provider.connect(config);

      provider.updateElements([mockElement]);

      // Elements should be updated synchronously
      const elements = provider.getElements();
      expect(elements).toEqual([mockElement]);
    });
  });

  describe('other update methods', () => {
    const config = {
      username: 'testuser',
      slug: 'test-project',
    };

    beforeEach(async () => {
      await provider.connect(config);
    });

    it('should save publish plans and update local state immediately', async () => {
      provider.updatePublishPlans([mockPublishPlan]);
      await Promise.resolve();

      expect(provider.getPublishPlans()).toEqual([mockPublishPlan]);
      expect(mockOfflineElementsService.savePublishPlans).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        [mockPublishPlan]
      );
    });

    it('should save generators and update local state immediately', async () => {
      const generator: Generator = {
        id: 'gen-1',
        name: 'Character names',
        icon: 'casino',
        description: '',
        category: 'names',
        template: '#first#',
        rules: [{ key: 'first', entries: [{ text: 'Aldric' }] }],
      };

      provider.updateGenerators([generator]);
      await Promise.resolve();

      expect(provider.getGenerators()).toEqual([generator]);
      expect(mockOfflineElementsService.saveGenerators).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        [generator]
      );
    });

    it('should save relationships and custom relationship types', async () => {
      provider.updateRelationships([mockRelationship]);
      provider.updateCustomRelationshipTypes([mockRelationshipType]);
      await Promise.resolve();

      expect(provider.getRelationships()).toEqual([mockRelationship]);
      expect(provider.getCustomRelationshipTypes()).toEqual([
        mockRelationshipType,
      ]);
      expect(mockOfflineElementsService.saveRelationships).toHaveBeenCalled();
      expect(
        mockOfflineElementsService.saveCustomRelationshipTypes
      ).toHaveBeenCalled();
    });

    it('should save schemas, element tags, and custom tags', async () => {
      provider.updateSchemas([mockSchema]);
      provider.updateElementTags([mockElementTag]);
      provider.updateCustomTags([mockCustomTag]);
      await Promise.resolve();

      expect(provider.getSchemas()).toEqual([mockSchema]);
      expect(provider.getElementTags()).toEqual([mockElementTag]);
      expect(provider.getCustomTags()).toEqual([mockCustomTag]);
      expect(mockOfflineElementsService.saveSchemas).toHaveBeenCalled();
      expect(mockOfflineElementsService.saveElementTags).toHaveBeenCalled();
      expect(mockOfflineElementsService.saveCustomTags).toHaveBeenCalled();
    });

    it('passes the cover source through to the store, including clears', async () => {
      mockOfflineElementsService._projectMetaSubject.next(mockProjectMeta);
      mockOfflineElementsService.projectMeta.mockReturnValue(mockProjectMeta);
      await provider.connect(config);
      const source = {
        type: 'canvas' as const,
        elementId: 'el-1',
        frameId: 'F1',
      };

      provider.updateProjectMeta({ coverSource: source });
      await Promise.resolve();
      expect(provider.getProjectMeta()?.coverSource).toEqual(source);
      expect(
        mockOfflineElementsService.saveProjectMeta
      ).toHaveBeenLastCalledWith(
        'testuser',
        'test-project',
        expect.objectContaining({ coverSource: source })
      );

      provider.updateProjectMeta({ description: 'Still linked' });
      await Promise.resolve();
      expect(provider.getProjectMeta()?.coverSource).toEqual(source);

      provider.updateProjectMeta({ coverSource: undefined });
      await Promise.resolve();
      expect(provider.getProjectMeta()?.coverSource).toBeUndefined();
      const saved =
        mockOfflineElementsService.saveProjectMeta.mock.lastCall?.[2];
      expect(saved && 'coverSource' in saved).toBe(true);
    });

    it('keeps the home page unless it is replaced or cleared', async () => {
      await provider.connect(config);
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

      provider.updateProjectMeta({ homePage });
      provider.updateProjectMeta({ description: 'Still there' });
      expect(provider.getProjectMeta()?.homePage).toEqual(homePage);
      expect(
        mockOfflineElementsService.saveProjectMeta.mock.lastCall?.[2]
      ).not.toHaveProperty('homePage');

      provider.updateProjectMeta({ homePage: undefined });
      expect(provider.getProjectMeta()?.homePage).toBeUndefined();
      const saved =
        mockOfflineElementsService.saveProjectMeta.mock.lastCall?.[2];
      expect(saved && 'homePage' in saved).toBe(true);
    });

    it('should merge and save project metadata updates', async () => {
      mockOfflineElementsService._projectMetaSubject.next(mockProjectMeta);
      mockOfflineElementsService.projectMeta.mockReturnValue(mockProjectMeta);

      await provider.connect(config);
      provider.updateProjectMeta({ description: 'Updated Description' });
      await Promise.resolve();

      expect(provider.getProjectMeta()).toMatchObject({
        name: 'Project Title',
        description: 'Updated Description',
        coverMediaId: 'cover-1',
      });
      expect(mockOfflineElementsService.saveProjectMeta).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        expect.objectContaining({
          name: 'Project Title',
          description: 'Updated Description',
          coverMediaId: 'cover-1',
        })
      );
    });
  });

  describe('error handling for update methods', () => {
    it('should warn for each update path when disconnected', () => {
      provider.updatePublishPlans([mockPublishPlan]);
      provider.updateRelationships([mockRelationship]);
      provider.updateCustomRelationshipTypes([mockRelationshipType]);
      provider.updateSchemas([mockSchema]);
      provider.updateElementTags([mockElementTag]);
      provider.updateCustomTags([mockCustomTag]);
      provider.updateProjectMeta({ name: 'Ignored' });

      expect(mockLoggerService.warn).toHaveBeenCalledTimes(7);
    });

    it('should surface save errors for the remaining update methods', async () => {
      const errors: string[] = [];
      const subscription = provider.errors$.subscribe(error => {
        errors.push(error);
      });
      mockOfflineElementsService.savePublishPlans.mockRejectedValue(
        new Error('plans failed')
      );
      mockOfflineElementsService.saveRelationships.mockRejectedValue(
        new Error('relationships failed')
      );
      mockOfflineElementsService.saveCustomRelationshipTypes.mockRejectedValue(
        new Error('custom types failed')
      );
      mockOfflineElementsService.saveSchemas.mockRejectedValue(
        new Error('schemas failed')
      );
      mockOfflineElementsService.saveElementTags.mockRejectedValue(
        new Error('element tags failed')
      );
      mockOfflineElementsService.saveCustomTags.mockRejectedValue(
        new Error('custom tags failed')
      );
      mockOfflineElementsService.saveProjectMeta.mockRejectedValue(
        new Error('project meta failed')
      );

      await provider.connect({ username: 'testuser', slug: 'test-project' });

      provider.updatePublishPlans([mockPublishPlan]);
      provider.updateRelationships([mockRelationship]);
      provider.updateCustomRelationshipTypes([mockRelationshipType]);
      provider.updateSchemas([mockSchema]);
      provider.updateElementTags([mockElementTag]);
      provider.updateCustomTags([mockCustomTag]);
      provider.updateProjectMeta({ name: 'Broken Save' });

      await Promise.resolve();
      await Promise.resolve();

      subscription.unsubscribe();

      expect(mockLoggerService.error).toHaveBeenCalledWith(
        'OfflineSync',
        'Failed to save publish plans',
        expect.any(Error)
      );
      expect(mockLoggerService.error).toHaveBeenCalledWith(
        'OfflineSync',
        'Failed to save relationships',
        expect.any(Error)
      );
      expect(mockLoggerService.error).toHaveBeenCalledWith(
        'OfflineSync',
        'Failed to save custom relationship types',
        expect.any(Error)
      );
      expect(mockLoggerService.error).toHaveBeenCalledWith(
        'OfflineSync',
        'Failed to save schemas',
        expect.any(Error)
      );
      expect(mockLoggerService.error).toHaveBeenCalledWith(
        'OfflineSync',
        'Failed to save element tags',
        expect.any(Error)
      );
      expect(mockLoggerService.error).toHaveBeenCalledWith(
        'OfflineSync',
        'Failed to save custom tags',
        expect.any(Error)
      );
      expect(mockLoggerService.error).toHaveBeenCalledWith(
        'OfflineSync',
        'Failed to save project metadata',
        expect.any(Error)
      );
      expect(errors).toEqual(
        expect.arrayContaining([
          'Failed to save publish plans offline',
          'Failed to save relationships offline',
          'Failed to save custom relationship types offline',
          'Failed to save schemas offline',
          'Failed to save element tags offline',
          'Failed to save custom tags offline',
          'Failed to save project metadata offline',
        ])
      );
    });
  });

  describe('Media Tags', () => {
    const config = { username: 'testuser', slug: 'test-project' };
    const sampleMediaTags: MediaTag[] = [
      {
        id: 'mt-1',
        mediaId: 'media-1',
        elementId: 'elem-1',
        createdAt: '2025-01-01T00:00:00Z',
      },
    ];
    const sampleMediaProjectTags: MediaProjectTag[] = [
      {
        id: 'mpt-1',
        mediaId: 'media-1',
        tagId: 'tag-1',
        createdAt: '2025-01-01T00:00:00Z',
      },
    ];

    it('should return empty media tags initially', () => {
      expect(provider.getMediaTags()).toEqual([]);
    });

    it('should return empty media project tags initially', () => {
      expect(provider.getMediaProjectTags()).toEqual([]);
    });

    it('should update media tags and save to offline storage', async () => {
      await provider.connect(config);

      provider.updateMediaTags(sampleMediaTags);

      expect(provider.getMediaTags()).toEqual(sampleMediaTags);
      // Wait for the async save
      await vi.waitFor(() => {
        expect(mockOfflineElementsService.saveMediaTags).toHaveBeenCalledWith(
          'testuser',
          'test-project',
          sampleMediaTags
        );
      });
    });

    it('should update media project tags and save to offline storage', async () => {
      await provider.connect(config);

      provider.updateMediaProjectTags(sampleMediaProjectTags);

      expect(provider.getMediaProjectTags()).toEqual(sampleMediaProjectTags);
      await vi.waitFor(() => {
        expect(
          mockOfflineElementsService.saveMediaProjectTags
        ).toHaveBeenCalledWith(
          'testuser',
          'test-project',
          sampleMediaProjectTags
        );
      });
    });

    it('should warn when updating media tags while not connected', () => {
      provider.updateMediaTags(sampleMediaTags);
      expect(mockLoggerService.warn).toHaveBeenCalledWith(
        'OfflineSync',
        'Cannot update media tags - not connected'
      );
      expect(mockOfflineElementsService.saveMediaTags).not.toHaveBeenCalled();
    });

    it('should warn when updating media project tags while not connected', () => {
      provider.updateMediaProjectTags(sampleMediaProjectTags);
      expect(mockLoggerService.warn).toHaveBeenCalledWith(
        'OfflineSync',
        'Cannot update media project tags - not connected'
      );
      expect(
        mockOfflineElementsService.saveMediaProjectTags
      ).not.toHaveBeenCalled();
    });

    it('should emit media tags via observable', async () => {
      await provider.connect(config);

      const emitted: MediaTag[][] = [];
      provider.mediaTags$.subscribe(tags => emitted.push(tags));

      provider.updateMediaTags(sampleMediaTags);

      expect(emitted).toContainEqual(sampleMediaTags);
    });

    it('should emit media project tags via observable', async () => {
      await provider.connect(config);

      const emitted: MediaProjectTag[][] = [];
      provider.mediaProjectTags$.subscribe(tags => emitted.push(tags));

      provider.updateMediaProjectTags(sampleMediaProjectTags);

      expect(emitted).toContainEqual(sampleMediaProjectTags);
    });

    it('should handle save error for media tags', async () => {
      await provider.connect(config);

      mockOfflineElementsService.saveMediaTags.mockRejectedValueOnce(
        new Error('Save failed')
      );

      provider.updateMediaTags(sampleMediaTags);

      await vi.waitFor(() => {
        expect(mockLoggerService.error).toHaveBeenCalledWith(
          'OfflineSync',
          'Failed to save media tags',
          expect.any(Error)
        );
      });
    });

    it('should handle save error for media project tags', async () => {
      await provider.connect(config);

      mockOfflineElementsService.saveMediaProjectTags.mockRejectedValueOnce(
        new Error('Save failed')
      );

      provider.updateMediaProjectTags(sampleMediaProjectTags);

      await vi.waitFor(() => {
        expect(mockLoggerService.error).toHaveBeenCalledWith(
          'OfflineSync',
          'Failed to save media project tags',
          expect.any(Error)
        );
      });
    });
  });

  describe('Trash', () => {
    const config = { username: 'testuser', slug: 'test-project' };
    const entry: TrashEntry = {
      id: mockElement.id,
      trashedAt: '2026-01-01T00:00:00.000Z',
      elements: [mockElement],
      parentId: null,
      previousSiblingId: null,
      siblingIndex: 0,
    };

    it('publishes the Trash before the elements on connect', async () => {
      const order: string[] = [];
      provider.trash$.subscribe(() => order.push('trash'));
      provider.elements$.subscribe(() => order.push('elements'));
      order.length = 0;

      await provider.connect(config);

      expect(order.indexOf('trash')).toBeLessThan(order.indexOf('elements'));
    });

    it('applies the change locally, Trash first, then saves it', async () => {
      await provider.connect(config);
      const order: string[] = [];
      provider.trash$.subscribe(() => order.push('trash'));
      provider.elements$.subscribe(() => order.push('elements'));
      order.length = 0;

      const saved = provider.updateTrash({ elements: [], put: [entry] });

      expect(order).toEqual(['trash', 'elements']);
      await expect(saved).resolves.toBe(true);
      expect(provider.getTrash()).toEqual([entry]);
      expect(provider.getElements()).toEqual([]);
      expect(mockOfflineElementsService.saveTrash).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        { elements: [], put: [entry] }
      );
    });

    it('does nothing when not connected', async () => {
      await expect(provider.updateTrash({ remove: ['x'] })).resolves.toBe(
        false
      );
      expect(mockOfflineElementsService.saveTrash).not.toHaveBeenCalled();
      expect(mockLoggerService.warn).toHaveBeenCalledWith(
        'OfflineSync',
        'Cannot update trash - not connected'
      );
    });

    it('reports a failed save and puts the previous state back', async () => {
      await provider.connect(config);
      provider.updateElements([mockElement]);
      mockOfflineElementsService.saveTrash.mockRejectedValueOnce(
        new Error('Save failed')
      );

      const saved = provider.updateTrash({ elements: [], put: [entry] });
      expect(provider.getTrash()).toEqual([entry]);
      expect(provider.getElements()).toEqual([]);

      await expect(saved).resolves.toBe(false);
      expect(mockLoggerService.error).toHaveBeenCalledWith(
        'OfflineSync',
        'Failed to save trash',
        expect.any(Error)
      );
      expect(provider.getTrash()).toEqual([]);
      expect(provider.getElements()).toEqual([mockElement]);
    });

    it('does not roll back into another project after a switch', async () => {
      await provider.connect(config);
      provider.updateElements([mockElement]);
      let rejectSave: (error: Error) => void = () => undefined;
      mockOfflineElementsService.saveTrash.mockReturnValueOnce(
        new Promise<void>((_resolve, reject) => {
          rejectSave = reject;
        })
      );

      const saved = provider.updateTrash({ elements: [], put: [entry] });
      await provider.connect({ username: 'testuser', slug: 'other' });
      const otherTrash = provider.getTrash();
      const otherElements = provider.getElements();
      rejectSave(new Error('Save failed'));

      await expect(saved).resolves.toBe(false);
      expect(provider.getTrash()).toBe(otherTrash);
      expect(provider.getElements()).toBe(otherElements);
    });

    it('leaves the element list alone when a failed save did not change it', async () => {
      await provider.connect(config);
      provider.updateElements([mockElement]);
      const elementsEmitted: Element[][] = [];
      provider.elements$.subscribe(e => elementsEmitted.push(e));
      elementsEmitted.length = 0;
      mockOfflineElementsService.saveTrash.mockRejectedValueOnce(
        new Error('Save failed')
      );

      await expect(provider.updateTrash({ remove: ['x'] })).resolves.toBe(
        false
      );

      expect(elementsEmitted).toEqual([]);
    });
  });

  describe('pinnedElementIds in projectMeta', () => {
    const localConfig = { username: 'testuser', slug: 'test-project' };

    it('should merge pinnedElementIds when updating project meta', async () => {
      const metaWithPins: ProjectMeta = {
        ...mockProjectMeta,
        pinnedElementIds: ['elem-1'],
      };
      mockOfflineElementsService._projectMetaSubject.next(metaWithPins);
      mockOfflineElementsService.projectMeta.mockReturnValue(metaWithPins);

      await provider.connect(localConfig);
      provider.updateProjectMeta({ pinnedElementIds: ['elem-1', 'elem-2'] });
      await Promise.resolve();

      expect(provider.getProjectMeta()?.pinnedElementIds).toEqual([
        'elem-1',
        'elem-2',
      ]);
      expect(mockOfflineElementsService.saveProjectMeta).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        expect.objectContaining({ pinnedElementIds: ['elem-1', 'elem-2'] })
      );
    });

    it('should preserve existing pinnedElementIds when meta update omits the field', async () => {
      const metaWithPins: ProjectMeta = {
        ...mockProjectMeta,
        pinnedElementIds: ['elem-1'],
      };
      mockOfflineElementsService._projectMetaSubject.next(metaWithPins);
      mockOfflineElementsService.projectMeta.mockReturnValue(metaWithPins);

      await provider.connect(localConfig);
      provider.updateProjectMeta({ description: 'New Description' });
      await Promise.resolve();

      expect(provider.getProjectMeta()?.pinnedElementIds).toEqual(['elem-1']);
    });
  });
});

/**
 * Another window of the same browser can now edit the project's shared Yjs
 * document (a popped-out document window, or simply a second tab), and those
 * edits arrive through BroadcastSyncProvider rather than through this
 * provider's own write methods. The provider has to republish them, or its
 * view of the project silently rots — and its next whole-array write would
 * undo the other window's change.
 */
describe('LocalElementSyncProvider republishing outside changes', () => {
  let provider: LocalElementSyncProvider;
  let elements: WritableSignal<Element[]>;
  let projectMeta: WritableSignal<ProjectMeta | undefined>;
  let trash: WritableSignal<TrashEntry[]>;

  const config = { username: 'testuser', slug: 'test-project' };

  const otherWindowElement: Element = {
    id: 'elem-from-other-window',
    name: 'Written next door',
    type: ElementType.Item,
    parentId: null,
    level: 0,
    order: 0,
    expandable: false,
    version: 0,
    metadata: {},
  };

  beforeEach(async () => {
    TestBed.resetTestingModule();

    elements = signal<Element[]>([]);
    projectMeta = signal<ProjectMeta | undefined>(undefined);
    trash = signal<TrashEntry[]>([]);

    // Real signals, unlike the outer suite's plain stubs: the mirror is an
    // effect, so it only tracks something that actually notifies.
    const localService = {
      loadElements: vi.fn().mockResolvedValue(undefined),
      elements,
      projectMeta,
      publishPlans: signal([]),
      relationships: signal([]),
      customRelationshipTypes: signal([]),
      schemas: signal([]),
      timeSystems: signal([]),
      generators: signal([]),
      elementTags: signal([]),
      customTags: signal([]),
      mediaTags: signal([]),
      mediaProjectTags: signal([]),
      trash,
      saveElements: vi.fn().mockResolvedValue(undefined),
      savePublishPlans: vi.fn().mockResolvedValue(undefined),
      saveRelationships: vi.fn().mockResolvedValue(undefined),
      saveCustomRelationshipTypes: vi.fn().mockResolvedValue(undefined),
      saveSchemas: vi.fn().mockResolvedValue(undefined),
      saveTimeSystems: vi.fn().mockResolvedValue(undefined),
      saveElementTags: vi.fn().mockResolvedValue(undefined),
      saveCustomTags: vi.fn().mockResolvedValue(undefined),
      saveMediaTags: vi.fn().mockResolvedValue(undefined),
      saveMediaProjectTags: vi.fn().mockResolvedValue(undefined),
      saveTrash: vi.fn().mockResolvedValue(undefined),
      saveProjectMeta: vi.fn().mockResolvedValue(undefined),
      closeConnection: vi.fn().mockResolvedValue(undefined),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        LocalElementSyncProvider,
        { provide: LocalProjectElementsService, useValue: localService },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            info: vi.fn(),
            warn: vi.fn(),
            error: vi.fn(),
            group: vi.fn(),
          },
        },
      ],
    });

    provider = TestBed.inject(LocalElementSyncProvider);
    await provider.connect(config);
  });

  it('publishes elements that arrived from another window', () => {
    elements.set([otherWindowElement]);
    TestBed.flushEffects();

    expect(provider.getElements()).toEqual([otherWindowElement]);
  });

  it('publishes project metadata that arrived from another window', () => {
    projectMeta.set({
      name: 'Renamed next door',
      description: 'Project Description',
      updatedAt: '2025-01-02T00:00:00.000Z',
    });
    TestBed.flushEffects();

    expect(provider.getProjectMeta()?.name).toBe('Renamed next door');
  });

  it('notifies subscribers of an outside change', () => {
    const seen: Element[][] = [];
    provider.elements$.subscribe(value => seen.push(value));

    elements.set([otherWindowElement]);
    TestBed.flushEffects();

    expect(seen.at(-1)).toEqual([otherWindowElement]);
  });

  it("does not re-emit this provider's own write", () => {
    const seen: Element[][] = [];
    provider.elements$.subscribe(value => seen.push(value));
    const emissionsAfterSubscribe = seen.length;

    const written = [otherWindowElement];
    provider.updateElements(written);
    // What the service signal ends up holding after a save is the very array
    // the caller handed over, so the mirror must recognise it and stay quiet.
    elements.set(written);
    TestBed.flushEffects();

    expect(seen).toHaveLength(emissionsAfterSubscribe + 1);
  });

  it('publishes a move to the Trash made in another window, Trash first', () => {
    elements.set([otherWindowElement]);
    TestBed.flushEffects();
    const order: string[] = [];
    provider.trash$.subscribe(() => order.push('trash'));
    provider.elements$.subscribe(() => order.push('elements'));
    order.length = 0;

    trash.set([
      {
        id: otherWindowElement.id,
        trashedAt: '2026-01-01T00:00:00.000Z',
        elements: [otherWindowElement],
        parentId: null,
        previousSiblingId: null,
        siblingIndex: 0,
      },
    ]);
    elements.set([]);
    TestBed.flushEffects();

    expect(order).toEqual(['trash', 'elements']);
    expect(provider.getElements()).toEqual([]);
  });

  it('stops republishing once disconnected', () => {
    provider.disconnect();

    elements.set([otherWindowElement]);
    TestBed.flushEffects();

    expect(provider.getElements()).toEqual([]);
  });
});
