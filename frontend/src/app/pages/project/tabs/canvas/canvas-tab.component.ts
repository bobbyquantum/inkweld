import { BreakpointObserver } from '@angular/cdk/layout';
import {
  type AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  HostBinding,
  inject,
  input,
  type OnDestroy,
  type OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, type MatMenuTrigger } from '@angular/material/menu';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute } from '@angular/router';
import { ColorSwatchesComponent } from '@components/color-swatches/color-swatches.component';
import { DocumentBreadcrumbsComponent } from '@components/document-breadcrumbs/document-breadcrumbs.component';
import { TabPresenceIndicatorComponent } from '@components/tab-presence-indicator/tab-presence-indicator.component';
import { MenuPanelDirective } from '@directives/menu-panel.directive';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { ElementType } from '@inkweld/index';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  type CanvasFrame,
  type CanvasFrameKind,
  type CanvasImage,
  type CanvasLayer,
  type CanvasObject,
  type CanvasPageSettings,
  type CanvasPin,
  type CanvasShape,
  type CanvasShapeType,
  canvasSizeFrame,
  type CanvasText,
  type CanvasTool,
  type CanvasToolSettings,
  capturesStageInput,
  createFrame,
  FRAME_PRESETS,
  type FramePresetKey,
  MAX_STROKE_WIDTH,
  MIN_STROKE_WIDTH,
  STROKE_WIDTH_PRESETS,
  supportsGradientFill,
} from '@models/canvas.model';
import { parseCanvasId } from '@models/canvas-edit';
import {
  CanvasService,
  type SaveOptions,
} from '@services/canvas/canvas.service';
import { CanvasClipboardService } from '@services/canvas/canvas-clipboard.service';
import { CanvasColorService } from '@services/canvas/canvas-color.service';
import {
  CanvasContextMenuService,
  type ContextMenuCallbacks,
} from '@services/canvas/canvas-context-menu.service';
import {
  CanvasDrawingService,
  type DrawingHandlers,
  type DrawInput,
} from '@services/canvas/canvas-drawing.service';
import { CanvasEffectsService } from '@services/canvas/canvas-effects.service';
import { CanvasExportService } from '@services/canvas/canvas-export.service';
import { CanvasKeyboardService } from '@services/canvas/canvas-keyboard.service';
import { CanvasLayerService } from '@services/canvas/canvas-layer.service';
import {
  CanvasLayerActionsService,
  type LayerActionsCallbacks,
} from '@services/canvas/canvas-layer-actions.service';
import {
  CanvasPlacementService,
  type PlacementHandlers,
} from '@services/canvas/canvas-placement.service';
import {
  CanvasRendererService,
  type CanvasTransform,
} from '@services/canvas/canvas-renderer.service';
import {
  CanvasSelectionService,
  type SelectionCallbacks,
} from '@services/canvas/canvas-selection.service';
import { CanvasStageEventsService } from '@services/canvas/canvas-stage-events.service';
import { CanvasZoomService } from '@services/canvas/canvas-zoom.service';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { TutorialService } from '@services/core/tutorial.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import { PresenceService } from '@services/presence/presence.service';
import {
  COVER_IMAGE_MISSING,
  CoverSourceService,
} from '@services/project/cover-source.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectService } from '@services/project/project.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { RelationshipService } from '@services/relationship/relationship.service';
import { formatShortcutText, isMacPlatform } from '@utils/keyboard-shortcut';
import {
  computeOverflowGroups,
  horizontalPadding,
  measuredWidth,
  sameOverflow,
} from '@utils/toolbar-overflow';
import type Konva from 'konva';
import { firstValueFrom } from 'rxjs';

import type {
  CanvasFrameDialogData,
  CanvasFrameDialogResult,
} from '../../../../dialogs/canvas-frame-dialog/canvas-frame-dialog.component';
import {
  createLinkRelationship,
  removeLinkRelationship,
} from './canvas-pin-helpers';
import { getObjectIcon, getObjectLabel } from './canvas-utils';

/**
 * Narrower than this (px), a canvas inside another page starts with its
 * sidebar closed, which would leave hardly any room to draw.
 */
const MIN_WIDTH_FOR_SIDEBAR = 560;

/** Delay (ms) after sidebar toggle before telling Konva to resize */
const SIDEBAR_RESIZE_DELAY_MS = 250;

/**
 * Toolbar groups, highest priority first: the last entry is the first to move
 * into the overflow menu. Zoom and history go first because both have keyboard
 * equivalents; the tools themselves are what the toolbar is for, so they stay
 * on the row longest.
 */
const TOOLBAR_GROUP_PRIORITY = [
  'navigation',
  'drawing',
  'style',
  'creation',
  'history',
  'zoom',
] as const;

export type CanvasToolbarGroup = (typeof TOOLBAR_GROUP_PRIORITY)[number];

/** Matches the `gap` on `.canvas-toolbar`. */
const TOOLBAR_GAP_PX = 4;

/** Space kept for the overflow chevron and presence indicator. */
const TOOLBAR_RESERVED_PX = 88;

/** Matches the project shell's phone layout. */
const MOBILE_BREAKPOINT = '(max-width: 759px)';

/** A still touch this long opens the context menu (no right-click on touch). */
const LONG_PRESS_MS = 500;

/** Finger drift tolerated during a long-press before it becomes a drag. */
const LONG_PRESS_SLOP_PX = 8;

/** Shared empty array so a frameless config yields a stable reference. */
const EMPTY_FRAMES: readonly CanvasFrame[] = [];

/** Frames compare by content: a config commit rebuilds the array each time. */
function sameFrames(a: CanvasFrame[], b: CanvasFrame[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((f, i) => {
    const g = b[i];
    return (
      f.id === g.id &&
      f.name === g.name &&
      f.kind === g.kind &&
      f.x === g.x &&
      f.y === g.y &&
      f.width === g.width &&
      f.height === g.height &&
      f.visible === g.visible
    );
  });
}

@Component({
  selector: 'app-canvas-tab',
  host: { '[class.embedded]': '!!embeddedCanvasId()' },
  templateUrl: './canvas-tab.component.html',
  styleUrls: ['./canvas-tab.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TooltipAriaLabelDirective,
    MenuPanelDirective,
    MatButtonModule,
    MatDividerModule,
    MatIconModule,
    MatMenuModule,
    MatTooltipModule,
    TranslocoModule,
    TabPresenceIndicatorComponent,
    DocumentBreadcrumbsComponent,
    ColorSwatchesComponent,
  ],
  providers: [
    CanvasService,
    CanvasRendererService,
    CanvasLayerService,
    CanvasLayerActionsService,
    CanvasZoomService,
    CanvasColorService,
    CanvasEffectsService,
    CanvasClipboardService,
    CanvasContextMenuService,
    CanvasKeyboardService,
    CanvasDrawingService,
    CanvasExportService,
    CanvasPlacementService,
    CanvasSelectionService,
    CanvasStageEventsService,
  ],
})
export class CanvasTabComponent implements AfterViewInit, OnInit, OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly route = inject(ActivatedRoute);
  protected readonly projectState = inject(ProjectStateService);
  private readonly canvasService = inject(CanvasService);
  private readonly canvasRenderer = inject(CanvasRendererService);
  private readonly mediaSync = inject(MediaSyncService);
  private readonly canvasLayerActions = inject(CanvasLayerActionsService);
  private readonly canvasZoom = inject(CanvasZoomService);
  private readonly canvasColor = inject(CanvasColorService);
  private readonly canvasEffects = inject(CanvasEffectsService);
  private readonly canvasClipboard = inject(CanvasClipboardService);
  private readonly canvasContextMenu = inject(CanvasContextMenuService);
  private readonly canvasKeyboard = inject(CanvasKeyboardService);
  private readonly canvasDrawing = inject(CanvasDrawingService);
  private readonly canvasExport = inject(CanvasExportService);
  private readonly canvasPlacement = inject(CanvasPlacementService);
  private readonly canvasSelection = inject(CanvasSelectionService);
  private readonly canvasStageEvents = inject(CanvasStageEventsService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly presence = inject(PresenceService);
  private readonly elementNavigation = inject(ElementNavigationService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);
  private readonly dialog = inject(MatDialog);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly projectService = inject(ProjectService);
  private readonly coverSource = inject(CoverSourceService);
  private readonly relationshipService = inject(RelationshipService);
  private readonly breakpointObserver = inject(BreakpointObserver);
  private readonly tutorialService = inject(TutorialService);

  /** Phone-width layout: the sidebar becomes an overlay drawer. */
  protected readonly isMobile = signal(
    this.breakpointObserver.isMatched(MOBILE_BREAKPOINT)
  );

  /** Stable presence location for this canvas tab. */
  protected readonly presenceLocation = computed(() => {
    const id = this.canvasId();
    return id ? { kind: 'canvas' as const, elementId: id } : null;
  });

  /** Mirror our presence into the project's presence channel whenever the route changes. */
  private readonly presenceLocationEffect = effect(() => {
    this.presence.setActiveLocation(this.presenceLocation());
  });

  /** Reference to the canvas container <div> */
  private readonly canvasContainer =
    viewChild<ElementRef<HTMLDivElement>>('canvasContainer');

  /** Ring that previews the brush/eraser size under the cursor */
  private readonly brushCursor =
    viewChild<ElementRef<HTMLDivElement>>('brushCursor');

  /** The toolbar row, measured to decide what has to overflow */
  private readonly toolbarEl =
    viewChild<ElementRef<HTMLElement>>('canvasToolbar');

  /** Trigger for the right-click context menu */
  private readonly contextMenuTrigger =
    viewChild<MatMenuTrigger>('contextMenuTrigger');

  // ─────────────────────────────────────────────────────────────────────────
  // State
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Canvas to show inside another page (`tabCanvasId`), filling its container.
   * Without it, the route's element is shown as a tab of the project. It is
   * read once: recreate the component to show another canvas.
   */
  readonly embeddedCanvasId = input<string>();
  /** Name and icon of the tab that holds an embedded canvas. */
  readonly embeddedTab = input<{ label: string; icon?: string }>();

  /** Id the canvas is stored under. */
  protected readonly canvasId = signal<string>('');
  /** The element the canvas belongs to, which owns its links. */
  protected readonly elementId = computed(
    () => parseCanvasId(this.canvasId()).elementId
  );
  protected readonly elementName = signal<string>('Canvas');

  /** Sidebar title: the tab's name, or the element's without a tab. */
  protected readonly canvasTitle = computed(
    () => this.embeddedTab()?.label || this.elementName()
  );

  /** Exported files say which of the element's canvases they show. */
  private readonly exportName = computed(() => {
    const tab = this.embeddedTab()?.label;
    return tab ? `${this.elementName()} - ${tab}` : this.elementName();
  });

  /** Sidebar icon: the tab's, or the element's own (e.g. 'map') if set. */
  protected readonly canvasIcon = computed(() => {
    const tab = this.embeddedTab();
    if (tab) return tab.icon || 'dashboard';
    const id = this.elementId();
    const element = this.projectState.elements().find(e => e.id === id);
    return element?.metadata?.['icon'] || 'dashboard';
  });

  /** Currently active tool */
  protected readonly activeTool = signal<CanvasTool>('select');

  /** Tool settings (stroke, fill, font, etc.), restored from localStorage */
  protected readonly toolSettings = signal<CanvasToolSettings>(
    this.canvasService.loadToolSettings()
  );

  /** Whether space is held for temporary panning */
  private readonly spacePanning = signal(false);

  /** Stroke width presets offered in the width menu */
  protected readonly strokeWidthPresets = STROKE_WIDTH_PRESETS;

  /** Groups that don't fit on the toolbar row and live under the chevron */
  private readonly overflowGroups = signal<ReadonlySet<CanvasToolbarGroup>>(
    new Set()
  );

  /** Whether anything has been pushed into the overflow menu */
  protected readonly hasOverflow = computed(
    () => this.overflowGroups().size > 0
  );

  /** Natural width of each group, remeasured whenever it is on the row */
  private readonly groupWidths = new Map<string, number>();

  private toolbarResizeObserver: ResizeObserver | null = null;

  /**
   * Whether the last edit can be undone/redone. While a region is traced these
   * are its corners: nothing of it is stored before the outline is closed.
   */
  protected readonly canUndo = computed(
    () => this.canvasDrawing.isTracing() || this.canvasService.canUndo()
  );
  protected readonly canRedo = computed(() =>
    this.canvasDrawing.isTracing()
      ? this.canvasDrawing.canRestoreVertex()
      : this.canvasService.canRedo()
  );

  /**
   * Identifies the current gesture for undo coalescing: a drag or transform on
   * the canvas, a press in a colour chooser, a slide of a layer's opacity.
   */
  private gestureKey: string | null = null;
  private gestureCounter = 0;

  /**
   * Set when a drag drew an object or selected a rectangle. The browser fires
   * a `click` straight after such a drag, and a click places a default-sized
   * shape or clears the selection — without this one drag produced two shapes,
   * and a rectangle selection was gone the moment the button was released.
   */
  private dragHandled = false;

  /** Currently active layer ID */
  protected readonly activeLayerId = signal<string>('');

  /** Currently selected object ID */
  protected readonly selectedObjectId = signal<string | null>(null);

  /**
   * Objects selected together (rectangle select, or a pasted group). Empty
   * unless there are several: one selected object is `selectedObjectId`.
   */
  private readonly groupSelection = signal<readonly string[]>([]);

  /** Every selected object, one or several. */
  protected readonly selectedIds = computed<readonly string[]>(() => {
    const single = this.selectedObjectId();
    return single ? [single] : this.groupSelection();
  });

  /** Whether the sidebar panel is open. Phones start with it tucked away. */
  protected readonly sidebarOpen = signal(
    !this.isMobile() && this.readLocalStorage('canvasSidebarOpen') !== 'false'
  );

  private longPressTimer: ReturnType<typeof setTimeout> | null = null;
  private longPressStart: { x: number; y: number } | null = null;

  /** Whether frame borders are drawn at all (local preference). */
  protected readonly framesVisible = signal(
    this.readLocalStorage('canvasFramesVisible') !== 'false'
  );

  /** Collapsed sidebar sections, remembered per user. */
  protected readonly collapsedSections = signal<Record<string, boolean>>(
    this.readCollapsedSections()
  );

  private readCollapsedSections(): Record<string, boolean> {
    try {
      const raw = this.readLocalStorage('canvasSidebarSections');
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === 'object'
        ? (parsed as Record<string, boolean>)
        : {};
    } catch {
      return {};
    }
  }

  protected isSectionCollapsed(section: string): boolean {
    return this.collapsedSections()[section] === true;
  }

  protected onToggleSection(section: string): void {
    this.collapsedSections.update(state => {
      const next = { ...state, [section]: !state[section] };
      this.writeLocalStorage('canvasSidebarSections', JSON.stringify(next));
      return next;
    });
  }

  /** Frames on the active canvas (canvas size + crop frames). */
  protected readonly frames = computed<CanvasFrame[]>(
    () =>
      this.canvasService.activeConfig()?.frames ??
      (EMPTY_FRAMES as CanvasFrame[]),
    // Every config commit builds a fresh array; only re-run dependents when
    // the frames themselves changed, not on every stroke.
    { equal: sameFrames }
  );

  /** Whether a canvas-size frame already exists. */
  protected readonly hasCanvasSize = computed(
    () => canvasSizeFrame(this.frames()) !== undefined
  );

  /** Page colours of the active canvas (document state, not theme). */
  protected readonly pageSettings = computed<CanvasPageSettings | null>(
    () => {
      const config = this.canvasService.activeConfig();
      return config
        ? { background: config.background, inkColor: config.inkColor }
        : null;
    },
    {
      equal: (a, b) =>
        a?.background === b?.background && a?.inkColor === b?.inkColor,
    }
  );

  /**
   * CSS background for the stage container. With a canvas-size frame the
   * container is the pasteboard and follows the theme (null = stylesheet);
   * without one the page is the whole canvas and takes the page colour.
   */
  protected readonly stageBackground = computed<string | null>(() =>
    this.hasCanvasSize() ? null : (this.pageSettings()?.background ?? null)
  );

  /**
   * Gradients only render on closed shapes; with anything else selected the
   * fill swatch recolours that object, so offer solid colours only.
   */
  protected readonly fillGradientAllowed = computed(() => {
    const id = this.selectedObjectId();
    if (!id) return true;
    const obj = this.canvasService
      .activeConfig()
      ?.objects.find(o => o.id === id);
    return !obj || supportsGradientFill(obj);
  });

  /** Frame size presets for the add menu. */
  protected readonly framePresets = FRAME_PRESETS;

  /** Frame currently selected for on-canvas drag/resize editing. */
  protected readonly selectedFrameId = signal<string | null>(null);

  /** Id of the frame linked as the live project cover on this canvas. */
  protected readonly coverFrameId = computed<string | null>(() => {
    const source = this.coverSource.source();
    return source?.elementId === this.canvasId() ? source.frameId : null;
  });

  /** Render pipeline state of the live cover, for the frames panel badge. */
  protected readonly coverStatus = this.coverSource.status;

  /** Human-readable reason for a failed live cover render (tooltip param). */
  protected readonly coverErrorReason = computed(() => {
    const error = this.coverSource.lastError();
    if (!error) return '';
    return error === 'render-failed' || error === COVER_IMAGE_MISSING
      ? this.transloco.translate(`canvas.frames.coverErrors.${error}`)
      : error;
  });

  /** Current zoom level (updated by Konva stage events) */
  protected readonly zoomLevel = signal<number>(1);

  /** Clipboard for cut/copy/paste operations (proxied to context menu service) */
  protected readonly clipboard = this.canvasContextMenu.clipboard;

  /** Position (in page pixels) where the context menu should appear */
  protected get contextMenuPosition(): { x: number; y: number } {
    return this.canvasContextMenu.position();
  }

  /** Zoom as percentage string */
  protected readonly zoomPercent = computed(() =>
    Math.round(this.zoomLevel() * 100)
  );

  /** Layers sorted by order (bottom to top) */
  protected readonly sortedLayers = computed<CanvasLayer[]>(() => {
    const config = this.canvasService.activeConfig();
    if (!config) return [];
    return [...config.layers].sort((a, b) => a.order - b.order);
  });

  /** Artwork objects on the active layer (pins live in their own section) */
  protected readonly activeLayerObjects = computed<CanvasObject[]>(() => {
    const config = this.canvasService.activeConfig();
    const layerId = this.activeLayerId();
    if (!config || !layerId) return [];
    return config.objects.filter(
      o => o.layerId === layerId && o.type !== 'pin'
    );
  });

  /** All pins on the canvas — annotations, independent of layers. */
  protected readonly allPins = computed<CanvasPin[]>(() => {
    const config = this.canvasService.activeConfig();
    if (!config) return [];
    return config.objects.filter(o => o.type === 'pin');
  });

  /** The currently selected image object, if the selection is an image. */
  protected readonly selectedImage = computed<CanvasImage | null>(() => {
    const id = this.selectedObjectId();
    const config = this.canvasService.activeConfig();
    if (!id || !config) return null;
    const obj = config.objects.find(o => o.id === id);
    return obj?.type === 'image' ? obj : null;
  });

  /** The currently selected pin object, if the selection is a pin. */
  protected readonly selectedPin = computed<CanvasPin | null>(() => {
    const id = this.selectedObjectId();
    const config = this.canvasService.activeConfig();
    if (!id || !config) return null;
    const obj = config.objects.find(o => o.id === id);
    return obj?.type === 'pin' ? obj : null;
  });

  /** The currently selected shape object, if the selection is a shape. */
  protected readonly selectedShape = computed<CanvasShape | null>(() => {
    const id = this.selectedObjectId();
    const config = this.canvasService.activeConfig();
    if (!id || !config) return null;
    const obj = config.objects.find(o => o.id === id);
    return obj?.type === 'shape' ? obj : null;
  });

  /** The selected objects that are locked by themselves, not by their layer. */
  protected readonly lockedSelection = computed<CanvasObject[]>(() => {
    const ids = new Set(this.selectedIds());
    const objects = this.canvasService.activeConfig()?.objects ?? [];
    return objects.filter(o => o.locked && ids.has(o.id));
  });

  /** Whether there is a valid active layer (used to disable creation tools) */
  protected readonly hasActiveLayer = computed<boolean>(() => {
    const config = this.canvasService.activeConfig();
    return !!config && config.layers.length > 0;
  });

  /** Shape icon based on current shape type setting */
  protected readonly shapeIcon = computed<string>(() => {
    switch (this.toolSettings().shapeType) {
      case 'rect':
        return 'crop_square';
      case 'ellipse':
        return 'circle';
      case 'arrow':
        return 'arrow_right_alt';
      case 'line':
        return 'horizontal_rule';
      default:
        return 'crop_square';
    }
  });

  /**
   * Return the active layer ID, auto-selecting the first layer if the
   * current value is empty or no longer exists.  Returns '' only when
   * the canvas has no layers at all.
   */
  private ensureActiveLayer(): string {
    const id = this.activeLayerId();
    if (id) {
      // Make sure it still exists
      const config = this.canvasService.activeConfig();
      if (config?.layers.some(l => l.id === id)) return id;
    }
    // Fallback: select the first layer
    const layers = this.sortedLayers();
    if (layers.length > 0) {
      this.activeLayerId.set(layers[0].id);
      return layers[0].id;
    }
    return '';
  }

  /** CSS class on host for cursor styling */
  @HostBinding('class')
  get toolClass(): string {
    return this.spacePanning() ? 'tool-pan' : `tool-${this.activeTool()}`;
  }

  /** Whether the current tool draws with the brush ring cursor */
  protected readonly showBrushCursor = computed(
    () =>
      !this.spacePanning() &&
      (this.activeTool() === 'draw' || this.activeTool() === 'eraser')
  );

  // ─────────────────────────────────────────────────────────────────────────
  // Konva State
  // ─────────────────────────────────────────────────────────────────────────

  // Konva state lives in CanvasRendererService. Stage getters delegate to it.
  private get stage(): Konva.Stage | null {
    return this.canvasRenderer.stage;
  }
  private get konvaNodes(): Map<string, Konva.Node> {
    return this.canvasRenderer.konvaNodes;
  }

  /** Handlers injected into CanvasRendererService for Konva node events */
  private readonly nodeHandlers = {
    onSelect: (objId: string) => {
      if (!this.isMenuOpen()) this.onSelectObject(objId);
    },
    onSelectKonvaNode: (node: Konva.Node) => this.selectKonvaNode(node),
    onGestureStart: () => this.beginGesture(),
    onGestureCancel: (objId: string) => {
      const objects = this.canvasService.activeConfig()?.objects;
      const stored = objects?.find(o => o.id === objId);
      if (stored) this.canvasRenderer.putBack(stored);
    },
    onDragEnd: (objId: string, x: number, y: number) =>
      this.canvasService.updateObject(
        objId,
        { x, y },
        { coalesceKey: this.gestureKey ?? undefined }
      ),
    onTransformEnd: (objId: string, changes: CanvasTransform) =>
      this.canvasService.updateObject(objId, changes, {
        coalesceKey: this.gestureKey ?? undefined,
      }),
    onDblClickText: (obj: CanvasText) => {
      if (this.mayChange(obj.id)) {
        this.canvasPlacement.openTextEditDialog(obj.id);
      }
    },
    onOpenLinkedObject: (obj: CanvasPin | CanvasShape) =>
      this.openElementLink(obj.linkedElementId),
    getElementName: (elementId: string) =>
      this.projectState.elements().find(e => e.id === elementId)?.name ?? null,
  };

  /**
   * Start a new gesture. Every node touched by the same drag or transform
   * shares a key so a multi-object transform is one undo step, while two
   * separate drags stay separately undoable. The same goes for the many
   * values that a drag through a colour field or along a slider reports.
   */
  protected beginGesture(): void {
    this.gestureKey = `gesture-${++this.gestureCounter}`;
  }

  /** One undo step for all that the current gesture changes about `target`. */
  private oneStep(target: string): SaveOptions {
    return { coalesceKey: `${this.gestureKey}:${target}` };
  }

  constructor() {
    // Keep the tab title in sync with the underlying element's name.
    effect(() => {
      const elements = this.projectState.elements();
      const id = this.elementId();
      if (!id) return;
      const element = elements.find(e => e.id === id);
      if (element) this.elementName.set(element.name);
    });

    // The active layer can go stale: the canvas may load after the tab opened,
    // or a collaborator may delete the layer we were working on.
    effect(() => {
      const config = this.canvasService.activeConfig();
      if (!config || config.layers.length === 0) return;
      const current = this.activeLayerId();
      if (current && config.layers.some(l => l.id === current)) return;
      untracked(() => this.activeLayerId.set(this.sortedLayers()[0]?.id ?? ''));
    });

    // Re-render Konva when config changes (local edits OR remote sync), or the
    // user's role does: objects can only be dragged by someone who may edit.
    // Read before the stage check, or the first run wouldn't depend on it.
    effect(() => {
      const canWrite = this.projectState.canWrite();
      const config = this.canvasService.activeConfig();
      const container = this.canvasContainer();
      if (config && container && this.stage) {
        this.canvasRenderer.syncKonvaFromConfig(
          config.layers,
          config.objects,
          this.selectedObjectId(),
          this.nodeHandlers
        );
        this.syncGroupSelection(config.objects, canWrite);
      }
      if (this.stage) untracked(() => this.updateKeyboardShortcuts(canWrite));
    });

    // An image placed before its file reached this browser shows once it does.
    effect(() => {
      this.mediaSync.mediaSyncVersion();
      untracked(() => this.canvasRenderer.retryFailedImages());
    });

    // Mirror frames into the overlay whenever they, the visibility toggle,
    // or the editing selection change.
    effect(() => {
      const frames = this.frames();
      const framesVisible = this.framesVisible();
      const selected = this.selectedFrameId();
      if (!this.canvasService.activeConfig() || !this.stage) return;

      this.canvasRenderer.syncFrames(frames, { framesVisible });

      // A frame can vanish under the selection (deleted here or remotely).
      const valid =
        selected && frames.some(f => f.id === selected) ? selected : null;
      if (valid !== selected) untracked(() => this.selectedFrameId.set(valid));
      this.canvasRenderer.setFrameEditing(valid, (frameId, rect) =>
        this.canvasService.updateFrame(frameId, rect)
      );
    });

    // Keep frame labels readable at every zoom level.
    effect(() => this.canvasRenderer.updateFrameOverlayScale(this.zoomLevel()));

    // Paint the page inside the canvas-size frame.
    effect(() => {
      const page = this.pageSettings();
      const frame = canvasSizeFrame(this.frames());
      if (!page || !this.stage) return;
      this.canvasRenderer.syncPage(page.background, frame);
    });

    // Each canvas has its own default ink, chosen against its page: start
    // the pen there whenever the canvas (or its ink setting) changes.
    effect(() => {
      const ink = this.pageSettings()?.inkColor;
      if (!ink) return;
      untracked(() => {
        if (this.toolSettings().stroke !== ink) {
          this.updateToolSettings({ stroke: ink });
        }
      });
    });

    this.breakpointObserver
      .observe(MOBILE_BREAKPOINT)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(result => this.isMobile.set(result.matches));
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Lifecycle
  // ─────────────────────────────────────────────────────────────────────────

  ngAfterViewInit(): void {
    // First visit: offer the canvas tour (desktop only; replayable from the
    // sidebar's help button on any device). It shows how to draw, so readers
    // are not asked.
    if (this.projectState.canWrite()) {
      this.tutorialService.maybeAutoStart('canvas', {
        isMobile: this.isMobile(),
      });
    }

    const toolbar = this.toolbarEl()?.nativeElement;
    if (!toolbar) return;

    this.toolbarResizeObserver = new ResizeObserver(() =>
      this.scheduleToolbarMeasure()
    );
    this.toolbarResizeObserver.observe(toolbar);
    this.scheduleToolbarMeasure();
  }

  /** Replay the guided tour of the canvas and map features. */
  protected onStartTour(): void {
    this.tutorialService.start('canvas');
  }

  ngOnInit(): void {
    const embedded = this.embeddedCanvasId();
    if (embedded) {
      // The page beside it takes room too, so the window's width says little.
      const width = this.host.nativeElement.clientWidth;
      if (width > 0 && width < MIN_WIDTH_FOR_SIDEBAR) {
        this.sidebarOpen.set(false);
      }
      this.openCanvas(embedded);
      return;
    }
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => this.openCanvas(params.get('tabId') || ''));
  }

  private openCanvas(canvasId: string): void {
    this.canvasId.set(canvasId);

    // Destroy previous Konva stage
    this.canvasRenderer.destroyStage();

    // Find element name
    const element = this.projectState
      .elements()
      .find(e => e.id === this.elementId());
    if (element) {
      this.elementName.set(element.name);
    }

    // Load canvas config — this binds the service to the canvas so remote
    // updates re-render it live.
    const config = this.canvasService.loadConfig(canvasId);

    // Set active layer to the first layer
    if (config.layers.length > 0) {
      this.activeLayerId.set(config.layers[0].id);
    }

    // Initialize Konva stage after a tick so the DOM is ready
    setTimeout(() => this.initStage(), 0);
  }

  ngOnDestroy(): void {
    this.cancelLongPress();
    this.toolbarResizeObserver?.disconnect();
    this.toolbarResizeObserver = null;
    this.saveViewport();
    // Push out any edit still sitting in the write throttle.
    this.canvasService.flush();
    this.canvasRenderer.destroyStage();
    // Stop broadcasting our presence on this canvas.
    this.presence.setActiveLocation(null);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Konva Initialization
  // ─────────────────────────────────────────────────────────────────────────

  private initStage(): void {
    const container = this.canvasContainer()?.nativeElement;
    if (!container) return;

    const config = this.canvasService.activeConfig();
    if (!config) return;

    const savedViewport = this.canvasService.loadViewport(this.canvasId());

    const { zoomLevel } = this.canvasRenderer.initStage(
      container,
      config.layers,
      config.objects,
      savedViewport,
      this.nodeHandlers
    );

    this.zoomLevel.set(zoomLevel);

    const stage = this.stage;
    if (!stage) return;

    this.canvasStageEvents.attach(stage, {
      onZoomChange: scale => this.zoomLevel.set(scale),
      onStageClick: e => this.handleStageClick(e),
      onDrawStart: input => this.handleDrawStart(input),
      onDrawMove: input => this.handleDrawMove(input),
      onDrawEnd: () => this.handleDrawEnd(),
      onDrawCancel: () => this.handleDrawCancel(),
      onPointerFrame: position => {
        if (!position) this.canvasDrawing.pointerLeft();
        this.moveBrushCursor(position);
      },
    });

    this.applyToolToStage(this.activeTool());

    // Initial frame borders and page (the effects only re-run on changes).
    this.canvasRenderer.syncFrames(config.frames, {
      framesVisible: this.framesVisible(),
    });
    this.canvasRenderer.syncPage(
      config.background,
      canvasSizeFrame(config.frames)
    );
    if (!savedViewport) {
      this.zoomLevel.update(zoom => this.canvasZoom.fitOnOpening() ?? zoom);
    }

    this.updateKeyboardShortcuts(this.projectState.canWrite());
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Stage Event Handlers
  // ─────────────────────────────────────────────────────────────────────────

  private handleStageClick(
    _e: Konva.KonvaEventObject<MouseEvent | TouchEvent>
  ): void {
    // A click while Space is held is a pan that didn't get far.
    if (this.isMenuOpen() || this.spacePanning()) return;
    const tool = this.activeTool();

    // This click is the tail of a drag that already did its work.
    if (this.dragHandled) {
      this.dragHandled = false;
      return;
    }

    if (tool === 'select' || tool === 'pan' || tool === 'rectSelect') {
      this.clearCanvasSelection();
      return;
    }
    if (tool === 'pin') return this.placePin();
    if (tool === 'text') return this.placeText();
    if (tool === 'polygon') {
      if (!this.checkActiveLayerEditable()) return;
      this.canvasDrawing.addPolygonVertex(
        this.toolSettings(),
        this.drawingHandlers
      );
      return;
    }
    if (tool === 'shape') this.placeDefaultShape();
  }

  /**
   * Keep a multi-selection in step with a changed canvas. Objects that a
   * collaborator deleted, or that became a backdrop, leave it; a pasted
   * group's nodes only exist, and get their handles, once it has rendered.
   */
  private syncGroupSelection(
    objects: readonly CanvasObject[],
    canWrite: boolean
  ): void {
    const group = this.groupSelection();
    if (group.length === 0) return;
    const selectable = new Set(
      objects.filter(o => o.type !== 'image' || !o.isBackground).map(o => o.id)
    );
    const remaining = group.filter(id => selectable.has(id));
    if (remaining.length < group.length) {
      if (remaining.length === 0) this.canvasSelection.clearSelection();
      untracked(() => this.setSelectedIds(remaining));
    } else if (canWrite) {
      this.canvasSelection.selectNodes(group);
    }
  }

  /** Select exactly these objects, or nothing, and tell collaborators. */
  private setSelectedIds(ids: readonly string[]): void {
    this.selectedObjectId.set(ids.length === 1 ? ids[0] : null);
    this.groupSelection.set(ids.length > 1 ? ids : []);
    this.broadcastSelection(ids);
  }

  /** Tell collaborators what is selected here. */
  private broadcastSelection(ids: readonly string[]): void {
    const elementId = this.canvasId();
    if (ids.length === 0) {
      this.presence.setSelection(null);
    } else if (elementId && this.projectState.canWrite()) {
      this.presence.setSelection({
        kind: 'canvas',
        elementId,
        selectedIds: [...ids],
      });
    }
  }

  private clearCanvasSelection(): void {
    this.setSelectedIds([]);
    this.selectedFrameId.set(null);
    this.canvasSelection.clearSelection();
  }

  private get drawingHandlers(): DrawingHandlers {
    return {
      ensureLayer: () => this.ensureActiveLayer(),
      pointer: () => this.canvasRenderer.getCanvasPointerPosition(),
      onRectSelect: rect => this.selectNodesInRect(rect),
      onClearSelection: () => this.clearCanvasSelection(),
    };
  }

  /**
   * Whether new artwork can go on the active layer. A locked or hidden layer
   * would take it silently, so say why nothing is drawn instead.
   */
  private checkActiveLayerEditable(): boolean {
    const id = this.ensureActiveLayer();
    const layer = this.canvasService
      .activeConfig()
      ?.layers.find(l => l.id === id);
    if (!layer || (layer.visible && !layer.locked)) return true;
    this.snackBar.open(
      this.transloco.translate(
        layer.locked ? 'canvas.layerLocked' : 'canvas.layerHidden',
        { name: layer.name }
      ),
      undefined,
      { duration: 4000 }
    );
    return false;
  }

  private handleDrawStart(input: DrawInput): void {
    // A drag released off the canvas has no click to consume the flag.
    this.dragHandled = false;
    if (!this.projectState.canWrite()) return;
    if (this.spacePanning()) return;
    const tool = this.activeTool();
    if (
      (tool === 'draw' || tool === 'line' || tool === 'shape') &&
      !this.checkActiveLayerEditable()
    ) {
      this.stage?.draggable(false);
      return;
    }
    const consumed = this.canvasDrawing.start(
      tool,
      this.toolSettings(),
      this.drawingHandlers,
      input
    );
    if (consumed) this.stage?.draggable(false);
  }

  private handleDrawMove(input: DrawInput): void {
    if (this.spacePanning()) return;
    this.canvasDrawing.move(
      this.activeTool(),
      this.toolSettings(),
      this.drawingHandlers,
      input
    );
  }

  private handleDrawEnd(): void {
    const tool = this.activeTool();
    this.dragHandled = this.canvasDrawing.end(
      tool,
      this.toolSettings(),
      this.drawingHandlers
    );
    // Selecting a rectangle switches back to the select tool.
    this.applyToolToStage(this.activeTool());
  }

  private handleDrawCancel(): void {
    this.dragHandled = false;
    this.cancelLongPress();
    this.canvasDrawing.cancelStroke();
    this.applyToolToStage(this.activeTool());
  }

  /** Position the brush ring, in container pixels, or hide it. */
  private moveBrushCursor(position: { x: number; y: number } | null): void {
    // The polygon pen rubber-bands its pending segment to the cursor.
    if (this.activeTool() === 'polygon') {
      this.canvasDrawing.updatePolygonCursor(
        this.canvasRenderer.getCanvasPointerPosition()
      );
    }

    const el = this.brushCursor()?.nativeElement;
    if (!el) return;

    if (!position || !this.showBrushCursor()) {
      el.style.opacity = '0';
      return;
    }

    const settings = this.toolSettings();
    const size =
      (this.activeTool() === 'eraser'
        ? settings.eraserSize * 2
        : settings.strokeWidth) * this.zoomLevel();

    el.style.opacity = '1';
    el.style.width = `${Math.max(size, 4)}px`;
    el.style.height = `${Math.max(size, 4)}px`;
    el.style.transform = `translate(${position.x}px, ${position.y}px) translate(-50%, -50%)`;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Object Placement
  // ─────────────────────────────────────────────────────────────────────────

  private get placementHandlers(): PlacementHandlers {
    return {
      ensureLayer: () => this.ensureActiveLayer(),
      pointer: () => this.canvasRenderer.getCanvasPointerPosition(),
      viewportCenter: () => this.canvasRenderer.getViewportCenter(),
      elementId: () => this.elementId(),
    };
  }

  private placePin(): void {
    this.canvasPlacement.placePin(this.placementHandlers);
  }

  private placeText(): void {
    if (!this.checkActiveLayerEditable()) return;
    this.canvasPlacement.placeText(this.placementHandlers, this.toolSettings());
  }

  private placeDefaultShape(): void {
    if (!this.checkActiveLayerEditable()) return;
    this.canvasPlacement.placeDefaultShape(
      this.placementHandlers,
      this.toolSettings()
    );
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Selection
  // ─────────────────────────────────────────────────────────────────────────

  private selectKonvaNode(node: Konva.Node): void {
    if (!this.projectState.canWrite()) return;
    this.canvasSelection.selectNode(node);
    const id = node.id();
    // A selection made here was announced when it was set.
    if (id && id !== this.selectedObjectId()) this.broadcastSelection([id]);
  }

  /**
   * Select all Konva nodes whose bounding box intersects the given rect. With
   * something selected the select tool takes over, so the selection can be
   * dragged; the rectangle tool would start another rectangle instead.
   */
  private selectNodesInRect(rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  }): void {
    this.canvasSelection.selectNodesInRect(rect, this.selectionCallbacks);
  }

  /** Select everything that can be selected, unless something is being drawn. */
  private selectAll(): void {
    if (this.canvasDrawing.isDrawing()) return;
    this.canvasSelection.selectAll(this.selectionCallbacks);
    this.applyToolToStage(this.activeTool());
  }

  private readonly selectionCallbacks: SelectionCallbacks = {
    onSingleSelected: id => this.onNodesSelected([id]),
    onMultiSelected: ids => this.onNodesSelected(ids),
    onCleared: () => this.onNodesSelected([]),
  };

  private onNodesSelected(ids: readonly string[]): void {
    this.selectedFrameId.set(null);
    this.setSelectedIds(ids);
    if (ids.length > 0) this.activeTool.set('select');
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Keyboard Shortcuts
  // ─────────────────────────────────────────────────────────────────────────

  /** The shortcuts edit the canvas, so only someone who may edit has them. */
  private updateKeyboardShortcuts(canWrite: boolean): void {
    if (!canWrite) {
      this.canvasKeyboard.detach();
      this.setSpacePanning(false);
      return;
    }
    this.canvasKeyboard.attach(
      {
        isEnabled: () => this.dialog.openDialogs.length === 0,
        onCopy: () => this.onCopy(),
        onCut: () => this.onCut(),
        onPaste: () => {
          this.canvasContextMenu.clearCanvasPos();
          this.onPaste();
        },
        onDuplicate: () => this.onDuplicateObject(),
        onSelectAll: () => this.selectAll(),
        onDelete: () => {
          if (this.canvasDrawing.isTracing()) {
            this.canvasDrawing.takeBackVertex();
          } else {
            this.deleteSelectedObjects();
          }
        },
        onEscape: () => {
          this.canvasDrawing.cancel();
          this.clearCanvasSelection();
          this.onToolChange('select');
        },
        onToolChange: tool => this.onToolChange(tool),
        onZoomIn: () => this.onZoomIn(),
        onZoomOut: () => this.onZoomOut(),
        onFitAll: () => this.onFitAll(),
        onUndo: () => this.onUndo(),
        onRedo: () => this.onRedo(),
        onAdjustStrokeWidth: direction => this.onAdjustStrokeWidth(direction),
        onSpacePanChange: active => this.setSpacePanning(active),
      },
      this.host.nativeElement
    );
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Toolbar Actions (called from template)
  // ─────────────────────────────────────────────────────────────────────────

  /** Whether `group` is currently in the overflow menu rather than the row. */
  protected isOverflowed(group: CanvasToolbarGroup): boolean {
    return this.overflowGroups().has(group);
  }

  /**
   * Re-measure the toolbar and decide what fits.
   *
   * Runs on a double animation frame so the browser has committed the layout
   * that results from the previous decision — measuring mid-change is what
   * makes this kind of toolbar oscillate.
   */
  private scheduleToolbarMeasure(): void {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => this.measureToolbar())
    );
  }

  private measureToolbar(): void {
    const container = this.toolbarEl()?.nativeElement;
    if (!container || container.offsetWidth === 0) return;

    // Refresh the cache for whatever is currently on the row; hidden groups
    // keep the width they had when they were last visible.
    for (const name of TOOLBAR_GROUP_PRIORITY) {
      const group = container.querySelector<HTMLElement>(
        `[data-toolbar-group="${name}"]`
      );
      if (!group) continue;
      const divider = container.querySelector<HTMLElement>(
        `[data-toolbar-divider="${name}"]`
      );
      const width = measuredWidth(group) + measuredWidth(divider);
      if (width > 0) this.groupWidths.set(name, width);
    }

    const available =
      container.offsetWidth -
      horizontalPadding(container) -
      TOOLBAR_RESERVED_PX;

    const next = computeOverflowGroups({
      availableWidth: available,
      gapPx: TOOLBAR_GAP_PX,
      priority: TOOLBAR_GROUP_PRIORITY,
      widths: this.groupWidths,
    }) as ReadonlySet<CanvasToolbarGroup>;

    // Only the decision is stored — no follow-up measurement. Re-measuring
    // after every change lets the row chase itself between two answers, which
    // shows up as a toolbar whose buttons never stop moving. If hiding a group
    // genuinely changes the toolbar's size, the ResizeObserver says so.
    if (!sameOverflow(this.overflowGroups(), next)) {
      this.overflowGroups.set(next);
    }
  }

  protected onToolChange(tool: CanvasTool): void {
    if (this.canvasDrawing.isDrawing()) this.canvasDrawing.cancel();
    this.activeTool.set(tool);
    this.applyToolToStage(tool);
  }

  /** Open a linked element (pin or region shape), if it still exists. */
  private openElementLink(linkedElementId: string | undefined): void {
    if (!linkedElementId) return;
    const element = this.projectState
      .elements()
      .find(e => e.id === linkedElementId);
    if (element) {
      this.elementNavigation.openElement(element);
      return;
    }
    this.snackBar.open(
      this.transloco.translate('canvas.pin.linkedElementMissing'),
      undefined,
      { duration: 3000 }
    );
  }

  /** Context menu: open the selected pin's or shape's linked element. */
  protected onOpenLinkedElement(): void {
    const linked = this.selectedPin() ?? this.selectedShape();
    if (linked) this.openElementLink(linked.linkedElementId);
  }

  /** Context menu: edit the selected pin's label, color and link. */
  protected onEditPin(): void {
    const pin = this.selectedPin();
    if (!pin || !this.mayChange(pin.id)) return;
    this.canvasPlacement.openPinEditDialog(pin, this.elementId());
  }

  /**
   * Context menu: link the selected shape to an element, turning it into a
   * clickable region. Several shapes sharing a link form one (possibly
   * discontinuous) region.
   */
  protected async onLinkShape(): Promise<void> {
    const shape = this.selectedShape();
    if (!shape || !this.mayChange(shape.id)) return;

    const result = await this.dialogGateway.openElementPickerDialog({
      title: this.transloco.translate('canvas.pinDialog.linkToElement'),
      maxSelections: 1,
      excludeTypes: [
        ElementType.Folder,
        ElementType.Canvas,
        ElementType.Timeline,
      ],
    });
    const target = result?.elements?.[0];
    if (!target) return;

    if (shape.relationshipId) {
      removeLinkRelationship(this.relationshipService, shape);
    }
    const relationshipId = createLinkRelationship(
      this.relationshipService,
      this.elementId(),
      target.id,
      'area'
    );
    this.canvasService.updateObject(shape.id, {
      linkedElementId: target.id,
      relationshipId,
    });
  }

  /** Context menu: remove the selected shape's element link. */
  protected onUnlinkShape(): void {
    const shape = this.selectedShape();
    if (!shape?.linkedElementId || !this.mayChange(shape.id)) return;
    removeLinkRelationship(this.relationshipService, shape);
    this.canvasService.updateObject(shape.id, {
      linkedElementId: undefined,
      relationshipId: undefined,
    });
  }

  /**
   * Match the stage to the active tool: only the navigation tools drag the
   * stage, and creation tools take pointer events away from the objects so a
   * stroke can start on top of an image instead of selecting it.
   */
  private applyToolToStage(tool: CanvasTool): void {
    const panning = this.spacePanning();
    this.stage?.draggable(panning || tool === 'select' || tool === 'pan');
    // While space is held the canvas is in pure navigation mode: dragging must
    // pan, never pick up whatever object happens to be under the cursor.
    this.canvasRenderer.setContentInteractive(
      !panning && !capturesStageInput(tool)
    );
    this.canvasRenderer.setContentMovable(tool !== 'pan');
    if (!this.showBrushCursor()) this.moveBrushCursor(null);
  }

  /** Space held down: pan from any tool without losing the current one. */
  private setSpacePanning(active: boolean): void {
    if (this.spacePanning() === active) return;
    // A stroke goes on. The outline of a region waits until the map has moved.
    if (active && this.canvasDrawing.isPressed()) return;
    this.spacePanning.set(active);
    this.applyToolToStage(this.activeTool());
  }

  /** Merge a change into the tool settings and remember it for next session. */
  protected updateToolSettings(patch: Partial<CanvasToolSettings>): void {
    const next = { ...this.toolSettings(), ...patch };
    this.toolSettings.set(next);
    this.canvasService.saveToolSettings(next);
  }

  /** Toolbar stroke swatch — also recolours the current selection. */
  protected onStrokeColorChange(stroke: string): void {
    this.updateToolSettings({ stroke });
    this.recolorSelection({ stroke });
  }

  /** Toolbar fill swatch — also recolours the current selection. */
  protected onFillColorChange(fill: string): void {
    this.updateToolSettings({ fill, fillEnabled: true });
    this.recolorSelection({ fill });
  }

  private recolorSelection(color: { stroke: string } | { fill: string }): void {
    const selected = this.selectedObjectId();
    // Without a message: the colour is for the pen as well.
    if (!selected || !this.canvasSelection.editableIds([selected]).length) {
      return;
    }
    this.canvasColor.applyColor(
      selected,
      color,
      this.oneStep(`color:${selected}`)
    );
  }

  protected onStrokeWidthChange(value: number | string): void {
    const parsed = typeof value === 'string' ? Number.parseFloat(value) : value;
    if (!Number.isFinite(parsed)) return;
    this.updateToolSettings({
      strokeWidth: Math.min(
        Math.max(parsed, MIN_STROKE_WIDTH),
        MAX_STROKE_WIDTH
      ),
    });
  }

  /** Step through the width presets with `[` and `]`. */
  protected onAdjustStrokeWidth(direction: 1 | -1): void {
    const current = this.toolSettings().strokeWidth;
    const presets = STROKE_WIDTH_PRESETS;
    const index = presets.findIndex(w => w >= current);
    const base = index === -1 ? presets.length - 1 : index;
    const next =
      presets[Math.min(Math.max(base + direction, 0), presets.length - 1)];
    this.onStrokeWidthChange(next);
  }

  protected onOpacityChange(value: number | string): void {
    const parsed = typeof value === 'string' ? Number.parseFloat(value) : value;
    if (!Number.isFinite(parsed)) return;
    this.updateToolSettings({ opacity: Math.min(Math.max(parsed, 0.05), 1) });
  }

  protected onEraserSizeChange(value: number | string): void {
    const parsed = typeof value === 'string' ? Number.parseFloat(value) : value;
    if (!Number.isFinite(parsed)) return;
    this.updateToolSettings({ eraserSize: parsed });
  }

  protected onToggleFill(): void {
    this.updateToolSettings({ fillEnabled: !this.toolSettings().fillEnabled });
  }

  protected onTogglePressure(): void {
    this.updateToolSettings({ pressure: !this.toolSettings().pressure });
  }

  protected onSmoothingChange(value: number | string): void {
    const parsed = typeof value === 'string' ? Number.parseFloat(value) : value;
    if (!Number.isFinite(parsed)) return;
    this.updateToolSettings({ tension: Math.min(Math.max(parsed, 0), 1) });
  }

  protected onUndo(): void {
    if (this.canvasDrawing.isTracing()) this.canvasDrawing.takeBackVertex();
    else if (this.canvasService.undo()) this.afterHistoryStep();
  }

  protected onRedo(): void {
    if (this.canvasDrawing.isTracing()) this.canvasDrawing.restoreVertex();
    else if (this.canvasService.redo()) this.afterHistoryStep();
  }

  /** An undone edit may have removed selected objects. */
  private afterHistoryStep(): void {
    const ids = this.selectedIds();
    if (ids.length === 0) return;
    const existing = new Set(
      this.canvasService.activeConfig()?.objects.map(o => o.id)
    );
    const remaining = ids.filter(id => existing.has(id));
    if (remaining.length === ids.length) return;
    if (remaining.length === 0) this.clearCanvasSelection();
    else this.setSelectedIds(remaining);
  }

  /** Open a color dialog for the currently-selected object. */
  protected onEditObjectColors(): void {
    const objId = this.selectedObjectId();
    if (!objId || !this.mayChange(objId)) return;
    this.canvasColor.openEditColorsDialog(objId);
  }

  /** Open the effects dialog for the currently-selected object. */
  protected onEditObjectEffects(): void {
    const objId = this.selectedObjectId();
    if (!objId || !this.mayChange(objId)) return;
    this.canvasEffects.openEffectsDialog(objId);
  }

  protected async onAddImage(): Promise<void> {
    if (!this.checkActiveLayerEditable()) return;
    await this.canvasPlacement.addImage(this.placementHandlers);
  }

  /** Add a non-interactive background image (map backdrop) to a layer. */
  protected async onAddBackgroundImage(layerId: string): Promise<void> {
    const added = await this.canvasPlacement.addImage(this.placementHandlers, {
      background: true,
      layerId,
    });
    // Bring the freshly-placed map into view once its node exists.
    if (added) requestAnimationFrame(() => this.onFitAll());
  }

  /** Toggle an image between backdrop and regular object. */
  protected onToggleObjectBackground(objectId: string, event?: Event): void {
    event?.stopPropagation();
    const obj = this.canvasService
      .activeConfig()
      ?.objects.find(o => o.id === objectId);
    if (obj?.type !== 'image' || !this.mayChange(objectId)) return;

    const makeBackground = !obj.isBackground;
    this.canvasService.updateObject(objectId, {
      isBackground: makeBackground || undefined,
    });
    // A backdrop cannot stay selected — it no longer takes part in selection.
    if (makeBackground && this.selectedObjectId() === objectId) {
      this.clearCanvasSelection();
    }
  }

  protected onShapeTypeChange(shapeType: CanvasShapeType): void {
    this.updateToolSettings({ shapeType });
    this.onToolChange('shape');
  }

  protected onZoomIn(): void {
    const z = this.canvasZoom.zoomIn();
    if (z !== null) this.zoomLevel.set(z);
  }

  protected onZoomOut(): void {
    const z = this.canvasZoom.zoomOut();
    if (z !== null) this.zoomLevel.set(z);
  }

  protected onFitAll(): void {
    const z = this.canvasZoom.fitAll();
    if (z !== null) this.zoomLevel.set(z);
  }

  protected onZoomReset(): void {
    const z = this.canvasZoom.resetZoom();
    if (z !== null) this.zoomLevel.set(z);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Sidebar Actions (called from template)
  // ─────────────────────────────────────────────────────────────────────────

  protected toggleSidebar(): void {
    this.sidebarOpen.update(v => {
      const next = !v;
      this.writeLocalStorage('canvasSidebarOpen', String(next));
      return next;
    });
    setTimeout(() => {
      this.scheduleToolbarMeasure();
      if (!this.stage) return;
      const container = this.canvasContainer()?.nativeElement;
      if (container) {
        this.stage.width(container.clientWidth);
        this.stage.height(container.clientHeight);
      }
    }, SIDEBAR_RESIZE_DELAY_MS);
  }

  // ── Layer actions ──────────────────────────────────────────────────────

  private get layerActionsCallbacks(): LayerActionsCallbacks {
    return {
      getActiveLayerId: () => this.activeLayerId(),
      setActiveLayerId: id => this.activeLayerId.set(id),
      getSortedLayers: () => this.sortedLayers(),
    };
  }

  protected onAddLayer(): void {
    this.canvasLayerActions.add(this.layerActionsCallbacks);
  }

  protected onSelectLayer(layerId: string): void {
    this.activeLayerId.set(layerId);
  }

  protected onToggleLayerVisibility(layerId: string, event: Event): void {
    this.canvasLayerActions.toggleVisibility(layerId, event);
  }

  protected onToggleLayerLock(layerId: string, event: Event): void {
    this.canvasLayerActions.toggleLock(layerId, event);
  }

  protected onRenameLayer(layerId: string): Promise<void> {
    return this.canvasLayerActions.rename(layerId);
  }

  protected onDuplicateLayer(layerId: string): void {
    this.canvasLayerActions.duplicate(layerId);
  }

  protected onDeleteLayer(layerId: string): Promise<void> {
    return this.canvasLayerActions.delete(layerId, this.layerActionsCallbacks);
  }

  protected onMoveLayerUp(layerId: string): void {
    this.canvasLayerActions.moveUp(layerId, this.layerActionsCallbacks);
  }

  protected onMoveLayerDown(layerId: string): void {
    this.canvasLayerActions.moveDown(layerId, this.layerActionsCallbacks);
  }

  protected onLayerOpacityChange(
    layerId: string,
    value: number | string
  ): void {
    const num = typeof value === 'string' ? Number.parseFloat(value) : value;
    if (!Number.isFinite(num)) return;
    this.canvasLayerActions.setOpacity(
      layerId,
      num,
      this.oneStep(`opacity:${layerId}`)
    );
  }

  // ── Frame actions ──────────────────────────────────────────────────────

  /** Toggle drawing of all frame borders (local preference). */
  protected onToggleFramesVisible(): void {
    this.framesVisible.update(v => {
      const next = !v;
      this.writeLocalStorage('canvasFramesVisible', String(next));
      return next;
    });
  }

  /** Rect of the given size centered on the current viewport. */
  private centeredFrameRect(
    width: number,
    height: number
  ): { x: number; y: number } {
    const center = this.canvasRenderer.getViewportCenter();
    return {
      x: Math.round(center.x - width / 2),
      y: Math.round(center.y - height / 2),
    };
  }

  /** Add THE canvas size (the page). No-op when one already exists. */
  protected onAddCanvasSize(): void {
    if (this.hasCanvasSize()) return;
    const width = 1920;
    const height = 1080;
    const pos = this.centeredFrameRect(width, height);
    this.canvasService.addFrame(
      createFrame('canvas', 'Canvas', pos.x, pos.y, width, height)
    );
  }

  /** Add a crop frame from a size preset. */
  protected onAddFramePreset(key: FramePresetKey): void {
    const preset = FRAME_PRESETS.find(p => p.key === key);
    if (!preset) return;
    const pos = this.centeredFrameRect(preset.width, preset.height);
    this.canvasService.addFrame(
      createFrame(
        'crop',
        this.transloco.translate(`canvas.frames.preset.${key}`),
        pos.x,
        pos.y,
        preset.width,
        preset.height
      )
    );
  }

  /** Add a crop frame with user-chosen name and size. */
  protected async onAddCustomFrame(): Promise<void> {
    const result = await this.openFrameDialog({
      title: this.transloco.translate('canvas.frames.customTitle'),
      name: this.transloco.translate('canvas.frames.defaultName'),
      width: 1000,
      height: 1000,
    });
    if (!result) return;
    const pos = this.centeredFrameRect(result.width, result.height);
    this.canvasService.addFrame(
      createFrame(
        'crop',
        result.name,
        pos.x,
        pos.y,
        result.width,
        result.height
      )
    );
  }

  /** Edit a frame's name, size and position. */
  protected async onEditFrame(frameId: string): Promise<void> {
    const frame = this.frames().find(f => f.id === frameId);
    if (!frame) return;
    const result = await this.openFrameDialog({
      title: this.transloco.translate('canvas.frames.editTitle'),
      name: frame.name,
      width: frame.width,
      height: frame.height,
      x: frame.x,
      y: frame.y,
      confirmLabel: this.transloco.translate('save'),
    });
    if (!result) return;
    this.canvasService.updateFrame(frameId, {
      name: result.name,
      width: result.width,
      height: result.height,
      x: result.x ?? frame.x,
      y: result.y ?? frame.y,
    });
  }

  /** Edit the page background and default ink colour. */
  protected async onOpenPageSettings(): Promise<void> {
    const page = this.pageSettings();
    if (!page) return;
    const result = await this.dialogGateway.openCanvasSetupDialog({
      mode: 'edit',
      page,
    });
    if (!result) return;
    this.canvasService.updatePageSettings(result.page);
  }

  private async openFrameDialog(
    data: CanvasFrameDialogData
  ): Promise<CanvasFrameDialogResult | undefined> {
    const { CanvasFrameDialogComponent } =
      await import('../../../../dialogs/canvas-frame-dialog/canvas-frame-dialog.component');
    const dialogRef = this.dialog.open<
      InstanceType<typeof CanvasFrameDialogComponent>,
      CanvasFrameDialogData,
      CanvasFrameDialogResult
    >(CanvasFrameDialogComponent, {
      data,
      width: '420px',
    });
    return firstValueFrom(dialogRef.afterClosed());
  }

  /** Select a frame for on-canvas drag/resize editing (toggle). */
  protected onSelectFrame(frameId: string): void {
    const next = this.selectedFrameId() === frameId ? null : frameId;
    this.clearCanvasSelection();
    this.selectedFrameId.set(next);
  }

  protected onToggleFrameVisibility(frameId: string, event: Event): void {
    event.stopPropagation();
    const frame = this.frames().find(f => f.id === frameId);
    if (!frame) return;
    this.canvasService.updateFrame(frameId, { visible: !frame.visible });
  }

  protected onSetFrameKind(frameId: string, kind: CanvasFrameKind): void {
    this.canvasService.setFrameKind(frameId, kind);
  }

  protected onDeleteFrame(frameId: string): void {
    this.canvasService.removeFrame(frameId);
  }

  protected onExportFramePng(frame: CanvasFrame, pixelRatio = 1): void {
    this.reportExport(this.canvasExport.exportFrameAsPng(frame, pixelRatio));
  }

  protected async onExportFrameSvg(frame: CanvasFrame): Promise<void> {
    await this.canvasExport.exportFrameAsSvg(frame);
  }

  /**
   * Link a frame as the live project cover: the cover image is regenerated
   * from it whenever the canvas changes.
   */
  protected async onLinkFrameAsCover(frame: CanvasFrame): Promise<void> {
    const project = this.projectState.project();
    if (!project) return;

    if (this.projectState.coverMediaId() && !this.coverFrameId()) {
      const confirmed = await this.dialogGateway.openConfirmationDialog({
        title: this.transloco.translate('canvas.frames.coverLinkConfirmTitle'),
        message: this.transloco.translate(
          'canvas.frames.coverLinkConfirmMessage'
        ),
        confirmText: this.transloco.translate('canvas.frames.coverLinkConfirm'),
      });
      if (!confirmed) return;
    }

    const rendered = await this.coverSource.link(this.canvasId(), frame.id);
    const reason = rendered ? '' : this.coverErrorReason();
    let message = 'canvas.frames.coverLinked';
    if (reason) message = 'canvas.frames.coverStatus.error';
    else if (!rendered) message = 'canvas.frames.coverLinkedEmpty';
    this.snackBar.open(
      this.transloco.translate(message, { reason }),
      undefined,
      {
        duration: 4000,
      }
    );
  }

  /** Stop generating the cover from this canvas; the last image stays. */
  protected onUnlinkCover(): void {
    this.coverSource.unlink();
    this.snackBar.open(
      this.transloco.translate('canvas.frames.coverUnlinked'),
      undefined,
      { duration: 3000 }
    );
  }

  /** Render a frame's region and set it as the project cover. */
  protected async onSetFrameAsCover(frame: CanvasFrame): Promise<void> {
    const project = this.projectState.project();
    if (!project) return;

    if (this.projectState.coverMediaId()) {
      const confirmed = await this.dialogGateway.openConfirmationDialog({
        title: this.transloco.translate('canvas.frames.coverConfirmTitle'),
        message: this.transloco.translate('canvas.frames.coverConfirmMessage'),
        confirmText: this.transloco.translate('canvas.frames.coverConfirm'),
      });
      if (!confirmed) return;
    }

    try {
      // Aim for ~1600px wide output — the cover pipeline fits into
      // 1600×2560 anyway. Clamp so tiny frames upscale and huge maps don't
      // blow the export canvas.
      const pixelRatio = Math.max(1, Math.min(3, 1600 / frame.width));
      const blob = await this.canvasExport.exportRegionBlob(frame, pixelRatio);

      const coverFilename = await this.projectService.uploadProjectCover(
        project.username,
        project.slug,
        blob
      );
      // The filename stem is the coverMediaId — same convention as the
      // edit-project dialog and the home tab's AI cover flow.
      const coverMediaId = coverFilename.replace(/\.[^.]+$/, '');
      const stillOpen = this.projectState.updateProject(project, coverMediaId);

      this.snackBar.open(
        this.transloco.translate(
          stillOpen ? 'canvas.frames.coverSaved' : 'canvas.frames.coverNotSet',
          { title: project.title }
        ),
        undefined,
        { duration: stillOpen ? 3000 : 8000 }
      );
    } catch (error) {
      console.error('Error setting frame as project cover:', error);
      this.snackBar.open(
        this.transloco.translate('canvas.frames.coverSaveFailed'),
        undefined,
        { duration: 5000 }
      );
    }
  }

  // ── Object actions ─────────────────────────────────────────────────────

  protected onSelectObject(objectId: string): void {
    this.selectedFrameId.set(null);
    this.setSelectedIds([objectId]);

    // Find and select the Konva node
    const node = this.konvaNodes.get(objectId);
    if (node) {
      this.selectKonvaNode(node);
    }
  }

  protected onDeleteObject(objectId: string, event: Event): void {
    event.stopPropagation();
    if (!this.mayChange(objectId)) return;
    this.canvasSelection.deleteObject(objectId);
    // The renderer detaches a deleted object from a group's handles itself.
    const remaining = this.selectedIds().filter(id => id !== objectId);
    if (remaining.length === 0) this.canvasSelection.clearSelection();
    this.setSelectedIds(remaining);
  }

  /**
   * Those of the objects that may be changed. What is locked or hidden can be
   * picked in the list, and it can become so while it is selected, here or by a
   * collaborator. It stays as it is, and a message says so.
   */
  private changeable(ids: readonly string[]): string[] {
    const changeable = this.canvasSelection.editableIds(ids);
    if (changeable.length < ids.length) {
      this.snackBar.open(
        this.transloco.translate('canvas.selectionProtected'),
        undefined,
        { duration: 4000 }
      );
    }
    return changeable;
  }

  private mayChange(objectId: string): boolean {
    return this.changeable([objectId]).length > 0;
  }

  /** What the context menu changes: the part of the selection that it may. */
  private callbacksForChange(): ContextMenuCallbacks {
    const ids = this.changeable(this.selectedIds());
    return { ...this.menuCallbacks, getSelectedIds: () => ids };
  }

  private deleteSelectedObjects(): void {
    const ids = this.changeable(this.selectedIds());
    if (ids.length === 0) return;
    this.canvasSelection.deleteObjects(ids);
    this.setSelectedIds([]);
    this.canvasSelection.clearSelection();
  }

  protected isObjectSelected(objectId: string): boolean {
    return this.selectedIds().includes(objectId);
  }

  /** Get icon for an object type */
  protected readonly getObjectIcon = getObjectIcon;

  /** Get a display label for an unnamed object */
  protected readonly getObjectLabel = (obj: CanvasObject): string =>
    getObjectLabel(obj, key => this.transloco.translate(key));

  /** Shortcut hints as this platform writes them, for the tooltips */
  protected readonly shortcuts = {
    undo: formatShortcutText('Mod-z', isMacPlatform()),
    redo: formatShortcutText('Mod-Shift-z', isMacPlatform()),
    zoomIn: formatShortcutText('Mod-+', isMacPlatform()),
    zoomOut: formatShortcutText('Mod--', isMacPlatform()),
    fitAll: formatShortcutText('Mod-0', isMacPlatform()),
  };

  // ─────────────────────────────────────────────────────────────────────────
  // Context Menu & Clipboard
  // ─────────────────────────────────────────────────────────────────────────

  /** Build the callback bag the context menu service needs. */
  private get menuCallbacks(): ContextMenuCallbacks {
    return {
      getSelectedIds: () => this.selectedIds(),
      setSelectedIds: ids => this.setSelectedIds(ids),
      ensureActiveLayer: () => this.ensureActiveLayer(),
      getViewportCenter: () => this.canvasRenderer.getViewportCenter(),
      getCanvasPointerPosition: () =>
        this.canvasRenderer.getCanvasPointerPosition(),
      getElementId: () => this.elementId(),
    };
  }

  /** Open the right-click context menu at the cursor position */
  protected onContextMenu(event: MouseEvent): void {
    if (!this.projectState.canWrite()) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    // A finger held down on Android, or a click with Ctrl on a Mac, asks for
    // the menu while it draws. It leaves nothing on the canvas then.
    this.handleDrawCancel();
    // The timer below may already have opened it for that finger.
    if (this.isMenuOpen()) return;
    this.openContextMenuAt(event.clientX, event.clientY);
  }

  /**
   * Whether the context menu is open. Lifting the finger that opened it is a
   * tap for Konva, which must not change the selection the menu is for.
   */
  private isMenuOpen(): boolean {
    return !!this.contextMenuTrigger()?.menuOpen;
  }

  /**
   * Touch has no right-click: a still press on the stage with the select tool
   * opens the context menu instead (pointer events fire before Konva's).
   */
  protected onStagePointerDown(event: PointerEvent): void {
    this.cancelLongPress();
    if (!this.projectState.canWrite()) return;
    if (event.pointerType !== 'touch') return;
    if (this.activeTool() !== 'select') return;
    const { clientX, clientY } = event;
    this.longPressStart = { x: clientX, y: clientY };
    this.longPressTimer = setTimeout(() => {
      this.longPressTimer = null;
      this.longPressStart = null;
      this.openContextMenuAt(clientX, clientY);
    }, LONG_PRESS_MS);
  }

  /** A moving finger is a drag or pan, not a long-press. */
  protected onStagePointerMove(event: PointerEvent): void {
    if (!this.longPressTimer || !this.longPressStart) return;
    const drift = Math.hypot(
      event.clientX - this.longPressStart.x,
      event.clientY - this.longPressStart.y
    );
    if (drift > LONG_PRESS_SLOP_PX) this.cancelLongPress();
  }

  protected cancelLongPress(): void {
    if (this.longPressTimer) clearTimeout(this.longPressTimer);
    this.longPressTimer = null;
    this.longPressStart = null;
  }

  private openContextMenuAt(clientX: number, clientY: number): void {
    this.canvasContextMenu.openAt(
      clientX,
      clientY,
      this.canvasRenderer.getCanvasPointerPosition()
    );
    this.canvasSelection.selectObjectAtPointer({
      // Inside a group, the menu is for the whole group.
      onSelect: id => {
        if (!this.groupSelection().includes(id)) this.onSelectObject(id);
      },
    });
    setTimeout(() => this.contextMenuTrigger()?.openMenu());
  }

  /** Copy the selected objects to the clipboard */
  protected onCopy(): void {
    this.canvasContextMenu.copy(this.menuCallbacks);
  }

  /** Cut the selected objects (copy + remove) */
  protected onCut(): void {
    this.canvasContextMenu.cut(this.callbacksForChange());
  }

  /** Paste from clipboard at the context menu position (or viewport center) */
  protected onPaste(): void {
    if (!this.clipboard() || !this.checkActiveLayerEditable()) return;
    this.canvasContextMenu.paste(this.menuCallbacks);
  }

  /** Duplicate the selected objects with a small offset */
  protected onDuplicateObject(): void {
    this.canvasContextMenu.duplicate(this.callbacksForChange());
  }

  /** Delete from context menu (no event arg needed) */
  protected onContextDelete(): void {
    this.deleteSelectedObjects();
  }

  /** The layer the selected objects share, or '' */
  protected getSelectedObjectLayerId(): string {
    return this.canvasContextMenu.getSelectedObjectLayerId(this.menuCallbacks);
  }

  /** Move the selected objects to a different layer */
  protected onSendToLayer(targetLayerId: string): void {
    this.canvasContextMenu.sendToLayer(
      targetLayerId,
      this.callbacksForChange()
    );
  }

  /** Reorder the selected object within its layer's z-order */
  protected onReorderObject(
    direction: 'front' | 'back' | 'forward' | 'backward'
  ): void {
    const id = this.selectedObjectId();
    if (!id || !this.mayChange(id)) return;
    this.canvasService.reorderObject(id, direction);
  }

  /** Let go of what is locked by itself, which only AI assistants do. */
  protected onUnlockObjects(): void {
    this.canvasService.updateObjects(
      this.lockedSelection().map(({ id }) => ({
        id,
        updates: { locked: false },
      }))
    );
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Export
  // ─────────────────────────────────────────────────────────────────────────

  protected exportAsPng(): void {
    this.reportExport(this.canvasExport.exportAsPng(this.exportName()));
  }

  /** Surface a failed raster export (oversized or unrenderable region). */
  private reportExport(ok: boolean): void {
    if (ok !== false) return;
    this.snackBar.open(
      this.transloco.translate('canvas.export.failed'),
      undefined,
      { duration: 5000 }
    );
  }

  protected exportAsHighResPng(): void {
    this.reportExport(this.canvasExport.exportAsHighResPng(this.exportName()));
  }

  protected async exportAsSvg(): Promise<void> {
    await this.canvasExport.exportAsSvg(this.exportName());
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Cleanup
  // ─────────────────────────────────────────────────────────────────────────

  private saveViewport(): void {
    if (!this.stage) return;
    const id = this.canvasId();
    if (!id) return;
    this.canvasService.saveViewport(id, {
      x: this.stage.x(),
      y: this.stage.y(),
      zoom: this.stage.scaleX(),
    });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Storage Helpers
  // ─────────────────────────────────────────────────────────────────────────

  private readLocalStorage(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  private writeLocalStorage(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* quota exceeded or unavailable */
    }
  }
}
