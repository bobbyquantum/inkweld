import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element, ElementType } from '@inkweld/index';
import {
  type ElementRelationship,
  type RelationshipTypeDefinition,
} from '@models/element-ref.model';
import { type ElementTag, type TagDefinition } from '@models/tag.model';
import { BehaviorSubject, EMPTY, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { fakeClock } from '../../../testing/document-database';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { DocumentSyncState } from '../../models/document-sync-state';
import { type Generator } from '../../models/generator';
import { type MediaTag } from '../../models/media-tag.model';
import { type PublishPlan } from '../../models/publish-plan';
import { type ElementTypeSchema } from '../../models/schema-types';
import { type TimeSystem } from '../../models/time-system';
import { applyJsonToYjsMap } from '../../utils/yjs-xml-serializer';
import { AuthTokenService } from '../auth/auth-token.service';
import { CLOUD_SYNC_ORIGIN } from '../cloud-sync/cloud-sync-origin';
import { PublicProjectContextService } from '../core/public-project-context.service';
import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { VersionCompatibilityService } from '../core/version-compatibility.service';
import { type DocumentPersistence } from '../local/document-persistence';
import { DocumentStorageService } from '../local/document-storage.service';
import { ProjectActivationService } from '../local/project-activation.service';
import { ElementSyncProviderFactory } from '../sync/element-sync-provider.factory';
import {
  type IElementSyncProvider,
  type ProjectMeta,
} from '../sync/element-sync-provider.interface';
import { ReconnectScheduler } from '../sync/reconnect-scheduler';
import {
  type WorldbuildingIdentity,
  WorldbuildingService,
} from './worldbuilding.service';

/**
 * Creates a mock IElementSyncProvider for schema tests.
 */
function createMockSyncProvider(): IElementSyncProvider & {
  _schemasSubject: BehaviorSubject<ElementTypeSchema[]>;
} {
  const elementsSubject = new BehaviorSubject<Element[]>([]);
  const publishPlansSubject = new BehaviorSubject<PublishPlan[]>([]);
  const relationshipsSubject = new BehaviorSubject<ElementRelationship[]>([]);
  const customTypesSubject = new BehaviorSubject<RelationshipTypeDefinition[]>(
    []
  );
  const schemasSubject = new BehaviorSubject<ElementTypeSchema[]>([]);
  const timeSystemsSubject = new BehaviorSubject<TimeSystem[]>([]);
  const generatorsSubject = new BehaviorSubject<Generator[]>([]);
  const elementTagsSubject = new BehaviorSubject<ElementTag[]>([]);
  const customTagsSubject = new BehaviorSubject<TagDefinition[]>([]);
  const mediaTagsSubject = new BehaviorSubject<MediaTag[]>([]);
  const projectMetaSubject = new BehaviorSubject<ProjectMeta | undefined>(
    undefined
  );
  const syncStateSubject = new BehaviorSubject<DocumentSyncState>(
    DocumentSyncState.Synced
  );

  return {
    _schemasSubject: schemasSubject,

    connect: vi.fn().mockResolvedValue({ success: true }),
    disconnect: vi.fn(),
    isConnected: vi.fn().mockReturnValue(true),
    getSyncState: vi.fn(() => syncStateSubject.getValue()),
    getElements: vi.fn(() => elementsSubject.getValue()),
    getPublishPlans: vi.fn(() => publishPlansSubject.getValue()),
    getRelationships: vi.fn(() => relationshipsSubject.getValue()),
    getCustomRelationshipTypes: vi.fn(() => customTypesSubject.getValue()),
    getSchemas: vi.fn(() => schemasSubject.getValue()),
    getTimeSystems: vi.fn(() => timeSystemsSubject.getValue()),
    getGenerators: vi.fn(() => generatorsSubject.getValue()),
    getElementTags: vi.fn(() => elementTagsSubject.getValue()),
    getCustomTags: vi.fn(() => customTagsSubject.getValue()),
    getMediaTags: vi.fn(() => mediaTagsSubject.getValue()),
    getMediaProjectTags: vi.fn().mockReturnValue([]),
    getProjectMeta: vi.fn(() => projectMetaSubject.getValue()),
    updateElements: vi.fn(),
    updatePublishPlans: vi.fn(),
    updateRelationships: vi.fn(),
    updateCustomRelationshipTypes: vi.fn(),
    updateSchemas: vi.fn((schemas: ElementTypeSchema[]) => {
      schemasSubject.next(schemas);
    }),
    updateTimeSystems: vi.fn((systems: TimeSystem[]) => {
      timeSystemsSubject.next(systems);
    }),
    updateGenerators: vi.fn((generators: Generator[]) => {
      generatorsSubject.next(generators);
    }),
    updateElementTags: vi.fn(),
    updateCustomTags: vi.fn(),
    updateMediaTags: vi.fn(),
    updateMediaProjectTags: vi.fn(),
    getTrash: vi.fn().mockReturnValue([]),
    updateTrash: vi.fn(),
    updateProjectMeta: vi.fn(),

    syncState$: syncStateSubject.asObservable(),
    localEdit$: EMPTY,
    elements$: elementsSubject.asObservable(),
    publishPlans$: publishPlansSubject.asObservable(),
    relationships$: relationshipsSubject.asObservable(),
    customRelationshipTypes$: customTypesSubject.asObservable(),
    schemas$: schemasSubject.asObservable(),
    timeSystems$: timeSystemsSubject.asObservable(),
    generators$: generatorsSubject.asObservable(),
    elementTags$: elementTagsSubject.asObservable(),
    customTags$: customTagsSubject.asObservable(),
    mediaTags$: mediaTagsSubject.asObservable(),
    mediaProjectTags$: new BehaviorSubject([]).asObservable(),
    trash$: new BehaviorSubject([]).asObservable(),
    projectMeta$: projectMetaSubject.asObservable(),
    errors$: new BehaviorSubject<string>('').asObservable(),
    recheckAccess$: new Subject<void>(),
    lastConnectionError$: new BehaviorSubject<string | null>(
      null
    ).asObservable(),
    remotePresence$: new BehaviorSubject([]).asObservable(),
    setLocalPresence: vi.fn(),
    getCanvasContents: vi.fn(() => null),
    canvasContents$: vi.fn(() => EMPTY),
    applyCanvasEdit: vi.fn(),
    seedCanvasContents: vi.fn(),
    listCanvasIds: vi.fn().mockReturnValue([]),
    deleteCanvas: vi.fn(),
  };
}

describe('WorldbuildingService', () => {
  let service: WorldbuildingService;
  let setupService: Partial<SetupService>;
  let mockSyncProvider: ReturnType<typeof createMockSyncProvider>;
  const username = 'testuser';
  const slug = 'testproject';

  const mockCharacterSchema: ElementTypeSchema = {
    id: 'character-v1',
    name: 'Character',
    icon: 'person',
    description: 'Character schema',
    version: 1,
    tabs: [
      {
        key: 'basic',
        label: 'Basic Info',
        icon: 'info',
        order: 1,
        fields: [
          {
            key: 'name',
            label: 'Name',
            type: 'text',
            placeholder: 'Character name',
          },
          {
            key: 'age',
            label: 'Age',
            type: 'number',
          },
        ],
      },
    ],
    defaultValues: {
      name: '',
      age: 0,
    },
    defaultAppearance: {
      menu: { type: 'color', mode: 'auto', value: '#123456' },
    },
    defaultImage: 'media://default.png',
  };

  beforeEach(() => {
    setupService = {
      getMode: vi.fn().mockReturnValue('local'), // Use offline mode to avoid WebSocket
      getWebSocketUrl: vi.fn().mockReturnValue('ws://localhost:8333'),
    };

    mockSyncProvider = createMockSyncProvider();

    const mockSyncProviderFactory = {
      getProvider: vi.fn().mockReturnValue(mockSyncProvider),
      getCurrentMode: vi.fn().mockReturnValue('local'),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withXhr()),
        WorldbuildingService,
        { provide: SetupService, useValue: setupService },
        {
          provide: ElementSyncProviderFactory,
          useValue: mockSyncProviderFactory,
        },
      ],
    });

    service = TestBed.inject(WorldbuildingService);
    // Set the mock sync provider for schema operations
    service.setSyncProvider(mockSyncProvider);
  });

  it('caches a worldbuilding doc under the active profile prefix', async () => {
    const prefix = vi.spyOn(
      TestBed.inject(StorageContextService),
      'prefixDocumentId'
    );

    await service.getWorldbuildingData('scoped-element', username, slug);

    // "local:" is the prefix when no configuration is stored
    expect(prefix).toHaveBeenCalledWith(
      `worldbuilding:${username}:${slug}:scoped-element`
    );
    expect(prefix).toHaveReturnedWith(
      `local:worldbuilding:${username}:${slug}:scoped-element`
    );
  });

  describe('getWorldbuildingData', () => {
    it('should return empty object for new element', async () => {
      const data = await service.getWorldbuildingData(
        'new-element-id',
        username,
        slug
      );
      expect(data).toEqual({});
    });
  });

  describe('saveWorldbuildingData', () => {
    it('should save worldbuilding data to element', async () => {
      const elementId = 'test-element-123';

      const testData = {
        name: 'Updated Character',
        age: 25,
      };

      await service.saveWorldbuildingData(elementId, testData, username, slug);

      // Verify data was saved
      const savedData = await service.getWorldbuildingData(
        elementId,
        username,
        slug
      );
      expect(savedData?.['name']).toBe('Updated Character');
      expect(savedData?.['age']).toBe(25);
    });

    it('should handle array data', async () => {
      const elementId = 'test-element-arrays';

      const testData = {
        name: 'Test',
        aliases: ['John', 'Johnny'],
      };

      await service.saveWorldbuildingData(elementId, testData, username, slug);

      const savedData = await service.getWorldbuildingData(
        elementId,
        username,
        slug
      );
      expect(savedData?.['aliases']).toEqual(['John', 'Johnny']);
    });

    it('should keep the other fields of a group restored from a snapshot', async () => {
      const elementId = 'test-element-restored';
      await service.getWorldbuildingData(elementId, username, slug);
      const ydoc = service.getYDoc(elementId, username, slug)!;
      const dataMap = ydoc.getMap<unknown>('worldbuilding');
      applyJsonToYjsMap(ydoc, dataMap, {
        appearance: { height: 'tall', eyes: 'green', scars: ['chin'] },
      });

      await service.saveWorldbuildingData(
        elementId,
        { appearance: { eyes: 'blue' } },
        username,
        slug
      );

      const saved = await service.getWorldbuildingData(
        elementId,
        username,
        slug
      );
      expect(saved?.['appearance']).toEqual({
        height: 'tall',
        eyes: 'blue',
        scars: ['chin'],
      });
    });
  });

  describe('observeChanges', () => {
    it('should call callback when data changes', async () => {
      const elementId = 'test-element-observe';
      const callback = vi.fn();

      const unsubscribe = await service.observeChanges(
        elementId,
        callback,
        username,
        slug
      );

      // Make a change
      await service.saveWorldbuildingData(
        elementId,
        { name: 'Changed' },
        username,
        slug
      );

      // Callback should have been called
      expect(callback).toHaveBeenCalled();

      // Cleanup
      unsubscribe();
    });
  });

  describe('identity data + appearance', () => {
    it('should clear the identity image when explicitly set to undefined', async () => {
      const elementId = 'test-element-clear-image';

      await service.saveIdentityData(
        elementId,
        { image: 'https://example.com/a.png' },
        username,
        slug
      );
      expect(
        (await service.getIdentityData(elementId, username, slug)).image
      ).toBe('https://example.com/a.png');

      await service.saveIdentityData(
        elementId,
        { image: undefined },
        username,
        slug
      );
      const cleared = await service.getIdentityData(elementId, username, slug);
      expect(cleared.image).toBeUndefined();

      // Omitting the key leaves an existing image alone.
      await service.saveIdentityData(
        elementId,
        { image: 'https://example.com/b.png' },
        username,
        slug
      );
      await service.saveIdentityData(
        elementId,
        { description: 'no image change' },
        username,
        slug
      );
      expect(
        (await service.getIdentityData(elementId, username, slug)).image
      ).toBe('https://example.com/b.png');
    });

    it('replaceIdentityImage only replaces the image it expects', async () => {
      const elementId = 'test-element-replace-image';
      const inline = 'data:image/png;base64,abc';

      await service.saveIdentityData(
        elementId,
        { image: inline },
        username,
        slug
      );
      expect(
        await service.replaceIdentityImage(
          elementId,
          inline,
          'media://identity-1.png',
          username,
          slug
        )
      ).toBe(true);
      expect(
        (await service.getIdentityData(elementId, username, slug)).image
      ).toBe('media://identity-1.png');

      // A second (stale) migration must not overwrite the current image.
      expect(
        await service.replaceIdentityImage(
          elementId,
          inline,
          'media://identity-2.png',
          username,
          slug
        )
      ).toBe(false);
      expect(
        (await service.getIdentityData(elementId, username, slug)).image
      ).toBe('media://identity-1.png');
    });

    it('should save and retrieve identity appearance', async () => {
      const elementId = 'test-element-appearance';

      await service.saveIdentityData(
        elementId,
        {
          appearance: {
            menu: {
              type: 'color',
              mode: 'auto',
              value: '#4fd8eb',
              intensity: 60,
            },
            content: {
              type: 'gradient',
              mode: 'manual',
              light: 'linear-gradient(#fff, #eee)',
              dark: 'linear-gradient(#111, #222)',
            },
          },
        },
        username,
        slug
      );

      const data = await service.getIdentityData(elementId, username, slug);
      expect(data.appearance?.menu).toEqual({
        type: 'color',
        mode: 'auto',
        value: '#4fd8eb',
        intensity: 60,
      });
      expect(data.appearance?.content?.mode).toBe('manual');
      expect(data.appearance?.content?.light).toContain('linear-gradient');
      expect(data.appearance?.content?.dark).toContain('linear-gradient');
    });

    it('shows nothing for a description that is not text', async () => {
      // An older import put a group of fields with that name there.
      const doc = await service.openElementDocument('region', username, slug);
      const seen: WorldbuildingIdentity[] = [];
      await service.observeIdentityChanges(
        'region',
        identity => seen.push(identity),
        username,
        slug
      );
      const identityMap = doc!.ydoc.getMap<unknown>('identity');

      identityMap.set('description', { overview: 'Fertile land' });

      const identity = await service.getIdentityData('region', username, slug);
      expect(identity.description).toBeUndefined();
      expect(seen.map(({ description }) => description)).toEqual([undefined]);

      identityMap.set('description', 'Where Ada grew up');
      expect(seen.at(-1)?.description).toBe('Where Ada grew up');
    });

    it('should not overwrite sibling regions when saving one region', async () => {
      const elementId = 'test-element-appearance-merge';

      await service.saveIdentityData(
        elementId,
        {
          appearance: {
            menu: { type: 'color', mode: 'auto', value: '#111111' },
            content: { type: 'color', mode: 'auto', value: '#ffffff' },
          },
        },
        username,
        slug
      );

      // Update only the menu region.
      await service.saveIdentityData(
        elementId,
        {
          appearance: {
            menu: { type: 'color', mode: 'auto', value: '#222222' },
          },
        },
        username,
        slug
      );

      const data = await service.getIdentityData(elementId, username, slug);
      expect(data.appearance?.menu?.value).toBe('#222222');
      // Content region preserved.
      expect(data.appearance?.content?.value).toBe('#ffffff');
    });

    it('should observe appearance changes', async () => {
      const elementId = 'test-element-appearance-observe';
      const callback = vi.fn();

      const unsubscribe = await service.observeIdentityChanges(
        elementId,
        callback,
        username,
        slug
      );

      await service.saveIdentityData(
        elementId,
        {
          appearance: {
            menu: { type: 'image', mode: 'auto', value: 'media://bg.png' },
          },
        },
        username,
        slug
      );

      expect(callback).toHaveBeenCalled();
      const latest = callback.mock.calls[callback.mock.calls.length - 1][0] as {
        appearance?: { menu?: { type?: string; value?: string } };
      };
      expect(latest.appearance?.menu?.type).toBe('image');
      expect(latest.appearance?.menu?.value).toBe('media://bg.png');

      unsubscribe();
    });

    it('should observe deep appearance changes (nested value update)', async () => {
      const elementId = 'test-element-appearance-deep';
      const callback = vi.fn();

      // Initial save so the nested appearance Y.Maps exist.
      await service.saveIdentityData(
        elementId,
        {
          appearance: {
            menu: { type: 'color', mode: 'auto', value: '#111111' },
          },
        },
        username,
        slug
      );

      const unsubscribe = await service.observeIdentityChanges(
        elementId,
        callback,
        username,
        slug
      );
      callback.mockClear();

      // Change only a nested leaf value. With observeDeep, this must still
      // notify the observer even though the top-level identity map key is
      // unchanged.
      await service.saveIdentityData(
        elementId,
        {
          appearance: {
            menu: { type: 'color', mode: 'auto', value: '#222222' },
          },
        },
        username,
        slug
      );

      expect(callback).toHaveBeenCalled();
      const latest = callback.mock.calls[callback.mock.calls.length - 1][0] as {
        appearance?: { menu?: { value?: string } };
      };
      expect(latest.appearance?.menu?.value).toBe('#222222');

      unsubscribe();
    });
  });

  describe('getElementSchemaId / getSchemaForElement', () => {
    it('should return null for element with no schema ID', async () => {
      const elementId = 'element-no-schema';

      const schemaId = await service.getElementSchemaId(
        elementId,
        username,
        slug
      );

      expect(schemaId).toBeNull();
    });

    it('should retrieve schema ID from element', async () => {
      const elementId = 'element-with-type';
      const username = 'testuser';
      const slug = 'testproject';

      // Save a schema to the library
      service.saveSchemaToLibrary(mockCharacterSchema);

      // Initialize an element (which sets schemaId)
      const element = {
        id: elementId,
        type: ElementType.Worldbuilding,
        schemaId: 'character-v1',
        name: 'Test Character',
        parentId: null,
        order: 0,
        level: 0,
        expandable: false,
        version: 1,
        metadata: {},
      } as unknown as Element;
      await service.initializeWorldbuildingElement(element, username, slug);

      // Retrieve schema ID
      const schemaId = await service.getElementSchemaId(
        elementId,
        username,
        slug
      );
      expect(schemaId).toBe('character-v1');
    });

    it('never copies a default value for a relationship field into the data map', async () => {
      const schema: ElementTypeSchema = {
        ...structuredClone(mockCharacterSchema),
        id: 'character-rel',
        defaultValues: { age: 42, mother: ['el-x'] },
      };
      schema.tabs[0].fields.push({
        key: 'mother',
        label: 'Mother',
        type: 'relationship',
        relationshipTypeId: 'fieldrel-mother',
      });
      service.saveSchemaToLibrary(schema);
      const element = {
        id: 'element-rel-defaults',
        type: ElementType.Worldbuilding,
        schemaId: 'character-rel',
        name: 'Test Character',
        parentId: null,
        order: 0,
        level: 0,
        expandable: false,
        version: 1,
        metadata: {},
      } as unknown as Element;
      await service.initializeWorldbuildingElement(element, 'testuser', 'rel');

      const data = await service.getWorldbuildingData(
        'element-rel-defaults',
        'testuser',
        'rel'
      );
      expect(data?.['age']).toBe(42);
      expect(data).not.toHaveProperty('mother');
    });

    it('seeds the schema name field from the element name on creation', async () => {
      const schema: ElementTypeSchema = {
        ...structuredClone(mockCharacterSchema),
        id: 'character-fullname',
      };
      schema.tabs[0].fields.unshift({
        key: 'fullName',
        label: 'Full Name',
        type: 'text',
        validation: { required: true },
      });
      service.saveSchemaToLibrary(schema);
      const element = {
        id: 'element-fullname',
        type: ElementType.Worldbuilding,
        schemaId: 'character-fullname',
        name: 'Aldric Stonehelm',
        parentId: null,
        order: 0,
        level: 0,
        expandable: false,
        version: 1,
        metadata: {},
      } as unknown as Element;
      await service.initializeWorldbuildingElement(element, 'testuser', 'fn');

      const data = await service.getWorldbuildingData(
        'element-fullname',
        'testuser',
        'fn'
      );
      expect(data?.['fullName']).toBe('Aldric Stonehelm');
    });

    it('leaves other required text fields empty', async () => {
      const schema: ElementTypeSchema = {
        ...structuredClone(mockCharacterSchema),
        id: 'character-occupation',
      };
      schema.tabs[0].fields.push({
        key: 'occupation',
        label: 'Occupation',
        type: 'text',
        validation: { required: true },
      });
      service.saveSchemaToLibrary(schema);
      const element = {
        id: 'element-occupation',
        type: ElementType.Worldbuilding,
        schemaId: 'character-occupation',
        name: 'Mara',
        parentId: null,
        order: 0,
        level: 0,
        expandable: false,
        version: 1,
        metadata: {},
      } as unknown as Element;
      await service.initializeWorldbuildingElement(element, 'testuser', 'occ');

      const data = await service.getWorldbuildingData(
        'element-occupation',
        'testuser',
        'occ'
      );
      expect(data?.['occupation']).toBeUndefined();
    });

    it('keeps a schema default for the name field', async () => {
      const schema: ElementTypeSchema = {
        ...structuredClone(mockCharacterSchema),
        id: 'character-fullname-default',
        defaultValues: { fullName: 'Preset' },
      };
      schema.tabs[0].fields.unshift({
        key: 'fullName',
        label: 'Full Name',
        type: 'text',
        validation: { required: true },
      });
      service.saveSchemaToLibrary(schema);
      const element = {
        id: 'element-fullname-default',
        type: ElementType.Worldbuilding,
        schemaId: 'character-fullname-default',
        name: 'Aldric',
        parentId: null,
        order: 0,
        level: 0,
        expandable: false,
        version: 1,
        metadata: {},
      } as unknown as Element;
      await service.initializeWorldbuildingElement(element, 'testuser', 'fnd');

      const data = await service.getWorldbuildingData(
        'element-fullname-default',
        'testuser',
        'fnd'
      );
      expect(data?.['fullName']).toBe('Preset');
    });

    it('should retrieve full schema for element from library', async () => {
      const elementId = 'element-full-schema';
      const username = 'testuser';
      const slug = 'testproject-full';

      // Save a schema to the library
      service.saveSchemaToLibrary(mockCharacterSchema);

      // Initialize an element (which sets schemaId)
      const element = {
        id: elementId,
        type: ElementType.Worldbuilding,
        schemaId: 'character-v1',
        name: 'Test Character',
        parentId: null,
        order: 0,
        level: 0,
        expandable: false,
        version: 1,
        metadata: {},
      } as unknown as Element;
      await service.initializeWorldbuildingElement(element, username, slug);

      // Retrieve full schema
      const schema = await service.getSchemaForElement(
        elementId,
        username,
        slug
      );
      expect(schema).toBeDefined();
      expect(schema?.id).toBe('character-v1');
      expect(schema?.name).toBe('Character');
      expect(schema?.tabs).toHaveLength(1);
    });
  });

  describe('per-element schema copies', () => {
    const makeElement = (id: string) =>
      ({
        id,
        type: ElementType.Worldbuilding,
        schemaId: 'character-v1',
        name: 'Test Character',
        parentId: null,
        order: 0,
        level: 0,
        expandable: false,
        version: 1,
        metadata: {},
      }) as unknown as Element;

    const withExtraField = (
      schema: ElementTypeSchema,
      key: string
    ): ElementTypeSchema => {
      const next = structuredClone(schema);
      next.tabs[0].fields.push({ key, label: key, type: 'text' });
      return next;
    };

    it('copies the shared schema into a new element and reports it as shared', async () => {
      service.saveSchemaToLibrary(mockCharacterSchema);
      await service.initializeWorldbuildingElement(
        makeElement('el-copy'),
        username,
        slug
      );

      const state = await service.getElementSchemaState(
        'el-copy',
        username,
        slug
      );
      expect(state).not.toBeNull();
      expect(state!.schema.tabs).toEqual(mockCharacterSchema.tabs);
      expect(state!.isCustom).toBe(false);
      expect(state!.sharedUpdated).toBe(false);
      expect(state!.sharedSchema?.id).toBe('character-v1');
    });

    it('recovers an element that only has a schemaId by copying the shared schema', async () => {
      service.saveSchemaToLibrary(mockCharacterSchema);
      const dataMap = await service['setupCollaboration'](
        'el-legacy',
        username,
        slug
      );
      dataMap.set('schemaId', 'character-v1');

      const state = await service.getElementSchemaState(
        'el-legacy',
        username,
        slug
      );
      expect(state?.schema.name).toBe('Character');
      expect(state?.isCustom).toBe(false);

      const copy = await service.getElementSchemaCopy(
        'el-legacy',
        username,
        slug
      );
      expect(copy?.schema.id).toBe('character-v1');
      expect(copy?.baseHash).toMatch(/^[0-9a-f]{8}$/);
    });

    it('marks the element custom after saving an edited copy and isolates other elements', async () => {
      service.saveSchemaToLibrary(mockCharacterSchema);
      await service.initializeWorldbuildingElement(
        makeElement('el-a'),
        username,
        slug
      );
      await service.initializeWorldbuildingElement(
        makeElement('el-b'),
        username,
        slug
      );

      const edited = withExtraField(mockCharacterSchema, 'eyes');
      const saved = await service.saveElementSchema(
        'el-a',
        edited,
        username,
        slug
      );
      expect(saved?.isCustom).toBe(true);
      expect(saved?.sharedUpdated).toBe(false);

      const other = await service.getElementSchemaState('el-b', username, slug);
      expect(other?.isCustom).toBe(false);
      expect(other?.schema.tabs[0].fields.map(f => f.key)).not.toContain(
        'eyes'
      );
    });

    it('flags a shared update and merges it while keeping local additions', async () => {
      service.saveSchemaToLibrary(mockCharacterSchema);
      await service.initializeWorldbuildingElement(
        makeElement('el-sync'),
        username,
        slug
      );
      await service.saveElementSchema(
        'el-sync',
        withExtraField(mockCharacterSchema, 'eyes'),
        username,
        slug
      );

      // Shared schema gains a field
      service.saveSchemaToLibrary(
        withExtraField(mockCharacterSchema, 'height')
      );

      const before = await service.getElementSchemaState(
        'el-sync',
        username,
        slug
      );
      expect(before?.sharedUpdated).toBe(true);
      expect(before?.isCustom).toBe(true);

      const after = await service.syncElementSchema('el-sync', username, slug);
      const keys = after!.schema.tabs[0].fields.map(f => f.key);
      expect(keys).toContain('height');
      expect(keys).toContain('eyes');
      expect(after?.sharedUpdated).toBe(false);
      // Still custom because of the local-only field
      expect(after?.isCustom).toBe(true);
    });

    it('takes the shared schema wholesale on sync when the element is unmodified', async () => {
      service.saveSchemaToLibrary(mockCharacterSchema);
      await service.initializeWorldbuildingElement(
        makeElement('el-plain'),
        username,
        slug
      );
      service.saveSchemaToLibrary(
        withExtraField(mockCharacterSchema, 'height')
      );

      const after = await service.syncElementSchema('el-plain', username, slug);
      expect(after?.schema.tabs[0].fields.map(f => f.key)).toContain('height');
      expect(after?.isCustom).toBe(false);
      expect(after?.sharedUpdated).toBe(false);
    });

    it('reverts to the shared schema by discarding the copy', async () => {
      service.saveSchemaToLibrary(mockCharacterSchema);
      await service.initializeWorldbuildingElement(
        makeElement('el-revert'),
        username,
        slug
      );
      await service.saveElementSchema(
        'el-revert',
        withExtraField(mockCharacterSchema, 'eyes'),
        username,
        slug
      );

      const reverted = await service.revertElementSchema(
        'el-revert',
        username,
        slug
      );
      expect(reverted?.isCustom).toBe(false);
      expect(reverted?.schema.tabs[0].fields.map(f => f.key)).not.toContain(
        'eyes'
      );
    });

    it('keeps the schema copy on revert when the shared schema is deleted', async () => {
      service.saveSchemaToLibrary(mockCharacterSchema);
      await service.initializeWorldbuildingElement(
        makeElement('el-orphan'),
        username,
        slug
      );
      await service.saveElementSchema(
        'el-orphan',
        withExtraField(mockCharacterSchema, 'eyes'),
        username,
        slug
      );
      service['schemasCache'] = [];

      const reverted = await service.revertElementSchema(
        'el-orphan',
        username,
        slug
      );
      expect(reverted).not.toBeNull();
      expect(reverted?.sharedSchema).toBeNull();
      expect(reverted?.schema.tabs[0].fields.map(f => f.key)).toContain('eyes');
    });

    it('notifies observers when the schema copy changes', async () => {
      service.saveSchemaToLibrary(mockCharacterSchema);
      await service.initializeWorldbuildingElement(
        makeElement('el-observe'),
        username,
        slug
      );
      const seen: (ElementTypeSchema | null)[] = [];
      const unsubscribe = await service.observeElementSchema(
        'el-observe',
        schema => seen.push(schema),
        username,
        slug
      );
      await service.saveElementSchema(
        'el-observe',
        withExtraField(mockCharacterSchema, 'eyes'),
        username,
        slug
      );
      unsubscribe();
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.at(-1)?.tabs[0].fields.map(f => f.key)).toContain('eyes');
    });

    it('returns null when the element has no schemaId', async () => {
      await service['setupCollaboration']('el-none', username, slug);
      expect(
        await service.getElementSchemaState('el-none', username, slug)
      ).toBeNull();
    });
  });

  describe('getAllSchemas / saveSchemaToLibrary', () => {
    it('should return empty array for new project', () => {
      const schemas = service.getAllSchemas();

      expect(schemas).toEqual([]);
    });

    it('should save and retrieve schemas from library', () => {
      // Save a schema
      service.saveSchemaToLibrary(mockCharacterSchema);

      // Retrieve all schemas
      const schemas = service.getAllSchemas();

      expect(schemas).toHaveLength(1);
      expect(schemas[0].id).toBe('character-v1');
      expect(schemas[0].name).toBe('Character');
    });

    it('should save multiple schemas', () => {
      const locationSchema: ElementTypeSchema = {
        ...mockCharacterSchema,
        id: 'location-v1',
        name: 'Location',
        icon: 'place',
      };

      service.saveSchemasToLibrary([mockCharacterSchema, locationSchema]);

      const schemas = service.getAllSchemas();

      expect(schemas).toHaveLength(2);
      expect(schemas.map(s => s.id).sort()).toEqual([
        'character-v1',
        'location-v1',
      ]);
    });
  });

  describe('getSchema', () => {
    it('should retrieve specific schema by ID', () => {
      // Save schema first
      service.saveSchemaToLibrary(mockCharacterSchema);

      // Get specific schema
      const schema = service.getSchema('character-v1');

      expect(schema).toBeDefined();
      expect(schema?.id).toBe('character-v1');
    });

    it('should return null for non-existent schema ID', () => {
      const schema = service.getSchema('nonexistent');

      expect(schema).toBeNull();
    });
  });

  describe('hasNoSchemas', () => {
    it('should return true for empty library', () => {
      const isEmpty = service.hasNoSchemas();

      expect(isEmpty).toBe(true);
    });

    it('should return false when schemas exist', () => {
      service.saveSchemaToLibrary(mockCharacterSchema);

      const isEmpty = service.hasNoSchemas();

      expect(isEmpty).toBe(false);
    });
  });

  describe('isSchemaLibraryEmpty', () => {
    it('should return true when schema cache is empty', () => {
      const result = service.isSchemaLibraryEmpty();

      expect(result).toBe(true);
    });

    it('should return false when schemas exist in cache', () => {
      // Add a schema to populate the cache
      service.saveSchemaToLibrary(mockCharacterSchema);

      const result = service.isSchemaLibraryEmpty();

      expect(result).toBe(false);
    });
  });

  describe('getSchemaById', () => {
    it('should return null when schema is not in cache', () => {
      const result = service.getSchemaById('nonexistent-schema');

      expect(result).toBeNull();
    });

    it('should return schema when it exists in cache', () => {
      // Add a schema to the cache
      service.saveSchemaToLibrary(mockCharacterSchema);

      const result = service.getSchemaById('character-v1');

      expect(result).toEqual(mockCharacterSchema);
    });
  });

  describe('getSchemaIcon', () => {
    it('should return the category fallback for an undefined schema id', () => {
      expect(service.getSchemaIcon(undefined)).toBe('category');
    });

    it('should return the category fallback for an unknown schema id', () => {
      expect(service.getSchemaIcon('nonexistent-schema')).toBe('category');
    });

    it('should return the configured icon for a known schema', () => {
      service.saveSchemaToLibrary(mockCharacterSchema);

      expect(service.getSchemaIcon('character-v1')).toBe(
        mockCharacterSchema.icon
      );
    });
  });

  describe('cloneTemplate', () => {
    it('should clone an existing template with new ID', () => {
      // Save original template
      service.saveSchemaToLibrary(mockCharacterSchema);

      // Clone it using schemaId
      const clonedSchema = service.cloneTemplate(
        'character-v1',
        'Hero',
        'Custom hero template'
      );

      expect(clonedSchema).toBeDefined();
      expect(clonedSchema.name).toBe('Hero');
      expect(clonedSchema.description).toBe('Custom hero template');
      expect(clonedSchema.version).toBe(1);
      expect(clonedSchema.id.startsWith('custom-')).toBe(true);
      expect(clonedSchema.tabs).toEqual(mockCharacterSchema.tabs);
    });

    it('should throw error if source template not found', () => {
      expect(() =>
        service.cloneTemplate('nonexistent', 'New', undefined)
      ).toThrow('Template with ID nonexistent not found');
    });

    it('should regenerate relationship type ids without mutating the source', () => {
      const schemaWithRelationship: ElementTypeSchema = {
        ...mockCharacterSchema,
        id: 'character-rel-clone',
        tabs: [
          {
            key: 'basic',
            label: 'Basic Info',
            fields: [
              { key: 'name', label: 'Name', type: 'text' },
              {
                key: 'mother',
                label: 'Mother',
                type: 'relationship',
                relationshipTypeId: 'fieldrel-original',
              },
            ],
          },
        ],
      };
      service.saveSchemaToLibrary(schemaWithRelationship);

      const cloned = service.cloneTemplate(
        'character-rel-clone',
        'Cloned',
        undefined
      );

      const clonedField = cloned.tabs[0].fields.find(f => f.key === 'mother');
      expect(clonedField?.relationshipTypeId).toMatch(/^fieldrel-/);
      expect(clonedField?.relationshipTypeId).not.toBe('fieldrel-original');

      // The source template must keep its original id.
      const source = service.getSchema('character-rel-clone');
      const sourceField = source?.tabs[0].fields.find(f => f.key === 'mother');
      expect(sourceField?.relationshipTypeId).toBe('fieldrel-original');
    });
  });

  describe('deleteTemplate', () => {
    it('should allow deleting built-in template (now stored per-project)', () => {
      service.saveSchemaToLibrary(mockCharacterSchema);

      // Should not throw - built-in templates are now deletable
      service.deleteTemplate('character-v1');

      // Verify it's deleted
      const schema = service.getSchema('character-v1');
      expect(schema).toBeNull();
    });
  });

  describe('updateTemplate', () => {
    it('should update an existing template in the library', () => {
      // Save and clone to create a custom template
      service.saveSchemaToLibrary(mockCharacterSchema);
      const cloned = service.cloneTemplate(
        'character-v1',
        'ToUpdate',
        undefined
      );

      const updatedData = {
        name: 'Updated Hero',
        description: 'Updated description',
      };

      const result = service.updateTemplate(cloned.id, updatedData);

      expect(result.name).toBe('Updated Hero');
      expect(result.description).toBe('Updated description');
      expect(result.version).toBe(2); // Should increment version
    });
  });

  describe('getIconForType', () => {
    it('should return icon for built-in element types', () => {
      // These are the legacy built-in type strings that getIconForType still supports
      expect(service.getIconForType('CHARACTER')).toBe('person');
      expect(service.getIconForType('LOCATION')).toBe('place');
      expect(service.getIconForType('WB_ITEM')).toBe('category');
      expect(service.getIconForType(ElementType.Item)).toBe('description');
      expect(service.getIconForType(ElementType.Folder)).toBe('folder');
    });

    it('should return default icon for unknown types', () => {
      expect(service.getIconForType('unknown')).toBe('description');
    });
    it('should return icon from schema for custom types', () => {
      const customSchema: ElementTypeSchema = {
        ...mockCharacterSchema,
        id: 'CUSTOM_123',
        icon: 'star',
      };
      mockSyncProvider._schemasSubject.next([customSchema]);

      expect(service.getIconForType('CUSTOM_123', username, slug)).toBe('star');
    });
  });

  describe('initializeWorldbuildingElement', () => {
    it('should skip initialization for non-worldbuilding types', async () => {
      const element = {
        id: 'test-element-123',
        type: ElementType.Item, // ITEM is not a worldbuilding type
        name: 'Test Document',
      } as Element;

      // Should complete without errors
      await service.initializeWorldbuildingElement(element, username, slug);

      // No schemaId should be set for non-worldbuilding types
      const schemaId = await service.getElementSchemaId(
        'test-element-123',
        username,
        slug
      );
      expect(schemaId).toBeNull();
    });

    it('should skip initialization if already initialized', async () => {
      const element = {
        id: 'initialized-element',
        type: ElementType.Worldbuilding,
        schemaId: 'character-v1',
        name: 'Test Character',
      } as Element;

      const username = 'testuser';
      const slug = 'inittest';

      // Pre-save schema to library so initialization can find it
      service.saveSchemaToLibrary(mockCharacterSchema);

      // Initialize first time
      await service.initializeWorldbuildingElement(element, username, slug);

      // Get the data after initialization
      const data1 = await service.getWorldbuildingData(
        'initialized-element',
        username,
        slug
      );
      const createdDate = data1?.['createdDate'];

      // Initialize again - should be skipped
      await service.initializeWorldbuildingElement(element, username, slug);

      // Verify createdDate hasn't changed (would change if re-initialized)
      const data2 = await service.getWorldbuildingData(
        'initialized-element',
        username,
        slug
      );
      expect(data2?.['createdDate']).toBe(createdDate);
    });

    it('should seed the identity appearance from the schema default', async () => {
      const element = {
        id: 'appearance-seed-element',
        type: ElementType.Worldbuilding,
        schemaId: 'character-v1',
        name: 'Seeded Character',
      } as Element;

      service.saveSchemaToLibrary(mockCharacterSchema);

      await service.initializeWorldbuildingElement(element, username, slug);

      const identity = await service.getIdentityData(
        'appearance-seed-element',
        username,
        slug
      );
      expect(identity.appearance?.menu).toEqual({
        type: 'color',
        mode: 'auto',
        value: '#123456',
      });
      expect(identity.image).toBe('media://default.png');
    });

    it('should not pre-create relationship fields in the data map', async () => {
      const schemaWithRelationship: ElementTypeSchema = {
        ...mockCharacterSchema,
        id: 'character-rel-v1',
        tabs: [
          {
            key: 'basic',
            label: 'Basic Info',
            fields: [
              { key: 'name', label: 'Name', type: 'text' },
              {
                key: 'mother',
                label: 'Mother',
                type: 'relationship',
                relationshipTypeId: 'fieldrel-mother',
              },
            ],
          },
        ],
      };

      const element = {
        id: 'rel-field-element',
        type: ElementType.Worldbuilding,
        schemaId: 'character-rel-v1',
        name: 'Rel Character',
      } as Element;

      service.saveSchemaToLibrary(schemaWithRelationship);

      await service.initializeWorldbuildingElement(element, username, slug);

      const data = await service.getWorldbuildingData(
        'rel-field-element',
        username,
        slug
      );
      expect(data?.['name']).toBe('Rel Character');
      expect(data).not.toHaveProperty('mother');
    });
  });

  describe('exportToJSON', () => {
    it('should export worldbuilding data as JSON string', async () => {
      const elementId = 'export-test-element';
      const testData = { name: 'Test Character', description: 'A test' };

      await service.saveWorldbuildingData(elementId, testData, username, slug);
      const result = await service.exportToJSON(elementId, username, slug);
      const parsed = JSON.parse(result);

      expect(parsed.name).toEqual(testData.name);
      expect(parsed.description).toEqual(testData.description);
      expect(typeof result).toBe('string');
    });
  });

  it('should manage sync provider and schemas', () => {
    const mockProvider = createMockSyncProvider();
    const schemas: ElementTypeSchema[] = [
      {
        id: 's1',
        name: 'Schema 1',
        icon: 'person',
        description: 'desc',
        version: 1,
        tabs: [],
      },
    ];
    mockProvider._schemasSubject.next(schemas);

    service.setSyncProvider(mockProvider);
    expect(service.getAllSchemas()).toEqual(schemas);
    expect(service.schemas()).toEqual(schemas);

    const newSchemas: ElementTypeSchema[] = [
      ...schemas,
      {
        id: 's2',
        name: 'Schema 2',
        icon: 'place',
        description: 'desc',
        version: 1,
        tabs: [],
      },
    ];
    mockProvider._schemasSubject.next(newSchemas);
    expect(service.getAllSchemas()).toEqual(newSchemas);
    expect(service.schemas()).toEqual(newSchemas);

    service.setSyncProvider(null);
    expect(service.getAllSchemas()).toEqual([]);
    expect(service.schemas()).toEqual([]);
  });

  it('should save schemas to library', () => {
    const mockProvider = createMockSyncProvider();
    service.setSyncProvider(mockProvider);

    const schema: ElementTypeSchema = {
      id: 's1',
      name: 'Schema 1',
      icon: 'person',
      description: 'desc',
      version: 1,
      tabs: [],
    };
    service.saveSchemaToLibrary(schema);

    expect(mockProvider.updateSchemas).toHaveBeenCalledWith([schema]);

    const schema2: ElementTypeSchema = {
      id: 's2',
      name: 'Schema 2',
      icon: 'place',
      description: 'desc',
      version: 1,
      tabs: [],
    };
    service.saveSchemasToLibrary([schema2]);
    // It merges with existing in cache
    expect(mockProvider.updateSchemas).toHaveBeenCalledWith([schema, schema2]);
  });

  it('should import from JSON', async () => {
    const data = {
      field: 'value',
    };
    const json = JSON.stringify(data);

    const mockProvider = createMockSyncProvider();
    service.setSyncProvider(mockProvider);

    await service.importFromJSON('e1', json, username, slug);

    const worldData = await service.getWorldbuildingData('e1', username, slug);
    expect(worldData).toEqual(expect.objectContaining({ field: 'value' }));
  });

  it('should get YDoc for connected element', async () => {
    const testElementId = 'ydoc-test-element';
    await service.getWorldbuildingData(testElementId, username, slug);
    const ydoc = service.getYDoc(testElementId, username, slug);
    expect(ydoc).toBeDefined();
    expect(ydoc).toBeInstanceOf(Y.Doc);

    expect(service.getYDoc('non-existent', username, slug)).toBeNull();
  });

  describe('tryCreateWebSocketProvider coverage', () => {
    let onlineService: WorldbuildingService;
    let mockAuthTokenService: Partial<AuthTokenService>;
    let mockVersionCompat: Partial<VersionCompatibilityService>;

    beforeEach(() => {
      // Sockets ask for the token by URL; every socket here goes to the
      // active server, so the lookup returns the token.
      const getToken = vi.fn().mockReturnValue('test-token');
      mockAuthTokenService = {
        getToken,
        getTokenForUrl: vi.fn(() => getToken() as string | null),
      };
      mockVersionCompat = {
        syncBlocked: vi
          .fn()
          .mockReturnValue(
            false
          ) as unknown as VersionCompatibilityService['syncBlocked'],
      };

      const onlineSetupService = {
        getMode: vi.fn().mockReturnValue('server'),
        getWebSocketUrl: vi.fn().mockReturnValue('ws://localhost:8333'),
      };

      const mockFactory = {
        getProvider: vi.fn().mockReturnValue(createMockSyncProvider()),
        getCurrentMode: vi.fn().mockReturnValue('online'),
      };

      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          provideHttpClient(withXhr()),
          WorldbuildingService,
          { provide: SetupService, useValue: onlineSetupService },
          { provide: ElementSyncProviderFactory, useValue: mockFactory },
          { provide: AuthTokenService, useValue: mockAuthTokenService },
          { provide: VersionCompatibilityService, useValue: mockVersionCompat },
        ],
      });

      onlineService = TestBed.inject(WorldbuildingService);
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it('rejects denied public loads instead of returning an empty document', async () => {
      vi.spyOn(
        TestBed.inject(PublicProjectContextService),
        'active'
      ).mockReturnValue(true);
      const createAuthWsProvider = vi
        .fn()
        .mockRejectedValue(new Error('Access denied'));
      Object.assign(onlineService, { createAuthWsProvider });
      const destroy = vi.spyOn(Y.Doc.prototype, 'destroy');

      await expect(
        onlineService.getWorldbuildingData('denied-public', username, slug)
      ).rejects.toThrow('Access denied');
      expect(destroy).toHaveBeenCalled();
      expect(onlineService.getYDoc('denied-public', username, slug)).toBeNull();
    });

    describe('when the server cannot be reached at first', () => {
      const provider = {
        synced: true,
        ws: null,
        on: vi.fn(),
        off: vi.fn(),
        destroy: vi.fn(),
      };

      afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
      });

      async function openOffline(id: string, error: Error) {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const connect = vi.fn().mockRejectedValue(error);
        Object.assign(onlineService, { createAuthWsProvider: connect });
        const start = vi.spyOn(ReconnectScheduler.prototype, 'start');
        const opened = await onlineService.openElementDocument(
          id,
          username,
          slug
        );
        return { connect, start, opened: opened! };
      }

      it('connects once it can, and says so', async () => {
        const { connect, start, opened } = await openOffline(
          'late-el',
          new Error('unreachable')
        );
        expect(opened.provider).toBeNull();
        const listener = vi.fn();
        const stopped = vi.fn();
        opened.onProvider(listener);
        opened.onProvider(stopped)();

        connect.mockResolvedValue(provider);
        const scheduler = start.mock.contexts[0] as ReconnectScheduler;
        scheduler.retryNow();
        await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(provider));

        expect(stopped).not.toHaveBeenCalled();
        expect(connect).toHaveBeenCalledTimes(2);
        expect(connect.mock.calls[1][0]).toBe(connect.mock.calls[0][0]);
        const again = await onlineService.openElementDocument(
          'late-el',
          username,
          slug
        );
        expect(again?.provider).toBe(provider);
        expect(scheduler.isActive).toBe(false);
      });

      it('waits while a public project is open', async () => {
        const { connect, start } = await openOffline(
          'waiting-el',
          new Error('unreachable')
        );
        vi.spyOn(
          TestBed.inject(PublicProjectContextService),
          'active'
        ).mockReturnValue(true);
        const scheduler = start.mock.contexts[0] as ReconnectScheduler;
        scheduler.retryNow();
        await vi.waitFor(() => expect(scheduler.isAttemptInFlight).toBe(false));

        expect(connect).toHaveBeenCalledTimes(1);
        expect(scheduler.isActive).toBe(true);
        scheduler.stop();
      });

      it('does not connect an element whose project was closed', async () => {
        const { connect, start } = await openOffline(
          'closed-el',
          new Error('unreachable')
        );
        let answer!: (opened: typeof provider) => void;
        connect.mockReturnValue(new Promise(resolve => (answer = resolve)));
        const scheduler = start.mock.contexts[0] as ReconnectScheduler;
        scheduler.retryNow();
        await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(2));

        await onlineService.closeProject(username, slug);
        answer(provider);

        await vi.waitFor(() => expect(scheduler.isActive).toBe(false));
        expect(provider.destroy).toHaveBeenCalledOnce();
      });

      it('does not try again when the server refuses', async () => {
        const { start } = await openOffline(
          'refused-el',
          new Error('WebSocket authentication denied: forbidden')
        );
        expect(start).not.toHaveBeenCalled();
      });
    });

    describe('public project connections', () => {
      function fakeProvider() {
        return {
          synced: true,
          on: vi.fn(),
          off: vi.fn(),
          once: vi.fn(),
          destroy: vi.fn(),
          disconnect: vi.fn(),
        };
      }

      beforeEach(() => {
        vi.spyOn(
          TestBed.inject(PublicProjectContextService),
          'active'
        ).mockReturnValue(true);
      });

      it('loads over the public-view socket and drops it on leaving', async () => {
        const provider = fakeProvider();
        const createAuthWsProvider = vi.fn().mockResolvedValue(provider);
        Object.assign(onlineService, { createAuthWsProvider });

        await onlineService.getWorldbuildingData('public-el', username, slug);

        expect(createAuthWsProvider.mock.calls[0]).toContain('public-view');
        expect(
          onlineService.getYDoc('public-el', username, slug)
        ).not.toBeNull();

        onlineService.disconnectPublicConnections();

        expect(provider.destroy).toHaveBeenCalled();
        expect(onlineService.getYDoc('public-el', username, slug)).toBeNull();
      });

      it('abandons a load whose project was left while connecting', async () => {
        const provider = fakeProvider();
        let connect!: (value: unknown) => void;
        Object.assign(onlineService, {
          createAuthWsProvider: vi.fn(
            () => new Promise(resolve => (connect = resolve))
          ),
        });

        const load = onlineService.getWorldbuildingData(
          'left-el',
          username,
          slug
        );
        await vi.waitFor(() => expect(connect).toBeDefined());
        onlineService.disconnectPublicConnections();
        connect(provider);

        await expect(load).rejects.toThrow(
          'Public project connection was closed'
        );
        expect(provider.destroy).toHaveBeenCalled();
      });

      it('abandons a load whose project was left while syncing', async () => {
        const provider = { ...fakeProvider(), synced: false };
        Object.assign(onlineService, {
          createAuthWsProvider: vi.fn().mockResolvedValue(provider),
        });

        const load = onlineService.getWorldbuildingData(
          'syncing-el',
          username,
          slug
        );
        await vi.waitFor(() =>
          expect(provider.on).toHaveBeenCalledWith('sync', expect.any(Function))
        );
        onlineService.disconnectPublicConnections();
        const onSync = provider.on.mock.calls.find(
          ([event]) => event === 'sync'
        )?.[1] as (synced: boolean) => void;
        onSync(true);

        await expect(load).rejects.toThrow(
          'Public project connection was closed'
        );
        expect(provider.destroy).toHaveBeenCalled();
      });
    });

    it("should only connect with a token for the socket's server", async () => {
      // A token is stored, but not one for this server
      const getTokenForUrl = mockAuthTokenService.getTokenForUrl as ReturnType<
        typeof vi.fn
      >;
      getTokenForUrl.mockReturnValue(null);
      const createAuthWsProvider = vi.fn();
      Object.assign(onlineService as any, { createAuthWsProvider });

      const data = await onlineService.getWorldbuildingData(
        'elem-other-server',
        username,
        slug
      );

      expect(data).toBeDefined();
      expect(getTokenForUrl).toHaveBeenCalledWith('ws://localhost:8333');
      expect(createAuthWsProvider).not.toHaveBeenCalled();
    });

    it('should not connect when sync is blocked', async () => {
      const createAuthWsProvider = vi.fn();
      Object.assign(onlineService as any, { createAuthWsProvider });
      (
        mockVersionCompat.syncBlocked as unknown as ReturnType<typeof vi.fn>
      ).mockReturnValue(true);

      const data = await onlineService.getWorldbuildingData(
        'elem2',
        username,
        slug
      );
      expect(data).toBeDefined();
      expect(createAuthWsProvider).not.toHaveBeenCalled();
    });

    it('should wait for WebSocket sync before returning', async () => {
      // Create a mock WebSocket provider that fires sync after a short delay
      const listeners = new Map<string, ((...args: unknown[]) => void)[]>();
      const mockWsProvider = {
        synced: false,
        on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
          const cbs = listeners.get(event) ?? [];
          cbs.push(cb);
          listeners.set(event, cbs);
        }),
        off: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
          const cbs = listeners.get(event) ?? [];
          listeners.set(
            event,
            cbs.filter(fn => fn !== cb)
          );
        }),
        destroy: vi.fn(),
      };

      vi.spyOn(
        onlineService as any,
        'tryCreateWebSocketProvider'
      ).mockResolvedValue(mockWsProvider);

      // Fire sync event after a short delay
      setTimeout(() => {
        for (const cb of listeners.get('sync') ?? []) {
          cb(true);
        }
      }, 50);

      const data = await onlineService.getWorldbuildingData(
        'sync-wait-elem',
        username,
        slug
      );

      expect(data).toBeDefined();
      // Verify the sync listener was registered and cleaned up
      expect(mockWsProvider.on).toHaveBeenCalledWith(
        'sync',
        expect.any(Function)
      );
      expect(mockWsProvider.off).toHaveBeenCalledWith(
        'sync',
        expect.any(Function)
      );
    });

    it('should resolve via timeout when WebSocket sync never fires', async () => {
      vi.useFakeTimers();

      const mockWsProvider = {
        synced: false,
        on: vi.fn(),
        off: vi.fn(),
        destroy: vi.fn(),
      };

      vi.spyOn(
        onlineService as any,
        'tryCreateWebSocketProvider'
      ).mockResolvedValue(mockWsProvider);

      const dataPromise = onlineService.getWorldbuildingData(
        'timeout-elem',
        username,
        slug
      );

      // Advance past IndexedDB sync timeout (5s), then WebSocket safety timeout (10s).
      // When IndexedDB doesn't sync immediately, the WebSocket timeout is created
      // at t=5000 and fires at t=15000, so we need to advance in two steps.
      await vi.advanceTimersByTimeAsync(5500);
      await vi.advanceTimersByTimeAsync(11000);

      const data = await dataPromise;

      expect(data).toBeDefined();
      // Verify cleanup: off should be called when timeout fires
      expect(mockWsProvider.off).toHaveBeenCalledWith(
        'sync',
        expect.any(Function)
      );

      vi.useRealTimers();
    });

    it('names the project that the copy on this device is of', async () => {
      vi.spyOn(
        TestBed.inject(ProjectActivationService),
        'projectIdOf'
      ).mockImplementation(key =>
        key === `${username}/${slug}` ? 'project-1' : undefined
      );
      const createAuthWsProvider = vi
        .fn()
        .mockRejectedValue(new Error('refused'));
      Object.assign(onlineService as any, { createAuthWsProvider });

      await onlineService.getWorldbuildingData('named-elem', username, slug);

      expect(createAuthWsProvider.mock.calls[0][0]).toBe(
        `ws://localhost:8333/api/v1/ws/yjs?projectId=project-1&documentId=${username}:${slug}:named-elem/`
      );
    });

    it('should re-authenticate the socket on every reconnect', async () => {
      // A fake provider whose 'status' events drive the real
      // setupReauthentication listener the service installs.
      const statusListeners: ((e: { status: string }) => void)[] = [];
      const ws = {
        send: vi.fn(),
        onmessage: null as ((event: MessageEvent) => void) | null,
      };
      const mockWsProvider = {
        synced: true,
        ws,
        on: vi.fn((event: string, cb: (e: { status: string }) => void) => {
          if (event === 'status') statusListeners.push(cb);
        }),
        off: vi.fn(),
        disconnect: vi.fn(),
        destroy: vi.fn(),
      };
      const emitStatus = (status: string) => {
        for (const cb of statusListeners) cb({ status });
      };
      const createAuthWsProvider = vi.fn().mockResolvedValue(mockWsProvider);
      Object.assign(onlineService as any, { createAuthWsProvider });
      const warn = vi.spyOn((onlineService as any).logger, 'warn');

      await onlineService.getWorldbuildingData('reauth-elem', username, slug);

      expect(createAuthWsProvider).toHaveBeenCalledWith(
        `ws://localhost:8333/api/v1/ws/yjs?documentId=${username}:${slug}:reauth-elem/`,
        '',
        expect.any(Y.Doc),
        'test-token',
        {}
      );
      expect(statusListeners.length).toBeGreaterThan(0);

      // The socket drops and y-websocket reconnects: the current token is
      // sent, read fresh rather than the one captured at first connect.
      (
        mockAuthTokenService.getToken as ReturnType<typeof vi.fn>
      ).mockReturnValue('rotated-token');
      emitStatus('disconnected');
      emitStatus('connected');
      expect(ws.send).toHaveBeenCalledWith('rotated-token');

      // A denial on a later reconnect stops the provider and is logged.
      emitStatus('disconnected');
      emitStatus('connected');
      ws.onmessage?.({ data: 'access-denied:forbidden' } as MessageEvent);
      expect(mockWsProvider.disconnect).toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        'WorldbuildingService',
        expect.stringContaining('reauth-elem')
      );
    });

    describe('when the server refuses a socket that was open', () => {
      const createAuthWsProvider = vi.fn();

      function openSocket() {
        const listeners = new Map<string, ((event: unknown) => void)[]>();
        const ws = {
          send: vi.fn(),
          onmessage: null as ((event: MessageEvent) => void) | null,
        };
        return {
          synced: true,
          ws,
          on: (event: string, listener: (event: unknown) => void) => {
            listeners.set(event, [...(listeners.get(event) ?? []), listener]);
          },
          off: vi.fn(),
          disconnect: vi.fn(),
          destroy: vi.fn(),
          emit: (event: string, detail: unknown) => {
            for (const listener of listeners.get(event) ?? []) listener(detail);
          },
        };
      }

      function use(elementId: string) {
        return onlineService.getWorldbuildingData(elementId, username, slug);
      }

      function setToken(token: string) {
        (
          mockAuthTokenService.getToken as ReturnType<typeof vi.fn>
        ).mockReturnValue(token);
      }

      beforeEach(() => {
        fakeClock();
        createAuthWsProvider.mockReset();
        Object.assign(onlineService, { createAuthWsProvider });
        vi.spyOn(console, 'error').mockImplementation(() => {});
      });

      it('opens another one when the refusal is a passing one', async () => {
        const [first, second] = [openSocket(), openSocket()];
        createAuthWsProvider
          .mockResolvedValueOnce(first)
          .mockResolvedValueOnce(second);
        await use('mira');

        first.emit('status', { status: 'disconnected' });
        first.emit('status', { status: 'connected' });
        first.ws.onmessage?.({
          data: 'access-denied:auth-timeout',
        } as MessageEvent);
        await vi.advanceTimersByTimeAsync(10_000);

        expect(first.destroy).toHaveBeenCalledOnce();
        expect(createAuthWsProvider).toHaveBeenCalledTimes(2);
        const ydoc = onlineService.getYDoc('mira', username, slug);
        expect(createAuthWsProvider.mock.lastCall![2]).toBe(ydoc);
      });

      it('waits for the user to sign in again when the session is over', async () => {
        const first = openSocket();
        createAuthWsProvider.mockResolvedValueOnce(first);
        await use('mira');
        createAuthWsProvider.mockRejectedValue(
          new Error('WebSocket authentication denied: invalid-token')
        );

        first.emit('closed', { code: 4401, reason: 'Session expired' });
        await vi.advanceTimersByTimeAsync(10_000);
        expect(createAuthWsProvider).toHaveBeenCalledTimes(2);
        await use('mira');
        await vi.advanceTimersByTimeAsync(600_000);
        expect(createAuthWsProvider).toHaveBeenCalledTimes(2);

        setToken('new-token');
        createAuthWsProvider.mockResolvedValueOnce(openSocket());
        await use('mira');
        await vi.advanceTimersByTimeAsync(10_000);
        expect(createAuthWsProvider).toHaveBeenCalledTimes(3);
        expect(createAuthWsProvider.mock.lastCall![3]).toBe('new-token');
      });
    });

    it("re-authenticates only with the token of the socket's server", async () => {
      const statusListeners: ((e: { status: string }) => void)[] = [];
      const ws = { send: vi.fn(), onmessage: null };
      const mockWsProvider = {
        synced: true,
        ws,
        on: vi.fn((event: string, cb: (e: { status: string }) => void) => {
          if (event === 'status') statusListeners.push(cb);
        }),
        off: vi.fn(),
        disconnect: vi.fn(),
        destroy: vi.fn(),
      };
      const emitStatus = (status: string) => {
        for (const cb of statusListeners) cb({ status });
      };
      const createAuthWsProvider = vi.fn().mockResolvedValue(mockWsProvider);
      Object.assign(onlineService as any, { createAuthWsProvider });
      const socketUrl = `ws://localhost:8333/api/v1/ws/yjs?documentId=${username}:${slug}:moved-elem/`;

      await onlineService.getWorldbuildingData('moved-elem', username, slug);
      expect(createAuthWsProvider).toHaveBeenCalled();

      // The active profile now belongs to another server: a reconnect of
      // this socket sends no token and stops instead.
      const getTokenForUrl = mockAuthTokenService.getTokenForUrl as ReturnType<
        typeof vi.fn
      >;
      getTokenForUrl.mockImplementation((url: string) =>
        url === socketUrl ? null : 'other-server-token'
      );
      emitStatus('disconnected');
      emitStatus('connected');
      await Promise.resolve();

      expect(getTokenForUrl).toHaveBeenLastCalledWith(socketUrl);
      expect(ws.send).not.toHaveBeenCalled();
      expect(mockWsProvider.disconnect).toHaveBeenCalled();
    });

    it('should skip sync-wait when provider is already synced', async () => {
      const mockWsProvider = {
        synced: true,
        on: vi.fn(),
        off: vi.fn(),
        destroy: vi.fn(),
      };

      vi.spyOn(
        onlineService as any,
        'tryCreateWebSocketProvider'
      ).mockResolvedValue(mockWsProvider);

      const data = await onlineService.getWorldbuildingData(
        'already-synced-elem',
        username,
        slug
      );

      expect(data).toBeDefined();
      // A wait would have taken its listener off again
      expect(mockWsProvider.off).not.toHaveBeenCalled();
    });

    describe('while the server is away', () => {
      const createAuthWsProvider = vi.fn();

      /** A socket whose first sync is still to come. */
      function openSocket() {
        const listeners = new Set<(isSynced: boolean) => void>();
        const socket = {
          synced: false,
          on: (event: string, listener: (isSynced: boolean) => void) => {
            if (event === 'sync') listeners.add(listener);
          },
          off: (_event: string, listener: (isSynced: boolean) => void) => {
            listeners.delete(listener);
          },
          destroy: vi.fn(),
          sync: () => {
            socket.synced = true;
            for (const listener of listeners) listener(true);
          },
        };
        return socket;
      }

      function open(elementId: string) {
        return onlineService.getWorldbuildingData(elementId, username, slug);
      }

      function isKnown(elementId: string) {
        return onlineService.isContentKnown(elementId, username, slug);
      }

      /** Resolves once a stored copy is read, and the server is asked. */
      function serverIsAsked(): Promise<void> {
        return vi.waitFor(
          () => expect(createAuthWsProvider).toHaveBeenCalled(),
          { interval: 1 }
        );
      }

      beforeEach(() => {
        fakeClock();
        createAuthWsProvider
          .mockReset()
          .mockRejectedValue(new Error('WebSocket connection error'));
        Object.assign(onlineService, { createAuthWsProvider });
      });

      it('opens an element, and connects that same document later', async () => {
        await open('away');
        const ydoc = onlineService.getYDoc('away', username, slug);
        await vi.advanceTimersByTimeAsync(10_000);
        const attempts = createAuthWsProvider.mock.calls.length;
        expect(attempts).toBeGreaterThan(1);

        createAuthWsProvider.mockImplementation(() =>
          Promise.resolve(openSocket())
        );
        await vi.advanceTimersByTimeAsync(600_000);

        expect(createAuthWsProvider).toHaveBeenCalledTimes(attempts + 1);
        expect(createAuthWsProvider.mock.lastCall![2]).toBe(ydoc);
      });

      describe('and does not say so', () => {
        function storeContent(elementId: string): Promise<void> {
          const name = `local:worldbuilding:${username}:${slug}:${elementId}`;
          return TestBed.inject(DocumentStorageService).use(
            name,
            new Y.Doc(),
            stored => {
              stored.doc.getMap('worldbuilding').set('age', 42);
              return stored.flush();
            }
          );
        }

        beforeEach(() => {
          // Packets that vanish: an attempt hangs until it is given up.
          createAuthWsProvider.mockImplementation(
            () =>
              new Promise((_resolve, reject) =>
                setTimeout(() => reject(new Error('No answer')), 30_000)
              )
          );
        });

        it('opens what is on this device after a moment, and the next at once', async () => {
          await storeContent('here');
          await storeContent('here-too');
          const onOpen = vi.fn();
          void open('here').then(onOpen);
          await serverIsAsked();
          await vi.advanceTimersByTimeAsync(2900);
          expect(onOpen).not.toHaveBeenCalled();
          await vi.advanceTimersByTimeAsync(200);
          expect(onOpen).toHaveBeenCalledWith(
            expect.objectContaining({ age: 42 })
          );

          expect(await open('here-too')).toMatchObject({ age: 42 });
          expect(await isKnown('here-too')).toBe(true);
          expect(createAuthWsProvider).toHaveBeenCalledOnce();
        });

        it('says after a while that an element is not here, and of the next at once', async () => {
          const onAnswer = vi.fn();
          void isKnown('elsewhere').then(onAnswer);
          await serverIsAsked();
          await vi.advanceTimersByTimeAsync(9900);
          expect(onAnswer).not.toHaveBeenCalled();
          await vi.advanceTimersByTimeAsync(200);
          await vi.waitFor(() => expect(onAnswer).toHaveBeenCalledWith(false));

          expect(await isKnown('elsewhere-too')).toBe(false);
          expect(await isKnown('elsewhere')).toBe(false);
          expect(createAuthWsProvider).toHaveBeenCalledOnce();
        });

        it('connects all of them once the server answers', async () => {
          void isKnown('first');
          await vi.advanceTimersByTimeAsync(10_000);
          await isKnown('second');
          await open('third');
          createAuthWsProvider
            .mockReset()
            .mockImplementation(() => Promise.resolve(openSocket()));

          await vi.advanceTimersByTimeAsync(60_000);

          expect(createAuthWsProvider).toHaveBeenCalledTimes(3);
        });
      });

      it('stores a new element before the server answers', async () => {
        // Packets that vanish: the attempt hangs until the browser gives up.
        createAuthWsProvider.mockReturnValue(new Promise(() => {}));
        const element = {
          id: 'made-here',
          type: ElementType.Worldbuilding,
          name: 'Mira',
          schemaId: 'character-v1',
        } as Element;

        await onlineService.initializeWorldbuildingElement(
          element,
          username,
          slug,
          true
        );

        expect(await open('made-here')).toMatchObject({ name: 'Mira' });
        expect(await isKnown('made-here')).toBe(true);
        expect(createAuthWsProvider).toHaveBeenCalledOnce();
      });

      it('opens at most four sockets at once when it is back', async () => {
        const ids = Array.from({ length: 10 }, (_, index) => `away-${index}`);
        await Promise.all(ids.map(open));
        createAuthWsProvider.mockClear();
        let connecting = 0;
        let most = 0;
        createAuthWsProvider.mockImplementation(async () => {
          most = Math.max(most, ++connecting);
          await new Promise(resolve => setTimeout(resolve, 100));
          connecting--;
          return openSocket();
        });

        await vi.advanceTimersByTimeAsync(10_000);

        expect(createAuthWsProvider).toHaveBeenCalledTimes(ids.length);
        expect(most).toBe(4);
      });

      it('leaves sockets for the chapters after an export of many elements', async () => {
        const ids = Array.from({ length: 102 }, (_, index) => `read-${index}`);
        await Promise.all(ids.map(open));
        await isKnown('shown');
        createAuthWsProvider.mockClear();
        createAuthWsProvider.mockImplementation(() =>
          Promise.resolve(openSocket())
        );

        await vi.advanceTimersByTimeAsync(600_000);
        expect(createAuthWsProvider).toHaveBeenCalledTimes(101);
        expect(createAuthWsProvider.mock.calls[0][0]).toContain(':shown/');

        // The other two are connected once somebody uses them.
        await onlineService.saveWorldbuildingData(
          'read-100',
          { age: 42 },
          username,
          slug
        );
        await vi.advanceTimersByTimeAsync(10_000);
        expect(createAuthWsProvider).toHaveBeenCalledTimes(102);
        expect(createAuthWsProvider.mock.lastCall![0]).toContain(':read-100/');
        void isKnown('read-101');
        await vi.advanceTimersByTimeAsync(10_000);
        expect(createAuthWsProvider).toHaveBeenCalledTimes(103);
      });

      it('does not ask again once the server has refused an element', async () => {
        await open('refused');
        createAuthWsProvider.mockRejectedValue(
          new Error('WebSocket authentication denied: forbidden')
        );
        await vi.advanceTimersByTimeAsync(10_000);
        createAuthWsProvider.mockClear();

        await vi.advanceTimersByTimeAsync(600_000);

        expect(createAuthWsProvider).not.toHaveBeenCalled();
      });

      it('knows an element whose content is on this device', async () => {
        await open('filled-in');
        await onlineService.saveWorldbuildingData(
          'filled-in',
          { age: 42 },
          username,
          slug
        );

        expect(await isKnown('filled-in')).toBe(true);
      });

      it('knows no other one, until it can ask the server', async () => {
        expect(await isKnown('unknown')).toBe(false);
        const arrivals = onlineService.contentArrivals();
        const socket = openSocket();
        createAuthWsProvider.mockResolvedValue(socket);

        const known = isKnown('unknown');
        await vi.advanceTimersByTimeAsync(100);
        socket.sync();

        expect(await known).toBe(true);
        expect(onlineService.contentArrivals()).toBe(arrivals + 1);
      });

      it('remembers that the server has no content for an element', async () => {
        const socket = openSocket();
        createAuthWsProvider.mockResolvedValue(socket);
        const known = isKnown('blank');
        await serverIsAsked();
        socket.sync();
        await known;

        // The next session, without a connection.
        createAuthWsProvider.mockRejectedValue(new Error('offline'));
        const later = TestBed.runInInjectionContext(
          () => new WorldbuildingService()
        );
        Object.assign(later, { createAuthWsProvider });

        expect(await later.isContentKnown('blank', username, slug)).toBe(true);
      });

      it('tells when the content of an open, empty element arrives', async () => {
        await open('empty');
        const arrivals = onlineService.contentArrivals();

        const elsewhere = new Y.Doc();
        elsewhere.getMap('worldbuilding').set('age', 42);
        Y.applyUpdate(
          onlineService.getYDoc('empty', username, slug)!,
          Y.encodeStateAsUpdate(elsewhere)
        );

        expect(onlineService.contentArrivals()).toBe(arrivals + 1);
        expect(await isKnown('empty')).toBe(true);
      });
    });
  });

  it('knows in a Browser profile that an element without content is empty', async () => {
    expect(await service.isContentKnown('blank', username, slug)).toBe(true);
  });

  it('knows nothing of an element that this browser cannot read', async () => {
    const isKnown = () => service.isContentKnown('unreadable', username, slug);
    const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new Error('no storage');
    });
    expect(await isKnown()).toBe(false);
    expect(service.isUnreadable('unreadable', username, slug)).toBe(true);
    expect(service.isUnreadable('another', username, slug)).toBe(false);
    open.mockRestore();
  });

  it('opens an empty sheet for an element without content when somebody wants one', async () => {
    vi.mocked(setupService.getMode!).mockReturnValue('cloud');
    const isKnown = () => service.isContentKnown('arriving', username, slug);
    expect(await isKnown()).toBe(false);
    const arrivals = service.contentArrivals();

    await service.openAsEmpty('arriving', username, slug);

    expect(service.contentArrivals()).toBe(arrivals + 1);
    expect(await isKnown()).toBe(true);
  });

  describe('localEdit$', () => {
    it('should not report updates pulled by Cloud Sync as local edits', async () => {
      const elementId = 'cloud-pulled-element';
      await service.saveWorldbuildingData(
        elementId,
        { description: 'here' },
        username,
        slug
      );
      const ydoc = service.getYDoc(elementId, username, slug)!;
      const edits: string[] = [];
      const sub = service.localEdit$.subscribe(key => edits.push(key));

      ydoc.getMap('worldbuilding').set('fromCloud', 'x');
      ydoc.transact(
        () => ydoc.getMap('worldbuilding').set('fromCloud', 'y'),
        CLOUD_SYNC_ORIGIN
      );
      expect(edits).toHaveLength(1);
      sub.unsubscribe();
    });
  });

  it('shows an element in every window of the browser as it is now', async () => {
    const other = TestBed.runInInjectionContext(
      () => new WorldbuildingService()
    );
    const windows = [service, other];
    const save = (data: Record<string, unknown>, window = service) =>
      window.saveWorldbuildingData('in-two-windows', data, username, slug);
    const shows = (data: Record<string, unknown>) =>
      vi.waitFor(async () => {
        for (const window of windows) {
          expect(
            await window.getWorldbuildingData('in-two-windows', username, slug)
          ).toMatchObject(data);
        }
      });
    const edits: string[] = [];
    const subscription = other.localEdit$.subscribe(key => edits.push(key));

    await save({ notes: 'A smuggler' });
    await shows({ notes: 'A smuggler' });
    await save({ notes: 'A smuggler with a scar' });
    await shows({ notes: 'A smuggler with a scar' });
    // The window that it was written in takes the snapshot of it.
    expect(edits).toEqual([]);

    await save({ notes: 'A smuggler with two scars' }, other);
    await shows({ notes: 'A smuggler with two scars' });
    expect(edits).toHaveLength(1);

    subscription.unsubscribe();
    for (const window of windows) await window.closeProject(username, slug);
  });

  describe('an element on two devices', () => {
    const element = {
      id: 'shared-element',
      type: ElementType.Worldbuilding,
      schemaId: 'character-v1',
      name: 'Mira',
    } as Element;

    /** The same app on another device, which has not heard of this one. */
    function otherDevice(): WorldbuildingService {
      const other = TestBed.runInInjectionContext(
        () => new WorldbuildingService()
      );
      other.setSyncProvider(mockSyncProvider);
      const prefixDocumentId = (id: string) => `other-device:${id}`;
      Object.assign(other, { storageContext: { prefixDocumentId } });
      return other;
    }

    async function openOn(device: WorldbuildingService): Promise<Y.Doc> {
      await device.getWorldbuildingData(element.id, username, slug);
      return device.getYDoc(element.id, username, slug)!;
    }

    function save(
      device: WorldbuildingService,
      data: Record<string, unknown>
    ): Promise<void> {
      return device.saveWorldbuildingData(element.id, data, username, slug);
    }

    function connect(...ydocs: Y.Doc[]): void {
      for (const from of [...ydocs, ...ydocs]) {
        for (const to of ydocs) {
          Y.applyUpdate(to, Y.encodeStateAsUpdate(from), 'socket');
        }
      }
    }

    beforeEach(() => {
      service.saveSchemaToLibrary(mockCharacterSchema);
      // Nothing links devices as it does the windows of one browser.
      vi.stubGlobal('BroadcastChannel', undefined);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('never replaces what the other one filled in with a look at it', async () => {
      const other = otherDevice();
      const there = await openOn(other);
      // The lowest id of a device: of two values Yjs keeps that of the higher.
      there.clientID = 2 ** 24;
      await save(other, { age: 42, looks: { hair: 'red' } });

      await service.initializeWorldbuildingElement(element, username, slug);
      connect(await openOn(service), there);

      const filledIn = { age: 42, looks: { hair: 'red' }, name: 'Mira' };
      expect(there.getMap('worldbuilding').toJSON()).toMatchObject(filledIn);
      expect(
        await service.getWorldbuildingData(element.id, username, slug)
      ).toMatchObject(filledIn);
    });

    it('keeps what each filled in, in one group too', async () => {
      const other = otherDevice();
      await save(service, { age: 42, looks: { hair: 'red', eyes: '' } });
      await save(other, { job: 'pilot', looks: { hair: '', eyes: 'green' } });

      connect(await openOn(service), await openOn(other));

      expect(
        await service.getWorldbuildingData(element.id, username, slug)
      ).toMatchObject({
        age: 42,
        job: 'pilot',
        looks: { hair: 'red', eyes: 'green' },
      });
    });

    it('keeps the look and the picture that the other one gave it', async () => {
      const other = otherDevice();
      const there = await openOn(other);
      there.clientID = 2 ** 24;
      await other.initializeWorldbuildingElement(element, username, slug);
      const identity = {
        image: 'media://portrait.png',
        description: 'A smuggler',
        appearance: { menu: { type: 'color', mode: 'auto', value: '#abcdef' } },
      } as WorldbuildingIdentity;
      await other.saveIdentityData(element.id, identity, username, slug);

      await service.initializeWorldbuildingElement(element, username, slug);
      connect(await openOn(service), there);

      expect(
        await service.getIdentityData(element.id, username, slug)
      ).toMatchObject(identity);
    });

    it('keeps the backgrounds that both gave it in different places', async () => {
      const other = otherDevice();
      for (const device of [service, other]) {
        await device.initializeWorldbuildingElement(element, username, slug);
      }
      const menu = { type: 'color', mode: 'manual', value: '#abcdef' };
      const content = { type: 'color', mode: 'manual', value: '#fedcba' };
      // The form sends what it shows: here also the template's own menu.
      const shown = await other.getIdentityData(element.id, username, slug);
      const saveOn = (device: WorldbuildingService, appearance: unknown) =>
        device.saveIdentityData(
          element.id,
          { appearance } as WorldbuildingIdentity,
          username,
          slug
        );
      await saveOn(service, { menu });
      await saveOn(other, { ...shown.appearance, content });

      // The server only merges.
      const server = new Y.Doc();
      for (const device of [service, other]) {
        const update = Y.encodeStateAsUpdate(await openOn(device));
        Y.applyUpdate(server, update);
      }

      expect(server.getMap('identity').toJSON()).toMatchObject({
        appearance: { menu, content },
      });
    });

    it('shows an open form the text that a blank copy had displaced', async () => {
      await save(service, { looks: { hair: 'red' } });
      const onChange = vi.fn();
      await service.observeChanges(element.id, onChange, username, slug);
      // Stored by an older version: a look at an unknown element.
      const older = new Y.Doc();
      older.clientID = 2 ** 32 - 1;
      older.getMap('worldbuilding').set('looks', new Y.Map([['hair', '']]));

      connect(await openOn(service), older);

      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ looks: { hair: 'red' } })
      );
    });
  });

  it('counts a look at an element as no edit, and stores only what differs', async () => {
    service.saveSchemaToLibrary(mockCharacterSchema);
    const element = {
      id: 'looked-at',
      type: ElementType.Worldbuilding,
      schemaId: 'character-v1',
      name: 'Mira',
    } as Element;
    const edits: string[] = [];
    const sub = service.localEdit$.subscribe(key => edits.push(key));

    await service.initializeWorldbuildingElement(element, username, slug);
    await service.getElementSchemaState(element.id, username, slug);
    const form = { name: 'Mira', age: 0, looks: { hair: '' }, aliases: [] };
    await service.saveWorldbuildingData(element.id, form, username, slug);
    expect(edits).toEqual([]);

    await service.saveWorldbuildingData(
      element.id,
      { ...form, age: 42 },
      username,
      slug
    );
    expect(edits).toEqual([`${username}:${slug}:looked-at`]);
    sub.unsubscribe();
  });

  describe('the stored copy of an element', () => {
    /** The next element that is opened has a copy that is read like this. */
    function readNextCopy(whenSynced: Promise<void>): void {
      const storage = TestBed.inject(DocumentStorageService);
      vi.spyOn(storage, 'open').mockReturnValueOnce({
        name: 'local:slow',
        whenSynced,
        get: () => whenSynced,
      } as unknown as DocumentPersistence);
    }

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it('is waited for, however long it takes to load', async () => {
      vi.useFakeTimers();
      readNextCopy(new Promise(resolve => setTimeout(resolve, 20_000)));
      const onOpen = vi.fn();
      void service.getWorldbuildingData('slow', username, slug).then(onOpen);

      await vi.advanceTimersByTimeAsync(19_000);
      expect(onOpen).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2000);
      expect(onOpen).toHaveBeenCalled();
    });

    it('does not hold the element up when it cannot be read', async () => {
      readNextCopy(Promise.reject(new Error('no storage')));

      expect(
        await service.getWorldbuildingData('unreadable', username, slug)
      ).toEqual({});
    });
  });

  describe('groups of fields', () => {
    it('should reuse an existing Y.Map when saving nested object data twice', async () => {
      const elementId = 'nested-reuse-element';

      // First save: creates the Y.Map for 'appearance'
      await service.saveWorldbuildingData(
        elementId,
        { appearance: { height: '180cm' } },
        username,
        slug
      );

      const created = service
        .getYDoc(elementId, username, slug)!
        .getMap('worldbuilding')
        .get('appearance');

      // Second save: the Y.Map for 'appearance' already exists
      await service.saveWorldbuildingData(
        elementId,
        { appearance: { height: '185cm', weight: '80kg' } },
        username,
        slug
      );

      const savedData = await service.getWorldbuildingData(
        elementId,
        username,
        slug
      );
      expect(savedData?.['appearance']).toEqual({
        height: '185cm',
        weight: '80kg',
      });
      expect(
        service
          .getYDoc(elementId, username, slug)!
          .getMap('worldbuilding')
          .get('appearance')
      ).toBe(created);
    });

    it('stores no empty fields for a new element', async () => {
      const schemaWithDottedFields: ElementTypeSchema = {
        id: 'dotted-schema-v1',
        name: 'Dotted Schema',
        icon: 'person',
        description: 'Schema with every kind of empty field',
        version: 1,
        tabs: [
          {
            key: 'physical',
            label: 'Physical',
            icon: 'body',
            order: 1,
            fields: [
              { key: 'appearance.height', label: 'Height', type: 'text' },
              { key: 'appearance.marks', label: 'Marks', type: 'array' },
              { key: 'occupation', label: 'Occupation', type: 'text' },
              { key: 'aliases', label: 'Aliases', type: 'array' },
              { key: 'secret', label: 'Secret', type: 'checkbox' },
            ],
          },
        ],
        defaultValues: {},
      };

      service.saveSchemaToLibrary(schemaWithDottedFields);

      const element = {
        id: 'dotted-element-1',
        type: ElementType.Worldbuilding,
        schemaId: 'dotted-schema-v1',
        name: 'Test Entity',
      } as Element;

      await service.initializeWorldbuildingElement(element, username, slug);

      const data = await service.getWorldbuildingData(
        'dotted-element-1',
        username,
        slug
      );
      expect(Object.keys(data!).sort()).toEqual([
        'createdDate',
        'id',
        'name',
        'schemaId',
      ]);
    });
  });

  describe('closeProject', () => {
    const open = (id: string, project = slug) =>
      service.getWorldbuildingData(id, username, project);
    const documentOf = (id: string, project = slug) =>
      service.getYDoc(id, username, project);
    const closingOf = (id: string) =>
      vi.spyOn(
        service['connections'].get(`${username}:${slug}:${id}`)!
          .indexeddbProvider!,
        'close'
      );

    it('lets go of its entries, so that they are read anew', async () => {
      await open('hero');
      await open('villain');
      const closing = ['hero', 'villain'].map(closingOf);
      const old = documentOf('hero')!;

      await service.closeProject(username, slug);

      for (const close of closing) expect(close).toHaveBeenCalledOnce();
      expect(documentOf('hero')).toBeNull();
      await open('hero');
      expect(documentOf('hero')).not.toBe(old);
    });

    it('also closes one that was still being opened', async () => {
      const opening = open('late');

      await service.closeProject(username, slug);

      await opening;
      expect(documentOf('late')).toBeNull();
    });

    it("leaves other projects' entries open", async () => {
      await open('hero', `${slug}-2`);
      const other = documentOf('hero', `${slug}-2`);

      await service.closeProject(username, slug);

      expect(documentOf('hero', `${slug}-2`)).toBe(other);
    });

    it('closes the others when a database fails', async () => {
      await open('broken');
      await open('hero');
      closingOf('broken').mockRejectedValueOnce(new Error('no database'));
      const close = closingOf('hero');

      await service.closeProject(username, slug);

      expect(close).toHaveBeenCalledOnce();
      expect(documentOf('broken')).toBeNull();
    });
  });

  describe('openElementDocument', () => {
    it("opens the document that holds the element's fields", async () => {
      await service.saveWorldbuildingData(
        'hero',
        { name: 'Ada' },
        username,
        slug
      );
      const opened = await service.openElementDocument('hero', username, slug);

      expect(opened?.ydoc.getMap('worldbuilding').get('name')).toBe('Ada');
      const again = await service.openElementDocument('hero', username, slug);
      expect(again?.ydoc).toBe(opened?.ydoc);
    });
  });
});
