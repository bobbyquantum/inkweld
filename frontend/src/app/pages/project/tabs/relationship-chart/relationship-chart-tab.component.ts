import { BreakpointObserver } from '@angular/cdk/layout';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  type ElementRef,
  inject,
  InjectionToken,
  linkedSignal,
  type OnDestroy,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute } from '@angular/router';
import { TranslocoModule } from '@jsverse/transloco';
import { PublicProjectContextService } from '@services/core/public-project-context.service';
import { isLocalOrCloudMode } from '@services/core/storage-context.service';
import { ThemeService } from '@themes/theme.service';
import cytoscape from 'cytoscape';
import dagre from 'cytoscape-dagre';
import fcose from 'cytoscape-fcose';
import { map } from 'rxjs';

// Register Cytoscape layout extensions
cytoscape.use(fcose);
cytoscape.use(dagre);

import { DocumentBreadcrumbsComponent } from '@components/document-breadcrumbs/document-breadcrumbs.component';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { type RelationshipTypeDefinition } from '@models/element-ref.model';
import {
  mediaIdFromReference,
  safeMediaReferenceFilename,
} from '@utils/media-reference';

import { type Element, ElementType } from '../../../../../api-client';
import {
  ElementPickerDialogComponent,
  type ElementPickerDialogResult,
} from '../../../../dialogs/element-picker-dialog/element-picker-dialog.component';
import {
  type ChartGraphData,
  type ChartLayout,
  type ChartMode,
} from '../../../../models/relationship-chart.model';
import { LoggerService } from '../../../../services/core/logger.service';
import { SetupService } from '../../../../services/core/setup.service';
import { LocalStorageService } from '../../../../services/local/local-storage.service';
import { MediaSyncService } from '../../../../services/local/media-sync.service';
import { ProjectStateService } from '../../../../services/project/project-state.service';
import { RelationshipService } from '../../../../services/relationship/relationship.service';
import { RelationshipChartService } from '../../../../services/relationship-chart/relationship-chart.service';
import { WorldbuildingService } from '../../../../services/worldbuilding/worldbuilding.service';

/**
 * Makes a chart, which needs a real canvas. Unit tests put something else in
 * its place here: mocking the module fails as soon as another spec has loaded
 * this file.
 */
export const CREATE_CHART = new InjectionToken<
  (options: cytoscape.CytoscapeOptions) => cytoscape.Core
>('CREATE_CHART', { factory: () => cytoscape });

/** Color palette for node categories */
const CATEGORY_COLORS: Record<string, string> = {
  Character: '#5B8FF9',
  Location: '#5AD8A6',
  Document: '#E8684A',
  Faction: '#6DC8EC',
  Event: '#9270CA',
  Note: '#78D3F8',
};

const DEFAULT_NODE_COLOR = '#B0BEC5';

/** Auto-hide node labels when graph is larger than this */
const AUTO_LABEL_NODE_THRESHOLD = 50;
/** Auto-hide edge labels when graph is larger than this */
const AUTO_LABEL_EDGE_THRESHOLD = 30;
/** Delay (ms) after sidebar toggle before telling Cytoscape to resize */
const SIDEBAR_RESIZE_DELAY_MS = 250;

/** Zoom limit when fitting, so a chart of two or three elements isn't huge */
const FIT_MAX_ZOOM = 1.5;

/** Zoom limit for the user */
const MAX_ZOOM = 5;

/** Colours of the chart's labels, which sit directly on its background. */
interface ChartColors {
  text: string;
  background: string;
}

/** An exported image has a white background whatever the theme. */
const EXPORT_COLORS: ChartColors = { text: '#333', background: '#fff' };

/** The chart's stylesheet, with its labels shown or not. */
function chartStyle(
  labels: { nodes: boolean; edges: boolean },
  colors: ChartColors
): cytoscape.StylesheetStyle[] {
  return [
    {
      selector: 'node',
      style: {
        'background-color': 'data(color)',
        width: 'data(size)',
        height: 'data(size)',
        label: labels.nodes ? 'data(label)' : '',
        'font-size': '11px',
        'text-valign': 'bottom',
        'text-halign': 'center',
        'text-margin-y': 6,
        color: colors.text,
        'text-outline-color': colors.background,
        'text-outline-width': 2,
        'text-max-width': '100px',
        'text-wrap': 'ellipsis',
        'border-width': 0,
        'overlay-padding': '4px',
      },
    },
    {
      selector: 'node[imageUrl]',
      style: {
        'background-image': 'data(imageUrl)',
        'background-fit': 'cover',
        'background-clip': 'node',
        'border-width': 2,
        'border-color': 'data(color)',
      },
    },
    {
      selector: 'edge',
      style: {
        width: 1.5,
        'line-color': 'data(color)',
        'target-arrow-color': 'data(color)',
        'target-arrow-shape': 'triangle',
        'curve-style': 'bezier',
        'arrow-scale': 0.8,
        label: labels.edges ? 'data(label)' : '',
        'font-size': '10px',
        'text-rotation': 'autorotate',
        color: colors.text,
        'text-outline-color': colors.background,
        'text-outline-width': 2,
        opacity: 0.7,
      },
    },
    {
      selector: 'node:active, node:selected',
      style: {
        'border-width': 3,
        'border-color': colors.text,
        'overlay-opacity': 0.1,
      },
    },
    {
      selector: '.dimmed',
      style: {
        opacity: 0.15,
      },
    },
    {
      selector: '.highlighted',
      style: {
        opacity: 1,
        'z-index': 10,
      },
    },
  ];
}

@Component({
  selector: 'app-relationship-chart-tab',
  templateUrl: './relationship-chart-tab.component.html',
  styleUrls: ['./relationship-chart-tab.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TooltipAriaLabelDirective,
    MatButtonModule,
    MatButtonToggleModule,
    MatChipsModule,
    MatDialogModule,
    MatIconModule,
    MatMenuModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    TranslocoModule,
    DocumentBreadcrumbsComponent,
  ],
  providers: [
    // Each chart tab gets its own service instance so config never bleeds
    // between multiple open charts.
    RelationshipChartService,
  ],
})
export class RelationshipChartTabComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  protected readonly projectState = inject(ProjectStateService);
  private readonly publicContext = inject(PublicProjectContextService);
  private readonly chartService = inject(RelationshipChartService);
  private readonly relationshipService = inject(RelationshipService);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);
  private readonly localStorageService = inject(LocalStorageService);
  private readonly mediaSyncService = inject(MediaSyncService);
  private readonly setupService = inject(SetupService);
  private readonly logger = inject(LoggerService);
  private readonly worldbuildingService = inject(WorldbuildingService);
  private readonly themeService = inject(ThemeService);
  private readonly createChart = inject(CREATE_CHART);

  /** Reference to the chart container <div> */
  private readonly chartContainer =
    viewChild<ElementRef<HTMLDivElement>>('chartContainer');

  protected readonly elementId = signal<string>('');
  protected readonly elementName = signal<string>('Relationship Chart');

  /** Current layout mode */
  protected readonly layout = signal<ChartLayout>('force');

  /** Resolved image URLs for nodes (elementId → displayable URL) */
  protected readonly nodeImages = signal<Map<string, string>>(new Map());

  /** Whether a Cytoscape layout animation is running (exposed for tests) */
  protected readonly layoutRunning = signal(false);

  /** Incremented on each loadNodeImages call; stale async results are discarded */
  private imageLoadGeneration = 0;

  /** Which labels the rendered chart shows */
  private labelOptions = { nodes: true, edges: true };

  /** Whether the chart has any data to show */
  protected readonly hasData = computed(() => {
    const data = this.chartService.graphData();
    return data !== null && data.nodes.length > 0;
  });

  private readonly isPhone = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 759px)')
      .pipe(map(({ matches }) => matches)),
    { requireSync: true }
  );

  /**
   * Whether the sidebar panel is open (persisted in localStorage). It is
   * tucked away on a phone, also on one that has just been turned, as it
   * would cover most of the graph.
   */
  protected readonly sidebarOpen = linkedSignal(
    () =>
      !this.isPhone() && this.readLocalStorage('chartSidebarOpen') !== 'false'
  );

  /** Current chart mode */
  protected readonly mode = computed<ChartMode>(() => {
    const config = this.chartService.activeConfig();
    return config?.filters.mode ?? 'curated';
  });

  /** Currently focused element ID (drives BFS depth filter) */
  protected readonly focusElementId = signal<string | null>(null);

  /** Max BFS depth when focus mode is active */
  protected readonly maxDepth = signal<number>(3);

  /** Display name of the focused element */
  protected readonly focusElementName = computed<string>(() => {
    const id = this.focusElementId();
    if (!id) return '';
    return this.projectState.elements().find(e => e.id === id)?.name ?? id;
  });

  /** User label-visibility override; null = auto-decide from graph size */
  protected readonly showLabelsOverride = signal<boolean | null>(null);

  /** Effective show-labels value (user override or auto threshold) */
  protected readonly effectiveShowLabels = computed<boolean>(() => {
    const override = this.showLabelsOverride();
    if (override !== null) return override;
    return (
      (this.chartService.graphData()?.nodes.length ?? 0) <=
      AUTO_LABEL_NODE_THRESHOLD
    );
  });

  /** Whether orphans are currently shown */
  protected readonly showOrphans = computed<boolean>(
    () => this.chartService.activeConfig()?.filters.showOrphans ?? false
  );

  /** Worldbuilding schema IDs available in the project (for 'all' mode filter) */
  protected readonly availableSchemas = computed<string[]>(() => {
    const schemas = new Set<string>();
    for (const el of this.projectState.elements()) {
      if (el.type === ElementType.Worldbuilding && el.schemaId) {
        schemas.add(el.schemaId);
      }
    }
    return Array.from(schemas).sort((a, b) => a.localeCompare(b));
  });

  /** Currently active schema filter IDs (empty = all schemas shown) */
  protected readonly activeSchemaIds = computed<Set<string>>(
    () => new Set(this.chartService.activeConfig()?.filters.schemaIds ?? [])
  );

  /** Elements currently included in curated mode */
  protected readonly includedElements = computed<Element[]>(() => {
    const config = this.chartService.activeConfig();
    const allElements = this.projectState.elements();
    if (!config?.filters.includedElementIds?.length) return [];
    const idSet = new Set(config.filters.includedElementIds);
    return allElements.filter(e => idSet.has(e.id));
  });

  /**
   * Relationship types that actually appear on the current chart's elements.
   * Computed from raw relationships (ignoring type filter) so that toggling
   * a type off doesn't remove it from the sidebar.
   */
  protected readonly allRelationshipTypes = computed<
    RelationshipTypeDefinition[]
  >(() => {
    const allTypes = this.relationshipService.allTypes();
    const allRelationships = this.relationshipService.relationships();
    const config = this.chartService.activeConfig();
    if (!config || allRelationships.length === 0) return [];

    // Determine the set of element IDs currently on the chart
    const elements = this.projectState.elements();
    let elementIdSet: Set<string>;
    if (config.filters.mode === 'curated') {
      elementIdSet = new Set(config.filters.includedElementIds ?? []);
    } else {
      // 'all' mode: every non-folder, non-chart, non-canvas element
      elementIdSet = new Set(
        elements
          .filter(
            e =>
              e.type !== ElementType.Folder &&
              e.type !== ElementType.RelationshipChart &&
              e.type !== ElementType.Canvas &&
              e.type !== ElementType.Timeline
          )
          .map(e => e.id)
      );
    }

    // Collect type IDs from relationships where both endpoints are on the chart
    const relevantTypeIds = new Set<string>();
    for (const rel of allRelationships) {
      if (
        elementIdSet.has(rel.sourceElementId) &&
        elementIdSet.has(rel.targetElementId)
      ) {
        relevantTypeIds.add(rel.relationshipTypeId);
      }
    }

    return allTypes.filter(t => relevantTypeIds.has(t.id));
  });

  /** Currently active relationship type filter IDs */
  protected readonly activeRelTypeIds = computed<Set<string>>(() => {
    const config = this.chartService.activeConfig();
    return new Set(config?.filters.relationshipTypeIds ?? []);
  });

  /** Whether a relationship type is included (empty filter = all included) */
  protected isRelTypeActive(typeId: string): boolean {
    const ids = this.activeRelTypeIds();
    return ids.size === 0 || ids.has(typeId);
  }

  /** The Cytoscape core instance */
  private cy: cytoscape.Core | null = null;

  /** Track if chart has been initialized at least once */
  private initialized = false;

  constructor() {
    // Keep the tab title in sync with the underlying element.
    effect(() => {
      const elements = this.projectState.elements();
      const id = this.elementId();
      if (!id) return;

      const element = elements.find(e => e.id === id);
      if (!element) return;

      // Update element name (may not have been available on first attempt)
      this.elementName.set(element.name);
    });

    // Drive chart UI state from active config so remote updates apply live.
    effect(() => {
      const id = this.elementId();
      const config = this.chartService.activeConfig();
      if (!id || !config || config.elementId !== id) return;

      this.layout.set(config.layout);
      this.focusElementId.set(config.filters.focusElementId ?? null);
      this.maxDepth.set(config.filters.maxDepth ?? 3);
    });

    // React to graph data changes and rebuild the Cytoscape graph.
    // Reading chartContainer() ensures this effect re-runs when the DOM
    // element appears (e.g. when hasData flips from false to true).
    effect(() => {
      const graphData = this.chartService.graphData();
      const container = this.chartContainer();
      const currentLayout = this.layout();
      const images = this.nodeImages();
      const showLabels = this.effectiveShowLabels();

      if (!graphData) {
        return;
      }

      if (!container) {
        this.logDebug(
          'Graph data is ready but chart container is not mounted yet',
          {
            tabId: this.elementId(),
            nodes: graphData.nodes.length,
            edges: graphData.edges.length,
            layout: currentLayout,
          }
        );
        return;
      }

      const id = this.elementId();
      const saved = id ? this.chartService.loadLocalState(id) : null;
      const savedPositionCount = Object.keys(saved?.nodePositions ?? {}).length;

      this.logDebug('Rendering chart graph', {
        tabId: id,
        layout: currentLayout,
        nodes: graphData.nodes.length,
        edges: graphData.edges.length,
        nodeImages: images.size,
        showLabels,
        savedPositions: savedPositionCount,
      });

      this.renderGraph(
        graphData,
        currentLayout,
        images,
        showLabels,
        saved?.nodePositions ?? {}
      );
    });

    // Load element images when graph data changes
    effect(() => {
      const graphData = this.chartService.graphData();
      if (graphData) {
        void this.loadNodeImages(graphData);
      }
    });

    // Labels are painted on a <canvas>, so a theme change has to recolour them.
    // Wait for the theme's class to reach the page.
    this.themeService
      .getCurrentTheme()
      .pipe(takeUntilDestroyed())
      .subscribe(() => setTimeout(() => this.applyThemeColors()));

    // Blob URLs returned by LocalStorageService.getMediaUrl are owned by that
    // service's shared cache (revoked on project close via revokeProjectUrls).
    // Revoking them here would leave dead URLs in the cache for every other
    // consumer, so the chart deliberately does not revoke on destroy.
  }

  ngOnInit(): void {
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        const tabId = params.get('tabId') || '';
        this.elementId.set(tabId);
        this.initialized = false;

        // Reset per-chart UI state
        this.focusElementId.set(null);
        this.maxDepth.set(3);
        this.showLabelsOverride.set(null);

        // Destroy previous Cytoscape instance
        this.destroyCytoscape();

        // Find element name
        const element = this.projectState.elements().find(e => e.id === tabId);
        if (element) {
          this.elementName.set(element.name);
        }

        this.logDebug('Initializing relationship chart tab', {
          tabId,
          mode: this.setupService.getMode(),
          elementFound: Boolean(element),
          elementName: element?.name ?? null,
          availableElements: this.projectState.elements().length,
        });

        // Load chart config
        const config = this.chartService.loadConfig(tabId);
        this.layout.set(config.layout);

        this.logDebug('Loaded relationship chart config', {
          tabId,
          layout: config.layout,
          mode: config.filters.mode,
          includedElements: config.filters.includedElementIds.length,
          relationshipTypeFilters: config.filters.relationshipTypeIds.length,
          schemaFilters: config.filters.schemaIds.length,
          showOrphans: config.filters.showOrphans,
          hasSavedFocus: Boolean(config.filters.focusElementId),
        });

        // Sync focus state from persisted config
        if (config.filters.focusElementId) {
          this.focusElementId.set(config.filters.focusElementId);
          this.maxDepth.set(config.filters.maxDepth ?? 3);
        }
      });
  }

  ngOnDestroy(): void {
    // Save node positions before the Cytoscape instance is torn down
    this.saveLocalState();

    // Release active config so a future chart tab starts clean
    this.chartService.clearActiveConfig();

    // Destroy the Cytoscape instance
    this.destroyCytoscape();
  }

  /** Switch layout mode */
  protected onLayoutChange(layout: ChartLayout): void {
    this.layout.set(layout);
    this.chartService.setLayout(layout);
    // Clear saved positions — they're layout-specific and would misplace nodes
    // if, say, force-layout coords were applied to a circular layout.
    const id = this.elementId();
    if (id) this.chartService.saveLocalState(id, { nodePositions: {} });
  }

  /** Toggle orphan visibility */
  protected toggleOrphans(): void {
    const config = this.chartService.activeConfig();
    if (!config) return;
    this.chartService.setFilters({
      ...config.filters,
      showOrphans: !config.filters.showOrphans,
    });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Sidebar: Element & Relationship Type Management
  // ─────────────────────────────────────────────────────────────────────────

  /** Toggle sidebar visibility */
  protected toggleSidebar(): void {
    this.sidebarOpen.update(v => {
      const next = !v;
      this.writeLocalStorage('chartSidebarOpen', String(next));
      return next;
    });
    // Let Cytoscape know the container resized
    setTimeout(() => this.cy?.resize(), SIDEBAR_RESIZE_DELAY_MS);
  }

  /** Switch between curated and all mode */
  protected onModeChange(mode: ChartMode): void {
    this.chartService.setMode(mode);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Focus Mode
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Set the focus element for BFS depth-limited display.
   * Clicking the same node a second time clears focus.
   */
  protected setFocusElement(elementId: string): void {
    if (this.focusElementId() === elementId) {
      this.clearFocus();
      return;
    }
    this.focusElementId.set(elementId);
    this.chartService.setFocusElement(elementId, this.maxDepth());
  }

  /** Clear focus mode and show all elements again */
  protected clearFocus(): void {
    this.focusElementId.set(null);
    this.chartService.setFocusElement(null);
  }

  /** Maximum allowed focus depth */
  private static readonly MAX_FOCUS_DEPTH = 5;

  /** Update the BFS traversal depth while in focus mode */
  protected onMaxDepthChange(event: Event): void {
    const raw = Number.parseInt((event.target as HTMLInputElement).value, 10);
    const depth = Math.min(
      Math.max(1, Number.isNaN(raw) ? 3 : raw),
      RelationshipChartTabComponent.MAX_FOCUS_DEPTH
    );
    this.maxDepth.set(depth);
    const focusId = this.focusElementId();
    if (focusId) {
      this.chartService.setFocusElement(focusId, depth);
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Label Visibility
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Toggle label visibility between on, off, and auto (default).
   * Auto shows labels when the graph has ≤ AUTO_LABEL_NODE_THRESHOLD nodes.
   */
  protected toggleLabels(): void {
    const current = this.showLabelsOverride();
    // Cycle: auto → on → off → auto
    if (current === null) {
      this.showLabelsOverride.set(true);
    } else if (current === true) {
      this.showLabelsOverride.set(false);
    } else {
      this.showLabelsOverride.set(null);
    }
  }

  /** Human-readable label for the current label-display state */
  /** Translation key for the label-visibility toggle's current state. */
  protected get labelsButtonKey(): string {
    const override = this.showLabelsOverride();
    if (override === null) return 'relationships.chart.labelsAuto';
    return override
      ? 'relationships.chart.labelsOn'
      : 'relationships.chart.labelsOff';
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Schema Filters ('all' mode)
  // ─────────────────────────────────────────────────────────────────────────

  /** Convert a schema ID like 'character-v1' to 'Character' */
  protected getSchemaLabel(schemaId: string): string {
    return schemaId
      .replace(/-v\d+$/, '')
      .replaceAll('-', ' ')
      .replaceAll(/\b\w/g, c => c.toUpperCase());
  }

  /** Whether a schema is included (empty filter = all schemas shown) */
  protected isSchemaActive(schemaId: string): boolean {
    const ids = this.activeSchemaIds();
    return ids.size === 0 || ids.has(schemaId);
  }

  /** Toggle a worldbuilding schema filter */
  protected toggleSchema(schemaId: string): void {
    const config = this.chartService.activeConfig();
    if (!config) return;
    const current = config.filters.schemaIds ?? [];
    const included = current.includes(schemaId);
    this.chartService.setFilters({
      ...config.filters,
      schemaIds: included
        ? current.filter(id => id !== schemaId)
        : [...current, schemaId],
    });
  }

  /** Clear all schema filters (show all schemas) */
  protected clearSchemaFilters(): void {
    const config = this.chartService.activeConfig();
    if (!config) return;
    this.chartService.setFilters({ ...config.filters, schemaIds: [] });
  }

  /** Open the element picker dialog to add elements */
  protected openAddElements(): void {
    if (!this.projectState.canWrite()) return;
    const config = this.chartService.activeConfig();
    const existingIds = config?.filters.includedElementIds ?? [];

    const dialogRef = this.dialog.open(ElementPickerDialogComponent, {
      width: '480px',
      maxHeight: '80vh',
      data: {
        title: 'Add Elements to Chart',
        subtitle: 'Select elements to include in this relationship chart.',
        maxSelections: 100,
        excludeIds: existingIds,
        excludeTypes: [
          ElementType.Folder,
          ElementType.RelationshipChart,
          ElementType.Canvas,
          ElementType.Timeline,
        ],
      },
    });

    dialogRef.afterClosed().subscribe((result: ElementPickerDialogResult) => {
      if (result?.elements?.length) {
        this.chartService.addElements(result.elements.map(e => e.id));
      }
    });
  }

  /** Remove an element from the curated list */
  protected removeElement(elementId: string): void {
    if (!this.projectState.canWrite()) return;
    this.chartService.removeElement(elementId);
  }

  /** Toggle a relationship type in the filter */
  protected toggleRelType(typeId: string): void {
    this.chartService.toggleRelationshipType(typeId);
  }

  /** Show all relationship types (clear the filter) */
  protected showAllRelTypes(): void {
    const config = this.chartService.activeConfig();
    if (!config) return;
    this.chartService.setFilters({
      ...config.filters,
      relationshipTypeIds: [],
    });
  }

  /** Get the schema icon for an element */
  protected getElementIcon(element: Element): string {
    if (element.metadata?.['icon']) return element.metadata['icon'];
    if (!element.schemaId) {
      if (element.type === ElementType.Item) return 'description';
      return 'category';
    }
    const schema = element.schemaId.replace(/-v\d+$/, '').toLowerCase();
    switch (schema) {
      case 'character':
        return 'person';
      case 'location':
        return 'place';
      case 'item':
      case 'wb-item':
        return 'inventory_2';
      case 'faction':
        return 'groups';
      case 'event':
        return 'event';
      case 'concept':
        return 'lightbulb';
      default:
        return 'category';
    }
  }

  /** The whole chart as a PNG data URL, dark on white in either theme. */
  private renderPng(cy: cytoscape.Core, scale: number): string {
    cy.style(chartStyle(this.labelOptions, EXPORT_COLORS));
    try {
      return cy.png({ full: true, scale, bg: EXPORT_COLORS.background });
    } finally {
      this.applyThemeColors();
    }
  }

  /** Recolour the labels for the current theme. */
  private applyThemeColors(): void {
    const container = this.chartContainer()?.nativeElement;
    if (!this.cy || !container) return;
    this.cy.style(chartStyle(this.labelOptions, this.themeColors(container)));
  }

  /** The theme's colours as the browser resolves them on the chart area. */
  private themeColors(container: HTMLElement): ChartColors {
    const style = getComputedStyle(container);
    return {
      text: style.color || EXPORT_COLORS.text,
      background: style.backgroundColor || EXPORT_COLORS.background,
    };
  }

  /** Export chart as PNG */
  protected exportAsPng(): void {
    if (!this.cy) return;
    const dataUrl = this.renderPng(this.cy, 2);
    const link = document.createElement('a');
    link.download = `${this.elementName()}.png`;
    link.href = dataUrl;
    link.click();
  }

  /** Export chart as high-resolution PNG (3x scale) */
  protected exportAsHighResPng(): void {
    if (!this.cy) return;
    const dataUrl = this.renderPng(this.cy, 3);
    const link = document.createElement('a');
    link.download = `${this.elementName()}-highres.png`;
    link.href = dataUrl;
    link.click();
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Cytoscape Graph Rendering
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Render the Cytoscape graph. Destroys the old instance and creates fresh.
   */
  private renderGraph(
    data: ChartGraphData,
    layout: ChartLayout,
    images: Map<string, string>,
    showLabels: boolean,
    savedPositions: Record<string, { x: number; y: number }>
  ): void {
    const container = this.chartContainer()?.nativeElement;
    if (!container) return;

    const hasSavedPositions = Object.keys(savedPositions).length > 0;
    const showEdgeLabels =
      showLabels && data.edges.length <= AUTO_LABEL_EDGE_THRESHOLD;

    // Build Cytoscape elements
    const maxRelCount = Math.max(
      1,
      ...data.nodes.map(n => n.relationshipCount)
    );

    const cyNodes: cytoscape.ElementDefinition[] = data.nodes.map(node => {
      const savedPos = savedPositions[node.id];
      const color = CATEGORY_COLORS[node.category] || DEFAULT_NODE_COLOR;
      const imageUrl = images.get(node.id);
      const size = this.getNodeSize(node.relationshipCount, maxRelCount);

      return {
        group: 'nodes' as const,
        data: {
          id: node.id,
          label: node.name,
          category: node.category,
          color,
          ...(imageUrl ? { imageUrl } : {}),
          size,
          relationshipCount: node.relationshipCount,
          type: node.type,
        },
        position: savedPos ? { x: savedPos.x, y: savedPos.y } : undefined,
      };
    });

    const cyEdges: cytoscape.ElementDefinition[] = data.edges.map(edge => ({
      group: 'edges' as const,
      data: {
        id: `${edge.source}-${edge.target}-${edge.relationshipId}`,
        source: edge.source,
        target: edge.target,
        label: edge.label,
        color: edge.color || '#999',
        note: edge.note || '',
      },
    }));

    this.labelOptions = { nodes: showLabels, edges: showEdgeLabels };

    // Destroy old instance and create fresh
    this.destroyCytoscape();

    try {
      this.cy = this.createChart({
        container,
        elements: [...cyNodes, ...cyEdges],
        style: chartStyle(this.labelOptions, this.themeColors(container)),
        layout: { name: 'preset' },
        minZoom: 0.1,
        // Raised once the chart has been fitted
        maxZoom: FIT_MAX_ZOOM,
      });
    } catch (e) {
      // Cytoscape requires a real canvas renderer; degrade gracefully in
      // environments where canvas is unavailable (e.g. jsdom/unit tests).
      this.logger.warn('RelationshipChart', 'Cytoscape initialization failed', {
        tabId: this.elementId(),
        nodes: data.nodes.length,
        edges: data.edges.length,
        layout,
        error: e,
      });
      return;
    }

    this.logDebug('Cytoscape initialized', {
      tabId: this.elementId(),
      nodes: data.nodes.length,
      edges: data.edges.length,
      layout,
      hasSavedPositions,
      nodeImages: images.size,
    });

    // Track layout activity on the chart-area element so tests can
    // synchronize on `data-layout-running` instead of fixed delays.
    // Registered before the first layout runs, or its start would be missed.
    this.registerLayoutActivityHandlers(this.cy);

    // Run layout (unless restoring saved positions)
    if (hasSavedPositions) {
      this.cy.fit(undefined, 40);
      this.cy.maxZoom(MAX_ZOOM);
    } else {
      this.cy.one('layoutstop', event => event.cy.maxZoom(MAX_ZOOM));
      const layoutOpts = this.getLayoutOptions(layout, data.nodes.length);
      this.cy.layout(layoutOpts).run();
    }

    // ── Interactivity ──────────────────────────────────────────────────

    // Click node → focus mode
    this.cy.on('tap', 'node', event => {
      const node = event.target as cytoscape.NodeSingular;
      this.setFocusElement(node.id());
    });

    // Hover → highlight adjacency
    this.cy.on('mouseover', 'node', event => {
      const node = event.target as cytoscape.NodeSingular;
      const neighbourhood = node.closedNeighborhood();
      this.cy?.elements().addClass('dimmed');
      neighbourhood.removeClass('dimmed').addClass('highlighted');
    });

    this.cy.on('mouseout', 'node', () => {
      this.cy?.elements().removeClass('dimmed').removeClass('highlighted');
    });

    // Drag end → save positions
    this.cy.on('dragfree', 'node', () => {
      this.saveLocalState();
    });

    this.initialized = true;
  }

  /**
   * Flip the layoutRunning signal from Cytoscape's layout lifecycle events so
   * the DOM exposes a `data-layout-running` attribute tests can await.
   */
  private registerLayoutActivityHandlers(cy: cytoscape.Core): void {
    cy.on('layoutstart', () => this.layoutRunning.set(true));
    cy.on('layoutstop', () => this.layoutRunning.set(false));
  }

  /**
   * Get layout options for the requested layout algorithm.
   */
  private getLayoutOptions(
    layout: ChartLayout,
    nodeCount: number
  ): cytoscape.LayoutOptions {
    switch (layout) {
      case 'force':
        return {
          name: 'fcose',
          animate: true,
          animationDuration: 500,
          nodeSeparation: 80,
          idealEdgeLength: Math.max(80, 200 - nodeCount * 2),
          nodeRepulsion: () => Math.max(4500, nodeCount * 200),
          gravity: 0.25,
          gravityRange: 1.5,
          quality: 'default',
          randomize: true,
        } as cytoscape.LayoutOptions;

      case 'hierarchical':
        return {
          name: 'dagre',
          rankDir: 'TB',
          spacingFactor: 1.5,
          animate: true,
          animationDuration: 500,
          nodeSep: 50,
          rankSep: 80,
        } as cytoscape.LayoutOptions;

      case 'circular':
        return {
          name: 'circle',
          animate: true,
          animationDuration: 500,
          padding: 40,
          spacingFactor: 1.2,
        };

      case 'grid':
        return {
          name: 'grid',
          animate: true,
          animationDuration: 500,
          padding: 30,
          avoidOverlap: true,
          condense: true,
          spacingFactor: 1.2,
        };

      case 'concentric':
        return {
          name: 'concentric',
          animate: true,
          animationDuration: 500,
          padding: 40,
          minNodeSpacing: 40,
          concentric: (node: cytoscape.NodeSingular) => node.degree(false),
          levelWidth: () => 2,
        };

      default:
        return {
          name: 'fcose',
          animate: false,
        } as cytoscape.LayoutOptions;
    }
  }

  /**
   * Calculate node size based on relationship count.
   * Range: 20–60px, scaled relative to the most-connected node.
   */
  private getNodeSize(count: number, maxCount: number): number {
    const min = 20;
    const max = 60;
    const ratio = count / maxCount;
    return min + ratio * (max - min);
  }

  /** Clean up the Cytoscape instance */
  private destroyCytoscape(): void {
    if (this.cy) {
      this.cy.destroy();
      this.cy = null;
    }
  }

  private logDebug(event: string, details: Record<string, unknown> = {}): void {
    this.logger.debug('RelationshipChart', event, details);
  }

  private getImageSourceKind(imageUrl: string | null | undefined): string {
    if (!imageUrl) {
      return 'none';
    }

    if (imageUrl.startsWith('data:')) {
      return 'data';
    }

    if (imageUrl.startsWith('media://')) {
      return 'media';
    }

    if (imageUrl.startsWith('http://') || imageUrl.startsWith('https://')) {
      return 'http';
    }

    return 'other';
  }

  private summarizeImageSources(
    images: Record<string, string | null>
  ): Record<string, number> {
    const summary: Record<string, number> = {};
    for (const imageUrl of Object.values(images)) {
      const kind = this.getImageSourceKind(imageUrl);
      summary[kind] = (summary[kind] ?? 0) + 1;
    }
    return summary;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Node Image Loading
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Load identity images for worldbuilding nodes.
   * In local mode, reads directly from the local Yjs identity maps.
   * In online mode, uses the batch API endpoint.
   * Uses a generation counter so a stale async result never overwrites
   * a newer one when the graph changes while images are still loading.
   */
  private async loadNodeImages(data: ChartGraphData): Promise<void> {
    const generation = ++this.imageLoadGeneration;
    const project = this.projectState.project();
    if (!project) {
      this.logDebug('Skipping node image load because project state is empty', {
        generation,
        tabId: this.elementId(),
      });
      return;
    }

    const worldbuildingIds = data.nodes
      .filter(n => n.type === ElementType.Worldbuilding)
      .map(n => n.id);

    if (worldbuildingIds.length === 0) {
      this.logDebug(
        'Skipping node image load because graph has no worldbuilding nodes',
        {
          generation,
          tabId: this.elementId(),
          totalNodes: data.nodes.length,
        }
      );
      return;
    }

    const mode = this.setupService.getMode();
    this.logDebug('Starting node image load', {
      generation,
      tabId: this.elementId(),
      mode,
      project: `${project.username}/${project.slug}`,
      totalNodes: data.nodes.length,
      worldbuildingNodes: worldbuildingIds.length,
    });

    try {
      const images: Record<string, string | null> =
        await this.loadNodeImagesFromYjs(
          worldbuildingIds,
          project.username,
          project.slug
        );

      const imageIds = Object.entries(images)
        .filter(([, rawUrl]) => Boolean(rawUrl))
        .map(([elementId]) => elementId);

      this.logDebug('Fetched raw node image references', {
        generation,
        tabId: this.elementId(),
        mode,
        requestedNodes: worldbuildingIds.length,
        imagesFound: imageIds.length,
        imageSourceKinds: this.summarizeImageSources(images),
        imageIds,
      });

      // Bail if a newer graph render has already started loading its own images
      if (generation !== this.imageLoadGeneration) {
        this.logDebug('Discarding stale raw node image results', {
          generation,
          latestGeneration: this.imageLoadGeneration,
          tabId: this.elementId(),
        });
        return;
      }

      const resolved = new Map<string, string>();

      await Promise.all(
        Object.entries(images).map(async ([elementId, rawUrl]) => {
          if (!rawUrl) return;
          const displayUrl = await this.resolveImageUrl(
            rawUrl,
            project.username,
            project.slug
          );
          if (displayUrl) {
            resolved.set(elementId, displayUrl);
          }
        })
      );

      // One final staleness check after the parallel image fetches
      if (generation !== this.imageLoadGeneration) {
        this.logDebug('Discarding stale resolved node image results', {
          generation,
          latestGeneration: this.imageLoadGeneration,
          tabId: this.elementId(),
          resolvedImages: resolved.size,
        });
        return;
      }

      this.logDebug('Resolved node images', {
        generation,
        tabId: this.elementId(),
        resolvedImages: resolved.size,
        resolvedIds: Array.from(resolved.keys()),
      });

      this.nodeImages.set(resolved);
    } catch (err) {
      // Image loading is best-effort; chart still works without images
      this.logger.warn('RelationshipChart', 'Failed to load node images', err);
    }
  }

  /**
   * Load identity images from local Yjs stores (for local/offline mode).
   */
  private async loadNodeImagesFromYjs(
    elementIds: string[],
    username: string,
    slug: string
  ): Promise<Record<string, string | null>> {
    this.logDebug('Loading node images from Yjs identity data', {
      tabId: this.elementId(),
      project: `${username}/${slug}`,
      elementCount: elementIds.length,
      elementIds,
    });

    const images: Record<string, string | null> = {};
    await Promise.all(
      elementIds.map(async elementId => {
        const identity = await this.worldbuildingService.getIdentityData(
          elementId,
          username,
          slug
        );
        images[elementId] = identity.image ?? null;
      })
    );
    return images;
  }

  /**
   * Resolve a raw image URL to a displayable URL.
   * Handles data: URLs (pass-through), media:// URLs (local IndexedDB), and HTTP URLs.
   * On local miss, triggers a media sync and retries once.
   */
  private resolveImageUrl(
    imageUrl: string,
    username: string,
    slug: string
  ): Promise<string | null> {
    if (imageUrl.startsWith('media://')) {
      return this.resolveMediaUrl(imageUrl, username, slug);
    }

    // Pass through only schemes the browser can load. A raw `media:img-...`
    // (the prose-image form) or any other scheme would otherwise be handed
    // to Cytoscape as a node background and blocked by the deployed CSP.
    return Promise.resolve(
      /^(https?:|blob:|data:)/i.test(imageUrl) ? imageUrl : null
    );
  }

  /**
   * Resolve a media:// URL by looking up in local IndexedDB.
   * On cache miss, triggers a server sync and retries once. A filename that
   * is not a single plain path segment resolves to no image.
   */
  private async resolveMediaUrl(
    imageUrl: string,
    username: string,
    slug: string
  ): Promise<string | null> {
    const filename = safeMediaReferenceFilename(imageUrl);
    if (!filename) return null;
    const mediaId = mediaIdFromReference(imageUrl);
    const projectKey = `${username}/${slug}`;

    // Try local IndexedDB first
    const localUrl = await this.localStorageService.getMediaUrl(
      projectKey,
      mediaId
    );
    if (localUrl) {
      return localUrl;
    }

    this.logDebug('Media image missing from local cache, attempting sync', {
      tabId: this.elementId(),
      project: projectKey,
      mediaId,
      filename,
    });

    // Not found locally — trigger a sync and retry once
    if (!isLocalOrCloudMode(this.setupService.getMode())) {
      return this.resolveMediaUrlWithSync(projectKey, mediaId, filename);
    }

    return null;
  }

  /**
   * Attempt to resolve a media URL by syncing from the server and retrying.
   */
  private async resolveMediaUrlWithSync(
    projectKey: string,
    mediaId: string,
    filename: string
  ): Promise<string | null> {
    if (this.publicContext.active()) return null;
    try {
      await this.mediaSyncService.downloadAllFromServer(projectKey);
      const retryUrl = await this.localStorageService.getMediaUrl(
        projectKey,
        mediaId
      );
      if (retryUrl) {
        return retryUrl;
      }

      this.logDebug('Media image still missing after sync', {
        tabId: this.elementId(),
        project: projectKey,
        mediaId,
        filename,
      });
    } catch (error) {
      this.logger.warn(
        'RelationshipChart',
        'Media sync failed while resolving node image',
        error
      );
    }

    return null;
  }

  /** Save node positions and persist to localStorage via the service */
  private saveLocalState(): void {
    const id = this.elementId();
    if (!id || !this.cy) return;
    const nodePositions = this.extractNodePositions();
    this.chartService.saveLocalState(id, { nodePositions });
  }

  /**
   * Extract pixel-space node positions from the Cytoscape instance.
   */
  private extractNodePositions(): Record<string, { x: number; y: number }> {
    if (!this.cy) return {};
    const positions: Record<string, { x: number; y: number }> = {};
    this.cy.nodes().forEach(node => {
      const pos = node.position();
      positions[node.id()] = { x: pos.x, y: pos.y };
    });
    return positions;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Storage Helpers
  // ─────────────────────────────────────────────────────────────────────────

  /** Safe localStorage read — returns null when storage is unavailable. */
  private readLocalStorage(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  /** Safe localStorage write — silently ignores when storage is unavailable. */
  private writeLocalStorage(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* Storage unavailable (e.g. private browsing quota exceeded) */
    }
  }
}
