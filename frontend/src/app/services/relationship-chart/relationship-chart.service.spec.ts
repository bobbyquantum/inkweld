import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element, ElementType } from '@inkweld/index';
import {
  type ElementRelationship,
  RelationshipCategory,
  type RelationshipTypeDefinition,
} from '@models/element-ref.model';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { LoggerService } from '../core/logger.service';
import { ProjectStateService } from '../project/project-state.service';
import { RelationshipService } from '../relationship/relationship.service';
import { RelationshipChartService } from './relationship-chart.service';

// ─────────────────────────────────────────────────────────────────────────────
// Test Helpers
// ─────────────────────────────────────────────────────────────────────────────

function makeElement(overrides: Partial<Element> = {}): Element {
  return {
    id: 'el-1',
    name: 'Test Element',
    type: ElementType.Worldbuilding,
    parentId: null,
    order: 0,
    level: 0,
    expandable: false,
    version: 1,
    metadata: {},
    ...overrides,
  };
}

function makeRelationship(
  overrides: Partial<ElementRelationship> = {}
): ElementRelationship {
  return {
    id: 'rel-1',
    sourceElementId: 'el-1',
    targetElementId: 'el-2',
    relationshipTypeId: 'friend',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeRelType(
  overrides: Partial<RelationshipTypeDefinition> = {}
): RelationshipTypeDefinition {
  return {
    id: 'friend',
    name: 'Friend',
    inverseLabel: 'Friend of',
    showInverse: true,
    category: RelationshipCategory.Social,
    isBuiltIn: true,
    sourceEndpoint: { allowedSchemas: [] },
    targetEndpoint: { allowedSchemas: [] },
    color: '#5B8FF9',
    ...overrides,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────────────────────

describe('RelationshipChartService', () => {
  let service: RelationshipChartService;
  const mockElements = signal<Element[]>([]);
  const mockRelationships = signal<ElementRelationship[]>([]);
  const mockAllTypes = signal<RelationshipTypeDefinition[]>([]);

  const mockProjectState = {
    elements: mockElements,
    canWrite: signal(true),
    updateElementMetadata: vi.fn(),
    project: vi.fn(() => null),
  };

  const mockRelationshipService = {
    relationships: mockRelationships,
    allTypes: mockAllTypes,
    getAllRelationships: vi.fn(() => mockRelationships()),
  };

  const mockLogger = {
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
  };

  beforeEach(() => {
    // Restore any spies on globals (e.g. localStorage) left by other test
    // files — with isolate: false, vi.clearAllMocks() clears spy behaviour
    // without restoring originals, which breaks real localStorage access.
    if (typeof (localStorage.getItem as any).mockRestore === 'function') {
      (localStorage.getItem as any).mockRestore();
    }
    if (typeof (localStorage.setItem as any).mockRestore === 'function') {
      (localStorage.setItem as any).mockRestore();
    }

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        RelationshipChartService,
        { provide: ProjectStateService, useValue: mockProjectState },
        { provide: RelationshipService, useValue: mockRelationshipService },
        { provide: LoggerService, useValue: mockLogger },
      ],
    });

    service = TestBed.inject(RelationshipChartService);
    mockElements.set([]);
    mockRelationships.set([]);
    mockAllTypes.set([]);
    mockProjectState.canWrite.set(true);
    vi.clearAllMocks();
  });

  // ─────────────────────────────────────────────────────────────────────────
  // buildGraph
  // ─────────────────────────────────────────────────────────────────────────

  describe('buildGraph', () => {
    it('should return empty graph when no elements', () => {
      const result = service.buildGraph([], [], [], {
        mode: 'all',
        includedElementIds: [],
        relationshipTypeIds: [],
        schemaIds: [],
        elementTypes: [],
        showOrphans: false,
      });
      expect(result.nodes).toHaveLength(0);
      expect(result.edges).toHaveLength(0);
    });

    it('should include elements with relationships and exclude orphans', () => {
      const elements = [
        makeElement({ id: 'a', name: 'Alice', schemaId: 'character-v1' }),
        makeElement({ id: 'b', name: 'Bob', schemaId: 'character-v1' }),
        makeElement({ id: 'c', name: 'Orphan', schemaId: 'character-v1' }),
      ];
      const relationships = [
        makeRelationship({ sourceElementId: 'a', targetElementId: 'b' }),
      ];
      const types = [makeRelType()];

      const result = service.buildGraph(elements, relationships, types, {
        mode: 'all',
        includedElementIds: [],
        relationshipTypeIds: [],
        schemaIds: [],
        elementTypes: [],
        showOrphans: false,
      });

      expect(result.nodes).toHaveLength(2);
      expect(result.nodes.map(n => n.id)).toContain('a');
      expect(result.nodes.map(n => n.id)).toContain('b');
      expect(result.nodes.map(n => n.id)).not.toContain('c');
      expect(result.edges).toHaveLength(1);
    });

    it('should include orphans when showOrphans is true', () => {
      const elements = [
        makeElement({ id: 'a', name: 'Alice', schemaId: 'character-v1' }),
        makeElement({ id: 'b', name: 'Orphan', schemaId: 'character-v1' }),
      ];

      const result = service.buildGraph(elements, [], [], {
        mode: 'all',
        includedElementIds: [],
        relationshipTypeIds: [],
        schemaIds: [],
        elementTypes: [],
        showOrphans: true,
      });

      expect(result.nodes).toHaveLength(2);
    });

    it('should filter by relationship type', () => {
      const elements = [
        makeElement({ id: 'a', name: 'Alice' }),
        makeElement({ id: 'b', name: 'Bob' }),
        makeElement({ id: 'c', name: 'City' }),
      ];
      const relationships = [
        makeRelationship({
          id: 'r1',
          sourceElementId: 'a',
          targetElementId: 'b',
          relationshipTypeId: 'friend',
        }),
        makeRelationship({
          id: 'r2',
          sourceElementId: 'a',
          targetElementId: 'c',
          relationshipTypeId: 'located_in',
        }),
      ];
      const types = [
        makeRelType({ id: 'friend', name: 'Friend' }),
        makeRelType({ id: 'located_in', name: 'Located in' }),
      ];

      const result = service.buildGraph(elements, relationships, types, {
        mode: 'all',
        includedElementIds: [],
        relationshipTypeIds: ['friend'],
        schemaIds: [],
        elementTypes: [],
        showOrphans: false,
      });

      expect(result.edges).toHaveLength(1);
      expect(result.edges[0].relationshipTypeId).toBe('friend');
      // 'c' should be excluded since its only relationship was filtered out
      expect(result.nodes.map(n => n.id)).not.toContain('c');
    });

    it('should filter by element type', () => {
      const elements = [
        makeElement({
          id: 'a',
          name: 'Alice',
          type: ElementType.Worldbuilding,
        }),
        makeElement({ id: 'b', name: 'Chapter 1', type: ElementType.Item }),
      ];
      const relationships = [
        makeRelationship({ sourceElementId: 'a', targetElementId: 'b' }),
      ];
      const types = [makeRelType()];

      const result = service.buildGraph(elements, relationships, types, {
        mode: 'all',
        includedElementIds: [],
        relationshipTypeIds: [],
        schemaIds: [],
        elementTypes: [ElementType.Worldbuilding],
        showOrphans: false,
      });

      expect(result.nodes).toHaveLength(1);
      expect(result.nodes[0].type).toBe(ElementType.Worldbuilding);
    });

    it('should exclude folders and chart elements', () => {
      const elements = [
        makeElement({
          id: 'a',
          name: 'Alice',
          type: ElementType.Worldbuilding,
        }),
        makeElement({ id: 'b', name: 'My Folder', type: ElementType.Folder }),
        makeElement({
          id: 'c',
          name: 'My Chart',
          type: ElementType.RelationshipChart,
        }),
        makeElement({
          id: 'd',
          name: 'My Novel',
          type: ElementType.VisualNovel,
        }),
      ];

      const result = service.buildGraph(elements, [], [], {
        mode: 'all',
        includedElementIds: [],
        relationshipTypeIds: [],
        schemaIds: [],
        elementTypes: [],
        showOrphans: true,
      });

      expect(result.nodes).toHaveLength(1);
      expect(result.nodes[0].id).toBe('a');
    });

    it('should apply focus mode with BFS depth limiting', () => {
      const elements = [
        makeElement({ id: 'a', name: 'Center' }),
        makeElement({ id: 'b', name: 'Depth 1' }),
        makeElement({ id: 'c', name: 'Depth 2' }),
        makeElement({ id: 'd', name: 'Depth 3 (outside)' }),
      ];
      const relationships = [
        makeRelationship({
          id: 'r1',
          sourceElementId: 'a',
          targetElementId: 'b',
        }),
        makeRelationship({
          id: 'r2',
          sourceElementId: 'b',
          targetElementId: 'c',
        }),
        makeRelationship({
          id: 'r3',
          sourceElementId: 'c',
          targetElementId: 'd',
        }),
      ];
      const types = [makeRelType()];

      const result = service.buildGraph(elements, relationships, types, {
        mode: 'all',
        includedElementIds: [],
        relationshipTypeIds: [],
        schemaIds: [],
        elementTypes: [],
        showOrphans: false,
        focusElementId: 'a',
        maxDepth: 2,
      });

      expect(result.nodes.map(n => n.id)).toContain('a');
      expect(result.nodes.map(n => n.id)).toContain('b');
      expect(result.nodes.map(n => n.id)).toContain('c');
      expect(result.nodes.map(n => n.id)).not.toContain('d');
    });

    it('should skip focus filtering when focusElementId is not in elements', () => {
      const elements = [
        makeElement({ id: 'a', name: 'Alice' }),
        makeElement({ id: 'b', name: 'Bob' }),
      ];
      const relationships = [
        makeRelationship({ sourceElementId: 'a', targetElementId: 'b' }),
      ];
      const types = [makeRelType()];

      const result = service.buildGraph(elements, relationships, types, {
        mode: 'all',
        includedElementIds: [],
        relationshipTypeIds: [],
        schemaIds: [],
        elementTypes: [],
        showOrphans: false,
        focusElementId: 'deleted-element',
        maxDepth: 2,
      });

      // All elements should be returned since the focus element doesn't exist
      expect(result.nodes.map(n => n.id)).toContain('a');
      expect(result.nodes.map(n => n.id)).toContain('b');
    });

    it('should handle cyclic graph without infinite loop in focus mode', () => {
      const elements = [
        makeElement({ id: 'a', name: 'Alice' }),
        makeElement({ id: 'b', name: 'Bob' }),
        makeElement({ id: 'c', name: 'Charlie' }),
      ];
      // Create a cycle: A↔B, B↔C, C↔A
      const relationships = [
        makeRelationship({
          id: 'r1',
          sourceElementId: 'a',
          targetElementId: 'b',
        }),
        makeRelationship({
          id: 'r2',
          sourceElementId: 'b',
          targetElementId: 'c',
        }),
        makeRelationship({
          id: 'r3',
          sourceElementId: 'c',
          targetElementId: 'a',
        }),
      ];
      const types = [makeRelType()];

      const result = service.buildGraph(elements, relationships, types, {
        mode: 'all',
        includedElementIds: [],
        relationshipTypeIds: [],
        schemaIds: [],
        elementTypes: [],
        showOrphans: false,
        focusElementId: 'a',
        maxDepth: 3,
      });

      // Should return all 3 nodes without hanging
      expect(result.nodes).toHaveLength(3);
      expect(result.nodes.map(n => n.id).sort()).toEqual(['a', 'b', 'c']);
    });

    it('should derive correct category labels', () => {
      const elements = [
        makeElement({
          id: 'a',
          name: 'Alice',
          type: ElementType.Worldbuilding,
          schemaId: 'character-v1',
        }),
        makeElement({ id: 'b', name: 'Chapter', type: ElementType.Item }),
      ];
      const relationships = [
        makeRelationship({ sourceElementId: 'a', targetElementId: 'b' }),
      ];

      const result = service.buildGraph(
        elements,
        relationships,
        [makeRelType()],
        {
          mode: 'all',
          includedElementIds: [],
          relationshipTypeIds: [],
          schemaIds: [],
          elementTypes: [],
          showOrphans: false,
        }
      );

      const charNode = result.nodes.find(n => n.id === 'a');
      const docNode = result.nodes.find(n => n.id === 'b');
      expect(charNode?.category).toBe('Character');
      expect(docNode?.category).toBe('Document');
    });

    it('leaves out links whose type was deleted', () => {
      const elements = [makeElement({ id: 'a' }), makeElement({ id: 'b' })];
      const relationships = [
        makeRelationship({ sourceElementId: 'a', targetElementId: 'b' }),
      ];
      const result = service.buildGraph(elements, relationships, [], {
        mode: 'all',
        includedElementIds: [],
        relationshipTypeIds: [],
        schemaIds: [],
        elementTypes: [],
        showOrphans: false,
      });
      expect(result).toEqual({ nodes: [], edges: [] });
    });

    it('should populate edge data from relationship types', () => {
      const elements = [
        makeElement({ id: 'a', name: 'Alice' }),
        makeElement({ id: 'b', name: 'Bob' }),
      ];
      const relationships = [
        makeRelationship({
          sourceElementId: 'a',
          targetElementId: 'b',
          note: 'Best friends since childhood',
        }),
      ];
      const types = [makeRelType({ color: '#FF0000' })];

      const result = service.buildGraph(elements, relationships, types, {
        mode: 'all',
        includedElementIds: [],
        relationshipTypeIds: [],
        schemaIds: [],
        elementTypes: [],
        showOrphans: false,
      });

      expect(result.edges).toHaveLength(1);
      expect(result.edges[0].label).toBe('Friend');
      expect(result.edges[0].color).toBe('#FF0000');
      expect(result.edges[0].note).toBe('Best friends since childhood');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Config Management
  // ─────────────────────────────────────────────────────────────────────────

  describe('loadConfig', () => {
    it('should create default config when element has no metadata', () => {
      mockElements.set([
        makeElement({ id: 'chart-1', type: ElementType.RelationshipChart }),
      ]);

      const config = service.loadConfig('chart-1');
      expect(config.elementId).toBe('chart-1');
      expect(config.layout).toBe('force');
      expect(config.filters.mode).toBe('all');
      expect(config.filters.includedElementIds).toEqual([]);
      expect(config.filters.showOrphans).toBe(true);
      expect(config.filters.relationshipTypeIds).toEqual([]);
    });
  });

  describe('saveConfig', () => {
    it('should persist config to element metadata', () => {
      const config = {
        elementId: 'chart-1',
        layout: 'force' as const,
        filters: {
          mode: 'all' as const,
          includedElementIds: [],
          relationshipTypeIds: ['enemy'],
          schemaIds: [],
          elementTypes: [],
          showOrphans: true,
        },
      };

      service.saveConfig(config);

      expect(mockProjectState.updateElementMetadata).toHaveBeenCalledWith(
        'chart-1',
        expect.objectContaining({
          chartConfig: expect.any(String),
        })
      );

      // Verify serialized content
      const call = mockProjectState.updateElementMetadata.mock.calls[0];
      const metadata = call[1] as Record<string, string>;
      const parsed = JSON.parse(metadata['chartConfig']);
      expect(parsed.layout).toBe('force');
      expect(parsed.filters.showOrphans).toBe(true);
    });

    it('lets somebody who may only read try a layout, storing nothing', () => {
      mockProjectState.canWrite.set(false);
      service.loadConfig('chart-1');

      service.setLayout('circular');

      expect(service.activeConfig()?.layout).toBe('circular');
      expect(mockProjectState.updateElementMetadata).not.toHaveBeenCalled();
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Remote sync (regression: collaborator edits appear live)
  // ─────────────────────────────────────────────────────────────────────────

  describe('remote sync', () => {
    it('updates activeConfig when bound element metadata changes remotely', () => {
      mockElements.set([
        makeElement({
          id: 'chart-1',
          type: ElementType.RelationshipChart,
          metadata: {
            chartConfig: JSON.stringify({
              layout: 'force',
              filters: {
                mode: 'curated',
                includedElementIds: ['el-1'],
                relationshipTypeIds: [],
                schemaIds: [],
                elementTypes: [],
                showOrphans: true,
              },
            }),
          },
        }),
      ]);

      service.loadConfig('chart-1');
      expect(service.activeConfig()?.layout).toBe('force');
      expect(service.activeConfig()?.filters.includedElementIds).toEqual([
        'el-1',
      ]);

      // Simulate collaborator update arriving through Yjs -> elements signal.
      mockElements.set([
        makeElement({
          id: 'chart-1',
          type: ElementType.RelationshipChart,
          metadata: {
            chartConfig: JSON.stringify({
              layout: 'circular',
              filters: {
                mode: 'all',
                includedElementIds: ['el-2', 'el-3'],
                relationshipTypeIds: ['friend'],
                schemaIds: [],
                elementTypes: [],
                showOrphans: false,
              },
            }),
          },
        }),
      ]);
      TestBed.flushEffects();

      const active = service.activeConfig();
      expect(active?.layout).toBe('circular');
      expect(active?.filters.mode).toBe('all');
      expect(active?.filters.includedElementIds).toEqual(['el-2', 'el-3']);
      expect(active?.filters.relationshipTypeIds).toEqual(['friend']);
      expect(active?.filters.showOrphans).toBe(false);
    });

    it('does not re-parse on echoes of its own save writes', () => {
      mockElements.set([
        makeElement({ id: 'chart-1', type: ElementType.RelationshipChart }),
      ]);
      service.loadConfig('chart-1');

      const warnBefore = mockLogger.warn.mock.calls.length;

      service.setLayout('circular');
      const call = mockProjectState.updateElementMetadata.mock.calls.at(-1) as [
        string,
        Record<string, string>,
      ];
      const serialized = call[1]['chartConfig'];
      const afterSave = service.activeConfig();

      // Simulate Yjs echoing exactly what we just wrote.
      mockElements.set([
        makeElement({
          id: 'chart-1',
          type: ElementType.RelationshipChart,
          metadata: { chartConfig: serialized },
        }),
      ]);
      TestBed.flushEffects();

      expect(service.activeConfig()).toBe(afterSave);
      expect(mockLogger.warn.mock.calls).toHaveLength(warnBefore);
    });

    it('rebinds when loadConfig is called with a different elementId', () => {
      mockElements.set([
        makeElement({
          id: 'chart-1',
          type: ElementType.RelationshipChart,
          metadata: {
            chartConfig: JSON.stringify({
              layout: 'force',
              filters: {
                mode: 'curated',
                includedElementIds: ['old-id'],
                relationshipTypeIds: [],
                schemaIds: [],
                elementTypes: [],
                showOrphans: true,
              },
            }),
          },
        }),
        makeElement({ id: 'chart-2', type: ElementType.RelationshipChart }),
      ]);

      service.loadConfig('chart-1');
      service.loadConfig('chart-2');
      expect(service.activeConfig()?.elementId).toBe('chart-2');

      // Remote change to old element must not affect current active chart.
      mockElements.set([
        makeElement({
          id: 'chart-1',
          type: ElementType.RelationshipChart,
          metadata: {
            chartConfig: JSON.stringify({
              layout: 'circular',
              filters: {
                mode: 'all',
                includedElementIds: ['stale'],
                relationshipTypeIds: ['friend'],
                schemaIds: [],
                elementTypes: [],
                showOrphans: false,
              },
            }),
          },
        }),
        makeElement({ id: 'chart-2', type: ElementType.RelationshipChart }),
      ]);
      TestBed.flushEffects();

      expect(service.activeConfig()?.elementId).toBe('chart-2');
      expect(service.activeConfig()?.layout).toBe('force');
      expect(service.activeConfig()?.filters.includedElementIds).toEqual([]);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Config Persistence Round-Trip
  // ─────────────────────────────────────────────────────────────────────────

  describe('config round-trip', () => {
    beforeEach(() => {
      // Replace the no-op mock with an implementation that actually updates
      // the signal, simulating what ProjectStateService.updateElementMetadata does.
      mockProjectState.updateElementMetadata.mockImplementation(
        (elementId: string, metadata: Record<string, string>) => {
          const elements = mockElements();
          const index = elements.findIndex(e => e.id === elementId);
          if (index === -1) return;
          const newElements = [...elements];
          newElements[index] = {
            ...newElements[index],
            metadata: { ...newElements[index].metadata, ...metadata },
          };
          mockElements.set(newElements);
        }
      );
    });

    it('should show everything in a stored chart without any picks', () => {
      const stored = { filters: { mode: 'curated', includedElementIds: [] } };
      mockElements.set([
        makeElement({
          id: 'chart-1',
          metadata: { chartConfig: JSON.stringify(stored) },
        }),
      ]);

      expect(service.loadConfig('chart-1').filters.mode).toBe('all');
    });

    it('should keep a chart empty that was switched to curated without picks', () => {
      mockElements.set([makeElement({ id: 'chart-1' })]);
      service.loadConfig('chart-1');
      service.setMode('curated');
      const [, metadata] = mockProjectState.updateElementMetadata.mock
        .lastCall as [string, Record<string, string>];

      service.clearActiveConfig();
      mockElements.set([makeElement({ id: 'chart-1', metadata })]);

      expect(service.loadConfig('chart-1').filters.mode).toBe('curated');
    });

    it('should persist and restore curated elements across load cycles', () => {
      mockElements.set([
        makeElement({ id: 'chart-1', type: ElementType.RelationshipChart }),
      ]);

      // First load — no saved config
      service.loadConfig('chart-1');
      expect(service.activeConfig()?.filters.includedElementIds).toEqual([]);

      // Add elements
      service.addElements(['elem-a', 'elem-b']);
      expect(service.activeConfig()?.filters.includedElementIds).toEqual([
        'elem-a',
        'elem-b',
      ]);

      // Simulate navigating away
      service.clearActiveConfig();
      expect(service.activeConfig()).toBeNull();

      // Navigate back — should restore from element metadata
      const restored = service.loadConfig('chart-1');
      expect(restored.filters.includedElementIds).toEqual(['elem-a', 'elem-b']);
      expect(restored.filters.mode).toBe('curated');
    });

    it('should persist and restore relationship type filters', () => {
      mockElements.set([
        makeElement({ id: 'chart-1', type: ElementType.RelationshipChart }),
      ]);

      service.loadConfig('chart-1');
      service.toggleRelationshipType('friend');
      service.toggleRelationshipType('enemy');

      service.clearActiveConfig();
      const restored = service.loadConfig('chart-1');

      expect(restored.filters.relationshipTypeIds).toEqual(['friend', 'enemy']);
    });

    it('should persist and restore layout and mode', () => {
      mockElements.set([
        makeElement({ id: 'chart-1', type: ElementType.RelationshipChart }),
      ]);

      service.loadConfig('chart-1');
      service.setLayout('circular');
      service.setMode('all');

      service.clearActiveConfig();
      const restored = service.loadConfig('chart-1');

      expect(restored.layout).toBe('circular');
      expect(restored.filters.mode).toBe('all');
      expect(restored.filters.showOrphans).toBe(true);
    });

    it('should return defaults when element is not found in elements array', () => {
      // No elements loaded (simulates page refresh before async load)
      mockElements.set([]);
      const config = service.loadConfig('chart-1');

      expect(config.filters.mode).toBe('all');
      expect(config.filters.includedElementIds).toEqual([]);
      expect(config.layout).toBe('force');
    });

    it('should fallback to defaults when metadata has malformed JSON', () => {
      mockElements.set([
        makeElement({
          id: 'chart-1',
          type: ElementType.RelationshipChart,
          metadata: { chartConfig: '{invalid json!' },
        }),
      ]);

      const config = service.loadConfig('chart-1');
      expect(config.layout).toBe('force');
      expect(config.filters.mode).toBe('all');
      expect(mockLogger.warn).toHaveBeenCalledWith(
        'RelationshipChart',
        'Failed to parse chart config from metadata'
      );
    });

    it('should use default filters when saved config has no filters property', () => {
      const savedConfig = {
        layout: 'circular',
      };

      mockElements.set([
        makeElement({
          id: 'chart-1',
          type: ElementType.RelationshipChart,
          metadata: { chartConfig: JSON.stringify(savedConfig) },
        }),
      ]);

      const config = service.loadConfig('chart-1');
      expect(config.layout).toBe('circular');
      // Should use default filters since none were saved
      expect(config.filters.mode).toBe('all');
      expect(config.filters.includedElementIds).toEqual([]);
      expect(config.filters.showOrphans).toBe(true);
    });

    it('should pass through non-array filter values in sanitizeFilters', () => {
      const savedConfig = {
        layout: 'force',
        filters: {
          mode: 'all',
          showOrphans: false,
          includedElementIds: ['a', 'b'],
          relationshipTypeIds: ['friend'],
          schemaIds: [],
          elementTypes: [],
        },
      };

      mockElements.set([
        makeElement({
          id: 'chart-1',
          type: ElementType.RelationshipChart,
          metadata: { chartConfig: JSON.stringify(savedConfig) },
        }),
      ]);

      const config = service.loadConfig('chart-1');
      // Non-array values should be passed through
      expect(config.filters.mode).toBe('all');
      expect(config.filters.showOrphans).toBe(false);
      // Array values that are valid arrays should be kept
      expect(config.filters.includedElementIds).toEqual(['a', 'b']);
      expect(config.filters.relationshipTypeIds).toEqual(['friend']);
    });

    it('should fallback to default array when saved value is not an array', () => {
      const savedConfig = {
        layout: 'force',
        filters: {
          mode: 'all',
          includedElementIds: 'not-an-array',
          relationshipTypeIds: [],
          schemaIds: [],
          elementTypes: [],
          showOrphans: true,
        },
      };

      mockElements.set([
        makeElement({
          id: 'chart-1',
          type: ElementType.RelationshipChart,
          metadata: { chartConfig: JSON.stringify(savedConfig) },
        }),
      ]);

      const config = service.loadConfig('chart-1');
      // Should fallback to the default empty array since the saved value is not an array
      expect(Array.isArray(config.filters.includedElementIds)).toBe(true);
      expect(config.filters.includedElementIds).toEqual([]);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Local State
  // ─────────────────────────────────────────────────────────────────────────

  describe('local state', () => {
    it('should save and load local state', () => {
      const state = { viewport: { x: 10, y: 20, zoom: 1.5 } };
      service.saveLocalState('chart-1', state);
      const loaded = service.loadLocalState('chart-1');
      expect(loaded).toEqual(state);
    });

    it('should return null for missing local state', () => {
      const loaded = service.loadLocalState('nonexistent');
      expect(loaded).toBeNull();
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Curated Mode
  // ─────────────────────────────────────────────────────────────────────────

  describe('curated mode', () => {
    it('should include only curated elements in curated mode', () => {
      const elements = [
        makeElement({ id: 'a', name: 'Alice' }),
        makeElement({ id: 'b', name: 'Bob' }),
        makeElement({ id: 'c', name: 'Charlie' }),
      ];
      const relationships = [
        makeRelationship({
          id: 'r1',
          sourceElementId: 'a',
          targetElementId: 'b',
        }),
        makeRelationship({
          id: 'r2',
          sourceElementId: 'b',
          targetElementId: 'c',
        }),
      ];
      const types = [makeRelType()];

      const result = service.buildGraph(elements, relationships, types, {
        mode: 'curated',
        includedElementIds: ['a', 'b'],
        relationshipTypeIds: [],
        schemaIds: [],
        elementTypes: [],
        showOrphans: false,
      });

      expect(result.nodes).toHaveLength(2);
      expect(result.nodes.map(n => n.id)).toEqual(
        expect.arrayContaining(['a', 'b'])
      );
      expect(result.nodes.map(n => n.id)).not.toContain('c');
      // Only edges between included elements
      expect(result.edges).toHaveLength(1);
      expect(result.edges[0].source).toBe('a');
      expect(result.edges[0].target).toBe('b');
    });

    it('should include curated elements even without relationships', () => {
      const elements = [
        makeElement({ id: 'a', name: 'Alice' }),
        makeElement({ id: 'b', name: 'Bob' }),
      ];

      const result = service.buildGraph(elements, [], [], {
        mode: 'curated',
        includedElementIds: ['a', 'b'],
        relationshipTypeIds: [],
        schemaIds: [],
        elementTypes: [],
        showOrphans: false,
      });

      // Curated mode should include explicit picks regardless of orphan status
      expect(result.nodes).toHaveLength(2);
    });

    it('should return empty graph in curated mode with no element IDs', () => {
      const elements = [makeElement({ id: 'a', name: 'Alice' })];

      // Orphans are shown, so nothing but the empty selection leaves it out
      const result = service.buildGraph(elements, [], [], {
        mode: 'curated',
        includedElementIds: [],
        relationshipTypeIds: [],
        schemaIds: [],
        elementTypes: [],
        showOrphans: true,
      });

      expect(result.nodes).toHaveLength(0);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Element & Relationship Type Management
  // ─────────────────────────────────────────────────────────────────────────

  describe('addElements', () => {
    it('should not duplicate existing element IDs', () => {
      service.loadConfig('chart-1');
      service.addElements(['el-1']);
      service.addElements(['el-1', 'el-2']);

      const config = service.activeConfig();
      const elIds = config?.filters.includedElementIds ?? [];
      expect(elIds.filter(id => id === 'el-1')).toHaveLength(1);
      expect(elIds).toContain('el-2');
    });
  });

  describe('removeElement', () => {
    it('should remove an element from the curated list', () => {
      service.loadConfig('chart-1');
      service.addElements(['el-1', 'el-2', 'el-3']);
      service.removeElement('el-2');

      const config = service.activeConfig();
      expect(config?.filters.includedElementIds).not.toContain('el-2');
      expect(config?.filters.includedElementIds).toContain('el-1');
      expect(config?.filters.includedElementIds).toContain('el-3');
    });
  });

  describe('toggleRelationshipType', () => {
    it('should remove a type when toggled again', () => {
      service.loadConfig('chart-1');
      service.toggleRelationshipType('friend');
      service.toggleRelationshipType('friend');

      const config = service.activeConfig();
      expect(config?.filters.relationshipTypeIds).not.toContain('friend');
    });
  });

  describe('setFocusElement', () => {
    it('should set focus element and max depth in filters', () => {
      service.loadConfig('chart-1');
      service.setFocusElement('el-focus', 2);

      const config = service.activeConfig();
      expect(config?.filters.focusElementId).toBe('el-focus');
      expect(config?.filters.maxDepth).toBe(2);
    });

    it('should use default depth of 3 when not specified', () => {
      service.loadConfig('chart-1');
      service.setFocusElement('el-focus');

      const config = service.activeConfig();
      expect(config?.filters.maxDepth).toBe(3);
    });

    it('should clear focus when called with null', () => {
      service.loadConfig('chart-1');
      service.setFocusElement('el-focus');
      service.setFocusElement(null);

      const config = service.activeConfig();
      expect(config?.filters.focusElementId).toBeUndefined();
      expect(config?.filters.maxDepth).toBeUndefined();
    });

    it('should be a no-op when no active config', () => {
      // No loadConfig called, so activeConfig is null
      expect(() => service.setFocusElement('el-1')).not.toThrow();
      expect(service.activeConfig()).toBeNull();
    });
  });

  describe('setMode', () => {
    it('should set mode to curated without changing showOrphans', () => {
      service.loadConfig('chart-1');
      service.setMode('all');
      service.setMode('curated');

      const config = service.activeConfig();
      expect(config?.filters.mode).toBe('curated');
      expect(config?.filters.showOrphans).toBe(true);
    });
  });
});
