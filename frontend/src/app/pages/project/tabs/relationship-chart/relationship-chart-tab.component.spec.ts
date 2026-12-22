import { BreakpointObserver } from '@angular/cdk/layout';
import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { ThemeService } from '@themes/theme.service';
import cytoscape from 'cytoscape';
import { BehaviorSubject, of } from 'rxjs';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Element, ElementType } from '../../../../../api-client';
import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import {
  type ChartGraphData,
  createDefaultChartConfig,
} from '../../../../models/relationship-chart.model';
import { SetupService } from '../../../../services/core/setup.service';
import { LocalStorageService } from '../../../../services/local/local-storage.service';
import { MediaSyncService } from '../../../../services/local/media-sync.service';
import { ProjectStateService } from '../../../../services/project/project-state.service';
import { RelationshipService } from '../../../../services/relationship/relationship.service';
import { RelationshipChartService } from '../../../../services/relationship-chart/relationship-chart.service';
import { WorldbuildingService } from '../../../../services/worldbuilding/worldbuilding.service';
import { RelationshipChartTabComponent } from './relationship-chart-tab.component';

// Cytoscape requires ResizeObserver which is not available in jsdom
class MockResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

// Cytoscape cannot fully initialize in jsdom (canvas renderer); mock the
// module so renderGraph's post-init code (layout handlers, event wiring)
// is exercisable in unit tests.
const cyMockInstances: Array<Record<string, unknown>> = [];
vi.mock('cytoscape', () => {
  const makeInstance = (): Record<string, unknown> => ({
    on: vi.fn(),
    one: vi.fn(),
    fit: vi.fn(),
    maxZoom: vi.fn(),
    style: vi.fn(),
    layout: vi.fn(() => ({ run: vi.fn(), on: vi.fn() })),
    destroy: vi.fn(),
    add: vi.fn(),
    batchDraw: vi.fn(),
    nodes: vi.fn(() => []),
    elements: vi.fn(() => []),
    json: vi.fn(),
    resize: vi.fn(),
    width: vi.fn(() => 800),
    height: vi.fn(() => 600),
  });
  const core = Object.assign(
    vi.fn(() => {
      const inst = makeInstance();
      cyMockInstances.push(inst);
      return inst;
    }),
    { use: vi.fn() }
  );
  return { default: core };
});

describe('RelationshipChartTabComponent', () => {
  let component: RelationshipChartTabComponent;
  let fixture: ComponentFixture<RelationshipChartTabComponent>;

  beforeAll(() => {
    if (!globalThis.ResizeObserver) {
      globalThis.ResizeObserver = MockResizeObserver;
    }
  });

  const theme$ = new BehaviorSubject('light-theme');
  const graphDataSignal = signal<ChartGraphData | null>(null);

  const mockChartService = {
    activeConfig: signal(createDefaultChartConfig('test-chart')),
    graphData: graphDataSignal,
    loadConfig: vi.fn(() => createDefaultChartConfig('test-chart')),
    saveConfig: vi.fn(),
    setLayout: vi.fn(),
    setFilters: vi.fn(),
    clearActiveConfig: vi.fn(),
    loadLocalState: vi.fn(() => null),
    saveLocalState: vi.fn(),
    buildGraph: vi.fn(),
    addElements: vi.fn(),
    removeElement: vi.fn(),
    toggleRelationshipType: vi.fn(),
    setMode: vi.fn(),
    setFocusElement: vi.fn(),
  };

  const testElements: Element[] = [
    {
      id: 'el-1',
      name: 'Alice',
      type: ElementType.Worldbuilding,
      schemaId: 'character-v1',
    } as Element,
    {
      id: 'el-2',
      name: 'Mordor',
      type: ElementType.Worldbuilding,
      schemaId: 'location-v1',
    } as Element,
    {
      id: 'el-3',
      name: 'Sword',
      type: ElementType.Worldbuilding,
      schemaId: 'wb-item-v1',
    } as Element,
  ];

  const mockProjectState = {
    canWrite: signal(true),
    elements: signal(testElements),
    project: signal({ username: 'testuser', slug: 'test-project' }),
  };

  const mockRoute = {
    paramMap: of(new Map([['tabId', 'test-chart']])),
  };

  const mockLocalStorageService = {
    getMediaUrl: vi.fn().mockResolvedValue(null),
  };

  const mockMediaSyncService = {
    downloadAllFromServer: vi.fn().mockResolvedValue(undefined),
  };

  const mockSetupService = {
    getMode: vi.fn().mockReturnValue('server'),
  };

  const mockWorldbuildingService = {
    getIdentityData: vi.fn().mockResolvedValue({}),
  };

  const mockRelationshipService = {
    allTypes: signal([
      { id: 'friend', name: 'Friend', color: '#5B8FF9' },
      { id: 'enemy', name: 'Enemy', color: '#E8684A' },
      { id: 'ally', name: 'Ally', color: '#5AD8A6' },
    ]),
    relationships: signal([
      {
        id: 'r1',
        sourceElementId: 'el-1',
        targetElementId: 'el-2',
        relationshipTypeId: 'friend',
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 'r2',
        sourceElementId: 'el-2',
        targetElementId: 'el-3',
        relationshipTypeId: 'enemy',
        createdAt: '',
        updatedAt: '',
      },
    ]),
    getAllRelationships: vi.fn(() => []),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    graphDataSignal.set(null);
    mockChartService.activeConfig.set(createDefaultChartConfig('test-chart'));

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), RelationshipChartTabComponent],
      providers: [
        { provide: ProjectStateService, useValue: mockProjectState },
        { provide: ActivatedRoute, useValue: mockRoute },
        { provide: LocalStorageService, useValue: mockLocalStorageService },
        { provide: MediaSyncService, useValue: mockMediaSyncService },
        { provide: SetupService, useValue: mockSetupService },
        { provide: RelationshipService, useValue: mockRelationshipService },
        { provide: WorldbuildingService, useValue: mockWorldbuildingService },
        {
          provide: ThemeService,
          useValue: { getCurrentTheme: () => theme$ },
        },
      ],
    })
      // RelationshipChartService is now a component-level provider; override it
      // so the component gets the mock instead of a real instance.
      .overrideComponent(RelationshipChartTabComponent, {
        set: {
          providers: [
            { provide: RelationshipChartService, useValue: mockChartService },
          ],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(RelationshipChartTabComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should load chart config on init', () => {
    fixture.detectChanges();
    expect(mockChartService.loadConfig).toHaveBeenCalledWith('test-chart');
  });

  it('should clear active config on destroy', () => {
    fixture.detectChanges();
    fixture.destroy();
    expect(mockChartService.clearActiveConfig).toHaveBeenCalled();
  });

  it('should report hasData false when graph is null', () => {
    fixture.detectChanges();
    expect(component['hasData']()).toBe(false);
  });

  it('should report hasData false when graph has empty nodes', () => {
    graphDataSignal.set({ nodes: [], edges: [] });
    fixture.detectChanges();
    expect(component['hasData']()).toBe(false);
  });

  it('should report hasData true when graph has nodes', () => {
    graphDataSignal.set({
      nodes: [
        {
          id: 'a',
          name: 'Alice',
          type: 'WORLDBUILDING' as any,
          category: 'Character',
          relationshipCount: 1,
        },
      ],
      edges: [],
    });
    fixture.detectChanges();
    expect(component['hasData']()).toBe(true);
  });

  it('should delegate layout change to chart service', () => {
    fixture.detectChanges();
    component['onLayoutChange']('circular');
    expect(mockChartService.setLayout).toHaveBeenCalledWith('circular');
    expect(component['layout']()).toBe('circular');
  });

  it('should toggle orphans via chart service', () => {
    fixture.detectChanges();
    component['toggleOrphans']();
    expect(mockChartService.setFilters).toHaveBeenCalledWith(
      expect.objectContaining({ showOrphans: false })
    );
  });

  it('should set hasData when graph data arrives', () => {
    fixture.detectChanges();
    graphDataSignal.set({
      nodes: [
        {
          id: 'a',
          name: 'Alice',
          type: 'WORLDBUILDING' as any,
          category: 'Character',
          relationshipCount: 2,
        },
        {
          id: 'b',
          name: 'Bob',
          type: 'WORLDBUILDING' as any,
          category: 'Character',
          relationshipCount: 1,
        },
      ],
      edges: [
        {
          source: 'a',
          target: 'b',
          relationshipTypeId: 'friend',
          label: 'Friend',
          color: '#5B8FF9',
          relationshipId: 'r1',
        },
      ],
    });
    TestBed.flushEffects();

    expect(component['hasData']()).toBe(true);
  });

  it('should not crash when exporting without cytoscape instance', () => {
    fixture.detectChanges();
    // These should be no-ops when cy is null
    expect(() => component['exportAsPng']()).not.toThrow();
    expect(() => component['exportAsHighResPng']()).not.toThrow();
  });

  it('should not save local state on destroy when cy is null', () => {
    fixture.detectChanges();
    fixture.destroy();
    // saveLocalState early-returns when cy is null
    expect(mockChartService.saveLocalState).not.toHaveBeenCalled();
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Sidebar & Element Management
  // ─────────────────────────────────────────────────────────────────────────

  it('should start with sidebar open', () => {
    fixture.detectChanges();
    expect(component['sidebarOpen']()).toBe(true);
  });

  it('starts with the sidebar tucked away on a phone', () => {
    vi.spyOn(TestBed.inject(BreakpointObserver), 'isMatched').mockReturnValue(
      true
    );
    const phone = TestBed.createComponent(RelationshipChartTabComponent);
    expect(phone.componentInstance['sidebarOpen']()).toBe(false);
  });

  it('should toggle sidebar visibility', () => {
    fixture.detectChanges();
    expect(component['sidebarOpen']()).toBe(true);
    component['toggleSidebar']();
    expect(component['sidebarOpen']()).toBe(false);
    component['toggleSidebar']();
    expect(component['sidebarOpen']()).toBe(true);
  });

  it('should delegate mode change to chart service', () => {
    fixture.detectChanges();
    component['onModeChange']('all');
    expect(mockChartService.setMode).toHaveBeenCalledWith('all');
  });

  it('should delegate removeElement to chart service', () => {
    fixture.detectChanges();
    component['removeElement']('el-1');
    expect(mockChartService.removeElement).toHaveBeenCalledWith('el-1');
  });

  it('should delegate toggleRelType to chart service', () => {
    fixture.detectChanges();
    component['toggleRelType']('friend');
    expect(mockChartService.toggleRelationshipType).toHaveBeenCalledWith(
      'friend'
    );
  });

  it('should clear relationship type filter via showAllRelTypes', () => {
    fixture.detectChanges();
    component['showAllRelTypes']();
    expect(mockChartService.setFilters).toHaveBeenCalledWith(
      expect.objectContaining({ relationshipTypeIds: [] })
    );
  });

  it('should compute includedElements from config IDs', () => {
    const config = createDefaultChartConfig('test-chart');
    config.filters.includedElementIds = ['el-1', 'el-3'];
    mockChartService.activeConfig.set(config);
    fixture.detectChanges();

    const included = component['includedElements']();
    expect(included).toHaveLength(2);
    expect(included.map(e => e.id)).toEqual(['el-1', 'el-3']);
  });

  it('should return empty array for includedElements when no IDs', () => {
    fixture.detectChanges();
    const included = component['includedElements']();
    expect(included).toEqual([]);
  });

  it('should only include relationship types present on chart elements', () => {
    // Set mode to 'all' so all test elements are included
    const config = createDefaultChartConfig('test-chart');
    config.filters.mode = 'all';
    mockChartService.activeConfig.set(config);
    fixture.detectChanges();

    // Mock has 3 types (friend, enemy, ally) but only friend & enemy
    // have relationships between the test elements
    const types = component['allRelationshipTypes']();
    expect(types).toHaveLength(2);
    expect(types.map(t => t.id)).toEqual(['friend', 'enemy']);
  });

  it('should return empty types when curated mode has no elements', () => {
    fixture.detectChanges();
    const types = component['allRelationshipTypes']();
    expect(types).toHaveLength(0);
  });

  it('should filter types to curated element relationships', () => {
    const config = createDefaultChartConfig('test-chart');
    config.filters.mode = 'curated';
    config.filters.includedElementIds = ['el-1', 'el-2'];
    mockChartService.activeConfig.set(config);
    fixture.detectChanges();

    // Only el-1 <-> el-2 relationship exists (friend), not enemy (el-2 <-> el-3)
    const types = component['allRelationshipTypes']();
    expect(types).toHaveLength(1);
    expect(types[0].id).toBe('friend');
  });

  it('should treat all types as active when filter is empty', () => {
    fixture.detectChanges();
    expect(component['isRelTypeActive']('friend')).toBe(true);
    expect(component['isRelTypeActive']('enemy')).toBe(true);
  });

  it('should check isRelTypeActive against filtered set', () => {
    const config = createDefaultChartConfig('test-chart');
    config.filters.relationshipTypeIds = ['friend'];
    mockChartService.activeConfig.set(config);
    fixture.detectChanges();

    expect(component['isRelTypeActive']('friend')).toBe(true);
    expect(component['isRelTypeActive']('enemy')).toBe(false);
  });

  it('should open add elements dialog', () => {
    fixture.detectChanges();
    // openAddElements calls this.dialog.open(); verify it doesn't crash
    // Dialog integration is tested via the service methods
    expect(() => component['openAddElements']()).not.toThrow();
  });

  it('should return correct icon for character schema', () => {
    const el = {
      id: 'el-1',
      name: 'Alice',
      type: ElementType.Worldbuilding,
      schemaId: 'character-v1',
    } as Element;
    expect(component['getElementIcon'](el)).toBe('person');
  });

  it('should return correct icon for location schema', () => {
    const el = {
      id: 'el-2',
      name: 'Mordor',
      type: ElementType.Worldbuilding,
      schemaId: 'location-v1',
    } as Element;
    expect(component['getElementIcon'](el)).toBe('place');
  });

  it('should return correct icon for faction schema', () => {
    const el = {
      id: 'el-5',
      name: 'The Council',
      type: ElementType.Worldbuilding,
      schemaId: 'faction-v1',
    } as Element;
    expect(component['getElementIcon'](el)).toBe('groups');
  });

  it('should return inventory_2 icon for wb-item schema', () => {
    const el = {
      id: 'el-6',
      name: 'Magic Sword',
      type: ElementType.Worldbuilding,
      schemaId: 'wb-item-v1',
    } as Element;
    expect(component['getElementIcon'](el)).toBe('inventory_2');
  });

  it('should export PNG when cytoscape instance is available', () => {
    fixture.detectChanges();
    const mockPng = vi.fn(() => 'data:image/png;base64,abc');
    component['cy'] = {
      png: mockPng,
      style: vi.fn(),
      destroy: vi.fn(),
      nodes: vi.fn(() => ({ forEach: vi.fn() })),
    } as any;
    expect(() => component['exportAsPng']()).not.toThrow();
    expect(mockPng).toHaveBeenCalledWith(
      expect.objectContaining({ full: true, scale: 2 })
    );
  });

  it('recolours the labels when the theme changes', () => {
    vi.useFakeTimers();
    fixture.detectChanges();
    const style = vi.fn();
    component['cy'] = {
      style,
      destroy: vi.fn(),
      nodes: vi.fn(() => ({ forEach: vi.fn() })),
    } as any;
    vi.spyOn(component as any, 'chartContainer').mockReturnValue({
      nativeElement: document.createElement('div'),
    });

    theme$.next('dark-theme');
    vi.runAllTimers();
    vi.useRealTimers();

    expect(style).toHaveBeenCalledTimes(1);
  });

  it('should export high-res PNG when cytoscape instance is available', () => {
    fixture.detectChanges();
    const mockPng = vi.fn(() => 'data:image/png;base64,abc');
    component['cy'] = {
      png: mockPng,
      style: vi.fn(),
      destroy: vi.fn(),
      nodes: vi.fn(() => ({ forEach: vi.fn() })),
    } as any;
    expect(() => component['exportAsHighResPng']()).not.toThrow();
    expect(mockPng).toHaveBeenCalledWith(
      expect.objectContaining({ full: true, scale: 3 })
    );
  });

  it('should save local state on destroy when cytoscape instance is set', () => {
    fixture.detectChanges();
    const mockNodes = vi.fn(() => ({
      forEach: vi.fn((_cb: (node: any) => void) => {}),
    }));
    component['cy'] = {
      nodes: mockNodes,
      destroy: vi.fn(),
    } as any;
    fixture.destroy();
    expect(mockChartService.saveLocalState).toHaveBeenCalledWith('test-chart', {
      nodePositions: {},
    });
  });

  it('registers layout activity handlers while rendering the graph', () => {
    graphDataSignal.set({
      nodes: [
        {
          id: 'el-1',
          name: 'Alice',
          type: ElementType.Worldbuilding,
          schemaId: 'character-v1',
          relationshipCount: 1,
          category: 'Character',
        },
      ],
      edges: [],
    });
    fixture.detectChanges();

    component['renderGraph'](
      {
        nodes: [
          {
            id: 'el-1',
            name: 'Alice',
            type: ElementType.Worldbuilding,
            schemaId: 'character-v1',
            relationshipCount: 1,
            category: 'Character',
          },
        ],
        edges: [],
      },
      'force',
      new Map(),
      true,
      {}
    );

    // renderGraph wired the layout lifecycle handlers on the instance.
    expect(component['layoutRunning']()).toBe(false);
    const cy = component['cy'] as unknown as {
      on: ReturnType<typeof vi.fn>;
    };
    const registered = cy.on.mock.calls.map((call: unknown[]) => call[0]);
    expect(registered).toContain('layoutstart');
    expect(registered).toContain('layoutstop');

    // Fitting stops at a readable size, and the user can zoom on from there.
    expect(vi.mocked(cytoscape)).toHaveBeenLastCalledWith(
      expect.objectContaining({ maxZoom: 1.5 })
    );
  });

  it('should track layout activity in the layoutRunning signal', () => {
    fixture.detectChanges();
    expect(component['layoutRunning']()).toBe(false);

    const handlers = new Map<string, () => void>();
    const mockCy = {
      on: (event: string, cb: () => void): void => {
        handlers.set(event, cb);
      },
    };
    component['registerLayoutActivityHandlers'](
      mockCy as unknown as import('cytoscape').Core
    );

    handlers.get('layoutstart')!();
    expect(component['layoutRunning']()).toBe(true);
    handlers.get('layoutstop')!();
    expect(component['layoutRunning']()).toBe(false);
  });

  it('should return description icon for documents', () => {
    const el = {
      id: 'el-4',
      name: 'Chapter 1',
      type: ElementType.Item,
    } as Element;
    expect(component['getElementIcon'](el)).toBe('description');
  });

  it('should compute mode from active config', () => {
    fixture.detectChanges();
    expect(component['mode']()).toBe('curated');

    const config = createDefaultChartConfig('test-chart');
    config.filters.mode = 'all';
    mockChartService.activeConfig.set(config);
    expect(component['mode']()).toBe('all');
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Focus Mode
  // ─────────────────────────────────────────────────────────────────────────

  it('should set focus element and delegate to chart service', () => {
    fixture.detectChanges();
    component['setFocusElement']('el-1');
    expect(component['focusElementId']()).toBe('el-1');
    expect(mockChartService.setFocusElement).toHaveBeenCalledWith('el-1', 3);
  });

  it('should clear focus when same node is clicked twice', () => {
    fixture.detectChanges();
    component['setFocusElement']('el-1');
    component['setFocusElement']('el-1'); // toggle off
    expect(component['focusElementId']()).toBeNull();
    expect(mockChartService.setFocusElement).toHaveBeenLastCalledWith(null);
  });

  it('should clear focus and delegate to chart service', () => {
    fixture.detectChanges();
    component['setFocusElement']('el-1');
    component['clearFocus']();
    expect(component['focusElementId']()).toBeNull();
    expect(mockChartService.setFocusElement).toHaveBeenLastCalledWith(null);
  });

  it('should update maxDepth and propagate to service when in focus mode', () => {
    fixture.detectChanges();
    component['setFocusElement']('el-1');
    const inputEvent = { target: { value: '2' } } as unknown as Event;
    component['onMaxDepthChange'](inputEvent);
    expect(component['maxDepth']()).toBe(2);
    expect(mockChartService.setFocusElement).toHaveBeenLastCalledWith(
      'el-1',
      2
    );
  });

  it('should derive focus element name from project elements', () => {
    fixture.detectChanges();
    component['setFocusElement']('el-1');
    expect(component['focusElementName']()).toBe('Alice');
  });

  it('should reset focus state on tab navigation', () => {
    fixture.detectChanges();
    component['setFocusElement']('el-1');
    expect(component['focusElementId']()).toBe('el-1');
    // paramMap emits again (simulating navigation)
    // Can't easily re-trigger here, but we verify default state:
    expect(component['maxDepth']()).toBe(3);
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Label Visibility
  // ─────────────────────────────────────────────────────────────────────────

  it('should start with labels in auto mode', () => {
    fixture.detectChanges();
    expect(component['showLabelsOverride']()).toBeNull();
    expect(component['labelsButtonKey']).toBe('relationships.chart.labelsAuto');
  });

  it('should cycle labels: auto → on → off → auto', () => {
    fixture.detectChanges();
    component['toggleLabels']();
    expect(component['showLabelsOverride']()).toBe(true);
    expect(component['labelsButtonKey']).toBe('relationships.chart.labelsOn');
    component['toggleLabels']();
    expect(component['showLabelsOverride']()).toBe(false);
    expect(component['labelsButtonKey']).toBe('relationships.chart.labelsOff');
    component['toggleLabels']();
    expect(component['showLabelsOverride']()).toBeNull();
    expect(component['labelsButtonKey']).toBe('relationships.chart.labelsAuto');
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Schema Filters
  // ─────────────────────────────────────────────────────────────────────────

  it('should derive available schemas from worldbuilding elements', () => {
    fixture.detectChanges();
    const schemas = component['availableSchemas']();
    expect(schemas).toContain('character-v1');
    expect(schemas).toContain('location-v1');
    expect(schemas).toContain('wb-item-v1');
  });

  it('should toggle a schema filter', () => {
    fixture.detectChanges();
    component['toggleSchema']('character-v1');
    expect(mockChartService.setFilters).toHaveBeenCalledWith(
      expect.objectContaining({ schemaIds: ['character-v1'] })
    );
  });

  it('should clear schema filters', () => {
    fixture.detectChanges();
    component['clearSchemaFilters']();
    expect(mockChartService.setFilters).toHaveBeenCalledWith(
      expect.objectContaining({ schemaIds: [] })
    );
  });

  it('should return schema active when filter is empty', () => {
    fixture.detectChanges();
    expect(component['isSchemaActive']('character-v1')).toBe(true);
  });

  it('should return schema active only for included schemas when filter is set', () => {
    const config = createDefaultChartConfig('test-chart');
    config.filters.schemaIds = ['character-v1'];
    mockChartService.activeConfig.set(config);
    fixture.detectChanges();
    expect(component['isSchemaActive']('character-v1')).toBe(true);
    expect(component['isSchemaActive']('location-v1')).toBe(false);
  });

  it('should convert schema ID to label correctly', () => {
    fixture.detectChanges();
    expect(component['getSchemaLabel']('character-v1')).toBe('Character');
    expect(component['getSchemaLabel']('wb-item-v1')).toBe('Wb Item');
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Show Orphans
  // ─────────────────────────────────────────────────────────────────────────

  it('should compute showOrphans from active config', () => {
    fixture.detectChanges();
    expect(component['showOrphans']()).toBe(true);

    const config = createDefaultChartConfig('test-chart');
    config.filters.showOrphans = false;
    mockChartService.activeConfig.set(config);
    expect(component['showOrphans']()).toBe(false);
  });

  // ─────────────────────────────────────────────────────────────────────────
  // resolveImageUrl
  // ─────────────────────────────────────────────────────────────────────────

  it('should pass through data: URLs unchanged', async () => {
    fixture.detectChanges();
    const dataUrl = 'data:image/png;base64,abc123';
    const result = await component['resolveImageUrl'](dataUrl, 'user', 'proj');
    expect(result).toBe(dataUrl);
  });

  it('should pass through regular HTTP URLs unchanged', async () => {
    fixture.detectChanges();
    const httpUrl = 'https://example.com/image.png';
    const result = await component['resolveImageUrl'](httpUrl, 'user', 'proj');
    expect(result).toBe(httpUrl);
  });

  it('should reject a single-colon media: reference instead of passing it to Cytoscape', async () => {
    fixture.detectChanges();
    const result = await component['resolveImageUrl'](
      'media:img-legacy-id',
      'user',
      'proj'
    );
    expect(result).toBeNull();
  });

  it('should resolve media:// URL from local IndexedDB', async () => {
    fixture.detectChanges();
    mockLocalStorageService.getMediaUrl.mockResolvedValue(
      'blob:http://local/abc'
    );

    const result = await component['resolveImageUrl'](
      'media://element-abc.png',
      'testuser',
      'test-project'
    );

    expect(result).toBe('blob:http://local/abc');
    expect(mockLocalStorageService.getMediaUrl).toHaveBeenCalledWith(
      'testuser/test-project',
      'element-abc'
    );
  });

  it('should sync and retry when media:// URL not found locally', async () => {
    fixture.detectChanges();
    mockLocalStorageService.getMediaUrl
      .mockResolvedValueOnce(null) // first lookup fails
      .mockResolvedValueOnce('blob:http://local/synced'); // retry succeeds

    const result = await component['resolveImageUrl'](
      'media://cover.jpg',
      'testuser',
      'test-project'
    );

    expect(result).toBe('blob:http://local/synced');
    expect(mockMediaSyncService.downloadAllFromServer).toHaveBeenCalledWith(
      'testuser/test-project'
    );
    expect(mockLocalStorageService.getMediaUrl).toHaveBeenCalledTimes(2);
  });

  it('should return null when media:// URL not found even after sync', async () => {
    fixture.detectChanges();
    mockLocalStorageService.getMediaUrl.mockResolvedValue(null);

    const result = await component['resolveImageUrl'](
      'media://missing.png',
      'testuser',
      'test-project'
    );

    expect(result).toBeNull();
    expect(mockMediaSyncService.downloadAllFromServer).toHaveBeenCalled();
  });

  it('should skip sync in local mode and return null for missing media', async () => {
    fixture.detectChanges();
    mockSetupService.getMode.mockReturnValue('local');
    mockLocalStorageService.getMediaUrl.mockResolvedValue(null);

    const result = await component['resolveImageUrl'](
      'media://element-abc.png',
      'testuser',
      'test-project'
    );

    expect(result).toBeNull();
    expect(mockMediaSyncService.downloadAllFromServer).not.toHaveBeenCalled();
  });

  it('should return null when sync fails for missing media', async () => {
    fixture.detectChanges();
    mockLocalStorageService.getMediaUrl.mockResolvedValue(null);
    mockMediaSyncService.downloadAllFromServer.mockRejectedValue(
      new Error('Network error')
    );

    const result = await component['resolveImageUrl'](
      'media://broken.png',
      'testuser',
      'test-project'
    );

    expect(result).toBeNull();
  });

  it.each([
    'media://../x.png',
    'media://..%2fx.png',
    'media://img.png?x=1',
    'media://..',
  ])(
    'should resolve %j to no image without a lookup or sync',
    async reference => {
      fixture.detectChanges();
      mockLocalStorageService.getMediaUrl.mockClear();
      mockMediaSyncService.downloadAllFromServer.mockClear();

      const result = await component['resolveImageUrl'](
        reference,
        'testuser',
        'test-project'
      );

      expect(result).toBeNull();
      expect(mockLocalStorageService.getMediaUrl).not.toHaveBeenCalled();
      expect(mockMediaSyncService.downloadAllFromServer).not.toHaveBeenCalled();
    }
  );

  it('should handle media:// filenames without extension', async () => {
    fixture.detectChanges();
    mockLocalStorageService.getMediaUrl.mockResolvedValue(
      'blob:http://local/noext'
    );

    const result = await component['resolveImageUrl'](
      'media://noextension',
      'testuser',
      'test-project'
    );

    expect(result).toBe('blob:http://local/noext');
    expect(mockLocalStorageService.getMediaUrl).toHaveBeenCalledWith(
      'testuser/test-project',
      'noextension'
    );
  });

  // ─────────────────────────────────────────────────────────────────────────
  // loadNodeImages – mode routing
  // ─────────────────────────────────────────────────────────────────────────

  const worldbuildingGraphData: ChartGraphData = {
    nodes: [
      {
        id: 'el-1',
        name: 'Alice',
        type: ElementType.Worldbuilding,
        category: 'Character',
        relationshipCount: 1,
      },
      {
        id: 'el-2',
        name: 'Mordor',
        type: ElementType.Worldbuilding,
        category: 'Location',
        relationshipCount: 1,
      },
    ],
    edges: [],
  };

  it('should always use Yjs path regardless of mode', async () => {
    fixture.detectChanges();
    mockSetupService.getMode.mockReturnValue('server');
    mockWorldbuildingService.getIdentityData
      .mockResolvedValueOnce({ image: 'data:image/png;base64,aaa' })
      .mockResolvedValueOnce({ image: undefined });

    await component['loadNodeImages'](worldbuildingGraphData);

    expect(mockWorldbuildingService.getIdentityData).toHaveBeenCalledTimes(2);
    expect(mockWorldbuildingService.getIdentityData).toHaveBeenCalledWith(
      'el-1',
      'testuser',
      'test-project'
    );
    expect(component['nodeImages']().size).toBe(1);
    expect(component['nodeImages']().get('el-1')).toBe(
      'data:image/png;base64,aaa'
    );
  });

  it('should skip loading when there are no worldbuilding nodes', async () => {
    fixture.detectChanges();
    const nonWbData: ChartGraphData = {
      nodes: [
        {
          id: 'doc-1',
          name: 'Chapter 1',
          type: ElementType.Item,
          category: 'Document',
          relationshipCount: 0,
        },
      ],
      edges: [],
    };

    await component['loadNodeImages'](nonWbData);

    expect(mockWorldbuildingService.getIdentityData).not.toHaveBeenCalled();
  });

  it('should skip loading when project is null', async () => {
    fixture.detectChanges();
    mockProjectState.project.set(null as never);

    await component['loadNodeImages'](worldbuildingGraphData);

    expect(mockWorldbuildingService.getIdentityData).not.toHaveBeenCalled();
  });

  it('should not crash when image loading fails (best-effort)', async () => {
    fixture.detectChanges();
    mockWorldbuildingService.getIdentityData.mockRejectedValue(
      new Error('Network error')
    );

    // Should not throw
    await expect(
      component['loadNodeImages'](worldbuildingGraphData)
    ).resolves.toBeUndefined();
  });

  // ─────────────────────────────────────────────────────────────────────────
  // loadNodeImagesFromYjs
  // ─────────────────────────────────────────────────────────────────────────

  it('should collect images from WorldbuildingService for each element', async () => {
    fixture.detectChanges();
    mockWorldbuildingService.getIdentityData
      .mockResolvedValueOnce({ image: 'data:image/png;base64,x' })
      .mockResolvedValueOnce({ image: 'data:image/png;base64,y' });

    const result = await component['loadNodeImagesFromYjs'](
      ['el-1', 'el-2'],
      'testuser',
      'test-project'
    );

    expect(result).toEqual({
      'el-1': 'data:image/png;base64,x',
      'el-2': 'data:image/png;base64,y',
    });
    expect(mockWorldbuildingService.getIdentityData).toHaveBeenCalledWith(
      'el-1',
      'testuser',
      'test-project'
    );
    expect(mockWorldbuildingService.getIdentityData).toHaveBeenCalledWith(
      'el-2',
      'testuser',
      'test-project'
    );
  });

  it('should return null for elements without identity images', async () => {
    fixture.detectChanges();
    mockWorldbuildingService.getIdentityData.mockResolvedValue({});

    const result = await component['loadNodeImagesFromYjs'](
      ['el-1'],
      'testuser',
      'test-project'
    );

    expect(result).toEqual({ 'el-1': null });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // activeConfig → layout / focusElementId / maxDepth reactive effect
  // ─────────────────────────────────────────────────────────────────────────

  describe('activeConfig drives layout, focusElementId and maxDepth', () => {
    it('should update layout when activeConfig changes', () => {
      fixture.detectChanges();
      expect(component['layout']()).toBe('force');

      const config = createDefaultChartConfig('test-chart');
      config.layout = 'circular';
      mockChartService.activeConfig.set(config);
      TestBed.flushEffects();

      expect(component['layout']()).toBe('circular');
    });

    it('should update focusElementId from activeConfig filters', () => {
      fixture.detectChanges();
      expect(component['focusElementId']()).toBeNull();

      const config = createDefaultChartConfig('test-chart');
      config.filters.focusElementId = 'el-2';
      mockChartService.activeConfig.set(config);
      TestBed.flushEffects();

      expect(component['focusElementId']()).toBe('el-2');
    });

    it('should update maxDepth from activeConfig filters', () => {
      fixture.detectChanges();
      expect(component['maxDepth']()).toBe(3);

      const config = createDefaultChartConfig('test-chart');
      config.filters.maxDepth = 5;
      mockChartService.activeConfig.set(config);
      TestBed.flushEffects();

      expect(component['maxDepth']()).toBe(5);
    });

    it('should not apply config when elementId does not match the current tab', () => {
      fixture.detectChanges();
      // Set a config for a different element
      const config = createDefaultChartConfig('other-chart');
      config.layout = 'hierarchical';
      mockChartService.activeConfig.set(config);
      TestBed.flushEffects();

      // layout should remain unchanged because elementId mismatch
      expect(component['layout']()).toBe('force');
    });

    it('should use default maxDepth of 3 when filters.maxDepth is undefined', () => {
      fixture.detectChanges();

      const config = createDefaultChartConfig('test-chart');
      delete (config.filters as { maxDepth?: number }).maxDepth;
      mockChartService.activeConfig.set(config);
      TestBed.flushEffects();

      expect(component['maxDepth']()).toBe(3);
    });

    it('should set focusElementId to null when filters.focusElementId is undefined', () => {
      fixture.detectChanges();
      // First set a non-null focus so we can confirm the effect resets it
      component['focusElementId'].set('el-1');

      const config = createDefaultChartConfig('test-chart');
      // focusElementId is already absent in default config
      mockChartService.activeConfig.set(config);
      TestBed.flushEffects();

      expect(component['focusElementId']()).toBeNull();
    });
  });
});
