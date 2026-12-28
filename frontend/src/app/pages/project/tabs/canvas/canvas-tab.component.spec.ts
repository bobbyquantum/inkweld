import { BreakpointObserver } from '@angular/cdk/layout';
import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog, type MatDialogRef } from '@angular/material/dialog';
import { MatMenuTrigger } from '@angular/material/menu';
import { By } from '@angular/platform-browser';
import { ActivatedRoute } from '@angular/router';
import {
  type CanvasConfig,
  type CanvasFrame,
  type CanvasImage,
  type CanvasObject,
  type CanvasPath,
  type CanvasPin,
  type CanvasShape,
  type CanvasText,
  type CanvasTool,
  createDefaultCanvasConfig,
  createDefaultToolSettings,
} from '@models/canvas.model';
import { tabCanvasId } from '@models/canvas-edit';
import {
  CanvasService,
  type SaveOptions,
} from '@services/canvas/canvas.service';
import { CanvasRendererService } from '@services/canvas/canvas-renderer.service';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { LoggerService } from '@services/core/logger.service';
import { TutorialService } from '@services/core/tutorial.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import { PresenceService } from '@services/presence/presence.service';
import {
  COVER_IMAGE_MISSING,
  CoverSourceService,
} from '@services/project/cover-source.service';
import { ProjectService } from '@services/project/project.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { RelationshipService } from '@services/relationship/relationship.service';
import type Konva from 'konva';
import { of } from 'rxjs';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { type Element, ElementType } from '../../../../../api-client';
import { installCanvas2dStub } from '../../../../../testing/canvas-2d-stub';
import { closedDialog } from '../../../../../testing/closed-dialog';
import { createCoverSourceMock } from '../../../../../testing/cover-source.mock';
import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { CanvasTabComponent } from './canvas-tab.component';

// Konva requires ResizeObserver which is not available in jsdom
class MockResizeObserver {
  observe(): void {
    // noop for jsdom tests
  }
  unobserve(): void {
    // noop for jsdom tests
  }
  disconnect(): void {
    // noop for jsdom tests
  }
}

describe('CanvasTabComponent', () => {
  let component: CanvasTabComponent;
  let fixture: ComponentFixture<CanvasTabComponent>;
  let mockDialog: {
    open: ReturnType<typeof vi.fn>;
    openDialogs: unknown[];
  };
  let mockCanvasRenderer: any;
  const mediaSyncVersion = signal(0);
  const mockPresenceService = {
    setActiveLocation: vi.fn(),
    setSelection: vi.fn(),
    usersAtLocation: () => signal([]).asReadonly(),
    users: signal([]).asReadonly(),
  };

  function createStageStub(overrides: Record<string, unknown> = {}) {
    return {
      width: vi.fn(() => 400),
      height: vi.fn(() => 200),
      x: vi.fn(() => 0),
      y: vi.fn(() => 0),
      scaleX: vi.fn(() => 1),
      position: vi.fn(),
      scale: vi.fn(),
      destroy: vi.fn(),
      draggable: vi.fn(),
      batchDraw: vi.fn(),
      getLayers: vi.fn(() => []),
      container: vi.fn(() => document.createElement('div')),
      ...overrides,
    };
  }

  beforeAll(() => {
    if (!globalThis.ResizeObserver) {
      globalThis.ResizeObserver = MockResizeObserver;
    }
  });

  const defaultConfig = createDefaultCanvasConfig('test-canvas');

  const mockCanvasService = {
    activeConfig: signal<CanvasConfig | null>(defaultConfig),
    loadConfig: vi.fn(() => defaultConfig),
    saveConfig: vi.fn(),
    addLayer: vi.fn(() => 'new-layer-id'),
    removeLayer: vi.fn(),
    updateLayer: vi.fn(),
    duplicateLayer: vi.fn(),
    reorderLayers: vi.fn(),
    reorderObject: vi.fn(),
    getSortedLayers: vi.fn(() => defaultConfig.layers),
    addObject: vi.fn(),
    addObjects: vi.fn(),
    removeObject: vi.fn(),
    updateObject: vi.fn(),
    getObjectsForLayer: vi.fn(() => []),
    updateObjectPositions: vi.fn(),
    createPin: vi.fn(() => ({
      id: 'pin-1',
      layerId: 'layer-1',
      type: 'pin' as const,
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visible: true,
      locked: false,
      label: 'Test Pin',
      icon: 'place',
      color: '#E53935',
    })),
    saveViewport: vi.fn(),
    loadViewport: vi.fn(() => null),
    loadToolSettings: vi.fn(() => createDefaultToolSettings()),
    saveToolSettings: vi.fn(),
    updatePageSettings: vi.fn(),
    removeObjects: vi.fn(),
    updateObjects: vi.fn(),
    addFrame: vi.fn(),
    updateFrame: vi.fn(),
    removeFrame: vi.fn(),
    setFrameKind: vi.fn(),
    flush: vi.fn(),
    undo: vi.fn(() => false),
    redo: vi.fn(() => false),
    canUndo: signal(false),
    canRedo: signal(false),
  };

  const testElements: Element[] = [
    {
      id: 'test-canvas',
      name: 'Test Canvas',
      type: ElementType.Canvas,
      parentId: null,
      order: 0,
      level: 0,
      expandable: false,
      version: 1,
      metadata: {},
    },
  ];

  const mockProjectState = {
    canWrite: signal(true),
    elements: signal(testElements),
    project: signal<{ username: string; slug: string } | null>({
      username: 'testuser',
      slug: 'test-project',
    }),
    openProjectKey: signal('testuser/test-project'),
    updateElementMetadata: vi.fn(),
    coverMediaId: signal<string | undefined>(undefined),
    updateProject: vi.fn(() => true),
    openDocument: vi.fn(),
  };

  const mockProjectService = {
    uploadProjectCover: vi.fn(() => Promise.resolve('cover-123.jpg')),
  };

  const mockCoverSource = createCoverSourceMock();

  const mockRoute = {
    paramMap: of(new Map([['tabId', 'test-canvas']])),
  };

  const mockBreakpointObserver = {
    isMatched: vi.fn(() => false),
    observe: vi.fn(() => of({ matches: false, breakpoints: {} })),
  };

  const mockTutorialService = {
    start: vi.fn(() => true),
    maybeAutoStart: vi.fn(() => false),
  };

  const mockDialogGateway = {
    openInsertImageDialog: vi.fn(
      (): Promise<{ mediaId: string; imageBlob: Blob } | undefined> =>
        Promise.resolve(undefined)
    ),
    openConfirmationDialog: vi.fn(() => Promise.resolve(true)),
    openRenameDialog: vi.fn((): Promise<string | null> =>
      Promise.resolve(null)
    ),
    openElementPickerDialog: vi.fn(
      (): Promise<{ elements: { id: string }[] } | undefined> =>
        Promise.resolve(undefined)
    ),
    openCanvasSetupDialog: vi.fn(
      (): Promise<
        { page: { background: string; inkColor: string } } | undefined
      > => Promise.resolve(undefined)
    ),
  };

  const mockLocalStorageService = {
    saveMedia: vi.fn(() => Promise.resolve()),
    getMediaUrl: vi.fn<
      (projectKey: string, mediaId: string) => Promise<string | null>
    >(() => Promise.resolve(null)),
    preCacheMediaUrl: vi.fn(() => 'blob:mock-url'),
  };

  const mockLogger = {
    warn: vi.fn(),
  };

  const mockRelationshipService = {
    addRelationship: vi.fn(() => ({ id: 'relationship-1' })),
    removeRelationship: vi.fn(() => true),
    getTypeById: vi.fn(() => ({ id: 'canvas-pin' })),
    addRawType: vi.fn(),
  };

  beforeEach(async () => {
    // Use fake timers to prevent initStage() from firing —
    // Konva.Stage cannot create a real HTML canvas in jsdom.
    vi.useFakeTimers();
    vi.clearAllMocks();
    mockCanvasService.activeConfig.set(defaultConfig);
    mockProjectState.project.set({
      username: 'testuser',
      slug: 'test-project',
    });

    mockDialog = {
      open: vi.fn(() => ({
        afterClosed: () => of(undefined),
      })),
      openDialogs: [],
    };

    // Renderer stand-in. Konva cannot build a real stage under jsdom, so the
    // component spec stubs the scene-graph surface; the real reconciliation is
    // covered against a live stage in canvas-renderer.service.spec.ts.
    const r: any = {};
    r._stage = null;
    r._konvaLayers = new Map<string, any>();
    r._konvaNodes = new Map<string, any>();
    r._transformer = null;
    r._selectionLayer = null;
    r._previewLayer = null;

    Object.defineProperties(r, {
      stage: {
        get: () => r._stage,
        set: (v: any) => {
          r._stage = v;
        },
        configurable: true,
      },
      konvaLayers: { get: () => r._konvaLayers, configurable: true },
      konvaNodes: { get: () => r._konvaNodes, configurable: true },
      transformer: {
        get: () => r._transformer,
        set: (v: any) => {
          r._transformer = v;
        },
        configurable: true,
      },
      selectionLayer: {
        get: () => r._selectionLayer,
        set: (v: any) => {
          r._selectionLayer = v;
        },
        configurable: true,
      },
      previewLayer: {
        get: () => r._previewLayer,
        set: (v: any) => {
          r._previewLayer = v;
        },
        configurable: true,
      },
    });

    r.syncKonvaFromConfig = vi.fn();
    r.putBack = vi.fn();
    r.rebuildAllKonvaNodes = vi.fn();
    r.buildKonvaLayers = vi.fn();
    r.buildKonvaObjects = vi.fn();
    r.setContentInteractive = vi.fn();
    r.setContentMovable = vi.fn();
    r.attachHandles = vi.fn(nodes => r._transformer?.nodes(nodes));
    r.syncFrames = vi.fn();
    r.syncPage = vi.fn();
    r.setFrameEditing = vi.fn();
    r.updateFrameOverlayScale = vi.fn();
    r.retryFailedImages = vi.fn();
    r.resolveImageSrc = CanvasRendererService.prototype.resolveImageSrc.bind(r);
    r.initStage = vi.fn(() => ({ zoomLevel: 1 }));
    r.destroyStage = vi.fn();
    r.getCanvasPointerPosition = vi.fn(() => null);
    r.getViewportCenter = vi.fn(() => ({ x: 0, y: 0 }));

    r.projectState = mockProjectState;
    r.logger = mockLogger;
    r.localStorageService = mockLocalStorageService;
    r.canvasService = mockCanvasService;

    mockCanvasRenderer = r;

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), CanvasTabComponent],
      providers: [
        { provide: ProjectStateService, useValue: mockProjectState },
        { provide: CoverSourceService, useValue: mockCoverSource },
        { provide: ActivatedRoute, useValue: mockRoute },
        { provide: MatDialog, useValue: mockDialog },
        { provide: DialogGatewayService, useValue: mockDialogGateway },
        { provide: BreakpointObserver, useValue: mockBreakpointObserver },
        { provide: TutorialService, useValue: mockTutorialService },
        { provide: LocalStorageService, useValue: mockLocalStorageService },
        {
          provide: MediaSyncService,
          useValue: { mediaSyncVersion },
        },
        { provide: LoggerService, useValue: mockLogger },
        { provide: RelationshipService, useValue: mockRelationshipService },
        { provide: ProjectService, useValue: mockProjectService },
        {
          provide: PresenceService,
          useValue: mockPresenceService,
        },
      ],
    })
      // CanvasService is a component-level provider; override it
      .overrideProvider(CanvasService, { useValue: mockCanvasService })
      .overrideProvider(CanvasRendererService, { useValue: mockCanvasRenderer })
      .compileComponents();

    fixture = TestBed.createComponent(CanvasTabComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    vi.useRealTimers();
    mockPresenceService.setActiveLocation.mockReset();
    mockPresenceService.setSelection.mockReset();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should load canvas config on init', () => {
    fixture.detectChanges();
    expect(mockCanvasService.loadConfig).toHaveBeenCalledWith('test-canvas');
    expect(mockPresenceService.setActiveLocation).toHaveBeenCalledWith({
      kind: 'canvas',
      elementId: 'test-canvas',
    });

    fixture.destroy();
    expect(mockPresenceService.setActiveLocation).toHaveBeenCalledWith(null);
  });

  it('tries failed images again when media arrives', () => {
    fixture.detectChanges();
    mockCanvasRenderer.retryFailedImages.mockClear();

    mediaSyncVersion.update(version => version + 1);
    TestBed.tick();

    expect(mockCanvasRenderer.retryFailedImages).toHaveBeenCalledTimes(1);
  });

  it('should set element name from project elements', () => {
    fixture.detectChanges();
    expect(component['elementName']()).toBe('Test Canvas');
  });

  it('should set active layer to first layer from config', () => {
    fixture.detectChanges();
    expect(component['activeLayerId']()).toBe(defaultConfig.layers[0].id);
  });

  it('should default to select tool', () => {
    expect(component['activeTool']()).toBe('select');
  });

  it('should default tool settings', () => {
    const settings = component['toolSettings']();
    const defaults = createDefaultToolSettings();
    expect(settings.stroke).toBe(defaults.stroke);
    expect(settings.fill).toBe(defaults.fill);
    expect(settings.strokeWidth).toBe(defaults.strokeWidth);
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Tool Changes
  // ─────────────────────────────────────────────────────────────────────────

  describe('tool changes', () => {
    it('should change active tool', () => {
      component['onToolChange']('draw');
      expect(component['activeTool']()).toBe('draw');
    });

    it('should change tool via multiple calls', () => {
      component['onToolChange']('pin');
      expect(component['activeTool']()).toBe('pin');

      component['onToolChange']('text');
      expect(component['activeTool']()).toBe('text');
    });

    it('should support rectSelect tool', () => {
      component['onToolChange']('rectSelect');
      expect(component['activeTool']()).toBe('rectSelect');
      expect(component.toolClass).toBe('tool-rectSelect');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Layer Actions
  // ─────────────────────────────────────────────────────────────────────────

  describe('layer actions', () => {
    it('should delegate add layer to service', () => {
      component['onAddLayer']();
      expect(mockCanvasService.addLayer).toHaveBeenCalled();
    });

    it('should set active layer on add', () => {
      component['onAddLayer']();
      expect(component['activeLayerId']()).toBe('new-layer-id');
    });

    it('should change active layer', () => {
      component['onSelectLayer']('some-layer');
      expect(component['activeLayerId']()).toBe('some-layer');
    });

    it('should toggle layer visibility and stop propagation', () => {
      const event = { stopPropagation: vi.fn() } as unknown as Event;

      component['onToggleLayerVisibility'](defaultConfig.layers[0].id, event);

      expect(event.stopPropagation).toHaveBeenCalled();
      expect(mockCanvasService.updateLayer).toHaveBeenCalledWith(
        defaultConfig.layers[0].id,
        { visible: false }
      );
    });

    it('should toggle layer lock and stop propagation', () => {
      const event = { stopPropagation: vi.fn() } as unknown as Event;

      component['onToggleLayerLock'](defaultConfig.layers[0].id, event);

      expect(event.stopPropagation).toHaveBeenCalled();
      expect(mockCanvasService.updateLayer).toHaveBeenCalledWith(
        defaultConfig.layers[0].id,
        { locked: true }
      );
    });

    it('should rename a layer using trimmed dialog input', async () => {
      mockDialogGateway.openRenameDialog.mockResolvedValueOnce(
        '  Renamed Layer  '
      );

      await component['onRenameLayer'](defaultConfig.layers[0].id);

      expect(mockCanvasService.updateLayer).toHaveBeenCalledWith(
        defaultConfig.layers[0].id,
        { name: 'Renamed Layer' }
      );
    });

    it('should ignore blank rename dialog results', async () => {
      mockDialogGateway.openRenameDialog.mockResolvedValueOnce('   ');

      await component['onRenameLayer'](defaultConfig.layers[0].id);

      expect(mockCanvasService.updateLayer).not.toHaveBeenCalled();
    });

    it('should duplicate a layer under a name that says so', () => {
      const { id } = defaultConfig.layers[0];
      component['onDuplicateLayer'](id);
      expect(mockCanvasService.duplicateLayer).toHaveBeenCalledWith(
        id,
        'Layer 1 (copy)'
      );
    });

    it('should delegate delete layer to service on confirm', async () => {
      mockDialog.open.mockReturnValue({
        afterClosed: () => of(true),
      } as MatDialogRef<unknown>);
      await component['onDeleteLayer']('layer-1');
      expect(mockCanvasService.removeLayer).toHaveBeenCalledWith('layer-1');
    });

    it('should not delete layer when confirm is cancelled', async () => {
      mockDialogGateway.openConfirmationDialog.mockResolvedValueOnce(false);
      await component['onDeleteLayer']('layer-1');
      expect(mockCanvasService.removeLayer).not.toHaveBeenCalled();
    });

    it('should delegate move layer up to layer actions service', () => {
      const moveUpSpy = vi.spyOn(component['canvasLayerActions'], 'moveUp');
      component['onMoveLayerUp']('layer-1');
      expect(moveUpSpy).toHaveBeenCalledWith('layer-1', expect.any(Object));
    });

    it('should delegate move layer down to layer actions service', () => {
      const moveDownSpy = vi.spyOn(component['canvasLayerActions'], 'moveDown');
      component['onMoveLayerDown']('layer-1');
      expect(moveDownSpy).toHaveBeenCalledWith('layer-1', expect.any(Object));
    });

    it('should parse string value and delegate opacity change to service', () => {
      const setOpacitySpy = vi.spyOn(
        component['canvasLayerActions'],
        'setOpacity'
      );
      component['onLayerOpacityChange']('layer-1', '0.75');
      expect(setOpacitySpy).toHaveBeenCalledWith(
        'layer-1',
        0.75,
        expect.anything()
      );
    });

    it('should pass numeric value directly to opacity service', () => {
      const setOpacitySpy = vi.spyOn(
        component['canvasLayerActions'],
        'setOpacity'
      );
      component['onLayerOpacityChange']('layer-1', 0.5);
      expect(setOpacitySpy).toHaveBeenCalledWith(
        'layer-1',
        0.5,
        expect.anything()
      );
    });

    it('should not call setOpacity when value is not a finite number', () => {
      const setOpacitySpy = vi.spyOn(
        component['canvasLayerActions'],
        'setOpacity'
      );
      component['onLayerOpacityChange']('layer-1', 'not-a-number');
      expect(setOpacitySpy).not.toHaveBeenCalled();
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Object Actions
  // ─────────────────────────────────────────────────────────────────────────

  describe('object actions', () => {
    it('should select an object', () => {
      component['onSelectObject']('obj-1');
      expect(component['selectedObjectId']()).toBe('obj-1');
    });

    it('should delegate delete object to service', () => {
      component['selectedObjectId'].set('obj-1');
      const event = new Event('click');
      component['onDeleteObject']('obj-1', event);

      expect(mockCanvasService.removeObject).toHaveBeenCalledWith('obj-1');
      expect(component['selectedObjectId']()).toBeNull();
    });

    it('should delegate reorder object to canvas service', () => {
      component['selectedObjectId'].set('obj-1');
      component['onReorderObject']('front');
      expect(mockCanvasService.reorderObject).toHaveBeenCalledWith(
        'obj-1',
        'front'
      );
    });

    it('should not reorder when no object is selected', () => {
      component['selectedObjectId'].set(null);
      component['onReorderObject']('back');
      expect(mockCanvasService.reorderObject).not.toHaveBeenCalled();
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Computed Values
  // ─────────────────────────────────────────────────────────────────────────

  describe('computed properties', () => {
    it('should compute zoom percent from zoom level', () => {
      expect(component['zoomPercent']()).toBe(100);
    });

    it('should compute sorted layers from config', () => {
      const sorted = component['sortedLayers']();
      expect(sorted).toHaveLength(1);
      expect(sorted[0].name).toBe('Layer 1');
    });

    it('should compute active layer objects', () => {
      // Default config has no objects
      fixture.detectChanges();
      expect(component['activeLayerObjects']()).toHaveLength(0);
    });

    it('should return empty computed values when config is missing', () => {
      mockCanvasService.activeConfig.set(null);

      expect(component['sortedLayers']()).toEqual([]);
      expect(component['activeLayerObjects']()).toEqual([]);
      expect(component['hasActiveLayer']()).toBe(false);
    });

    it('should compute shape icon based on tool settings', () => {
      expect(component['shapeIcon']()).toBe('crop_square');
    });

    it('should compute shape icon for alternate shape types', () => {
      component['toolSettings'].update(settings => ({
        ...settings,
        shapeType: 'ellipse',
      }));
      expect(component['shapeIcon']()).toBe('circle');

      component['toolSettings'].update(settings => ({
        ...settings,
        shapeType: 'arrow',
      }));
      expect(component['shapeIcon']()).toBe('arrow_right_alt');

      component['toolSettings'].update(settings => ({
        ...settings,
        shapeType: 'line',
      }));
      expect(component['shapeIcon']()).toBe('horizontal_rule');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Sidebar Toggle
  // ─────────────────────────────────────────────────────────────────────────

  describe('sidebar', () => {
    it('should toggle sidebar state', () => {
      const initial = component['sidebarOpen']();
      component['toggleSidebar']();
      expect(component['sidebarOpen']()).toBe(!initial);
    });

    it('should persist sidebar state to localStorage', () => {
      const writeLocalStorageSpy = vi.spyOn(
        component as never,
        'writeLocalStorage'
      );

      component['toggleSidebar']();

      expect(writeLocalStorageSpy).toHaveBeenCalledWith(
        'canvasSidebarOpen',
        String(component['sidebarOpen']())
      );
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Object Icons & Labels
  // ─────────────────────────────────────────────────────────────────────────

  describe('getObjectIcon', () => {
    it('should return correct icon for each type', () => {
      const base = {
        id: 'x',
        layerId: 'l',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
      };
      expect(
        component['getObjectIcon']({
          ...base,
          type: 'image',
          src: '',
          width: 1,
          height: 1,
        })
      ).toBe('image');
      expect(
        component['getObjectIcon']({
          ...base,
          type: 'text',
          text: '',
          fontSize: 16,
          fontFamily: 'Arial',
          fontStyle: 'normal',
          fill: '#000',
          width: 100,
          align: 'left',
        })
      ).toBe('title');
      expect(
        component['getObjectIcon']({
          ...base,
          type: 'path',
          points: [],
          stroke: '#000',
          strokeWidth: 2,
          closed: false,
          tension: 0,
        })
      ).toBe('draw');
      expect(
        component['getObjectIcon']({
          ...base,
          type: 'shape',
          shapeType: 'rect',
          width: 50,
          height: 50,
          fill: '#fff',
          stroke: '#000',
          strokeWidth: 1,
        })
      ).toBe('crop_square');
      expect(
        component['getObjectIcon']({
          ...base,
          type: 'pin',
          label: 'Pin',
          icon: 'place',
          color: '#f00',
        })
      ).toBe('place');
    });
  });

  describe('getObjectLabel', () => {
    it('should return Image for image objects', () => {
      const obj: CanvasImage = {
        id: 'x',
        layerId: 'l',
        type: 'image',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        src: 'image.png',
        width: 100,
        height: 100,
      };

      expect(component['getObjectLabel'](obj)).toBe('Image');
    });

    it('should return text content for text objects', () => {
      const obj: CanvasText = {
        id: 'x',
        layerId: 'l',
        type: 'text',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        text: 'Hello World',
        fontSize: 16,
        fontFamily: 'Arial',
        fontStyle: 'normal',
        fill: '#000',
        width: 200,
        align: 'left',
      };
      const label = component['getObjectLabel'](obj);
      expect(label).toBe('Hello World');
    });

    it('should fall back to Text when the text object is empty', () => {
      const obj: CanvasText = {
        id: 'x',
        layerId: 'l',
        type: 'text',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        text: '',
        fontSize: 16,
        fontFamily: 'Arial',
        fontStyle: 'normal',
        fill: '#000',
        width: 200,
        align: 'left',
      };

      expect(component['getObjectLabel'](obj)).toBe('Text');
    });

    it('should return point count for path objects', () => {
      const obj: CanvasPath = {
        id: 'x',
        layerId: 'l',
        type: 'path',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        points: [0, 0, 10, 10, 20, 20],
        stroke: '#000',
        strokeWidth: 2,
        closed: false,
        tension: 0,
      };

      expect(component['getObjectLabel'](obj)).toBe('Drawing');
    });

    it('should return pin label for pin objects', () => {
      const obj: CanvasPin = {
        id: 'x',
        layerId: 'l',
        type: 'pin',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        label: 'My Location',
        icon: 'place',
        color: '#f00',
      };
      const label = component['getObjectLabel'](obj);
      expect(label).toBe('My Location');
    });

    it('should return shape type for shape objects', () => {
      const obj: CanvasShape = {
        id: 'x',
        layerId: 'l',
        type: 'shape',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        shapeType: 'ellipse',
        width: 50,
        height: 50,
        fill: '#fff',
        stroke: '#000',
        strokeWidth: 1,
      };
      const label = component['getObjectLabel'](obj);
      expect(label).toBe('Ellipse');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Shape Type Change
  // ─────────────────────────────────────────────────────────────────────────

  describe('shape type change', () => {
    it('should update tool settings and switch to shape tool', () => {
      component['onShapeTypeChange']('ellipse');
      expect(component['toolSettings']().shapeType).toBe('ellipse');
      expect(component['activeTool']()).toBe('shape');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Tool CSS Class
  // ─────────────────────────────────────────────────────────────────────────

  describe('toolClass', () => {
    it('should return CSS class based on active tool', () => {
      expect(component.toolClass).toBe('tool-select');

      component['onToolChange']('draw');
      expect(component.toolClass).toBe('tool-draw');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Lifecycle
  // ─────────────────────────────────────────────────────────────────────────

  describe('lifecycle', () => {
    it('should save viewport on destroy', () => {
      fixture.detectChanges();
      fixture.destroy();
      // saveViewport is called but stage is null in jsdom -> no-op, shouldn't throw
      expect(() => fixture.destroy).not.toThrow();
    });

    it('redraws the objects when the role of the user changes', () => {
      fixture.detectChanges();
      mockCanvasRenderer.stage = createStageStub({ on: vi.fn() }) as never;
      vi.mocked(mockCanvasRenderer.syncKonvaFromConfig).mockClear();

      mockProjectState.canWrite.set(false);
      fixture.detectChanges();
      mockProjectState.canWrite.set(true);

      expect(mockCanvasRenderer.syncKonvaFromConfig).toHaveBeenCalledTimes(1);
    });

    it('should save viewport on destroy when stage is set', () => {
      const stage = createStageStub({ on: vi.fn() }) as never;

      fixture.detectChanges();
      // Set stage AFTER detectChanges to avoid the syncKonvaFromConfig effect
      // running with a non-null stage (which would trigger real Konva creation).
      mockCanvasRenderer.stage = stage;
      vi.runAllTimers();

      fixture.destroy();

      expect(mockCanvasService.saveViewport).toHaveBeenCalledWith(
        'test-canvas',
        expect.objectContaining({ zoom: 1 })
      );
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Stage Initialization
  // ─────────────────────────────────────────────────────────────────────────

  describe('stage initialization', () => {
    it('should init stage and attach stage/keyboard events when container is available', () => {
      const stage = createStageStub({ on: vi.fn() }) as never;

      fixture.detectChanges();
      // Set stage AFTER detectChanges to avoid the syncKonvaFromConfig effect
      // running with a non-null stage (which would trigger real Konva creation).
      mockCanvasRenderer.stage = stage;
      vi.runAllTimers();

      expect(mockCanvasRenderer.initStage).toHaveBeenCalled();
      expect(component['zoomLevel']()).toBe(1);
      expect((stage as { on: ReturnType<typeof vi.fn> }).on).toHaveBeenCalled();
    });

    it('tells the eraser when the pointer leaves the canvas', () => {
      const attach = vi.spyOn(component['canvasStageEvents'], 'attach');
      const pointerLeft = vi.spyOn(component['canvasDrawing'], 'pointerLeft');
      fixture.detectChanges();
      mockCanvasRenderer.stage = createStageStub({ on: vi.fn() }) as never;
      vi.runAllTimers();

      const { onPointerFrame } = attach.mock.calls[0][1];
      onPointerFrame?.({ x: 10, y: 10 });
      expect(pointerLeft).not.toHaveBeenCalled();
      onPointerFrame?.(null);
      expect(pointerLeft).toHaveBeenCalledOnce();
    });

    it('has keyboard shortcuts only while the user may edit', () => {
      const pressUndo = () =>
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', ctrlKey: true })
        );
      const undo = vi.mocked(mockCanvasService.undo);
      undo.mockClear();
      mockProjectState.canWrite.set(false);
      fixture.detectChanges();
      mockCanvasRenderer.stage = createStageStub({
        on: vi.fn(),
        draggable: vi.fn(),
      }) as never;
      vi.runAllTimers();
      pressUndo();
      expect(undo).not.toHaveBeenCalled();

      mockProjectState.canWrite.set(true);
      fixture.detectChanges();
      pressUndo();
      expect(undo).toHaveBeenCalledTimes(1);

      mockProjectState.canWrite.set(false);
      fixture.detectChanges();
      pressUndo();
      expect(undo).toHaveBeenCalledTimes(1);
      mockProjectState.canWrite.set(true);
    });

    it('should not attach stage events when config is null', () => {
      const stage = createStageStub({ on: vi.fn() }) as never;
      mockCanvasRenderer.stage = stage;
      mockCanvasService.activeConfig.set(null);

      fixture.detectChanges();
      vi.runAllTimers();

      // initStage() was called but returned early at the !config guard
      expect(mockCanvasRenderer.initStage).not.toHaveBeenCalled();
    });

    it('should invoke keyboard shortcut callbacks when the user may edit', () => {
      // Use a stub with all methods that onToolChange needs (draggable)
      const stage = createStageStub({
        on: vi.fn(),
        draggable: vi.fn(),
      }) as never;

      fixture.detectChanges();
      mockCanvasRenderer.stage = stage;
      vi.runAllTimers();

      // After runAllTimers, the component has registered a document keydown listener.
      // Dispatch key events to exercise the registered callback lambdas.

      // Escape → onEscape body (selectedObjectId.set / clearSelection / activeTool.set)
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );
      expect(component['activeTool']()).toBe('select');

      // Delete → onDelete lambda
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })
      );

      // Tool key 'v' (no modifier) → onToolChange lambda
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'v', bubbles: true })
      );

      // Ctrl+= → onZoomIn lambda
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: '=', ctrlKey: true, bubbles: true })
      );

      // Ctrl+- → onZoomOut lambda
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: '-', ctrlKey: true, bubbles: true })
      );

      // Ctrl+0 → onFitAll lambda
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: '0', ctrlKey: true, bubbles: true })
      );

      // Ctrl+C → onCopy lambda
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true })
      );

      // Ctrl+X → onCut lambda
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'x', ctrlKey: true, bubbles: true })
      );

      // Ctrl+V → onPaste body (clearCanvasPos + paste)
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true })
      );

      // Ctrl+D → onDuplicate lambda
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'd', ctrlKey: true, bubbles: true })
      );

      // No exceptions thrown = all callbacks handled gracefully
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Context Menu & Clipboard
  // ─────────────────────────────────────────────────────────────────────────

  describe('clipboard operations', () => {
    const testObj: CanvasShape = {
      id: 'shape-1',
      layerId: defaultConfig.layers[0].id,
      type: 'shape',
      shapeType: 'rect',
      x: 50,
      y: 50,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visible: true,
      locked: false,
      width: 100,
      height: 100,
      stroke: '#000',
      strokeWidth: 2,
    };

    beforeEach(() => {
      fixture.detectChanges();
      // Put an object into the config
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [testObj],
      });
    });

    it('should copy selected object to clipboard', () => {
      component['selectedObjectId'].set('shape-1');
      component['onCopy']();
      expect(component['clipboard']()).toBeTruthy();
      expect(component['clipboard']()?.[0].id).toBe('shape-1');
    });

    it('should not copy when nothing is selected', () => {
      component['selectedObjectId'].set(null);
      component['onCopy']();
      expect(component['clipboard']()).toBeNull();
    });

    it('should cut selected object', () => {
      component['selectedObjectId'].set('shape-1');
      component['onCut']();
      expect(component['clipboard']()).toBeTruthy();
      expect(mockCanvasService.removeObjects).toHaveBeenCalledWith(['shape-1']);
      expect(component['selectedObjectId']()).toBeNull();
    });

    it('should paste from clipboard', () => {
      component['selectedObjectId'].set('shape-1');
      component['onCopy']();
      component['onPaste']();
      expect(mockCanvasService.addObjects).toHaveBeenCalled();
      const pastedObj = mockCanvasService.addObjects.mock.calls[0][0][0];
      expect(pastedObj.id).not.toBe('shape-1'); // new ID
      expect(pastedObj.type).toBe('shape');
    });

    it('should not paste when clipboard is empty', () => {
      component['onPaste']();
      expect(mockCanvasService.addObjects).not.toHaveBeenCalled();
    });

    it('should paste a cut object more than once', () => {
      component['selectedObjectId'].set('shape-1');
      component['onCut']();
      component['onPaste']();
      component['onPaste']();
      expect(mockCanvasService.addObjects).toHaveBeenCalledTimes(2);
    });

    it('should auto-select the first layer when pasting with no active layer', () => {
      component['selectedObjectId'].set('shape-1');
      component['onCopy']();
      component['activeLayerId'].set('');

      component['onPaste']();

      expect(component['activeLayerId']()).toBe(defaultConfig.layers[0].id);
      expect(mockCanvasService.addObjects).toHaveBeenCalled();
    });

    describe('when a multi-selection changes under the user', () => {
      const other = { ...testObj, id: 'shape-2', x: 200 };
      const third = { ...testObj, id: 'shape-3', x: 400 };
      const sync = (objects: CanvasObject[], canWrite = true) =>
        component['syncGroupSelection'](objects, canWrite);

      beforeEach(() => {
        component['onNodesSelected'](['shape-1', 'shape-2']);
      });

      it('drops an object that a collaborator deleted', () => {
        sync([testObj]);
        expect(component['selectedObjectId']()).toBe('shape-1');
        expect(component['selectedIds']()).toEqual(['shape-1']);
      });

      it('drops an image that became a backdrop', () => {
        component['onNodesSelected'](['shape-1', 'shape-2', 'shape-3']);
        const backdrop = {
          ...third,
          type: 'image',
          isBackground: true,
        } as unknown as CanvasObject;
        sync([testObj, other, backdrop]);
        expect(component['selectedIds']()).toEqual(['shape-1', 'shape-2']);
      });

      it('clears the selection when nothing is left of it', () => {
        const clear = vi.spyOn(component['canvasSelection'], 'clearSelection');
        sync([third]);
        expect(component['selectedIds']()).toEqual([]);
        expect(clear).toHaveBeenCalled();
      });

      it('gives the group its handles only while the canvas can be edited', () => {
        const select = vi.spyOn(component['canvasSelection'], 'selectNodes');
        sync([testObj, other], false);
        expect(select).not.toHaveBeenCalled();
        sync([testObj, other]);
        expect(select).toHaveBeenCalledWith(['shape-1', 'shape-2']);
      });
    });

    it('acts on everything a selection rectangle caught', () => {
      const other = { ...testObj, id: 'shape-2', x: 200 };
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [testObj, other],
      });
      component['activeTool'].set('rectSelect');
      component['onNodesSelected'](['shape-1', 'shape-2']);

      // Ready to drag the group, and to act on all of it
      expect(component['activeTool']()).toBe('select');
      expect(component['selectedIds']()).toEqual(['shape-1', 'shape-2']);
      expect(component['isObjectSelected']('shape-2')).toBe(true);

      component['onCopy']();
      expect(component['clipboard']()?.map(o => o.id)).toEqual([
        'shape-1',
        'shape-2',
      ]);

      component['onDuplicateObject']();
      expect(mockCanvasService.addObjects.mock.calls[0][0]).toHaveLength(2);

      component['onNodesSelected'](['shape-1', 'shape-2']);
      component['deleteSelectedObjects']();
      expect(mockCanvasService.removeObjects).toHaveBeenCalledWith([
        'shape-1',
        'shape-2',
      ]);
      expect(component['selectedIds']()).toEqual([]);
    });

    it.each([
      ['locked', { locked: true }, 'is locked'],
      ['hidden', { visible: false }, 'is hidden'],
    ])('says why nothing is added to a %s layer', (_, change, message) => {
      component['selectedObjectId'].set('shape-1');
      component['onCopy']();
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        layers: [{ ...defaultConfig.layers[0], ...change }],
      });
      const snack = vi.spyOn(component['snackBar'], 'open');

      component['onPaste']();

      expect(mockCanvasService.addObjects).not.toHaveBeenCalled();
      expect(snack.mock.calls[0][0]).toContain(message);
    });

    it.each([
      ['locked', { locked: true }],
      ['hidden', { visible: false }],
    ])('keeps selected objects whose layer was %s since', (_, change) => {
      component['selectedObjectId'].set('shape-1');
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: mockCanvasService.activeConfig()!.objects,
        layers: [{ ...defaultConfig.layers[0], ...change }],
      });
      const snack = vi.spyOn(component['snackBar'], 'open');

      component['onContextDelete']();
      component['onCut']();

      expect(mockCanvasService.removeObjects).not.toHaveBeenCalled();
      expect(component['clipboard']()).toBeNull();
      expect(component['selectedIds']()).toEqual(['shape-1']);
      expect(snack).toHaveBeenCalledTimes(2);
    });

    it('should duplicate selected object', () => {
      component['selectedObjectId'].set('shape-1');
      component['onDuplicateObject']();
      const [dup] = mockCanvasService.addObjects.mock.calls[0][0];
      expect(dup.id).not.toBe('shape-1');
      expect(dup.x).toBe(70); // 50 + 20 offset
      expect(dup.y).toBe(70);
    });

    it('should delete from context menu', () => {
      component['selectedObjectId'].set('shape-1');
      component['onContextDelete']();
      expect(mockCanvasService.removeObjects).toHaveBeenCalledWith(['shape-1']);
    });
  });

  describe('send to layer', () => {
    it('should get selected object layer ID', () => {
      fixture.detectChanges();
      const testObj: CanvasShape = {
        id: 'obj-1',
        layerId: defaultConfig.layers[0].id,
        type: 'shape',
        shapeType: 'rect',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        width: 50,
        height: 50,
        stroke: '#000',
        strokeWidth: 1,
      };
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [testObj],
      });
      component['selectedObjectId'].set('obj-1');
      expect(component['getSelectedObjectLayerId']()).toBe(
        defaultConfig.layers[0].id
      );
    });

    it('should delegate send-to-layer to canvas service', () => {
      component['selectedObjectId'].set('obj-1');
      component['onSendToLayer']('target-layer');
      expect(mockCanvasService.updateObjects).toHaveBeenCalledWith([
        { id: 'obj-1', updates: { layerId: 'target-layer' } },
      ]);
    });

    it('should return empty string when no object is selected', () => {
      fixture.detectChanges();
      component['selectedObjectId'].set(null);
      expect(component['getSelectedObjectLayerId']()).toBe('');
    });
  });

  describe('what is locked or hidden', () => {
    const [layer] = defaultConfig.layers;
    const base = {
      layerId: layer.id,
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visible: true,
      locked: false,
    };
    const box = { ...base, width: 10, height: 10 };
    const shape: CanvasShape = {
      ...box,
      id: 'shape-1',
      type: 'shape',
      shapeType: 'rect',
      stroke: '#000',
      strokeWidth: 1,
    };
    const linkedShape: CanvasShape = {
      ...shape,
      linkedElementId: 'test-canvas',
      relationshipId: 'rel-1',
    };
    const image: CanvasImage = {
      ...box,
      id: 'image-1',
      type: 'image',
      src: 'media:abc',
    };
    const text: CanvasText = {
      ...base,
      id: 'text-1',
      type: 'text',
      text: 'The Long Road',
      fontSize: 12,
      fontFamily: 'Arial',
      fontStyle: 'normal',
      fill: '#000',
      width: 0,
      align: 'left',
    };
    const pin: CanvasPin = {
      ...base,
      id: 'pin-1',
      type: 'pin',
      label: 'Harbour',
      icon: 'place',
      color: '#f00',
    };

    beforeEach(() => {
      mockDialog.open.mockReturnValue(closedDialog(undefined));
    });

    function show(objects: CanvasObject[], layerChange = {}): void {
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        layers: [{ ...layer, ...layerChange }],
        objects,
      });
      fixture.detectChanges();
      component['setSelectedIds'](objects.map(o => o.id));
    }

    // An empty list of edits changes nothing.
    const isEdit = ([first]: unknown[]) =>
      !Array.isArray(first) || first.length > 0;

    /** All edits, and the windows that were opened to make one. */
    const edits = () =>
      [
        mockCanvasService.addObjects,
        mockCanvasService.removeObject,
        mockCanvasService.removeObjects,
        mockCanvasService.reorderObject,
        mockCanvasService.updateObject,
        mockCanvasService.updateObjects,
        mockRelationshipService.removeRelationship,
        mockDialogGateway.openElementPickerDialog,
        mockDialog.open,
      ].flatMap(fn => (fn.mock.calls as unknown[][]).filter(isEdit));

    const actions: [string, CanvasObject, () => unknown][] = [
      ['Cut', shape, () => component['onCut']()],
      ['Duplicate', shape, () => component['onDuplicateObject']()],
      ['Delete', shape, () => component['onContextDelete']()],
      [
        'the bin in the list',
        shape,
        () => component['onDeleteObject']('shape-1', new Event('click')),
      ],
      ['Send to layer', shape, () => component['onSendToLayer']('other')],
      ['Bring to front', shape, () => component['onReorderObject']('front')],
      ['Edit colors', shape, () => component['onEditObjectColors']()],
      ['Effects', shape, () => component['onEditObjectEffects']()],
      ['Link to element', shape, () => component['onLinkShape']()],
      ['Remove link', linkedShape, () => component['onUnlinkShape']()],
      [
        'Set as background',
        image,
        () => component['onToggleObjectBackground']('image-1'),
      ],
      [
        'a double click on a text',
        text,
        () => component['nodeHandlers'].onDblClickText(text),
      ],
    ];

    describe.each([
      ['locked by itself', { locked: true }, {}],
      ['on a locked layer', {}, { locked: true }],
      ['on a hidden layer', {}, { visible: false }],
    ])('%s', (_, objectChange, layerChange) => {
      it.each(actions)('stays as it is with %s', (_name, object, act) => {
        show([{ ...object, ...objectChange }], layerChange);
        const snack = vi.spyOn(component['snackBar'], 'open');

        act();

        expect(edits()).toEqual([]);
        expect(snack).toHaveBeenCalledTimes(1);
        expect(snack.mock.calls[0][0]).toContain('Unlock or show it first');
        expect(component['selectedIds']()).toEqual([object.id]);
      });

      it('keeps its colors while one is chosen for the pen', () => {
        show([{ ...shape, ...objectChange }], layerChange);
        const snack = vi.spyOn(component['snackBar'], 'open');

        component['onStrokeColorChange']('#ff0000');
        component['onFillColorChange']('#00ff00');

        expect(edits()).toEqual([]);
        expect(snack).not.toHaveBeenCalled();
        expect(component['toolSettings']()).toMatchObject({
          stroke: '#ff0000',
          fill: '#00ff00',
        });
      });
    });

    it.each(actions)('is all that stops %s', (_, object, act) => {
      show([object]);
      const snack = vi.spyOn(component['snackBar'], 'open');

      act();

      expect(edits()).not.toEqual([]);
      expect(snack).not.toHaveBeenCalled();
    });

    it('stays behind when the rest of the selection is sent away', () => {
      show([
        { ...shape, locked: true },
        { ...shape, id: 'shape-2' },
      ]);
      const snack = vi.spyOn(component['snackBar'], 'open');

      component['onSendToLayer']('other');

      expect(mockCanvasService.updateObjects).toHaveBeenCalledWith([
        { id: 'shape-2', updates: { layerId: 'other' } },
      ]);
      expect(snack).toHaveBeenCalledTimes(1);
    });

    it('is a pin only when it is locked by itself', () => {
      show([pin], { locked: true });
      component['onEditPin']();
      expect(mockDialog.open).toHaveBeenCalledTimes(1);

      show([{ ...pin, locked: true }]);
      component['onEditPin']();
      expect(mockDialog.open).toHaveBeenCalledTimes(1);
    });

    it('is marked in the list when it is locked by itself', () => {
      show([{ ...shape, locked: true }, text, { ...pin, locked: true }]);
      const rows = (fixture.nativeElement as HTMLElement).querySelectorAll(
        '[data-testid="object-item"], [data-testid="pin-item"]'
      );
      expect(rows).toHaveLength(3);

      const marked = [...rows].filter(row =>
        row.querySelector('[data-testid="object-locked"]')
      );
      expect(marked.map(row => row.getAttribute('data-testid'))).toEqual([
        'object-item',
        'pin-item',
      ]);
    });

    it('can be unlocked in the menu when it is locked by itself', () => {
      const unlock = () => {
        component['contextMenuTrigger']()!.openMenu();
        fixture.detectChanges();
        return document.querySelector<HTMLElement>(
          '[data-testid="context-unlock"]'
        );
      };
      show([shape, text], { locked: true });
      expect(unlock()).toBeNull();
      component['contextMenuTrigger']()!.closeMenu();

      show([shape, { ...text, locked: true }]);
      unlock()!.click();
      expect(mockCanvasService.updateObjects).toHaveBeenCalledWith([
        { id: 'text-1', updates: { locked: false } },
      ]);
    });
  });

  describe('zoom actions', () => {
    it('should zoom in around the stage center', () => {
      mockCanvasRenderer.stage = createStageStub() as never;
      const zoomService = component['canvasZoom'];
      const zoomToPointSpy = vi.spyOn(zoomService, 'zoomToPoint');

      component['onZoomIn']();

      expect(zoomToPointSpy).toHaveBeenCalledWith({ x: 200, y: 100 }, 1.1);
    });

    it('should zoom out around the stage center', () => {
      mockCanvasRenderer.stage = createStageStub() as never;
      const zoomService = component['canvasZoom'];
      const zoomToPointSpy = vi.spyOn(zoomService, 'zoomToPoint');

      component['onZoomOut']();

      expect(zoomToPointSpy).toHaveBeenCalledWith({ x: 200, y: 100 }, 1 / 1.1);
    });

    it('should reset position and zoom when fitting an empty canvas', () => {
      const stage = createStageStub();
      mockCanvasRenderer.stage = stage as never;
      mockCanvasService.activeConfig.set({ ...defaultConfig, objects: [] });

      component['onFitAll']();

      expect(stage.position).toHaveBeenCalledWith({ x: 0, y: 0 });
      expect(stage.scale).toHaveBeenCalledWith({ x: 1, y: 1 });
      expect(component['zoomLevel']()).toBe(1);
    });

    it('should return early when objects exist but no layers have content', () => {
      const stage = createStageStub();
      mockCanvasRenderer.stage = stage as never;

      // Config has objects, so it won't take the empty early-return path
      const configWithObjects = {
        ...defaultConfig,
        objects: [
          {
            id: 'obj-1',
            layerId: 'some-layer',
            type: 'shape' as const,
            shapeType: 'rect' as const,
            x: 10,
            y: 10,
            width: 100,
            height: 100,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            locked: false,
            stroke: '#000',
            strokeWidth: 1,
          },
        ],
      };
      mockCanvasService.activeConfig.set(configWithObjects);

      // konvaLayers is empty → minX stays Infinity → !Number.isFinite(minX) → return
      (mockCanvasRenderer.konvaLayers as Map<string, unknown>).clear();

      component['onFitAll']();

      // Should not have called position/scale because it returned early
      expect(stage.position).not.toHaveBeenCalled();
      expect(stage.scale).not.toHaveBeenCalled();
    });

    it('should reset zoom to 100% and update zoom level', () => {
      mockCanvasRenderer.stage = createStageStub() as never;
      component['onZoomReset']();
      expect(component['zoomLevel']()).toBe(1);
    });

    it('should not update zoom level when reset returns null (no stage)', () => {
      mockCanvasRenderer.stage = null;
      const initialZoom = component['zoomLevel']();
      component['onZoomReset']();
      expect(component['zoomLevel']()).toBe(initialZoom);
    });
  });

  describe('exportAsSvg', () => {
    let clickSpy: ReturnType<typeof vi.fn>;
    let createObjectURLSpy: ReturnType<typeof vi.spyOn>;
    let revokeObjectURLSpy: ReturnType<typeof vi.spyOn>;
    let createElementSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      clickSpy = vi.fn();
      const originalCreateElement = document.createElement.bind(document);
      createElementSpy = vi
        .spyOn(document, 'createElement')
        .mockImplementation(
          (tagName: string, options?: ElementCreationOptions) => {
            if (tagName === 'a') {
              return {
                href: '',
                download: '',
                click: clickSpy,
              } as unknown as HTMLAnchorElement;
            }
            return originalCreateElement(tagName, options);
          }
        );
      createObjectURLSpy = vi
        .spyOn(URL, 'createObjectURL')
        .mockReturnValue('blob:test');
      revokeObjectURLSpy = vi
        .spyOn(URL, 'revokeObjectURL')
        .mockImplementation(() => {});
    });

    afterEach(() => {
      createElementSpy.mockRestore();
      createObjectURLSpy.mockRestore();
      revokeObjectURLSpy.mockRestore();
    });

    it('should use default viewBox when no visible objects exist', async () => {
      const layerId = defaultConfig.layers[0].id;
      // Objects exist but none are visible → bounds stay at Infinity
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [
          {
            id: 'hidden-obj',
            layerId,
            type: 'shape' as const,
            shapeType: 'rect' as const,
            x: 10,
            y: 20,
            width: 100,
            height: 50,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: false,
            locked: false,
            stroke: '#000',
            strokeWidth: 1,
          },
        ],
      });

      await component['exportAsSvg']();

      expect(createObjectURLSpy).toHaveBeenCalled();
      const blob = createObjectURLSpy.mock.calls[0][0] as Blob;
      expect(blob.type).toBe('image/svg+xml');
      expect(clickSpy).toHaveBeenCalled();
      expect(revokeObjectURLSpy).toHaveBeenCalled();
    });

    it('should compute correct viewBox from visible objects', async () => {
      const layerId = defaultConfig.layers[0].id;
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [
          {
            id: 'rect-1',
            layerId,
            type: 'shape' as const,
            shapeType: 'rect' as const,
            x: 50,
            y: 100,
            width: 200,
            height: 150,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            locked: false,
            stroke: '#000',
            strokeWidth: 1,
          },
        ],
      });

      await component['exportAsSvg']();

      expect(createObjectURLSpy).toHaveBeenCalled();
      // vX = 50 - 20 = 30, vY = 100 - 20 = 80
      // vW = (250 - 50) + 40 = 240, vH = (250 - 100) + 40 = 190
      const blob = createObjectURLSpy.mock.calls[0][0] as Blob;
      expect(blob.type).toBe('image/svg+xml');
      expect(clickSpy).toHaveBeenCalled();
    });

    it('should convert text objects with correct text-anchor mapping', async () => {
      const layerId = defaultConfig.layers[0].id;
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [
          {
            id: 'txt-center',
            layerId,
            type: 'text' as const,
            x: 10,
            y: 20,
            width: 200,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            locked: false,
            text: 'Centered',
            fontSize: 16,
            fontFamily: 'Arial',
            fontStyle: 'normal' as const,
            fill: '#000',
            align: 'center' as const,
          },
          {
            id: 'txt-left',
            layerId,
            type: 'text' as const,
            x: 10,
            y: 60,
            width: 200,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            locked: false,
            text: 'Left',
            fontSize: 16,
            fontFamily: 'Arial',
            fontStyle: 'bold italic' as const,
            fill: '#333',
            align: 'left' as const,
          },
        ],
      });

      await component['exportAsSvg']();

      expect(createObjectURLSpy).toHaveBeenCalled();
      const blob = createObjectURLSpy.mock.calls[0][0] as Blob;
      const svgText = await blob.text();
      // 'center' maps to 'middle'
      expect(svgText).toContain('text-anchor="middle"');
      // 'left' falls back to 'start' via ?? operator
      expect(svgText).toContain('text-anchor="start"');
    });
  });

  describe('resolveImageSrc', () => {
    it('should return non-media URLs unchanged', async () => {
      await expect(
        mockCanvasRenderer.resolveImageSrc('https://example.com/test.png')
      ).resolves.toBe('https://example.com/test.png');
    });

    it('should return an empty string when project context is missing', async () => {
      mockProjectState.project.set(null);

      await expect(
        mockCanvasRenderer.resolveImageSrc('media:test-image')
      ).resolves.toBe('');
      expect(mockLogger.warn).toHaveBeenCalled();
    });

    it('should return an empty string when stored media cannot be found', async () => {
      mockLocalStorageService.getMediaUrl.mockResolvedValueOnce(null);

      await expect(
        mockCanvasRenderer.resolveImageSrc('media:test-image')
      ).resolves.toBe('');
      expect(mockLocalStorageService.getMediaUrl).toHaveBeenCalledWith(
        'testuser/test-project',
        'test-image'
      );
      expect(mockLogger.warn).toHaveBeenCalled();
    });

    it('should return the resolved blob URL for stored media', async () => {
      mockLocalStorageService.getMediaUrl.mockResolvedValueOnce(
        'blob:resolved-image'
      );

      await expect(
        mockCanvasRenderer.resolveImageSrc('media:test-image')
      ).resolves.toBe('blob:resolved-image');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // ensureActiveLayer
  // ─────────────────────────────────────────────────────────────────────────

  describe('ensureActiveLayer', () => {
    it('should return the current activeLayerId when it exists in the config', () => {
      fixture.detectChanges();
      const layerId = defaultConfig.layers[0].id;
      component['activeLayerId'].set(layerId);
      expect(component['ensureActiveLayer']()).toBe(layerId);
    });

    it('should fall back to the first layer when activeLayerId is stale', () => {
      fixture.detectChanges();
      component['activeLayerId'].set('nonexistent-layer');
      const result = component['ensureActiveLayer']();
      expect(result).toBe(defaultConfig.layers[0].id);
      expect(component['activeLayerId']()).toBe(defaultConfig.layers[0].id);
    });

    it('should fall back to the first layer when activeLayerId is empty', () => {
      fixture.detectChanges();
      component['activeLayerId'].set('');
      const result = component['ensureActiveLayer']();
      expect(result).toBe(defaultConfig.layers[0].id);
    });

    it('should return empty string when config has no layers', () => {
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        layers: [],
      });
      fixture.detectChanges();
      component['activeLayerId'].set('');
      expect(component['ensureActiveLayer']()).toBe('');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Pin-Aware Clipboard Operations
  // ─────────────────────────────────────────────────────────────────────────

  describe('pin-aware clipboard operations', () => {
    const pinObj: CanvasPin = {
      id: 'pin-linked',
      layerId: defaultConfig.layers[0].id,
      type: 'pin',
      x: 30,
      y: 40,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visible: true,
      locked: false,
      label: 'Test Pin',
      icon: 'place',
      color: '#E53935',
      linkedElementId: 'linked-elem',
      relationshipId: 'rel-1',
    };

    beforeEach(() => {
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [pinObj],
      });
    });

    it('should strip relationshipId when copying a linked pin', () => {
      component['selectedObjectId'].set('pin-linked');
      component['onCopy']();
      const clipContent = component['clipboard']()?.[0];
      expect(clipContent).toBeTruthy();
      expect(clipContent!.type).toBe('pin');
      expect((clipContent as CanvasPin).relationshipId).toBeUndefined();
    });

    it('should cut a linked pin without touching the relationship itself', () => {
      // Relationship cleanup is centralized in CanvasService.removeObjects
      // (mocked here); the component/clipboard paths only remove the object.
      component['selectedObjectId'].set('pin-linked');
      component['onCut']();
      expect(mockCanvasService.removeObjects).toHaveBeenCalledWith([
        'pin-linked',
      ]);
      const clipContent = component['clipboard']()?.[0];
      expect((clipContent as CanvasPin).relationshipId).toBeUndefined();
    });

    it('should create a fresh relationship when pasting a linked pin', () => {
      // Copy the pin first
      component['selectedObjectId'].set('pin-linked');
      component['onCopy']();
      vi.clearAllMocks();

      // Paste it
      component['onPaste']();
      expect(mockRelationshipService.addRelationship).toHaveBeenCalled();
      const pastedObj = mockCanvasService.addObjects.mock.calls[0][0][0];
      expect(pastedObj.type).toBe('pin');
      expect(pastedObj.relationshipId).toBe('relationship-1');
    });

    it('should delete a linked pin via context menu', () => {
      component['selectedObjectId'].set('pin-linked');
      component['onContextDelete']();
      expect(mockCanvasService.removeObjects).toHaveBeenCalledWith([
        'pin-linked',
      ]);
    });

    it('should delete a linked pin via sidebar through removeObject', () => {
      const event = new MouseEvent('click');
      component['onDeleteObject']('pin-linked', event);
      expect(mockCanvasService.removeObject).toHaveBeenCalledWith('pin-linked');
    });
  });

  describe('onEditObjectEffects', () => {
    it('does nothing when no object is selected', () => {
      component['selectedObjectId'].set(null);
      component['onEditObjectEffects']();
      expect(mockDialog.open).not.toHaveBeenCalled();
    });

    it('opens the effects dialog and saves what it returns', () => {
      const rect: CanvasShape = {
        id: 'rect-1',
        layerId: 'layer-1',
        type: 'shape',
        shapeType: 'rect',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        width: 10,
        height: 10,
        stroke: '#000000',
        strokeWidth: 1,
      };
      mockCanvasService.activeConfig.set({ ...defaultConfig, objects: [rect] });
      component['selectedObjectId'].set('rect-1');
      mockDialog.open.mockReturnValue({
        afterClosed: () => of({ blendMode: 'multiply' }),
      });

      component['onEditObjectEffects']();

      expect(mockDialog.open.mock.calls[0][1].data).toEqual({ object: rect });
      expect(mockCanvasService.updateObject).toHaveBeenCalledWith('rect-1', {
        blendMode: 'multiply',
      });
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // onEditObjectColors
  // ─────────────────────────────────────────────────────────────────────────

  describe('onEditObjectColors', () => {
    const layerId = defaultConfig.layers[0].id;

    function makeShape(overrides: Record<string, unknown>): CanvasShape {
      return {
        id: 'shape-1',
        layerId,
        type: 'shape',
        shapeType: 'rect',
        x: 0,
        y: 0,
        width: 100,
        height: 50,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        fill: '#FF0000',
        stroke: '#000000',
        strokeWidth: 2,
        ...overrides,
      };
    }

    it('should do nothing when no object is selected', () => {
      component['selectedObjectId'].set(null);
      component['onEditObjectColors']();
      expect(mockDialog.open).not.toHaveBeenCalled();
    });

    it('should do nothing when config is null', () => {
      component['selectedObjectId'].set('obj-1');
      mockCanvasService.activeConfig.set(null);
      component['onEditObjectColors']();
      expect(mockDialog.open).not.toHaveBeenCalled();
    });

    it('should do nothing when object not found', () => {
      component['selectedObjectId'].set('nonexistent');
      mockCanvasService.activeConfig.set({ ...defaultConfig, objects: [] });
      component['onEditObjectColors']();
      expect(mockDialog.open).not.toHaveBeenCalled();
    });

    it('should open color dialog for text object with fill only', () => {
      const textObj: CanvasText = {
        id: 'text-1',
        layerId,
        type: 'text',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        text: 'Hello',
        fontSize: 16,
        fontFamily: 'Arial',
        fontStyle: 'normal',
        fill: '#333333',
        width: 0,
        align: 'left',
      };
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [textObj],
      });
      component['selectedObjectId'].set('text-1');
      mockDialog.open.mockReturnValue({
        afterClosed: () => of(undefined),
      });

      component['onEditObjectColors']();

      expect(mockDialog.open).toHaveBeenCalled();
      const dialogData = mockDialog.open.mock.calls[0][1].data;
      expect(dialogData.showFill).toBe(true);
      expect(dialogData.showStroke).toBe(false);
      expect(dialogData.fill).toBe('#333333');
    });

    it('should open color dialog for shape object with fill and stroke', () => {
      const shapeObj = makeShape({});
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [shapeObj],
      });
      component['selectedObjectId'].set('shape-1');
      mockDialog.open.mockReturnValue({
        afterClosed: () => of(undefined),
      });

      component['onEditObjectColors']();

      const dialogData = mockDialog.open.mock.calls[0][1].data;
      expect(dialogData.showFill).toBe(true);
      expect(dialogData.showStroke).toBe(true);
      expect(dialogData.fill).toBe('#FF0000');
      expect(dialogData.stroke).toBe('#000000');
    });

    it('should open color dialog for path object with stroke only (open path)', () => {
      const pathObj: CanvasPath = {
        id: 'path-1',
        layerId,
        type: 'path',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        points: [0, 0, 100, 100],
        stroke: '#0000FF',
        strokeWidth: 2,
        closed: false,
        tension: 0,
      };
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [pathObj],
      });
      component['selectedObjectId'].set('path-1');
      mockDialog.open.mockReturnValue({
        afterClosed: () => of(undefined),
      });

      component['onEditObjectColors']();

      const dialogData = mockDialog.open.mock.calls[0][1].data;
      expect(dialogData.showStroke).toBe(true);
      expect(dialogData.showFill).toBe(false);
    });

    it('should open color dialog for closed path with fill and stroke', () => {
      const closedPath: CanvasPath = {
        id: 'path-2',
        layerId,
        type: 'path',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        points: [0, 0, 100, 100, 50, 50],
        stroke: '#0000FF',
        strokeWidth: 2,
        closed: true,
        fill: '#00FF00',
        tension: 0,
      };
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [closedPath],
      });
      component['selectedObjectId'].set('path-2');
      mockDialog.open.mockReturnValue({
        afterClosed: () => of(undefined),
      });

      component['onEditObjectColors']();

      const dialogData = mockDialog.open.mock.calls[0][1].data;
      expect(dialogData.showStroke).toBe(true);
      expect(dialogData.showFill).toBe(true);
      expect(dialogData.fill).toBe('#00FF00');
    });

    it('should open color dialog for pin with fill (color)', () => {
      const pin: CanvasPin = {
        id: 'pin-1',
        layerId,
        type: 'pin',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        label: 'Pin',
        icon: 'place',
        color: '#E53935',
      };
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [pin],
      });
      component['selectedObjectId'].set('pin-1');
      mockDialog.open.mockReturnValue({
        afterClosed: () => of(undefined),
      });

      component['onEditObjectColors']();

      const dialogData = mockDialog.open.mock.calls[0][1].data;
      expect(dialogData.showFill).toBe(true);
      expect(dialogData.showStroke).toBe(false);
      expect(dialogData.fill).toBe('#E53935');
    });

    it('should return early for image objects (no editable colors)', () => {
      const imageObj: CanvasImage = {
        id: 'img-1',
        layerId,
        type: 'image',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        src: 'test.png',
        width: 100,
        height: 100,
        name: 'test',
      };
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [imageObj],
      });
      component['selectedObjectId'].set('img-1');

      component['onEditObjectColors']();

      expect(mockDialog.open).not.toHaveBeenCalled();
    });

    it('should update shape object colors when dialog returns result', () => {
      const shapeObj = makeShape({});
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [shapeObj],
      });
      component['selectedObjectId'].set('shape-1');
      mockDialog.open.mockReturnValue({
        afterClosed: () => of({ fill: '#AABB00', stroke: '#112233' }),
      });

      component['onEditObjectColors']();

      expect(mockCanvasService.updateObject).toHaveBeenCalledWith(
        'shape-1',
        expect.objectContaining({ fill: '#AABB00', stroke: '#112233' }),
        undefined
      );
    });

    it('should update pin color via "color" key when dialog returns result', () => {
      const pin: CanvasPin = {
        id: 'pin-2',
        layerId,
        type: 'pin',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        label: 'P',
        icon: 'place',
        color: '#E53935',
      };
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [pin],
      });
      component['selectedObjectId'].set('pin-2');
      mockDialog.open.mockReturnValue({
        afterClosed: () => of({ fill: '#00FF00' }),
      });

      component['onEditObjectColors']();

      expect(mockCanvasService.updateObject).toHaveBeenCalledWith(
        'pin-2',
        expect.objectContaining({ color: '#00FF00' }),
        undefined
      );
    });

    it('should not update when dialog is cancelled', () => {
      const shapeObj = makeShape({});
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [shapeObj],
      });
      component['selectedObjectId'].set('shape-1');
      mockDialog.open.mockReturnValue({
        afterClosed: () => of(undefined),
      });

      component['onEditObjectColors']();

      expect(mockCanvasService.updateObject).not.toHaveBeenCalled();
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // exportAsPng / exportAsHighResPng
  // ─────────────────────────────────────────────────────────────────────────

  describe('exportAsPng', () => {
    let clickSpy: ReturnType<typeof vi.fn>;
    let createElementSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      // Exports paint the page colour on a real Konva layer.
      installCanvas2dStub();
      clickSpy = vi.fn();
      const originalCreateElement = document.createElement.bind(document);
      createElementSpy = vi
        .spyOn(document, 'createElement')
        .mockImplementation(
          (tagName: string, options?: ElementCreationOptions) => {
            if (tagName === 'a') {
              return {
                href: '',
                download: '',
                click: clickSpy,
              } as unknown as HTMLAnchorElement;
            }
            return originalCreateElement(tagName, options);
          }
        );
    });

    afterEach(() => {
      createElementSpy.mockRestore();
    });

    it('should do nothing when stage is null', () => {
      mockCanvasRenderer.stage = null;
      component['exportAsPng']();
      expect(clickSpy).not.toHaveBeenCalled();
    });

    it('should export PNG with pixelRatio 2', () => {
      mockCanvasRenderer.stage = createStageStub({
        toDataURL: vi.fn(() => 'data:image/png;base64,abc'),
        scaleY: vi.fn(() => 1),
        size: vi.fn(),
        add: vi.fn(),
      });

      component['exportAsPng']();

      expect(component['stage']!.toDataURL).toHaveBeenCalledWith(
        expect.objectContaining({ pixelRatio: 2 })
      );
      expect(clickSpy).toHaveBeenCalled();
    });

    it('should export high-res PNG with pixelRatio 3', () => {
      mockCanvasRenderer.stage = createStageStub({
        toDataURL: vi.fn(() => 'data:image/png;base64,xyz'),
        scaleY: vi.fn(() => 1),
        size: vi.fn(),
        add: vi.fn(),
      });

      component['exportAsHighResPng']();

      expect(component['stage']!.toDataURL).toHaveBeenCalledWith(
        expect.objectContaining({ pixelRatio: 3 })
      );
      expect(clickSpy).toHaveBeenCalled();
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // onAddImage early returns
  // ─────────────────────────────────────────────────────────────────────────

  describe('onAddImage', () => {
    it('should return early when project is null', async () => {
      mockProjectState.project.set(null);
      await component['onAddImage']();
      expect(mockDialogGateway.openInsertImageDialog).not.toHaveBeenCalled();
    });

    it('should return early when dialog returns undefined', async () => {
      mockDialogGateway.openInsertImageDialog.mockResolvedValue(undefined);
      await component['onAddImage']();
      expect(mockLocalStorageService.saveMedia).not.toHaveBeenCalled();
    });

    it('should return early when dialog returns no mediaId', async () => {
      mockDialogGateway.openInsertImageDialog.mockResolvedValue({
        mediaId: '',
        imageBlob: new Blob(),
      });
      await component['onAddImage']();
      expect(mockLocalStorageService.saveMedia).not.toHaveBeenCalled();
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // onDeleteLayer – post-delete layer selection
  // ─────────────────────────────────────────────────────────────────────────

  describe('onDeleteLayer post-delete selection', () => {
    it('should select first remaining layer after deletion', async () => {
      const config: CanvasConfig = {
        ...defaultConfig,
        layers: [
          {
            id: 'layer-a',
            name: 'A',
            order: 0,
            visible: true,
            locked: false,
            opacity: 1,
          },
          {
            id: 'layer-b',
            name: 'B',
            order: 1,
            visible: true,
            locked: false,
            opacity: 1,
          },
        ],
      };
      mockCanvasService.activeConfig.set(config);
      mockDialog.open.mockReturnValue({
        afterClosed: () => of(true),
      } as MatDialogRef<unknown>);

      // Delete layer-b; layer-a remains first and is not the deleted one
      await component['onDeleteLayer']('layer-b');

      expect(component['activeLayerId']()).toBe('layer-a');
    });

    it('should select second layer when first layer is the deleted one', async () => {
      const config: CanvasConfig = {
        ...defaultConfig,
        layers: [
          {
            id: 'layer-a',
            name: 'A',
            order: 0,
            visible: true,
            locked: false,
            opacity: 1,
          },
          {
            id: 'layer-b',
            name: 'B',
            order: 1,
            visible: true,
            locked: false,
            opacity: 1,
          },
        ],
      };
      mockCanvasService.activeConfig.set(config);
      mockDialog.open.mockReturnValue({
        afterClosed: () => of(true),
      } as MatDialogRef<unknown>);

      // Delete layer-a; it's still first in sortedLayers (not yet removed from signal),
      // so fallback to second remaining layer
      await component['onDeleteLayer']('layer-a');

      expect(component['activeLayerId']()).toBe('layer-b');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // handleStageClick – tool dispatch branches
  // ─────────────────────────────────────────────────────────────────────────

  describe('handleStageClick', () => {
    const fakeEvent = {} as Konva.KonvaEventObject<MouseEvent>;

    it('should deselect when tool is select', () => {
      component['activeTool'].set('select');
      component['selectedObjectId'].set('some-id');
      mockCanvasRenderer.transformer = {
        nodes: vi.fn(),
      } as any;
      mockCanvasRenderer.selectionLayer = { batchDraw: vi.fn() } as any;

      component['handleStageClick'](fakeEvent);

      expect(component['selectedObjectId']()).toBeNull();
      expect(mockCanvasRenderer.transformer.nodes).toHaveBeenCalledWith([]);
    });

    it('should deselect when tool is pan', () => {
      component['activeTool'].set('pan');
      component['selectedObjectId'].set('some-id');
      mockCanvasRenderer.transformer = { nodes: vi.fn() } as any;
      mockCanvasRenderer.selectionLayer = { batchDraw: vi.fn() } as any;

      component['handleStageClick'](fakeEvent);

      expect(component['selectedObjectId']()).toBeNull();
    });

    it('should deselect when tool is rectSelect', () => {
      component['activeTool'].set('rectSelect');
      component['selectedObjectId'].set('some-id');
      mockCanvasRenderer.transformer = { nodes: vi.fn() } as any;
      mockCanvasRenderer.selectionLayer = { batchDraw: vi.fn() } as any;

      component['handleStageClick'](fakeEvent);

      expect(component['selectedObjectId']()).toBeNull();
    });

    it.each<[string, CanvasTool]>([
      ['placePin', 'pin'],
      ['placeText', 'text'],
      ['placeDefaultShape', 'shape'],
    ])('should call %s when tool is %s', (method, tool) => {
      component['activeTool'].set(tool);
      const spy = vi
        .spyOn(component as any, method)
        .mockImplementation(() => {});
      component['handleStageClick'](fakeEvent);
      expect(spy).toHaveBeenCalled();
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // updatePinLinkIndicator
  // ─────────────────────────────────────────────────────────────────────────

  describe('updatePinLinkIndicator', () => {
    it('should not add duplicate badge when hasLink=true and badge already exists', () => {
      const group = {
        findOne: vi.fn((name: string) =>
          name === '.linkBadge' ? { existing: true } : null
        ),
        add: vi.fn(),
      } as unknown as Konva.Group;

      CanvasRendererService.updatePinLinkIndicator(group, true);

      expect(
        (group as unknown as { add: ReturnType<typeof vi.fn> }).add
      ).not.toHaveBeenCalled();
    });

    it('should destroy badge and icon when hasLink=false', () => {
      const badge = { destroy: vi.fn() };
      const icon = { destroy: vi.fn() };
      const group = {
        findOne: vi.fn((name: string) => {
          if (name === '.linkBadge') return badge;
          if (name === '.linkIcon') return icon;
          return null;
        }),
      } as unknown as Konva.Group;

      CanvasRendererService.updatePinLinkIndicator(group, false);

      expect(badge.destroy).toHaveBeenCalled();
      expect(icon.destroy).toHaveBeenCalled();
    });

    it('should handle hasLink=false when no existing badge/icon', () => {
      const group = {
        findOne: vi.fn(() => null),
      } as unknown as Konva.Group;

      // Should not throw
      CanvasRendererService.updatePinLinkIndicator(group, false);
      expect(
        (group as unknown as { findOne: ReturnType<typeof vi.fn> }).findOne
      ).toHaveBeenCalledTimes(2);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Drawing tools
  // ─────────────────────────────────────────────────────────────────────────

  describe('tool activation', () => {
    let stage: ReturnType<typeof createStageStub>;

    beforeEach(() => {
      fixture.detectChanges();
      stage = createStageStub();
      mockCanvasRenderer.stage = stage;
    });

    it('takes pointer events away from objects for creation tools', () => {
      component['onToolChange']('draw');

      expect(mockCanvasRenderer.setContentInteractive).toHaveBeenCalledWith(
        false
      );
      expect(stage.draggable).toHaveBeenCalledWith(false);
    });

    it.each(['eraser', 'line', 'shape', 'rectSelect', 'pin', 'text'] as const)(
      'captures stage input for the %s tool',
      tool => {
        component['onToolChange'](tool);
        expect(mockCanvasRenderer.setContentInteractive).toHaveBeenCalledWith(
          false
        );
      }
    );

    it('gives pointer events back for the select tool', () => {
      component['onToolChange']('draw');
      component['onToolChange']('select');

      expect(mockCanvasRenderer.setContentInteractive).toHaveBeenLastCalledWith(
        true
      );
      expect(stage.draggable).toHaveBeenLastCalledWith(true);
    });

    it('keeps objects selectable while panning', () => {
      component['onToolChange']('pan');
      expect(mockCanvasRenderer.setContentInteractive).toHaveBeenLastCalledWith(
        true
      );
    });

    it('leaves the objects in their places while panning', () => {
      component['onToolChange']('pan');
      expect(mockCanvasRenderer.setContentMovable).toHaveBeenLastCalledWith(
        false
      );
      component['onToolChange']('select');
      expect(mockCanvasRenderer.setContentMovable).toHaveBeenLastCalledWith(
        true
      );
    });

    it('drags the stage rather than objects while space-panning', () => {
      component['onToolChange']('select');
      component['setSpacePanning'](true);

      expect(stage.draggable).toHaveBeenLastCalledWith(true);
      expect(mockCanvasRenderer.setContentInteractive).toHaveBeenLastCalledWith(
        false
      );
    });

    it('abandons an in-progress stroke when the tool changes', () => {
      const drawing = component['canvasDrawing'];
      vi.spyOn(drawing, 'isDrawing').mockReturnValue(true);
      const cancel = vi.spyOn(drawing, 'cancel').mockImplementation(() => {});

      component['onToolChange']('select');
      expect(cancel).toHaveBeenCalled();
    });

    it('space pans without losing the active tool', () => {
      component['onToolChange']('draw');
      component['setSpacePanning'](true);

      expect(component['activeTool']()).toBe('draw');
      expect(stage.draggable).toHaveBeenLastCalledWith(true);
      expect(component.toolClass).toBe('tool-pan');

      component['setSpacePanning'](false);
      expect(component.toolClass).toBe('tool-draw');
    });

    it('ignores space while a stroke is being drawn', () => {
      vi.spyOn(component['canvasDrawing'], 'isPressed').mockReturnValue(true);
      component['setSpacePanning'](true);
      expect(component.toolClass).not.toBe('tool-pan');
    });
  });

  describe('keys on the canvas', () => {
    function press(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
      const event = new KeyboardEvent('keydown', {
        key,
        cancelable: true,
        ...init,
      });
      document.dispatchEvent(event);
      return event;
    }

    /** Click the canvas with the region pen. */
    function corner(x: number, y: number): void {
      mockCanvasRenderer.getCanvasPointerPosition.mockReturnValue({ x, y });
      component['handleStageClick'](
        {} as Parameters<(typeof component)['handleStageClick']>[0]
      );
    }

    const undoButton = () => {
      fixture.detectChanges();
      return fixture.debugElement.query(By.css('[data-testid="undo-button"]'))
        .nativeElement as HTMLButtonElement;
    };

    beforeEach(() => {
      fixture.detectChanges();
      mockCanvasRenderer.stage = createStageStub({ on: vi.fn() }) as never;
      vi.runAllTimers();
      mockCanvasService.addObject.mockClear();
      mockCanvasService.removeObjects.mockClear();
      mockCanvasService.undo.mockClear();
      mockCanvasService.redo.mockClear();
    });

    it('take back the corners of a region, and nothing that is stored', () => {
      expect(undoButton().disabled).toBe(true);
      component['selectedObjectId'].set('shape-1');
      component['onToolChange']('polygon');
      [0, 50, 90, 200, 300].forEach(place => corner(place, place * place));

      press('z', { ctrlKey: true });
      press('Backspace');
      expect(undoButton().disabled).toBe(false);
      undoButton().click();
      press('z', { ctrlKey: true, shiftKey: true });
      corner(0, 0);

      expect(mockCanvasService.addObject).toHaveBeenCalledWith(
        expect.objectContaining({ points: [0, 0, 50, 2500, 90, 8100] })
      );
      expect(mockCanvasService.undo).not.toHaveBeenCalled();
      expect(mockCanvasService.redo).not.toHaveBeenCalled();
      expect(mockCanvasService.removeObjects).not.toHaveBeenCalled();
    });

    it('go back to what is stored once the outline is closed or given up', () => {
      component['onToolChange']('polygon');
      corner(0, 0);
      press('z', { ctrlKey: true });
      press('z', { ctrlKey: true });
      expect(mockCanvasService.undo).toHaveBeenCalledTimes(1);

      corner(0, 0);
      press('Escape');
      press('y', { ctrlKey: true });
      expect(mockCanvasService.redo).toHaveBeenCalledTimes(1);
    });

    it('move the map with Space while a region is traced', () => {
      component['onToolChange']('polygon');
      corner(0, 0);
      corner(50, 0);

      press(' ');
      expect(component.toolClass).toBe('tool-pan');
      corner(200, 200);
      document.dispatchEvent(new KeyboardEvent('keyup', { key: ' ' }));
      expect(component.toolClass).toBe('tool-polygon');

      corner(50, 50);
      corner(0, 0);
      expect(mockCanvasService.addObject).toHaveBeenCalledWith(
        expect.objectContaining({ points: [0, 0, 50, 0, 50, 50] })
      );
    });

    it('select everything with Ctrl+A, unless something is being drawn', () => {
      const selectAll = vi
        .spyOn(component['canvasSelection'], 'selectAll')
        .mockImplementation(({ onMultiSelected }) =>
          onMultiSelected(['shape-1', 'shape-2'])
        );
      component['onToolChange']('pan');

      expect(press('a', { ctrlKey: true }).defaultPrevented).toBe(true);
      expect(component['selectedIds']()).toEqual(['shape-1', 'shape-2']);
      // Ready to drag them.
      expect(component['activeTool']()).toBe('select');
      expect(mockCanvasRenderer.setContentMovable).toHaveBeenLastCalledWith(
        true
      );

      component['onToolChange']('polygon');
      corner(0, 0);
      expect(press('a', { ctrlKey: true }).defaultPrevented).toBe(true);
      expect(selectAll).toHaveBeenCalledTimes(1);
    });

    it('leave no marked text that a stroke would drag along', () => {
      const drag = new Event('dragstart', { bubbles: true, cancelable: true });
      fixture.debugElement
        .query(By.css('[data-testid="canvas-stage"]'))
        .nativeElement.dispatchEvent(drag);
      expect(drag.defaultPrevented).toBe(true);
    });
  });

  describe('active layer', () => {
    it('adopts the first layer when the canvas loads after the tab', () => {
      fixture.detectChanges();
      component['activeLayerId'].set('layer-from-a-default-config');

      const config = mockCanvasService.activeConfig();
      mockCanvasService.activeConfig.set({
        ...config!,
        layers: [
          {
            id: 'real-layer',
            name: 'Loaded',
            visible: true,
            locked: false,
            opacity: 1,
            order: 0,
          },
        ],
      });
      fixture.detectChanges();

      expect(component['activeLayerId']()).toBe('real-layer');
    });

    it('leaves a still-valid active layer alone', () => {
      fixture.detectChanges();
      const layerId = mockCanvasService.activeConfig()!.layers[0].id;
      component['activeLayerId'].set(layerId);

      fixture.detectChanges();
      expect(component['activeLayerId']()).toBe(layerId);
    });
  });

  describe('toolbar overflow', () => {
    beforeEach(() => {
      fixture.detectChanges();
    });

    it('shows no chevron while everything fits', () => {
      expect(component['hasOverflow']()).toBe(false);
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="toolbar-overflow-button"]'
        )
      ).toBeNull();
    });

    it('reports which groups are overflowed', () => {
      component['overflowGroups'].set(new Set(['zoom', 'history']));

      expect(component['isOverflowed']('zoom')).toBe(true);
      expect(component['isOverflowed']('history')).toBe(true);
      expect(component['isOverflowed']('navigation')).toBe(false);
      expect(component['hasOverflow']()).toBe(true);
    });

    it('renders the chevron and hides the overflowed group', () => {
      component['overflowGroups'].set(new Set(['zoom']));
      fixture.detectChanges();

      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="toolbar-overflow-button"]'
        )
      ).not.toBeNull();
      expect(
        fixture.nativeElement
          .querySelector('[data-toolbar-group="zoom"]')
          .classList.contains('toolbar-group--hidden')
      ).toBe(true);
      expect(
        fixture.nativeElement
          .querySelector('[data-toolbar-group="navigation"]')
          .classList.contains('toolbar-group--hidden')
      ).toBe(false);
    });

    it('hides an overflowed group from assistive tech too', () => {
      component['overflowGroups'].set(new Set(['style']));
      fixture.detectChanges();

      expect(
        fixture.nativeElement
          .querySelector('[data-toolbar-group="style"]')
          .getAttribute('aria-hidden')
      ).toBe('true');
    });

    it('tags every group and divider for measurement', () => {
      const groups = fixture.nativeElement.querySelectorAll(
        '[data-toolbar-group]'
      );
      const dividers = fixture.nativeElement.querySelectorAll(
        '[data-toolbar-divider]'
      );
      expect(groups).toHaveLength(6);
      expect(dividers).toHaveLength(5);
    });

    it('does not measure a toolbar with no width', () => {
      // jsdom reports zero widths; measuring anyway would hide everything.
      component['measureToolbar']();
      expect(component['hasOverflow']()).toBe(false);
    });
  });

  describe('drag then click', () => {
    beforeEach(() => {
      fixture.detectChanges();
      mockCanvasRenderer.stage = createStageStub();
    });

    it('does not also place a default shape after a shape drag', () => {
      component['onToolChange']('shape');
      vi.spyOn(component['canvasDrawing'], 'end').mockReturnValue(true);
      const placeDefault = vi.spyOn(
        component['canvasPlacement'],
        'placeDefaultShape'
      );

      // A drag commits its shape, then the browser fires a click on the stage.
      component['handleDrawEnd']();
      component['handleStageClick'](
        {} as unknown as Parameters<(typeof component)['handleStageClick']>[0]
      );

      expect(placeDefault).not.toHaveBeenCalled();
    });

    it('still places a default shape on a plain click', () => {
      component['onToolChange']('shape');
      vi.spyOn(component['canvasDrawing'], 'end').mockReturnValue(false);
      const placeDefault = vi
        .spyOn(component['canvasPlacement'], 'placeDefaultShape')
        .mockImplementation(() => {});

      component['handleDrawEnd']();
      component['handleStageClick'](
        {} as unknown as Parameters<(typeof component)['handleStageClick']>[0]
      );

      expect(placeDefault).toHaveBeenCalled();
    });

    it('only swallows the one click that follows the drag', () => {
      component['onToolChange']('shape');
      vi.spyOn(component['canvasDrawing'], 'end').mockReturnValue(true);
      const placeDefault = vi
        .spyOn(component['canvasPlacement'], 'placeDefaultShape')
        .mockImplementation(() => {});

      component['handleDrawEnd']();
      const click = {} as unknown as Parameters<
        (typeof component)['handleStageClick']
      >[0];
      component['handleStageClick'](click);
      component['handleStageClick'](click);

      expect(placeDefault).toHaveBeenCalledTimes(1);
    });
  });

  it('opens a text as it is now, not as its node was first drawn', () => {
    fixture.detectChanges();
    const drawn: CanvasText = {
      id: 'text-1',
      layerId: defaultConfig.layers[0].id,
      type: 'text',
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visible: true,
      locked: false,
      text: 'Riverrun',
      fontSize: 16,
      fontFamily: 'Arial',
      fontStyle: 'normal',
      fill: '#333333',
      width: 0,
      align: 'left',
    };
    mockCanvasService.activeConfig.set({
      ...defaultConfig,
      objects: [{ ...drawn, text: 'The Twins', fontSize: 40 }],
    });
    mockDialog.open.mockReturnValue({ afterClosed: () => of(undefined) });

    component['nodeHandlers'].onDblClickText(drawn);

    expect(mockDialog.open.mock.calls[0][1].data).toMatchObject({
      text: 'The Twins',
      fontSize: 40,
    });
  });

  describe('tool settings', () => {
    beforeEach(() => {
      fixture.detectChanges();
    });

    it('persists changes for the next session', () => {
      component['updateToolSettings']({ stroke: '#FF0000' });

      expect(component['toolSettings']().stroke).toBe('#FF0000');
      expect(mockCanvasService.saveToolSettings).toHaveBeenCalledWith(
        expect.objectContaining({ stroke: '#FF0000' })
      );
    });

    it('clamps the stroke width to the supported range', () => {
      component['onStrokeWidthChange'](500);
      expect(component['toolSettings']().strokeWidth).toBe(96);

      component['onStrokeWidthChange'](0);
      expect(component['toolSettings']().strokeWidth).toBe(1);
    });

    it('ignores an unparseable width', () => {
      const before = component['toolSettings']().strokeWidth;
      component['onStrokeWidthChange']('abc');
      expect(component['toolSettings']().strokeWidth).toBe(before);
    });

    it('steps up and down through the width presets', () => {
      component['onStrokeWidthChange'](4);
      component['onAdjustStrokeWidth'](1);
      expect(component['toolSettings']().strokeWidth).toBe(8);

      component['onAdjustStrokeWidth'](-1);
      expect(component['toolSettings']().strokeWidth).toBe(4);
    });

    it('stops at the ends of the preset range', () => {
      component['onStrokeWidthChange'](1);
      component['onAdjustStrokeWidth'](-1);
      expect(component['toolSettings']().strokeWidth).toBe(1);
    });

    it('toggles fill on and off', () => {
      const before = component['toolSettings']().fillEnabled;
      component['onToggleFill']();
      expect(component['toolSettings']().fillEnabled).toBe(!before);
    });

    it('toggles pressure', () => {
      const before = component['toolSettings']().pressure;
      component['onTogglePressure']();
      expect(component['toolSettings']().pressure).toBe(!before);
    });

    it('clamps smoothing and opacity', () => {
      component['onSmoothingChange']('2');
      expect(component['toolSettings']().tension).toBe(1);

      component['onOpacityChange']('0');
      expect(component['toolSettings']().opacity).toBe(0.05);
    });

    it('accepts an eraser size', () => {
      component['onEraserSizeChange']('40');
      expect(component['toolSettings']().eraserSize).toBe(40);
    });

    it('recolours the selection while picking a stroke colour', () => {
      const applyColor = vi
        .spyOn(component['canvasColor'], 'applyColor')
        .mockImplementation(() => {});
      component['selectedObjectId'].set('obj-1');

      component['onStrokeColorChange']('#00FF00');

      expect(applyColor).toHaveBeenCalledWith(
        'obj-1',
        { stroke: '#00FF00' },
        expect.anything()
      );
      expect(component['toolSettings']().stroke).toBe('#00FF00');
    });

    it('only updates the tool when nothing is selected', () => {
      const applyColor = vi
        .spyOn(component['canvasColor'], 'applyColor')
        .mockImplementation(() => {});
      component['selectedObjectId'].set(null);

      component['onFillColorChange']('#0000FF');

      expect(applyColor).not.toHaveBeenCalled();
      expect(component['toolSettings']().fill).toBe('#0000FF');
      expect(component['toolSettings']().fillEnabled).toBe(true);
    });
  });

  describe('undo steps of colours and opacity', () => {
    const drawn: CanvasShape = {
      id: 'obj-1',
      layerId: 'layer-1',
      type: 'shape',
      shapeType: 'rect',
      x: 0,
      y: 0,
      width: 20,
      height: 20,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visible: true,
      locked: false,
      stroke: '#000000',
      strokeWidth: 1,
    };

    /** The undo step of each edit that reached the canvas so far. */
    const steps = () => {
      const { updateObject, updateLayer } = mockCanvasService;
      return [...updateObject.mock.calls, ...updateLayer.mock.calls].map(
        ([, , options]) => (options as SaveOptions | undefined)?.coalesceKey
      );
    };

    /** Opens a chooser; what it returns presses into its colour field. */
    function openChooser(kind: 'stroke' | 'fill'): () => void {
      fixture.nativeElement
        .querySelector(`[data-testid="${kind}-color-button"]`)
        .click();
      fixture.detectChanges();
      const swatches = document.querySelector(
        `[data-testid="${kind}-color-panel"] [data-testid="color-swatches"]`
      )!;
      return () =>
        swatches.dispatchEvent(
          new PointerEvent('pointerdown', { bubbles: true })
        );
    }

    beforeEach(() => {
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [drawn],
      });
      component['selectedObjectId'].set(drawn.id);
      fixture.detectChanges();
      mockCanvasService.updateObject.mockClear();
      mockCanvasService.updateLayer.mockClear();
    });

    it.each(['stroke', 'fill'] as const)(
      'makes each drag through the %s chooser one step',
      kind => {
        const press = openChooser(kind);
        const change = (color: string) =>
          kind === 'stroke'
            ? component['onStrokeColorChange'](color)
            : component['onFillColorChange'](color);

        press();
        change('#110000');
        change('#220000');
        press();
        change('#330000');
        change('#440000');

        const [first, , third] = steps();
        expect(first).toBeTruthy();
        expect(third).not.toBe(first);
        expect(steps()).toEqual([first, first, third, third]);
      }
    );

    it('starts a new step after the chooser was closed', () => {
      openChooser('stroke');
      component['onStrokeColorChange']('#110000');
      fixture.debugElement
        .queryAll(By.directive(MatMenuTrigger))
        .forEach(trigger => trigger.injector.get(MatMenuTrigger).closeMenu());
      openChooser('stroke');
      component['onStrokeColorChange']('#220000');

      const [first, second] = steps();
      expect(second).not.toBe(first);
    });

    it('stores all that a drag at a handle changed as one step', () => {
      const { onGestureStart, onTransformEnd } = component['nodeHandlers'];
      const changes = { x: 5, y: 6, scaleX: 1, scaleY: 1, rotation: 0 };
      onGestureStart();
      onTransformEnd('title', { ...changes, width: 640 });

      expect(mockCanvasService.updateObject).toHaveBeenCalledExactlyOnceWith(
        'title',
        { ...changes, width: 640 },
        { coalesceKey: component['gestureKey'] }
      );
      expect(component['gestureKey']).toBeTruthy();
    });

    it('keeps a colour apart from the drag before it', () => {
      const { onGestureStart, onDragEnd } = component['nodeHandlers'];
      onGestureStart();
      onDragEnd(drawn.id, 5, 5);
      component['onStrokeColorChange']('#110000');

      const [drag, color] = steps();
      expect(drag).toBeTruthy();
      expect(color).not.toBe(drag);
    });

    it('makes each slide of a layer opacity one step', () => {
      const slider: HTMLInputElement = fixture.nativeElement.querySelector(
        '[data-testid="layer-opacity"]'
      );
      const slide = (...values: string[]) => {
        values.forEach(value => {
          slider.value = value;
          slider.dispatchEvent(new Event('input', { bubbles: true }));
        });
        slider.dispatchEvent(new Event('change', { bubbles: true }));
      };

      slide('0.9', '0.8');
      slide('0.7', '0.6');

      const [first, , third] = steps();
      expect(first).toBeTruthy();
      expect(third).not.toBe(first);
      expect(steps()).toEqual([first, first, third, third]);
    });
  });

  describe('undo and redo', () => {
    beforeEach(() => {
      fixture.detectChanges();
    });

    it('delegates undo to the canvas service', () => {
      component['onUndo']();
      expect(mockCanvasService.undo).toHaveBeenCalled();
    });

    it('delegates redo to the canvas service', () => {
      component['onRedo']();
      expect(mockCanvasService.redo).toHaveBeenCalled();
    });

    it('clears the selection when the undone step removed it', () => {
      mockCanvasService.undo.mockReturnValue(true);
      component['selectedObjectId'].set('gone');

      component['onUndo']();
      expect(component['selectedObjectId']()).toBeNull();
    });

    it('keeps a selection that survived the undo', () => {
      mockCanvasService.undo.mockReturnValue(true);
      const config = mockCanvasService.activeConfig();
      mockCanvasService.activeConfig.set({
        ...config!,
        objects: [
          {
            id: 'kept',
            layerId: config!.layers[0].id,
            type: 'path',
            x: 0,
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
          },
        ],
      });
      component['selectedObjectId'].set('kept');

      component['onUndo']();
      expect(component['selectedObjectId']()).toBe('kept');
    });
  });

  describe('brush cursor', () => {
    beforeEach(() => {
      fixture.detectChanges();
    });

    it('sizes the ring to the stroke width and zoom', () => {
      component['onToolChange']('draw');
      component['updateToolSettings']({ strokeWidth: 10 });
      component['zoomLevel'].set(2);

      component['moveBrushCursor']({ x: 30, y: 40 });

      const ring = fixture.nativeElement.querySelector(
        '[data-testid="brush-cursor"]'
      ) as HTMLElement;
      expect(ring.style.width).toBe('20px');
      expect(ring.style.opacity).toBe('1');
      expect(ring.style.transform).toContain('translate(30px, 40px)');
    });

    it('uses the eraser diameter for the eraser', () => {
      component['onToolChange']('eraser');
      component['updateToolSettings']({ eraserSize: 12 });
      component['zoomLevel'].set(1);

      component['moveBrushCursor']({ x: 0, y: 0 });

      const ring = fixture.nativeElement.querySelector(
        '[data-testid="brush-cursor"]'
      ) as HTMLElement;
      expect(ring.style.width).toBe('24px');
    });

    it('hides the ring for tools that do not paint', () => {
      component['onToolChange']('select');
      component['moveBrushCursor']({ x: 10, y: 10 });

      const ring = fixture.nativeElement.querySelector(
        '[data-testid="brush-cursor"]'
      ) as HTMLElement;
      expect(ring.style.opacity).toBe('0');
    });

    it('hides the ring when the pointer leaves', () => {
      component['onToolChange']('draw');
      component['moveBrushCursor']({ x: 10, y: 10 });
      component['moveBrushCursor'](null);

      const ring = fixture.nativeElement.querySelector(
        '[data-testid="brush-cursor"]'
      ) as HTMLElement;
      expect(ring.style.opacity).toBe('0');
    });
  });

  describe('Presence selection integration', () => {
    it('selectKonvaNode reports canvas selection to presence service when elementId and nodeId are set', () => {
      fixture.detectChanges();
      component['canvasId'].set('element-abc');

      const mockNode = {
        id: () => 'node-42',
      } as unknown as import('konva/lib/Node').Node;
      vi.spyOn(component['canvasSelection'], 'selectNode').mockImplementation(
        () => {}
      );

      component['selectKonvaNode'](mockNode);

      expect(mockPresenceService.setSelection).toHaveBeenCalledWith({
        kind: 'canvas',
        elementId: 'element-abc',
        selectedIds: ['node-42'],
      });
    });

    it('selectKonvaNode does not call setSelection when elementId is empty', () => {
      fixture.detectChanges();
      component['canvasId'].set('');

      const mockNode = {
        id: () => 'node-99',
      } as unknown as import('konva/lib/Node').Node;
      vi.spyOn(component['canvasSelection'], 'selectNode').mockImplementation(
        () => {}
      );

      component['selectKonvaNode'](mockNode);

      expect(mockPresenceService.setSelection).not.toHaveBeenCalled();
    });

    it('announces each change of selection once, however it came about', () => {
      fixture.detectChanges();
      component['canvasId'].set('element-abc');
      mockPresenceService.setSelection.mockClear();
      const node = {
        id: () => 'shape-1',
      } as unknown as import('konva/lib/Node').Node;
      vi.spyOn(component['canvasSelection'], 'selectNode').mockReturnValue();

      component['onSelectObject']('shape-1');
      component['selectKonvaNode'](node);
      expect(mockPresenceService.setSelection).toHaveBeenCalledTimes(1);

      component['menuCallbacks'].setSelectedIds(['copy-1', 'copy-2']);
      expect(mockPresenceService.setSelection).toHaveBeenLastCalledWith({
        kind: 'canvas',
        elementId: 'element-abc',
        selectedIds: ['copy-1', 'copy-2'],
      });

      component['deleteSelectedObjects']();
      expect(mockPresenceService.setSelection).toHaveBeenLastCalledWith(null);
      expect(mockPresenceService.setSelection).toHaveBeenCalledTimes(3);
    });

    it('selectNodesInRect reports single-select to presence and clears on deselect', () => {
      fixture.detectChanges();
      component['canvasId'].set('element-xyz');

      let capturedCallbacks: {
        onSingleSelected?: (id: string) => void;
        onCleared?: () => void;
      } = {};
      vi.spyOn(
        component['canvasSelection'],
        'selectNodesInRect'
      ).mockImplementation(
        (
          _rect: unknown,
          callbacks: {
            onSingleSelected?: (id: string) => void;
            onCleared?: () => void;
          }
        ) => {
          capturedCallbacks = callbacks;
        }
      );

      component['selectNodesInRect']({ x: 0, y: 0, width: 100, height: 100 });

      capturedCallbacks.onSingleSelected?.('shape-1');
      expect(mockPresenceService.setSelection).toHaveBeenCalledWith({
        kind: 'canvas',
        elementId: 'element-xyz',
        selectedIds: ['shape-1'],
      });

      mockPresenceService.setSelection.mockClear();
      capturedCallbacks.onCleared?.();
      expect(mockPresenceService.setSelection).toHaveBeenCalledWith(null);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Frames, regions, pen, sections and cover
  // ─────────────────────────────────────────────────────────────────────────

  describe('frames', () => {
    const frame: CanvasFrame = {
      id: 'F1',
      name: 'Cover',
      kind: 'crop',
      x: 0,
      y: 0,
      width: 100,
      height: 160,
      visible: true,
    };

    function withFrames(frames: CanvasFrame[]): void {
      mockCanvasService.activeConfig.set({ ...defaultConfig, frames });
      fixture.detectChanges();
    }

    it('exposes frames and whether a canvas size exists', () => {
      withFrames([frame]);
      expect(component['frames']()).toHaveLength(1);
      expect(component['hasCanvasSize']()).toBe(false);

      withFrames([{ ...frame, kind: 'canvas' }]);
      expect(component['hasCanvasSize']()).toBe(true);
    });

    it('paints the page over the whole stage until a canvas size exists', () => {
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        background: '#1e1e1e',
      });
      fixture.detectChanges();
      expect(component['stageBackground']()).toBe('#1e1e1e');

      withFrames([{ ...frame, kind: 'canvas' }]);
      // With a page frame the stage is the pasteboard and follows the theme.
      expect(component['stageBackground']()).toBeNull();
    });

    it('starts the pen with the canvas default ink', () => {
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        inkColor: '#f2f2f2',
      });
      fixture.detectChanges();
      expect(component['toolSettings']().stroke).toBe('#f2f2f2');
    });

    it('edits page settings through the setup dialog', async () => {
      mockDialogGateway.openCanvasSetupDialog.mockResolvedValueOnce({
        page: { background: '#000000', inkColor: '#ffffff' },
      });

      await component['onOpenPageSettings']();

      expect(mockDialogGateway.openCanvasSetupDialog).toHaveBeenCalledWith({
        mode: 'edit',
        page: {
          background: defaultConfig.background,
          inkColor: defaultConfig.inkColor,
        },
      });
      expect(mockCanvasService.updatePageSettings).toHaveBeenCalledWith({
        background: '#000000',
        inkColor: '#ffffff',
      });
    });

    it('adds a canvas size centred on the viewport, once', () => {
      component['onAddCanvasSize']();
      const added = mockCanvasService.addFrame.mock.calls[0][0];
      expect(added.kind).toBe('canvas');
      expect(added.width).toBe(1920);
      expect(added.height).toBe(1080);

      // A second canvas size is refused while one exists.
      withFrames([{ ...frame, kind: 'canvas' }]);
      mockCanvasService.addFrame.mockClear();
      component['onAddCanvasSize']();
      expect(mockCanvasService.addFrame).not.toHaveBeenCalled();
    });

    it('adds preset frames and ignores unknown presets', () => {
      component['onAddFramePreset']('cover');
      const added = mockCanvasService.addFrame.mock.calls[0][0];
      expect(added.kind).toBe('crop');
      expect(added.name).toBe('Cover');
      expect(added.width).toBe(1000);
      expect(added.height).toBe(1600);

      mockCanvasService.addFrame.mockClear();
      component['onAddFramePreset']('nope' as never);
      expect(mockCanvasService.addFrame).not.toHaveBeenCalled();
    });

    it('creates a custom frame from the dialog result', async () => {
      mockDialog.open.mockReturnValue({
        afterClosed: () => of({ name: 'Region', width: 300, height: 200 }),
      });
      await component['onAddCustomFrame']();
      const added = mockCanvasService.addFrame.mock.calls[0][0];
      expect(added).toMatchObject({
        name: 'Region',
        width: 300,
        height: 200,
        kind: 'crop',
      });
    });

    it('does not create a frame when the custom dialog is cancelled', async () => {
      mockDialog.open.mockReturnValue({ afterClosed: () => of(undefined) });
      await component['onAddCustomFrame']();
      expect(mockCanvasService.addFrame).not.toHaveBeenCalled();
    });

    it('edits a frame, falling back to its current position', async () => {
      withFrames([frame]);
      mockDialog.open.mockReturnValue({
        afterClosed: () => of({ name: 'Renamed', width: 50, height: 60 }),
      });
      await component['onEditFrame']('F1');
      expect(mockCanvasService.updateFrame).toHaveBeenCalledWith('F1', {
        name: 'Renamed',
        width: 50,
        height: 60,
        x: frame.x,
        y: frame.y,
      });
    });

    it('ignores edits for unknown frames', async () => {
      withFrames([frame]);
      await component['onEditFrame']('missing');
      expect(mockDialog.open).not.toHaveBeenCalled();
    });

    it('toggles frame visibility, kind and deletion', () => {
      withFrames([frame]);
      const event = new MouseEvent('click');

      component['onToggleFrameVisibility']('F1', event);
      expect(mockCanvasService.updateFrame).toHaveBeenCalledWith('F1', {
        visible: false,
      });

      component['onSetFrameKind']('F1', 'canvas');
      expect(mockCanvasService.setFrameKind).toHaveBeenCalledWith(
        'F1',
        'canvas'
      );

      component['onDeleteFrame']('F1');
      expect(mockCanvasService.removeFrame).toHaveBeenCalledWith('F1');
    });

    it('toggles the global frame-border preference', () => {
      const before = component['framesVisible']();
      component['onToggleFramesVisible']();
      expect(component['framesVisible']()).toBe(!before);
    });

    it('selects a frame for editing and deselects on a second click', () => {
      withFrames([frame]);
      component['onSelectFrame']('F1');
      expect(component['selectedFrameId']()).toBe('F1');

      component['onSelectFrame']('F1');
      expect(component['selectedFrameId']()).toBeNull();
    });

    it('exports a frame as PNG and SVG', () => {
      const png = vi.spyOn(component['canvasExport'], 'exportFrameAsPng');
      const svg = vi.spyOn(component['canvasExport'], 'exportFrameAsSvg');

      component['onExportFramePng'](frame);
      expect(png).toHaveBeenCalledWith(frame, 1);
      component['onExportFramePng'](frame, 2);
      expect(png).toHaveBeenCalledWith(frame, 2);
      void component['onExportFrameSvg'](frame);
      expect(svg).toHaveBeenCalledWith(frame);
    });

    it('sets a frame as the project cover', async () => {
      vi.spyOn(component['canvasExport'], 'exportRegionBlob').mockResolvedValue(
        new Blob(['x'])
      );
      await component['onSetFrameAsCover'](frame);

      expect(mockProjectService.uploadProjectCover).toHaveBeenCalled();
      // The filename stem becomes the coverMediaId.
      expect(mockProjectState.updateProject).toHaveBeenCalledWith(
        expect.anything(),
        'cover-123'
      );
    });

    it('says that the cover is not set when the project was closed during the upload', async () => {
      vi.spyOn(component['canvasExport'], 'exportRegionBlob').mockResolvedValue(
        new Blob(['x'])
      );
      mockProjectState.updateProject.mockReturnValueOnce(false);
      const snack = vi.spyOn(component['snackBar'], 'open');

      await component['onSetFrameAsCover'](frame);

      expect(snack).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('Please set the cover again.'),
        undefined,
        expect.anything()
      );
    });

    it('confirms before replacing an existing cover, and can be cancelled', async () => {
      mockProjectState.coverMediaId.set('existing');
      mockDialogGateway.openConfirmationDialog.mockResolvedValueOnce(false);
      const render = vi
        .spyOn(component['canvasExport'], 'exportRegionBlob')
        .mockResolvedValue(new Blob(['x']));

      await component['onSetFrameAsCover'](frame);
      expect(mockDialogGateway.openConfirmationDialog).toHaveBeenCalled();
      expect(render).not.toHaveBeenCalled();
      expect(mockProjectService.uploadProjectCover).not.toHaveBeenCalled();
      mockProjectState.coverMediaId.set(undefined);
    });

    it('links a frame as the live cover, confirming when a cover exists', async () => {
      mockProjectState.coverMediaId.set('existing');
      mockDialogGateway.openConfirmationDialog.mockResolvedValueOnce(true);

      await component['onLinkFrameAsCover'](frame);

      expect(mockDialogGateway.openConfirmationDialog).toHaveBeenCalled();
      expect(mockCoverSource.link).toHaveBeenCalledWith(
        component['elementId'](),
        frame.id
      );
      mockProjectState.coverMediaId.set(undefined);
    });

    it('does not link when the replace confirmation is declined', async () => {
      mockProjectState.coverMediaId.set('existing');
      mockDialogGateway.openConfirmationDialog.mockResolvedValueOnce(false);

      await component['onLinkFrameAsCover'](frame);

      expect(mockCoverSource.link).not.toHaveBeenCalled();
      mockProjectState.coverMediaId.set(undefined);
    });

    it('links without confirming when the project has no cover', async () => {
      await component['onLinkFrameAsCover'](frame);
      expect(mockDialogGateway.openConfirmationDialog).not.toHaveBeenCalled();
      expect(mockCoverSource.link).toHaveBeenCalled();
    });

    it.each([
      [true, null, 'the project cover now follows this frame'],
      [false, null, 'the cover will render once the frame has content'],
      [
        false,
        COVER_IMAGE_MISSING,
        "the last update failed (an image in the frame isn't on this device)",
      ],
      [
        false,
        'render-failed',
        "the last update failed (the browser couldn't render the frame",
      ],
    ])(
      'says what became of the linked cover (drawn: %s, error: %s)',
      async (drawn, error, message) => {
        mockCoverSource.link.mockResolvedValueOnce(drawn);
        mockCoverSource.lastError.set(error);
        const snack = vi.spyOn(component['snackBar'], 'open');

        await component['onLinkFrameAsCover'](frame);

        expect(snack).toHaveBeenCalledExactlyOnceWith(
          expect.stringContaining(message),
          undefined,
          expect.anything()
        );
        mockCoverSource.lastError.set(null);
      }
    );

    it('exposes the linked frame and unlinks it', () => {
      mockCoverSource.source.set({
        type: 'canvas',
        elementId: component['elementId'](),
        frameId: frame.id,
      });
      expect(component['coverFrameId']()).toBe(frame.id);

      mockCoverSource.source.set({
        type: 'canvas',
        elementId: 'some-other-canvas',
        frameId: frame.id,
      });
      expect(component['coverFrameId']()).toBeNull();

      component['onUnlinkCover']();
      expect(mockCoverSource.unlink).toHaveBeenCalled();
      mockCoverSource.source.set(undefined);
    });

    it('reports a failure to set the cover', async () => {
      vi.spyOn(component['canvasExport'], 'exportRegionBlob').mockRejectedValue(
        new Error('boom')
      );
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      await component['onSetFrameAsCover'](frame);
      expect(mockProjectState.updateProject).not.toHaveBeenCalled();
      consoleSpy.mockRestore();
    });
  });

  describe('regions, pins and the pen tool', () => {
    const linkedShape: CanvasShape = {
      id: 'shape-linked',
      layerId: defaultConfig.layers[0].id,
      type: 'shape',
      shapeType: 'rect',
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visible: true,
      locked: false,
      stroke: '#000',
      strokeWidth: 1,
      linkedElementId: 'test-canvas',
      relationshipId: 'rel-9',
    };

    function withObjects(objects: CanvasObject[]): void {
      mockCanvasService.activeConfig.set({ ...defaultConfig, objects });
      fixture.detectChanges();
    }

    it('links a shape to a picked element', async () => {
      withObjects([
        {
          ...linkedShape,
          linkedElementId: undefined,
          relationshipId: undefined,
        },
      ]);
      component['selectedObjectId'].set('shape-linked');
      mockDialogGateway.openElementPickerDialog.mockResolvedValue({
        elements: [{ id: 'target-el' }],
      });

      await component['onLinkShape']();

      expect(mockRelationshipService.addRelationship).toHaveBeenCalled();
      expect(mockCanvasService.updateObject).toHaveBeenCalledWith(
        'shape-linked',
        expect.objectContaining({ linkedElementId: 'target-el' })
      );
    });

    it('does nothing when the element picker is dismissed', async () => {
      withObjects([linkedShape]);
      component['selectedObjectId'].set('shape-linked');
      mockDialogGateway.openElementPickerDialog.mockResolvedValue(undefined);

      await component['onLinkShape']();
      expect(mockCanvasService.updateObject).not.toHaveBeenCalled();
    });

    it('unlinks a shape and drops its relationship', () => {
      withObjects([linkedShape]);
      component['selectedObjectId'].set('shape-linked');

      component['onUnlinkShape']();
      expect(mockRelationshipService.removeRelationship).toHaveBeenCalledWith(
        'rel-9'
      );
      expect(mockCanvasService.updateObject).toHaveBeenCalledWith(
        'shape-linked',
        { linkedElementId: undefined, relationshipId: undefined }
      );
    });

    it('exposes the selected shape and opens its linked element', () => {
      withObjects([linkedShape]);
      component['selectedObjectId'].set('shape-linked');
      expect(component['selectedShape']()?.id).toBe('shape-linked');

      const navigate = vi
        .spyOn(component['elementNavigation'], 'openElement')
        .mockImplementation(() => {});
      component['onOpenLinkedElement']();
      expect(navigate).toHaveBeenCalled();
    });

    it('warns when a link points at a deleted element', () => {
      withObjects([{ ...linkedShape, linkedElementId: 'ghost' }]);
      component['selectedObjectId'].set('shape-linked');
      const snack = vi.spyOn(component['snackBar'], 'open');

      component['onOpenLinkedElement']();
      expect(snack).toHaveBeenCalled();
    });

    it('lists pins separately from layer objects', () => {
      const pin: CanvasPin = {
        id: 'pin-a',
        layerId: 'other-layer',
        type: 'pin',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        label: 'Harbour',
        icon: 'place',
        color: '#f00',
      };
      withObjects([pin, linkedShape]);

      // Pins are listed regardless of their (vestigial) layerId…
      expect(component['allPins']().map(p => p.id)).toEqual(['pin-a']);
      // …and never appear among the active layer's objects.
      expect(
        component['activeLayerObjects']().some(o => o.type === 'pin')
      ).toBe(false);
    });

    it('the pen tool adds vertices on stage clicks', () => {
      const addVertex = vi
        .spyOn(component['canvasDrawing'], 'addPolygonVertex')
        .mockReturnValue(false);
      component['activeTool'].set('polygon');

      component['handleStageClick'](
        {} as unknown as Parameters<(typeof component)['handleStageClick']>[0]
      );
      expect(addVertex).toHaveBeenCalled();
    });

    it('the pen preview follows the cursor only while the pen is active', () => {
      const update = vi.spyOn(
        component['canvasDrawing'],
        'updatePolygonCursor'
      );
      component['activeTool'].set('select');
      component['moveBrushCursor']({ x: 1, y: 2 });
      expect(update).not.toHaveBeenCalled();

      component['activeTool'].set('polygon');
      component['moveBrushCursor']({ x: 1, y: 2 });
      expect(update).toHaveBeenCalled();
    });
  });

  describe('sidebar sections and background images', () => {
    it('collapses and restores sections, persisting the choice', () => {
      expect(component['isSectionCollapsed']('layers')).toBe(false);

      component['onToggleSection']('layers');
      expect(component['isSectionCollapsed']('layers')).toBe(true);
      expect(localStorage.getItem('canvasSidebarSections')).toContain('layers');

      component['onToggleSection']('layers');
      expect(component['isSectionCollapsed']('layers')).toBe(false);
    });

    it('toggles an image between backdrop and regular object', () => {
      const image: CanvasImage = {
        id: 'img-1',
        layerId: defaultConfig.layers[0].id,
        type: 'image',
        x: 0,
        y: 0,
        width: 10,
        height: 10,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        src: 'media:abc',
      };
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [image],
      });
      fixture.detectChanges();

      component['selectedObjectId'].set('img-1');
      component['onToggleObjectBackground']('img-1');
      expect(mockCanvasService.updateObject).toHaveBeenCalledWith('img-1', {
        isBackground: true,
      });
      // A backdrop cannot stay selected.
      expect(component['selectedObjectId']()).toBeNull();

      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [{ ...image, isBackground: true }],
      });
      fixture.detectChanges();
      component['onToggleObjectBackground']('img-1');
      expect(mockCanvasService.updateObject).toHaveBeenLastCalledWith('img-1', {
        isBackground: undefined,
      });
    });

    it('ignores background toggles for non-images', () => {
      const text: CanvasText = {
        id: 'txt-1',
        layerId: defaultConfig.layers[0].id,
        type: 'text',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        text: 'Hi',
        fontSize: 12,
        fontFamily: 'Arial',
        fontStyle: 'normal',
        fill: '#000',
        width: 100,
        align: 'left',
      };
      mockCanvasService.activeConfig.set({
        ...defaultConfig,
        objects: [text],
      });
      fixture.detectChanges();
      component['onToggleObjectBackground']('txt-1');
      expect(mockCanvasService.updateObject).not.toHaveBeenCalled();
    });

    it('shows the element icon in the sidebar header when set', () => {
      expect(component['canvasIcon']()).toBe('dashboard');
      mockProjectState.elements.set([
        { ...testElements[0], metadata: { icon: 'map' } },
      ]);
      fixture.detectChanges();
      expect(component['canvasIcon']()).toBe('map');
      mockProjectState.elements.set(testElements);
    });
  });

  describe('mobile layout and touch', () => {
    it('starts with the sidebar tucked away on phones', () => {
      mockBreakpointObserver.isMatched.mockReturnValue(true);
      mockBreakpointObserver.observe.mockReturnValue(
        of({ matches: true, breakpoints: {} })
      );
      const mobileFixture = TestBed.createComponent(CanvasTabComponent);
      mobileFixture.detectChanges();
      const mobile = mobileFixture.componentInstance;
      expect(mobile['isMobile']()).toBe(true);
      expect(mobile['sidebarOpen']()).toBe(false);

      // Opening the drawer shows a scrim that closes it again.
      mobile['toggleSidebar']();
      mobileFixture.detectChanges();
      const scrim = mobileFixture.nativeElement.querySelector(
        '[data-testid="sidebar-scrim"]'
      ) as HTMLElement;
      expect(scrim).toBeTruthy();
      scrim.click();
      expect(mobile['sidebarOpen']()).toBe(false);
      mockBreakpointObserver.isMatched.mockReturnValue(false);
      mockBreakpointObserver.observe.mockReturnValue(
        of({ matches: false, breakpoints: {} })
      );
    });

    it('is not mobile at desktop widths', () => {
      expect(component['isMobile']()).toBe(false);
    });

    it('a still touch on the stage opens the context menu', () => {
      vi.useFakeTimers();
      try {
        const openAt = vi.spyOn(component['canvasContextMenu'], 'openAt');
        component['onStagePointerDown']({
          pointerType: 'touch',
          clientX: 40,
          clientY: 50,
        } as PointerEvent);
        expect(openAt).not.toHaveBeenCalled();
        vi.advanceTimersByTime(500);
        expect(openAt).toHaveBeenCalledWith(40, 50, null);
      } finally {
        vi.useRealTimers();
      }
    });

    it('a moving finger, a mouse, or a drawing tool never long-presses', () => {
      vi.useFakeTimers();
      try {
        const openAt = vi.spyOn(component['canvasContextMenu'], 'openAt');

        // Drift beyond the slop cancels the press.
        component['onStagePointerDown']({
          pointerType: 'touch',
          clientX: 40,
          clientY: 50,
        } as PointerEvent);
        component['onStagePointerMove']({
          clientX: 60,
          clientY: 50,
        } as PointerEvent);
        vi.advanceTimersByTime(600);
        expect(openAt).not.toHaveBeenCalled();

        // Mouse pointers have a real right-click.
        component['onStagePointerDown']({
          pointerType: 'mouse',
          clientX: 40,
          clientY: 50,
        } as PointerEvent);
        vi.advanceTimersByTime(600);
        expect(openAt).not.toHaveBeenCalled();

        // With a creation tool active a press is the start of a stroke.
        component['activeTool'].set('draw');
        component['onStagePointerDown']({
          pointerType: 'touch',
          clientX: 40,
          clientY: 50,
        } as PointerEvent);
        vi.advanceTimersByTime(600);
        expect(openAt).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('lifting the finger before the delay cancels the press', () => {
      vi.useFakeTimers();
      try {
        const openAt = vi.spyOn(component['canvasContextMenu'], 'openAt');
        component['onStagePointerDown']({
          pointerType: 'touch',
          clientX: 1,
          clientY: 2,
        } as PointerEvent);
        component['cancelLongPress']();
        vi.advanceTimersByTime(600);
        expect(openAt).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps nothing of what the press that opens the menu has drawn', () => {
      const abandon = vi.spyOn(component['canvasDrawing'], 'cancelStroke');
      const openAt = vi.spyOn(component['canvasContextMenu'], 'openAt');

      component['onContextMenu'](new MouseEvent('contextmenu'));
      expect(abandon).toHaveBeenCalled();
      expect(openAt).toHaveBeenCalled();
    });

    it('two resting fingers are no long press', () => {
      vi.useFakeTimers();
      try {
        const openAt = vi.spyOn(component['canvasContextMenu'], 'openAt');
        component['onStagePointerDown']({
          pointerType: 'touch',
          clientX: 1,
          clientY: 2,
        } as PointerEvent);
        // What the second finger ends.
        component['handleDrawCancel']();
        vi.advanceTimersByTime(600);
        expect(openAt).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('puts an object back where it is stored now when its drag is cancelled', () => {
    const stored = { id: 'o1', type: 'path', x: 7, y: 8 } as CanvasObject;
    mockCanvasService.activeConfig.set({
      ...defaultConfig,
      objects: [stored],
    });

    component['nodeHandlers'].onGestureCancel('o1');
    component['nodeHandlers'].onGestureCancel('gone');

    expect(mockCanvasRenderer.putBack.mock.calls).toEqual([[stored]]);
  });

  describe('with several objects selected', () => {
    beforeEach(() => {
      component['setSelectedIds'](['a', 'b', 'c']);
    });

    it('keeps them when the finger that opened the menu is lifted', () => {
      vi.spyOn(
        component['contextMenuTrigger']()!,
        'menuOpen',
        'get'
      ).mockReturnValue(true);

      component['nodeHandlers'].onSelect('b');
      component['handleStageClick'](
        {} as unknown as Parameters<(typeof component)['handleStageClick']>[0]
      );

      expect(component['selectedIds']()).toEqual(['a', 'b', 'c']);
    });

    it('selects one of them by a tap', () => {
      component['nodeHandlers'].onSelect('b');
      expect(component['selectedIds']()).toEqual(['b']);
    });
  });

  it('opens no menu on a long press for someone who can only look', () => {
    vi.useFakeTimers();
    try {
      mockProjectState.canWrite.set(false);
      const openAt = vi.spyOn(component['canvasContextMenu'], 'openAt');
      component['onStagePointerDown']({
        pointerType: 'touch',
        clientX: 40,
        clientY: 50,
      } as PointerEvent);
      vi.advanceTimersByTime(600);
      expect(openAt).not.toHaveBeenCalled();
    } finally {
      mockProjectState.canWrite.set(true);
      vi.useRealTimers();
    }
  });

  describe('guided tour', () => {
    it('offers the canvas tour once the view is ready', () => {
      component.ngAfterViewInit();
      expect(mockTutorialService.maybeAutoStart).toHaveBeenCalledWith(
        'canvas',
        { isMobile: false }
      );
    });

    it('does not offer the tour to readers', () => {
      mockProjectState.canWrite.set(false);
      mockTutorialService.maybeAutoStart.mockClear();
      component.ngAfterViewInit();
      expect(mockTutorialService.maybeAutoStart).not.toHaveBeenCalled();
      mockProjectState.canWrite.set(true);
    });

    it('replays the tour from the sidebar help button', () => {
      component['onStartTour']();
      expect(mockTutorialService.start).toHaveBeenCalledWith('canvas');
    });
  });

  describe('in a worldbuilding tab', () => {
    const canvasId = tabCanvasId('test-canvas', 'map');

    beforeEach(() => {
      fixture.componentRef.setInput('embeddedCanvasId', canvasId);
      fixture.detectChanges();
    });

    it("opens the tab's canvas instead of the page's", () => {
      expect(mockCanvasService.loadConfig).toHaveBeenCalledTimes(1);
      expect(mockCanvasService.loadConfig).toHaveBeenCalledWith(canvasId);
      expect(mockPresenceService.setActiveLocation).toHaveBeenCalledWith({
        kind: 'canvas',
        elementId: canvasId,
      });
    });

    it.each([
      [208, false],
      [900, true],
    ])('%i px wide, its sidebar starts open: %s', (width, open) => {
      localStorage.removeItem('canvasSidebarOpen');
      const other = TestBed.createComponent(CanvasTabComponent);
      vi.spyOn(other.nativeElement, 'clientWidth', 'get').mockReturnValue(
        width
      );
      other.componentRef.setInput('embeddedCanvasId', canvasId);
      other.detectChanges();
      expect(other.componentInstance['sidebarOpen']()).toBe(open);
    });

    it('belongs to the element that has the tab', () => {
      expect(component['elementId']()).toBe('test-canvas');
      expect(component['elementName']()).toBe('Test Canvas');
    });

    it("goes by the tab's name and icon", () => {
      fixture.componentRef.setInput('embeddedTab', {
        label: 'Family tree',
        icon: 'account_tree',
      });
      const exportAsPng = vi
        .spyOn(component['canvasExport'], 'exportAsPng')
        .mockReturnValue(true);
      component['exportAsPng']();

      expect(component['canvasTitle']()).toBe('Family tree');
      expect(component['canvasIcon']()).toBe('account_tree');
      expect(exportAsPng).toHaveBeenCalledWith('Test Canvas - Family tree');
    });

    it('fills its container and leaves the breadcrumbs to the page', () => {
      const host = fixture.nativeElement as HTMLElement;
      expect(host.classList).toContain('embedded');
      expect(
        host.querySelector('[data-testid="canvas-breadcrumbs"]')
      ).toBeNull();
    });
  });
});
