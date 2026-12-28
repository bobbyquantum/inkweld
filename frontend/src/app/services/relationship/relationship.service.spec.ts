import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element, ElementType } from '@inkweld/index';
import {
  type ElementRelationship,
  RelationshipCategory,
  type RelationshipTypeDefinition,
} from '@models/element-ref.model';
import { BehaviorSubject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { LoggerService } from '../core/logger.service';
import { ProjectStateService } from '../project/project-state.service';
import { ElementSyncProviderFactory } from '../sync/element-sync-provider.factory';
import { RelationshipService } from './relationship.service';

// Mock relationship types (simulating what would come from a project template)
const MOCK_RELATIONSHIP_TYPES: RelationshipTypeDefinition[] = [
  {
    id: 'parent',
    name: 'Parent',
    inverseLabel: 'Child of',
    showInverse: true,
    category: RelationshipCategory.Familial,
    icon: 'family_restroom',
    isBuiltIn: false,
    sourceEndpoint: { allowedSchemas: ['character-v1'] },
    targetEndpoint: { allowedSchemas: ['character-v1'] },
  },
  {
    id: 'referenced-in',
    name: 'Referenced in',
    inverseLabel: 'References',
    showInverse: true,
    category: RelationshipCategory.Reference,
    icon: 'link',
    isBuiltIn: false,
    sourceEndpoint: { allowedSchemas: [] },
    targetEndpoint: { allowedSchemas: [] },
  },
  {
    id: 'lives-at',
    name: 'Lives at',
    inverseLabel: 'Residence of',
    showInverse: true,
    category: RelationshipCategory.Spatial,
    icon: 'place',
    isBuiltIn: false,
    sourceEndpoint: { allowedSchemas: ['character-v1'] },
    targetEndpoint: { allowedSchemas: ['location-v1'] },
  },
];

describe('RelationshipService', () => {
  let service: RelationshipService;
  let mockLogger: {
    debug: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };
  let mockProjectState: {
    elements: ReturnType<typeof signal<Element[]>>;
    trashedElementIds: () => Set<string>;
  };
  let mockSyncProvider: {
    getRelationships: ReturnType<typeof vi.fn>;
    updateRelationships: ReturnType<typeof vi.fn>;
    getCustomRelationshipTypes: ReturnType<typeof vi.fn>;
    updateCustomRelationshipTypes: ReturnType<typeof vi.fn>;
    relationships$: BehaviorSubject<ElementRelationship[]>;
    customRelationshipTypes$: BehaviorSubject<RelationshipTypeDefinition[]>;
  };
  let mockSyncProviderFactory: {
    getProvider: ReturnType<typeof vi.fn>;
  };

  // Test data storage (simulating Yjs arrays)
  let relationshipsStore: ElementRelationship[];
  let customTypesStore: RelationshipTypeDefinition[];

  const mockElements: Element[] = [
    {
      id: 'char-1',
      name: 'John Smith',
      type: ElementType.Worldbuilding,
      schemaId: 'character-v1',
      parentId: null,
      order: 0,
      level: 0,
      expandable: false,
      version: 1,
      metadata: {},
    },
    {
      id: 'char-2',
      name: 'Jane Doe',
      type: ElementType.Worldbuilding,
      schemaId: 'character-v1',
      parentId: null,
      order: 1,
      level: 0,
      expandable: false,
      version: 1,
      metadata: {},
    },
    {
      id: 'loc-1',
      name: 'Castle Blackwood',
      type: ElementType.Worldbuilding,
      schemaId: 'location-v1',
      parentId: null,
      order: 2,
      level: 0,
      expandable: false,
      version: 1,
      metadata: {},
    },
  ];

  beforeEach(() => {
    // Reset stores - pre-seed with default relationship types (as would happen at project creation)
    relationshipsStore = [];
    customTypesStore = [...MOCK_RELATIONSHIP_TYPES];

    mockLogger = {
      debug: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    mockProjectState = {
      elements: signal(mockElements),
      trashedElementIds: () => new Set(['in-the-trash']),
    };

    // Create mock sync provider that uses the stores
    mockSyncProvider = {
      getRelationships: vi.fn().mockImplementation(() => relationshipsStore),
      updateRelationships: vi
        .fn()
        .mockImplementation((rels: ElementRelationship[]) => {
          relationshipsStore = rels;
          mockSyncProvider.relationships$.next(rels);
        }),
      getCustomRelationshipTypes: vi
        .fn()
        .mockImplementation(() => customTypesStore),
      updateCustomRelationshipTypes: vi
        .fn()
        .mockImplementation((types: RelationshipTypeDefinition[]) => {
          customTypesStore = types;
          mockSyncProvider.customRelationshipTypes$.next(types);
        }),
      relationships$: new BehaviorSubject<ElementRelationship[]>([]),
      // Initialize with seeded types (as would happen at project creation)
      customRelationshipTypes$: new BehaviorSubject<
        RelationshipTypeDefinition[]
      >([...MOCK_RELATIONSHIP_TYPES]),
    };

    mockSyncProviderFactory = {
      getProvider: vi.fn().mockReturnValue(mockSyncProvider),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        RelationshipService,
        { provide: LoggerService, useValue: mockLogger },
        { provide: ProjectStateService, useValue: mockProjectState },
        {
          provide: ElementSyncProviderFactory,
          useValue: mockSyncProviderFactory,
        },
      ],
    });

    service = TestBed.inject(RelationshipService);
  });

  describe('initialization', () => {
    it('should initialize with seeded default types', () => {
      // Types are now seeded at project creation
      expect(service.customTypes()).toHaveLength(
        MOCK_RELATIONSHIP_TYPES.length
      );
    });

    it('should have built-in types available', () => {
      const types = service.getAllTypes();
      expect(types.length).toBeGreaterThan(0);
      expect(types.some(t => t.id === 'parent')).toBe(true);
      expect(types.some(t => t.id === 'referenced-in')).toBe(true);
    });
  });

  describe('relationship CRUD', () => {
    it('should use the id it is given, for an object that refers to it', () => {
      const relationship = service.addRelationship(
        'canvas-1',
        'char-2',
        'canvas-pin',
        { id: 'planned-id' }
      );

      expect(relationship.id).toBe('planned-id');
    });

    it('should add a relationship', () => {
      const relationship = service.addRelationship(
        'char-1',
        'char-2',
        'parent-of',
        { note: 'Father' }
      );

      expect(relationship.id).toBeDefined();
      expect(relationship.sourceElementId).toBe('char-1');
      expect(relationship.targetElementId).toBe('char-2');
      expect(relationship.relationshipTypeId).toBe('parent-of');
      expect(relationship.note).toBe('Father');

      expect(mockSyncProvider.updateRelationships).toHaveBeenCalled();
      expect(relationshipsStore).toHaveLength(1);
    });

    it('should get outgoing relationships', () => {
      service.addRelationship('char-1', 'char-2', 'parent-of');
      service.addRelationship('char-1', 'loc-1', 'lives-at');
      service.addRelationship('char-2', 'char-1', 'friend-of');

      const outgoing = service.getOutgoingRelationships('char-1');

      expect(outgoing).toHaveLength(2);
      expect(outgoing.every(r => r.sourceElementId === 'char-1')).toBe(true);
    });

    it('should get incoming relationships (backlinks)', () => {
      service.addRelationship('char-1', 'char-2', 'parent-of');
      service.addRelationship('char-1', 'loc-1', 'lives-at');

      const incoming = service.getIncomingRelationships('char-2');

      expect(incoming).toHaveLength(1);
      expect(incoming[0].sourceElementId).toBe('char-1');
    });

    it('should get relationship view (outgoing + incoming)', () => {
      service.addRelationship('char-1', 'char-2', 'parent-of');
      service.addRelationship('loc-1', 'char-2', 'home-of');

      const view = service.getRelationshipView('char-2');

      expect(view.outgoing).toHaveLength(0);
      expect(view.incoming).toHaveLength(2);
    });

    it('should update a relationship', () => {
      const rel = service.addRelationship('char-1', 'char-2', 'parent-of');

      const updated = service.updateRelationship(rel.id, {
        note: 'Adopted father',
        relationshipTypeId: 'guardian-of',
      });

      expect(updated).not.toBeNull();
      expect(updated?.note).toBe('Adopted father');
      expect(updated?.relationshipTypeId).toBe('guardian-of');
    });

    it('should return null when updating non-existent relationship', () => {
      const result = service.updateRelationship('fake-id', { note: 'test' });
      expect(result).toBeNull();
    });

    it('should remove a relationship', () => {
      const rel = service.addRelationship('char-1', 'char-2', 'parent-of');

      const removed = service.removeRelationship(rel.id);

      expect(removed).toBe(true);
      expect(relationshipsStore).toHaveLength(0);
    });

    it('removes several relationships in a single write', () => {
      const a = service.addRelationship('char-1', 'char-2', 'parent-of');
      const b = service.addRelationship('char-1', 'char-3', 'parent-of');
      service.addRelationship('char-2', 'char-3', 'parent-of');
      const writes = mockSyncProvider.updateRelationships.mock.calls.length;

      const removed = service.removeRelationships([a.id, b.id, 'missing']);

      expect(removed).toBe(2);
      expect(relationshipsStore).toHaveLength(1);
      expect(mockSyncProvider.updateRelationships.mock.calls).toHaveLength(
        writes + 1
      );
      expect(service.removeRelationships([])).toBe(0);
    });

    it('puts relationships back as they were, in a single write', () => {
      const removed = [
        service.addRelationship('char-1', 'char-2', 'parent-of', {
          note: 'Father',
        }),
        service.addRelationship('char-1', 'in-the-trash', 'parent-of'),
      ];
      const kept = service.addRelationship('char-2', 'loc-1', 'lives-at');
      service.removeRelationships(removed.map(r => r.id));
      const { calls } = mockSyncProvider.updateRelationships.mock;
      const writes = calls.length;

      service.restoreRelationships([...removed, kept]);
      expect(relationshipsStore).toEqual([kept, ...removed]);

      service.restoreRelationships(removed);
      expect(calls).toHaveLength(writes + 1);
    });

    it('puts back no relationship of an element that is gone', () => {
      const from = service.addRelationship('gone', 'char-1', 'parent-of');
      const to = service.addRelationship('char-1', 'gone', 'parent-of');
      service.removeRelationships([from.id, to.id]);

      service.restoreRelationships([from, to]);
      expect(relationshipsStore).toEqual([]);
    });

    it('should return false when removing non-existent relationship', () => {
      const result = service.removeRelationship('fake-id');
      expect(result).toBe(false);
    });

    it('should find relationships between two elements', () => {
      service.addRelationship('char-1', 'char-2', 'parent-of');
      service.addRelationship('char-1', 'char-2', 'mentor-of');
      service.addRelationship('char-1', 'loc-1', 'lives-at');

      const between = service.findRelationshipsBetween('char-1', 'char-2');

      expect(between).toHaveLength(2);
    });
  });

  describe('document context relationships', () => {
    it('should find relationships in a document', () => {
      service.addRelationship('char-1', 'char-2', 'referenced-in', {
        documentContext: { documentId: 'doc-1' },
      });
      service.addRelationship('char-1', 'loc-1', 'referenced-in', {
        documentContext: { documentId: 'doc-1' },
      });
      service.addRelationship('char-2', 'loc-1', 'referenced-in', {
        documentContext: { documentId: 'doc-2' },
      });

      const inDoc1 = service.findRelationshipsInDocument('doc-1');

      expect(inDoc1).toHaveLength(2);
    });

    it('should remove all relationships from a document', () => {
      service.addRelationship('char-1', 'char-2', 'referenced-in', {
        documentContext: { documentId: 'doc-1' },
      });
      service.addRelationship('char-1', 'loc-1', 'referenced-in', {
        documentContext: { documentId: 'doc-1' },
      });
      service.addRelationship('char-2', 'loc-1', 'referenced-in', {
        documentContext: { documentId: 'doc-2' },
      });

      const removed = service.removeRelationshipsFromDocument('doc-1');

      expect(removed).toBe(2);
      expect(relationshipsStore).toHaveLength(1);
    });

    it('should remove relationships from document for specific target', () => {
      service.addRelationship('char-1', 'char-2', 'referenced-in', {
        documentContext: { documentId: 'doc-1' },
      });
      service.addRelationship('char-1', 'loc-1', 'referenced-in', {
        documentContext: { documentId: 'doc-1' },
      });

      const removed = service.removeRelationshipsFromDocument(
        'doc-1',
        'char-2'
      );

      expect(removed).toBe(1);
      expect(relationshipsStore).toHaveLength(1);
      expect(relationshipsStore[0].targetElementId).toBe('loc-1');
    });
  });

  describe('isTargetFull', () => {
    beforeEach(() => {
      service.addCustomType({
        category: RelationshipCategory.Familial,
        name: 'Birth parent of',
        inverseLabel: 'Birth child of',
        showInverse: true,
        sourceEndpoint: { allowedSchemas: [] },
        targetEndpoint: { allowedSchemas: [], maxCount: 2 },
      });
    });

    const cappedId = () =>
      service.customTypes().find(t => t.name === 'Birth parent of')!.id;

    it('is false until the target has as many links as the type allows', () => {
      service.addRelationship('char-1', 'char-3', cappedId());
      expect(service.isTargetFull('char-3', cappedId())).toBe(false);

      service.addRelationship('char-2', 'char-3', cappedId());
      expect(service.isTargetFull('char-3', cappedId())).toBe(true);
      // Other targets keep their own count
      expect(service.isTargetFull('char-1', cappedId())).toBe(false);
    });

    it('is never full for a type with no limit', () => {
      service.addRelationship('char-1', 'char-3', 'parent');
      service.addRelationship('char-2', 'char-3', 'parent');
      expect(service.isTargetFull('char-3', 'parent')).toBe(false);
      expect(service.isTargetFull('char-3', 'unknown-type')).toBe(false);
    });
  });

  describe('relationship type categories', () => {
    it('reads a category written in capitals as the known category', () => {
      customTypesStore = [
        {
          ...MOCK_RELATIONSHIP_TYPES[0],
          id: 'shouty',
          category: 'FAMILIAL' as RelationshipCategory,
        },
      ];
      mockSyncProvider.customRelationshipTypes$.next(customTypesStore);

      expect(service.getTypeById('shouty')?.category).toBe(
        RelationshipCategory.Familial
      );
      expect(service.customTypes()[0].category).toBe(
        RelationshipCategory.Familial
      );
    });
  });

  describe('relationship types', () => {
    it('should get type by ID', () => {
      const type = service.getTypeById('parent');
      expect(type).toBeDefined();
      expect(type?.name).toBe('Parent');
      expect(type?.inverseLabel).toBe('Child of');
    });

    it('should return undefined for unknown type ID', () => {
      const type = service.getTypeById('unknown-type');
      expect(type).toBeUndefined();
    });

    it('should add custom relationship type', () => {
      const newType = service.addCustomType({
        category: RelationshipCategory.Custom,
        name: 'Nemesis of',
        inverseLabel: 'Hunted by',
        showInverse: true,
        icon: 'skull',
        sourceEndpoint: { allowedSchemas: [] },
        targetEndpoint: { allowedSchemas: [] },
      });

      expect(newType.id).toMatch(/^custom-/);
      expect(newType.isBuiltIn).toBe(false);
      expect(newType.name).toBe('Nemesis of');

      expect(mockSyncProvider.updateCustomRelationshipTypes).toHaveBeenCalled();
    });

    it('should update custom relationship type', () => {
      const newType = service.addCustomType({
        category: RelationshipCategory.Custom,
        name: 'Test Type',
        inverseLabel: 'Test Type (inverse)',
        showInverse: true,
        sourceEndpoint: { allowedSchemas: [] },
        targetEndpoint: { allowedSchemas: [] },
      });

      const updated = service.updateCustomType(newType.id, {
        name: 'Updated Type',
        icon: 'star',
      });

      expect(updated).toBe(true);
      const updatedType = customTypesStore.find(t => t.id === newType.id);
      expect(updatedType?.name).toBe('Updated Type');
      expect(updatedType?.icon).toBe('star');
    });

    it('should not update non-existent types', () => {
      const updated = service.updateCustomType('fake-id', {
        name: 'Hacked!',
      });

      expect(updated).toBe(false);
    });

    it('should remove custom relationship type', () => {
      const initialCount = customTypesStore.length;

      const newType = service.addCustomType({
        category: RelationshipCategory.Custom,
        name: 'Temporary Type',
        inverseLabel: 'Temporary Type (inverse)',
        showInverse: true,
        sourceEndpoint: { allowedSchemas: [] },
        targetEndpoint: { allowedSchemas: [] },
      });

      expect(customTypesStore).toHaveLength(initialCount + 1);

      const removed = service.removeCustomType(newType.id);
      expect(removed).toBe(true);

      expect(customTypesStore).toHaveLength(initialCount);
      expect(customTypesStore.find(t => t.id === newType.id)).toBeUndefined();
    });

    it('should not remove non-existent types', () => {
      const removed = service.removeCustomType('fake-type');
      expect(removed).toBe(false);
    });

    it('should add a raw type with a specific ID', () => {
      const rawType: RelationshipTypeDefinition = {
        id: 'canvas-pin',
        category: 'Spatial' as RelationshipCategory,
        name: 'Pinned on Canvas',
        inverseLabel: 'Has Canvas Pin',
        showInverse: true,
        icon: 'push_pin',
        isBuiltIn: false,
        sourceEndpoint: { allowedSchemas: [] },
        targetEndpoint: { allowedSchemas: [] },
      };

      service.addRawType(rawType);

      const found = service.getTypeById('canvas-pin');
      expect(found).toBeDefined();
      expect(found?.name).toBe('Pinned on Canvas');
    });

    it('should not overwrite existing type in addRawType', () => {
      const rawType: RelationshipTypeDefinition = {
        id: 'canvas-pin',
        category: 'Spatial' as RelationshipCategory,
        name: 'Pinned on Canvas',
        inverseLabel: 'Has Canvas Pin',
        showInverse: true,
        icon: 'push_pin',
        isBuiltIn: false,
        sourceEndpoint: { allowedSchemas: [] },
        targetEndpoint: { allowedSchemas: [] },
      };

      service.addRawType(rawType);
      const countBefore = customTypesStore.length;

      // Call again — should be a no-op
      service.addRawType({ ...rawType, name: 'Overwritten?' });
      expect(customTypesStore).toHaveLength(countBefore);
      expect(service.getTypeById('canvas-pin')?.name).toBe('Pinned on Canvas');
    });
  });

  describe('resolveRelationship', () => {
    it('should resolve outgoing relationship', () => {
      const relationship: ElementRelationship = {
        id: 'rel-1',
        sourceElementId: 'char-1',
        targetElementId: 'char-2',
        relationshipTypeId: 'parent',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const resolved = service.resolveRelationship(relationship, false);

      expect(resolved).not.toBeNull();
      expect(resolved?.relatedElement.id).toBe('char-2');
      expect(resolved?.relatedElement.name).toBe('Jane Doe');
      expect(resolved?.isIncoming).toBe(false);
      expect(resolved?.displayLabel).toBe('Parent');
    });

    it('should resolve incoming relationship with inverse label', () => {
      const relationship: ElementRelationship = {
        id: 'rel-1',
        sourceElementId: 'char-1',
        targetElementId: 'char-2',
        relationshipTypeId: 'parent',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const resolved = service.resolveRelationship(relationship, true);

      expect(resolved).not.toBeNull();
      expect(resolved?.relatedElement.id).toBe('char-1');
      expect(resolved?.relatedElement.name).toBe('John Smith');
      expect(resolved?.isIncoming).toBe(true);
      expect(resolved?.displayLabel).toBe('Child of');
    });

    it('should return null for unknown element', () => {
      const relationship: ElementRelationship = {
        id: 'rel-1',
        sourceElementId: 'unknown-id',
        targetElementId: 'char-2',
        relationshipTypeId: 'parent',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const resolved = service.resolveRelationship(relationship, true);
      expect(resolved).toBeNull();
    });

    it('should return null for unknown relationship type', () => {
      const relationship: ElementRelationship = {
        id: 'rel-1',
        sourceElementId: 'char-1',
        targetElementId: 'char-2',
        relationshipTypeId: 'unknown-type',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const resolved = service.resolveRelationship(relationship, false);
      expect(resolved).toBeNull();
    });
  });

  describe('utility methods', () => {
    it('should check if element has relationships', () => {
      expect(service.hasRelationships('char-1')).toBe(false);

      service.addRelationship('char-1', 'char-2', 'parent');

      expect(service.hasRelationships('char-1')).toBe(true);
      expect(service.hasRelationships('char-2')).toBe(true); // incoming
      expect(service.hasRelationships('loc-1')).toBe(false);
    });

    it('should get relationship count', () => {
      service.addRelationship('char-1', 'char-2', 'parent');
      service.addRelationship('char-1', 'loc-1', 'residence');
      service.addRelationship('loc-1', 'char-1', 'houses');

      const count = service.getRelationshipCount('char-1');

      expect(count.outgoing).toBe(2);
      expect(count.incoming).toBe(1);
      expect(count.total).toBe(3);
    });

    it('should remove all relationships for element', () => {
      service.addRelationship('char-1', 'char-2', 'parent');
      service.addRelationship('char-2', 'char-1', 'child');
      service.addRelationship('char-2', 'loc-1', 'residence');

      const removed = service.removeAllRelationshipsForElement('char-1');

      expect(removed).toBe(2);
      expect(relationshipsStore).toHaveLength(1);
      expect(relationshipsStore[0].sourceElementId).toBe('char-2');
      expect(relationshipsStore[0].targetElementId).toBe('loc-1');
    });
  });
});
