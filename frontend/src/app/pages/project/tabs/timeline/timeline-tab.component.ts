import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  type ElementRef,
  inject,
  Injector,
  type OnDestroy,
  type OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import { DocumentBreadcrumbsComponent } from '@components/document-breadcrumbs/document-breadcrumbs.component';
import { TabPresenceIndicatorComponent } from '@components/tab-presence-indicator/tab-presence-indicator.component';
import { TimelineAutoBuildDialogComponent } from '@dialogs/timeline-auto-build-dialog/timeline-auto-build-dialog.component';
import {
  type AutoBuildDialogData,
  type AutoBuildDialogResult,
} from '@dialogs/timeline-auto-build-dialog/timeline-auto-build-dialog.models';
import {
  TimelineEraDialogComponent,
  type TimelineEraDialogData,
  type TimelineEraDialogResult,
} from '@dialogs/timeline-era-dialog/timeline-era-dialog.component';
import {
  TimelineEventDialogComponent,
  type TimelineEventDialogData,
  type TimelineEventDialogResult,
} from '@dialogs/timeline-event-dialog/timeline-event-dialog.component';
import {
  TimelineTrackColorDialogComponent,
  type TimelineTrackColorDialogData,
} from '@dialogs/timeline-track-color-dialog/timeline-track-color-dialog.component';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  absoluteToTimePoint,
  formatTimePoint,
  type TimePoint,
  type TimeSystem,
  zeroTimePoint,
} from '@models/time-system';
import {
  pickNextColor,
  type TimelineEra,
  type TimelineEvent,
  type TimelineTrack,
} from '@models/timeline.model';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { LoggerService } from '@services/core/logger.service';
import { PresenceService } from '@services/presence/presence.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { TimeSystemLibraryService } from '@services/timeline/time-system-library.service';
import { TimelineService } from '@services/timeline/timeline.service';
import { openFormDialog } from '@utils/form-dialog';
import { type DragKind, dragRange } from '@utils/timeline/drag';
import {
  CLUSTER_WIDTH,
  layoutTrack,
  type PlacedItem,
  stackSpans,
  type TrackLayout,
} from '@utils/timeline/layout';
import { buildRuler, floorToStep, snapStep } from '@utils/timeline/ruler';
import { textWidth } from '@utils/timeline/text-width';
import {
  centerOn,
  contentRange,
  defaultTopValue,
  fitRange,
  initialRange,
  itemRange,
  MAX_TICK_PX,
  panBy,
  type TickRange,
  tickToX,
  type TimelineViewport,
  visibleRange,
  xToTick,
  zoomAt,
} from '@utils/timeline/viewport';
import { firstValueFrom } from 'rxjs';

import { EraImagesService } from './era-images.service';
import { TimelineEventListComponent } from './event-list/timeline-event-list.component';
import {
  TimelineItemCardComponent,
  type TimelineItemDetails,
} from './item-card/timeline-item-card.component';
import { TimelineOverviewComponent } from './overview/timeline-overview.component';

/** Height of one row of events. */
const LANE_HEIGHT = 32;
const TRACK_PADDING = 8;
/**
 * Rows a track may have before events are gathered into "+N" chips. Events at
 * the same time get more, and so do all events at the closest zoom.
 */
const MAX_LANES = 6;
const COLLAPSED_HEIGHT = 32;
/** Room for the button below the track names. */
const ADD_TRACK_HEIGHT = 48;
const ERA_HEIGHT = 40;
const MAX_LABEL = 220;
/** Room beside a label for the marker and padding. */
const LABEL_EXTRA = 34;
const LABEL_FONT = '500 13px Roboto, sans-serif';
/** Space kept clear at both ends when fitting the timeline. */
const FIT_PADDING = 48;
/** Items are cut off this far outside the view, so rounded ends stay hidden. */
const OVERSCAN = 24;
/** Pointer travel before a press counts as a drag. */
const DRAG_THRESHOLD = 4;
/** Sideways travel that is still a slip of the hand on the way up or down. */
const TRACK_DRIFT = 24;
/** How far past everything on the timeline zooming out may go. */
const ZOOM_OUT_LIMIT = 0.1;
const ZOOM_STEP = 1.5;
/** How much closer a click on a "+N" chip goes at least. */
const CLUSTER_ZOOM = 4;
/** Pixels one press of an arrow key pans. */
const KEY_PAN = 80;
const ANIMATION_MS = 220;
const CARD_WIDTH = 300;

interface ItemRef {
  readonly kind: 'event' | 'era';
  readonly id: string;
}

interface TrackRow {
  readonly track: TimelineTrack;
  readonly y: number;
  readonly height: number;
  readonly layout: TrackLayout;
}

interface EventView {
  readonly event: TimelineEvent;
  readonly color: string;
  readonly isMoment: boolean;
  readonly labelInside: boolean;
  /** Whether it starts before the part of the timeline that shows. */
  readonly cut: boolean;
  readonly left: number;
  readonly top: number;
  /** Width of the bar; 0 for a moment. */
  readonly width: number;
  readonly labelWidth: number;
  /** Date shown while dragging and to screen readers. */
  readonly date: string;
  readonly dragging: boolean;
}

interface EraView {
  readonly era: TimelineEra;
  readonly left: number;
  readonly width: number;
  readonly top: number;
  readonly date: string;
  readonly imageUrl: string | undefined;
}

interface ItemDrag {
  readonly item: ItemRef;
  readonly kind: DragKind;
  readonly original: TickRange;
  readonly range: TickRange;
  /** Track the event is over (events only). */
  readonly trackId: string;
}

/** The press in progress: panning, or dragging an item. */
interface Press {
  /** The event that started it, to recognise it as it bubbles up. */
  readonly origin: PointerEvent;
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  lastX: number;
  moved: boolean;
  /** Sideways travel up to this many pixels is a slip of the hand. */
  drift: number;
  /** Set when the press is on an item that can be edited. */
  readonly drag: Omit<ItemDrag, 'range'> | null;
}

@Component({
  selector: 'app-timeline-tab',
  templateUrl: './timeline-tab.component.html',
  styleUrls: [
    './timeline-tab.component.scss',
    './timeline-tab-canvas.component.scss',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TooltipAriaLabelDirective,
    MatButtonModule,
    MatIconModule,
    MatMenuModule,
    MatTooltipModule,
    TranslocoModule,
    TabPresenceIndicatorComponent,
    DocumentBreadcrumbsComponent,
    TimelineEventListComponent,
    TimelineItemCardComponent,
    TimelineOverviewComponent,
  ],
  providers: [
    // Each timeline tab gets its own service so state never bleeds between
    // multiple open timelines. Mirrors CanvasTabComponent.
    TimelineService,
    EraImagesService,
  ],
  host: { '(keydown)': 'onKeydown($event)' },
})
export class TimelineTabComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly timelineService = inject(TimelineService);
  private readonly systemLibrary = inject(TimeSystemLibraryService);
  private readonly eraImages = inject(EraImagesService);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);
  private readonly logger = inject(LoggerService);
  protected readonly projectState = inject(ProjectStateService);
  private readonly navigation = inject(ElementNavigationService);
  private readonly dialogs = inject(DialogGatewayService);
  private readonly presence = inject(PresenceService);
  private readonly transloco = inject(TranslocoService);

  protected readonly addTrackHeight = ADD_TRACK_HEIGHT;

  /** Element id of the open timeline, from the route. */
  protected readonly elementId = signal('');

  /** Stable location broadcast via presence so peers see who is here. */
  protected readonly presenceLocation = computed(() => {
    const id = this.elementId();
    return id ? { kind: 'timeline' as const, elementId: id } : null;
  });

  // ─────────────────────────────────────────────────────────────────────────
  // What is on the timeline
  // ─────────────────────────────────────────────────────────────────────────

  private readonly config = this.timelineService.activeConfig;
  protected readonly events = computed(() => this.config()?.events ?? []);
  protected readonly eras = computed(() => this.config()?.eras ?? []);
  protected readonly tracks = computed(() =>
    [...(this.config()?.tracks ?? [])].sort((a, b) => a.order - b.order)
  );
  protected readonly canUndo = this.timelineService.canUndo;
  protected readonly canRedo = this.timelineService.canRedo;

  protected readonly system = computed<TimeSystem | null>(() => {
    const id = this.config()?.timeSystemId;
    if (!id) return null;
    return (
      this.timelineService.getAvailableSystems().find(s => s.id === id) ?? null
    );
  });

  protected readonly isEmpty = computed(
    () => this.events().length === 0 && this.eras().length === 0
  );

  // ─────────────────────────────────────────────────────────────────────────
  // Choosing a calendar
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * True until a calendar is chosen (or when the chosen one is no longer
   * installed). A timeline keeps its calendar for good: every date stores
   * the calendar it was written in, so switching would hide everything
   * already placed.
   */
  protected readonly needsSystemSelection = computed(
    () => this.config() !== null && this.system() === null
  );

  /**
   * Calendars to choose from: the project's own, then the built-in ones,
   * which are added to the project when chosen.
   */
  protected readonly systemChoices = computed(() => {
    const installed = this.timelineService.getAvailableSystems();
    const ids = new Set(installed.map(s => s.id));
    const templates = this.systemLibrary.templates.filter(t => !ids.has(t.id));
    return [
      ...installed.map(system => ({ system, installed: true })),
      ...templates.map(system => ({ system, installed: false })),
    ].map(choice => ({
      ...choice,
      example: exampleDate(choice.system),
      units: choice.system.unitLabels.join(' › '),
    }));
  });

  private readonly chosenSystemId = signal('');
  protected readonly pendingSystemId = computed(() => {
    const choices = this.systemChoices();
    const chosen = this.chosenSystemId();
    return choices.some(c => c.system.id === chosen)
      ? chosen
      : (choices[0]?.system.id ?? '');
  });

  // ─────────────────────────────────────────────────────────────────────────
  // The visible window
  // ─────────────────────────────────────────────────────────────────────────

  private readonly wrapRef = viewChild<ElementRef<HTMLElement>>('wrap');
  private readonly keysRef = viewChild<ElementRef<HTMLElement>>('keys');
  private readonly headRef = viewChild<ElementRef<HTMLElement>>('head');
  private readonly lanesRef = viewChild<ElementRef<HTMLElement>>('lanes');
  private readonly erasRef = viewChild<ElementRef<HTMLElement>>('eras');

  /** Width of the area right of the track names. */
  protected readonly width = signal(800);
  protected readonly view = signal<TimelineViewport>({
    anchor: 0n,
    offset: 0,
    scale: 1,
  });
  protected readonly visible = computed(() =>
    visibleRange(this.view(), this.width())
  );

  /**
   * Whether the timeline is still framed as it opened. Until someone moves
   * it, it is fitted again as its size settles and its contents sync in.
   */
  private untouched = true;
  private animationFrame = 0;
  /** Takes the focus once the view has glided to it. */
  private focusAfterGlide: ItemRef | null = null;

  private readonly measureEffect = effect(onCleanup => {
    const head = this.headRef()?.nativeElement;
    if (!head) return;
    const measure = () => {
      const width = Math.floor(head.getBoundingClientRect().width);
      if (width > 0) this.width.set(width);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(head);
    onCleanup(() => observer.disconnect());
  });

  private readonly initialFitEffect = effect(() => {
    const system = this.system();
    const width = this.width();
    const events = this.events();
    const eras = this.eras();
    if (!system || !this.untouched) return;
    this.view.set(fitAll(system, events, eras, width));
  });

  private readonly minScale = computed(() => {
    const system = this.system();
    if (!system) return 0;
    const range = initialRange(system, this.events(), this.eras());
    return fitRange(range, this.width()).scale * ZOOM_OUT_LIMIT;
  });

  protected readonly ruler = computed(() => {
    const system = this.system();
    return system
      ? buildRuler(this.view(), this.width(), system)
      : { marks: [], minor: [], spans: [] };
  });

  /** Name over the ruler when there are no larger units to show there. */
  protected readonly topUnit = computed(
    () => this.system()?.unitLabels[0] ?? ''
  );

  // ─────────────────────────────────────────────────────────────────────────
  // Layout
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Positions for packing are measured from the first date on the timeline
   * rather than from the view, so panning never moves an event to another
   * row.
   */
  private readonly origin = computed(() => {
    const system = this.system();
    if (!system) return 0n;
    return contentRange(system, this.events(), this.eras())?.start ?? 0n;
  });
  private readonly scale = computed(() => this.view().scale);

  protected readonly rows = computed<TrackRow[]>(() => {
    const system = this.system();
    if (!system) return [];
    const scale = this.scale();
    const origin = this.origin();
    // Nothing gathered at the closest zoom could ever be reached.
    const maxLanes = scale >= MAX_TICK_PX ? Infinity : MAX_LANES;
    let y = 0;
    return this.tracks().map(track => {
      const items = track.visible
        ? this.events()
            .filter(event => event.trackId === track.id)
            .flatMap(event => {
              const range = itemRange(event, system);
              if (!range) return [];
              return [
                {
                  id: event.id,
                  x: Number(range.start - origin) * scale,
                  length: event.end
                    ? Number(range.end - range.start) * scale
                    : 0,
                  labelWidth: labelWidth(event.title),
                },
              ];
            })
        : [];
      const layout = layoutTrack(items, maxLanes, true);
      const height = track.visible
        ? Math.max(1, layout.laneCount) * LANE_HEIGHT + TRACK_PADDING * 2
        : COLLAPSED_HEIGHT;
      const row = { track, y, height, layout };
      y += height;
      return row;
    });
  });

  protected readonly lanesHeight = computed(() => {
    const last = this.rows().at(-1);
    return last ? last.y + last.height : 0;
  });

  protected readonly eventCounts = computed(() => {
    const counts = new Map<string, number>();
    for (const event of this.events()) {
      counts.set(event.trackId, (counts.get(event.trackId) ?? 0) + 1);
    }
    return counts;
  });

  /** The item being dragged, where it is now. */
  protected readonly drag = signal<ItemDrag | null>(null);

  protected readonly eventViews = computed<EventView[]>(() => {
    const system = this.system();
    if (!system) return [];
    const events = new Map(this.events().map(event => [event.id, event]));
    return this.rows().flatMap(row =>
      row.layout.placed.flatMap(placed => {
        const event = events.get(placed.id);
        const view = event && this.eventView(event, placed, row, system);
        return view ? [view] : [];
      })
    );
  });

  /** How to draw an event, or null when it is out of sight. */
  private eventView(
    event: TimelineEvent,
    { lane, labelInside }: PlacedItem,
    row: TrackRow,
    system: TimeSystem
  ): EventView | null {
    const drag = this.drag();
    const dragging = drag?.item.kind === 'event' && drag.item.id === event.id;
    const range = dragging ? drag.range : itemRange(event, system);
    if (!range) return null;
    const isMoment = !event.end;
    const start = tickToX(range.start, this.view());
    const end = tickToX(range.end, this.view());
    const label = labelWidth(event.title);
    const right = isMoment || !labelInside ? end + label : end;
    const limit = this.width() + OVERSCAN;
    // A dragged event stays, or the pointer would lose hold of it.
    if (!dragging && (start > limit || right < -OVERSCAN)) return null;
    const left = isMoment ? start : Math.max(-OVERSCAN, start);
    return {
      event,
      color: event.color ?? row.track.color,
      isMoment,
      labelInside,
      cut: !isMoment && start < 0,
      left,
      top: this.eventTop(row, lane, dragging ? drag.trackId : row.track.id),
      width: isMoment ? 0 : Math.max(6, Math.min(limit, end) - left),
      labelWidth: label,
      date: formatRange(range, isMoment, system, event),
      dragging,
    };
  }

  /** Its own lane, or the first one of the track it is dragged to. */
  private eventTop(row: TrackRow, lane: number, trackId: string): number {
    const target = this.rows().find(r => r.track.id === trackId);
    return target && target !== row
      ? target.y + TRACK_PADDING
      : row.y + TRACK_PADDING + lane * LANE_HEIGHT;
  }

  protected readonly clusters = computed(() => {
    const shift = tickToX(this.origin(), this.view());
    return this.rows().flatMap(row =>
      row.layout.clusters
        .map(cluster => ({
          ...cluster,
          left: cluster.x + shift,
          top: row.y + TRACK_PADDING + (row.layout.laneCount - 1) * LANE_HEIGHT,
          color: row.track.color,
        }))
        .filter(c => c.left > -CLUSTER_WIDTH && c.left < this.width())
    );
  });

  private readonly eraLanes = computed(() => {
    const system = this.system();
    if (!system) return new Map<string, number>();
    return stackSpans(
      this.eras().flatMap(era => {
        const range = itemRange(era, system);
        return range ? [{ id: era.id, ...range }] : [];
      })
    );
  });

  protected readonly erasHeight = computed(
    () =>
      Math.max(0, ...[...this.eraLanes().values()].map(l => l + 1)) * ERA_HEIGHT
  );

  protected readonly eraViews = computed<EraView[]>(() => {
    const system = this.system();
    if (!system) return [];
    const view = this.view();
    const width = this.width();
    const drag = this.drag();
    const images = this.eraImages.urls();
    return this.eras().flatMap((era): EraView[] => {
      const dragging = drag?.item.kind === 'era' && drag.item.id === era.id;
      const range = dragging ? drag.range : itemRange(era, system);
      if (!range) return [];
      // Clamped to the view, so the name is centred on the part that shows.
      const left = Math.max(-OVERSCAN, tickToX(range.start, view));
      const right = Math.min(width + OVERSCAN, tickToX(range.end, view));
      if (right <= 0 || left >= width) return [];
      return [
        {
          era,
          left,
          width: Math.max(2, right - left),
          top: (this.eraLanes().get(era.id) ?? 0) * ERA_HEIGHT,
          date: formatRange(range, false, system),
          imageUrl: images.get(era.id),
        },
      ];
    });
  });

  private readonly eraImagesEffect = effect(() => {
    const eras = this.eras();
    const params = this.route.snapshot.paramMap;
    const username = params.get('username');
    const slug = params.get('slug');
    if (!username || !slug) return;
    void this.eraImages.resolve(`${username}/${slug}`, eras);
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Pointer readout and selection
  // ─────────────────────────────────────────────────────────────────────────

  private readonly hoverX = signal<number | null>(null);
  /** The date under the pointer, rounded to what the ruler shows. */
  protected readonly hover = computed(() => {
    const x = this.hoverX();
    const system = this.system();
    if (x === null || !system || this.drag()) return null;
    const tick = this.snappedTick(x, system);
    return {
      x: Math.max(0, tickToX(tick, this.view())),
      label: formatTimePoint(absoluteToTimePoint(tick, system), system),
    };
  });

  protected readonly selected = signal<ItemRef | null>(null);
  protected readonly listOpen = signal(false);

  /** Everything on the timeline, earliest first. */
  protected readonly items = computed<TimelineItemDetails[]>(() => {
    const system = this.system();
    if (!system) return [];
    const tracks = new Map(this.tracks().map(t => [t.id, t]));
    const elements = new Map(this.projectState.elements().map(e => [e.id, e]));
    const items: { start: bigint; details: TimelineItemDetails }[] = [];
    for (const era of this.eras()) {
      const range = itemRange(era, system);
      if (!range) continue;
      items.push({
        start: range.start,
        details: {
          kind: 'era',
          id: era.id,
          title: era.name,
          date: formatRange(range, false, system),
          color: era.color,
        },
      });
    }
    for (const event of this.events()) {
      const range = itemRange(event, system);
      const track = tracks.get(event.trackId);
      if (!range || !track) continue;
      items.push({
        start: range.start,
        details: {
          kind: 'event',
          id: event.id,
          title: event.title,
          date: formatRange(range, !event.end, system, event),
          color: event.color ?? track.color,
          trackName: track.name,
          description: event.description,
          linkedElementName: event.linkedElementId
            ? elements.get(event.linkedElementId)?.name
            : undefined,
        },
      });
    }
    items.sort((a, b) => {
      if (a.start === b.start) return 0;
      return a.start < b.start ? -1 : 1;
    });
    return items.map(item => item.details);
  });

  protected readonly selectedItem = computed(() => {
    const selected = this.selected();
    return this.items().find(
      item => item.kind === selected?.kind && item.id === selected.id
    );
  });

  /**
   * Where the details card goes, in pixels within the timeline: beside the
   * selected item, on whichever side of it has room.
   */
  protected readonly cardPosition = signal<{
    left: number;
    top: number | null;
    bottom: number | null;
  } | null>(null);

  private press: Press | null = null;
  /** Touches on the timeline, for pinching. */
  private readonly touches = new Map<number, number>();

  private readonly presenceLocationEffect = effect(() => {
    this.presence.setActiveLocation(this.presenceLocation());
  });

  ngOnInit(): void {
    const elementId = this.route.snapshot.paramMap.get('tabId');
    if (!elementId) {
      this.logger.error('Timeline', 'No tabId route param');
      return;
    }
    this.open(elementId);
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        const id = params.get('tabId');
        if (id && id !== this.elementId()) this.open(id);
      });
  }

  private open(elementId: string): void {
    this.cancelGestures();
    this.deselect();
    this.untouched = true;
    this.elementId.set(elementId);
    // The service re-reads the element whenever its metadata changes, so a
    // timeline opened before the project has synced fills in later.
    this.timelineService.loadConfig(elementId);
  }

  ngOnDestroy(): void {
    this.cancelGestures();
    // Clear our presence so we vanish from other peers' indicators.
    this.presence.setActiveLocation(null);
  }

  private cancelGestures(): void {
    cancelAnimationFrame(this.animationFrame);
    this.press = null;
    this.touches.clear();
    this.drag.set(null);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Choosing a calendar
  // ─────────────────────────────────────────────────────────────────────────

  protected onChooseSystem(id: string): void {
    this.chosenSystemId.set(id);
  }

  protected onCommitTimeSystem(): void {
    const id = this.pendingSystemId();
    const choice = this.systemChoices().find(c => c.system.id === id);
    if (!choice || !this.projectState.canWrite()) return;
    if (!choice.installed) this.systemLibrary.installTemplate(id);
    this.timelineService.setTimeSystem(id);
  }

  protected onOpenTimeSystemSettings(): void {
    const params = this.route.snapshot.paramMap;
    const username = params.get('username');
    const slug = params.get('slug');
    if (!username || !slug) return;
    void this.router.navigate(['/project', username, slug, 'settings'], {
      queryParams: { section: 'time-systems' },
    });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Moving around
  // ─────────────────────────────────────────────────────────────────────────

  private setView(view: TimelineViewport): void {
    cancelAnimationFrame(this.animationFrame);
    this.focusAfterGlide = null;
    this.untouched = false;
    this.view.set(view);
  }

  /** Glide to `target`, unless the reader prefers reduced motion. */
  private animateTo(target: TimelineViewport): void {
    this.setView(this.view());
    if (globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.view.set(target);
      return;
    }
    const from = this.view();
    const width = this.width();
    const fromLeft = leftEdge(from, from.anchor);
    const toLeft = leftEdge(target, from.anchor);
    // Worked out apart from the edges, which are too large to tell apart when
    // the target is far away.
    const fromSpan = width / from.scale;
    const toSpan = width / target.scale;
    const started = performance.now();
    const step = () => {
      const t = Math.min(1, (performance.now() - started) / ANIMATION_MS);
      if (t === 1) {
        this.view.set(target);
        const item = this.focusAfterGlide;
        this.focusAfterGlide = null;
        const keys = this.keysRef()?.nativeElement;
        if (item && document.activeElement === keys) this.focusItem(item);
        return;
      }
      const ease = 1 - (1 - t) ** 3;
      const left = fromLeft + (toLeft - fromLeft) * ease;
      const scale = width / (fromSpan + (toSpan - fromSpan) * ease);
      const view = { anchor: from.anchor, offset: -left * scale, scale };
      this.view.set(panBy(view, 0));
      this.animationFrame = requestAnimationFrame(step);
    };
    this.animationFrame = requestAnimationFrame(step);
  }

  /** Zoom around `item` if it shows, else around the middle. */
  protected onZoom(direction: 1 | -1, item?: ItemRef): void {
    const factor = direction === 1 ? ZOOM_STEP : 1 / ZOOM_STEP;
    const width = this.width();
    const range = item && this.rangeOf(item);
    const x = range ? tickToX(range.start, this.view()) : -1;
    const pivot = x >= 0 && x <= width ? x : width / 2;
    this.animateTo(zoomAt(this.view(), factor, pivot, this.minScale()));
  }

  protected onFit(): void {
    const system = this.system();
    if (!system) return;
    this.animateTo(fitAll(system, this.events(), this.eras(), this.width()));
  }

  private showRange(range: TickRange): void {
    this.animateTo(fitRange(range, this.width(), FIT_PADDING));
  }

  protected onOverviewMove(tick: bigint): void {
    this.setView(centerOn(this.view(), tick, this.width()));
  }

  /** Bring an item into view if it isn't. */
  private reveal(range: TickRange): void {
    const x = tickToX(range.start, this.view());
    const end = tickToX(range.end, this.view());
    const width = this.width();
    const startShows = x >= 0 && x <= width * 0.85;
    const spansView = x < 0 && end > width;
    if (startShows || spansView) return;
    this.animateTo(centerOn(this.view(), range.start, width));
  }

  protected onZoomToItem(item: ItemRef): void {
    const system = this.system();
    if (!system) return;
    this.deselect();
    this.showRange(
      initialRange(
        system,
        this.events().filter(event => event.id === item.id),
        this.eras().filter(era => era.id === item.id)
      )
    );
  }

  protected onClusterClick(ids: readonly string[]): void {
    const system = this.system();
    if (!system) return;
    const events = this.events().filter(event => ids.includes(event.id));
    const range = initialRange(system, events, []);
    const target = fitRange(range, this.width(), FIT_PADDING);
    const view = this.view();
    if (target.scale >= view.scale * CLUSTER_ZOOM) {
      this.animateTo(target);
      return;
    }
    // Events close together may stay gathered at a scale that fits them all,
    // so each click goes closer until they part.
    const middle = this.width() / 2;
    const first = contentRange(system, events, [])?.start ?? range.start;
    this.animateTo(
      zoomAt(centerOn(view, first, this.width()), CLUSTER_ZOOM, middle)
    );
  }

  private findItem(item: ItemRef): TimelineEvent | TimelineEra | undefined {
    const list: readonly (TimelineEvent | TimelineEra)[] =
      item.kind === 'event' ? this.events() : this.eras();
    return list.find(candidate => candidate.id === item.id);
  }

  private rangeOf(item: ItemRef): TickRange | null {
    const system = this.system();
    const found = this.findItem(item);
    return found && system ? itemRange(found, system) : null;
  }

  /** Scroll the tracks, or the eras, up or down to the row an item is in. */
  private scrollToRow(item: ItemRef): void {
    afterNextRender(
      () => {
        if (item.kind === 'era') {
          const top = (this.eraLanes().get(item.id) ?? 0) * ERA_HEIGHT;
          scrollIntoRange(this.erasRef()?.nativeElement, top, top + ERA_HEIGHT);
          return;
        }
        const top = this.rowTop(item.id);
        if (top === null) return;
        scrollIntoRange(
          this.lanesRef()?.nativeElement.parentElement,
          top - TRACK_PADDING,
          top + LANE_HEIGHT + TRACK_PADDING
        );
      },
      { injector: this.injector }
    );
  }

  /** Top of an event's row, or of the chip it is gathered in. */
  private rowTop(id: string): number | null {
    for (const { y, layout } of this.rows()) {
      const placed = layout.placed.find(event => event.id === id);
      const lane = layout.clusters.some(c => c.ids.includes(id))
        ? layout.laneCount - 1
        : placed?.lane;
      if (lane !== undefined) return y + TRACK_PADDING + lane * LANE_HEIGHT;
    }
    return null;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Selecting
  // ─────────────────────────────────────────────────────────────────────────

  protected select(item: ItemRef, target?: EventTarget | null): void {
    // A drag that ends on the item it moved is not a click on it.
    if (this.press?.moved) return;
    const range = this.rangeOf(item);
    if (!range) return;
    this.untouched = false;
    this.broadcastRange(range);
    this.selected.set({ kind: item.kind, id: item.id });
    this.cardPosition.set(this.placeCard(target));
  }

  protected deselect(): void {
    this.selected.set(null);
    this.cardPosition.set(null);
  }

  private placeCard(
    target?: EventTarget | null
  ): ReturnType<typeof this.cardPosition> {
    const wrap = this.wrapRef()?.nativeElement.getBoundingClientRect();
    if (!wrap) return null;
    if (!(target instanceof HTMLElement)) {
      return { left: wrap.width - CARD_WIDTH - 16, top: 16, bottom: null };
    }
    const box = target.getBoundingClientRect();
    const left = Math.min(
      Math.max(8, box.left - wrap.left),
      Math.max(8, wrap.width - CARD_WIDTH - 8)
    );
    return box.top + box.height / 2 - wrap.top < wrap.height / 2
      ? { left, top: box.bottom - wrap.top + 6, bottom: null }
      : { left, top: null, bottom: wrap.bottom - box.top + 6 };
  }

  protected onListPick(details: TimelineItemDetails): void {
    const range = this.rangeOf(details);
    if (!range) return;
    // On a phone the list covers the timeline.
    if (globalThis.matchMedia('(max-width: 759px)').matches) {
      this.listOpen.set(false);
    }
    this.reveal(range);
    this.scrollToRow(details);
    this.select(details);
  }

  protected onCardClosed(): void {
    const item = this.selected();
    this.deselect();
    if (item) this.focusItem(item);
  }

  private focusItem(item: ItemRef): void {
    this.scrollToRow(item);
    afterNextRender(
      () => {
        const element =
          this.wrapRef()?.nativeElement.querySelector<HTMLElement>(
            `[data-item="${CSS.escape(item.id)}"]`
          );
        if (element) {
          element.focus({ preventScroll: true });
          return;
        }
        // Not drawn while it is out of view; the keys work meanwhile.
        this.focusKeys();
        this.focusAfterGlide = item;
      },
      { injector: this.injector }
    );
  }

  protected onOpenLinkedElement(item: ItemRef): void {
    const event = this.events().find(e => e.id === item.id);
    const element = this.projectState
      .elements()
      .find(e => e.id === event?.linkedElementId);
    if (element) this.navigation.openElement(element);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Editing events and eras
  // ─────────────────────────────────────────────────────────────────────────

  /** The date in the middle of the view, for something new. */
  private middleDate(system: TimeSystem): TimePoint {
    return this.dateAtX(this.width() / 2, system);
  }

  private dateAtX(x: number, system: TimeSystem): TimePoint {
    return absoluteToTimePoint(this.snappedTick(x, system), system);
  }

  private snappedTick(x: number, system: TimeSystem): bigint {
    const view = this.view();
    return floorToStep(xToTick(x, view), system, snapStep(system, view.scale));
  }

  protected async onAddEvent(at?: {
    start?: TimePoint;
    trackId?: string;
  }): Promise<void> {
    const system = this.system();
    if (!system || !this.projectState.canWrite()) return;
    this.deselect();
    const tracks = this.tracks();
    const result = await this.openEventDialog({
      event: null,
      tracks,
      system,
      defaultTrackId:
        at?.trackId ?? (tracks.find(t => t.visible) ?? tracks[0])?.id,
      defaultStart: at?.start ?? this.middleDate(system),
    });
    if (result?.kind !== 'save') return;
    // Omit id: the service assigns one.
    const { id: _id, ...event } = result.event;
    const id = this.timelineService.addEvent(event);
    this.showAdded({ kind: 'event', id }, itemRange(event, system));
  }

  protected async onEditEvent(id: string): Promise<void> {
    const system = this.system();
    const event = this.events().find(e => e.id === id);
    if (!event || !system) return;
    this.deselect();
    const result = await this.openEventDialog({
      event,
      readOnly: !this.projectState.canWrite(),
      tracks: this.tracks(),
      system,
    });
    if (result?.kind === 'delete') {
      this.timelineService.removeEvent(result.eventId);
      this.focusKeysLater();
      return;
    }
    if (result) {
      // Stated even when undefined, so clearing one of them sticks.
      this.timelineService.updateEvent(event.id, {
        title: result.event.title,
        trackId: result.event.trackId,
        start: result.event.start,
        end: result.event.end,
        description: result.event.description,
        linkedElementId: result.event.linkedElementId,
        color: result.event.color,
      });
    }
    this.showEdited({ kind: 'event', id });
  }

  private openEventDialog(
    data: TimelineEventDialogData
  ): Promise<TimelineEventDialogResult | undefined> {
    const ref = openFormDialog<
      TimelineEventDialogComponent,
      TimelineEventDialogData,
      TimelineEventDialogResult
    >(this.dialog, TimelineEventDialogComponent, { data });
    return firstValueFrom(ref.afterClosed());
  }

  protected onDuplicateEvent(id: string): void {
    const event = this.events().find(e => e.id === id);
    if (!event) return;
    // A copy is the user's own, whatever made the original: the next
    // auto-build must not replace it.
    const {
      id: _id,
      source: _source,
      sourceFieldKey: _sourceFieldKey,
      ...copy
    } = event;
    const newId = this.timelineService.addEvent({
      ...copy,
      title: this.transloco.translate('timeline.card.copyOf', {
        title: event.title,
      }),
    });
    this.deselect();
    this.focusItem({ kind: 'event', id: newId });
  }

  protected onRemove(item: ItemRef): void {
    this.deselect();
    if (item.kind === 'event') this.timelineService.removeEvent(item.id);
    else this.timelineService.removeEra(item.id);
    // After the details card has gone, which hands focus back to what opened
    // it: that may be the item just deleted.
    this.focusKeysLater();
  }

  protected onEdit(item: ItemRef): Promise<void> {
    return item.kind === 'event'
      ? this.onEditEvent(item.id)
      : this.onEditEra(item.id);
  }

  protected async onAddEra(): Promise<void> {
    const system = this.system();
    if (!system || !this.projectState.canWrite()) return;
    this.deselect();
    const width = this.width();
    const result = await this.openEraDialog({
      era: null,
      system,
      defaultStart: this.dateAtX(width / 4, system),
      defaultEnd: this.dateAtX((width * 3) / 4, system),
      defaultColor: pickNextColor(this.eras().length + this.tracks().length),
    });
    if (result?.kind !== 'save') return;
    const { id: _id, ...era } = result.era;
    const id = this.timelineService.addEra(era);
    this.showAdded({ kind: 'era', id }, itemRange(era, system));
  }

  protected async onEditEra(id: string): Promise<void> {
    const system = this.system();
    const era = this.eras().find(e => e.id === id);
    if (!era || !system) return;
    this.deselect();
    const result = await this.openEraDialog({
      era,
      readOnly: !this.projectState.canWrite(),
      system,
    });
    if (result?.kind === 'delete') {
      this.timelineService.removeEra(result.eraId);
      this.focusKeysLater();
      return;
    }
    if (result) {
      this.timelineService.updateEra(era.id, {
        name: result.era.name,
        start: result.era.start,
        end: result.era.end,
        color: result.era.color,
        // Explicit (possibly undefined) so removing the image clears it.
        imageUrl: result.era.imageUrl,
      });
    }
    this.showEdited({ kind: 'era', id });
  }

  private openEraDialog(
    data: TimelineEraDialogData
  ): Promise<TimelineEraDialogResult | undefined> {
    const params = this.route.snapshot.paramMap;
    const ref = openFormDialog<
      TimelineEraDialogComponent,
      TimelineEraDialogData,
      TimelineEraDialogResult
    >(this.dialog, TimelineEraDialogComponent, {
      data: {
        ...data,
        username: params.get('username') ?? undefined,
        slug: params.get('slug') ?? undefined,
      },
    });
    return firstValueFrom(ref.afterClosed());
  }

  /** Go along when an edit has moved something out of view. */
  private showEdited(item: ItemRef): void {
    const range = this.rangeOf(item);
    if (range) this.reveal(range);
    // The button that opened the editor went away with the details card.
    this.focusItem(item);
  }

  /** Show something just added, keeping the view when it is already there. */
  private showAdded(item: ItemRef, range: TickRange | null): void {
    if (!range) return;
    if (this.events().length + this.eras().length <= 1) this.onFit();
    else this.reveal(range);
    this.focusItem(item);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Auto-build
  // ─────────────────────────────────────────────────────────────────────────

  protected readonly autoBuilding = signal(false);

  protected async onAutoBuild(): Promise<void> {
    if (this.autoBuilding()) return;
    this.autoBuilding.set(true);
    try {
      const system = this.system();
      if (!system) return;
      const params = this.route.snapshot.paramMap;
      const username = params.get('username');
      const slug = params.get('slug');
      if (!username || !slug) return;

      const candidates = await this.timelineService.scanAutoBuildCandidates(
        username,
        slug
      );
      if (!candidates) return;

      const ref = this.dialog.open<
        TimelineAutoBuildDialogComponent,
        AutoBuildDialogData,
        AutoBuildDialogResult
      >(TimelineAutoBuildDialogComponent, {
        data: { candidates, systemName: system.name },
      });
      const result = await firstValueFrom(ref.afterClosed());
      if (result?.kind !== 'build') return;

      const summary = this.timelineService.applyAutoBuild(result.selected);
      if (!summary) return;
      this.logger.info(
        'Timeline',
        `Auto-build: ${summary.created} created,` +
          ` ${summary.updated} updated,` +
          ` ${summary.removed} removed`
      );
      this.onFit();
    } catch (err) {
      this.logger.error('Timeline', 'Auto-build failed', err);
    } finally {
      this.autoBuilding.set(false);
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Tracks
  // ─────────────────────────────────────────────────────────────────────────

  protected async onAddTrack(): Promise<void> {
    const name = await this.askTrackName(
      this.transloco.translate('timeline.tab.defaultTrackName', {
        number: this.tracks().length + 1,
      }),
      'timeline.tab.addNewTrack'
    );
    if (name) this.timelineService.addTrack(name);
  }

  protected async onRenameTrack(track: TimelineTrack): Promise<void> {
    if (!this.projectState.canWrite()) return;
    const name = await this.askTrackName(
      track.name,
      'timeline.tab.renameTrack'
    );
    if (name && name !== track.name) {
      this.timelineService.updateTrack(track.id, { name });
    }
  }

  private async askTrackName(
    currentName: string,
    titleKey: string
  ): Promise<string | undefined> {
    const value = await this.dialogs.openRenameDialog({
      currentName,
      title: this.transloco.translate(titleKey),
    });
    return value?.trim();
  }

  protected async onTrackColor(track: TimelineTrack): Promise<void> {
    const ref = this.dialog.open<
      TimelineTrackColorDialogComponent,
      TimelineTrackColorDialogData,
      string
    >(TimelineTrackColorDialogComponent, {
      data: { name: track.name, color: track.color },
      width: '400px',
    });
    const color = await firstValueFrom(ref.afterClosed());
    if (color) this.timelineService.updateTrack(track.id, { color });
  }

  protected onToggleTrack(track: TimelineTrack): void {
    this.timelineService.updateTrack(track.id, { visible: !track.visible });
  }

  protected onMoveTrack(track: TimelineTrack, delta: 1 | -1): void {
    this.timelineService.moveTrack(track.id, delta);
  }

  protected async onRemoveTrack(track: TimelineTrack): Promise<void> {
    const count = this.eventCounts().get(track.id) ?? 0;
    if (count > 0) {
      const confirmed = await this.dialogs.openConfirmationDialog({
        title: this.transloco.translate('timeline.track.deleteTitle', {
          name: track.name,
        }),
        message: this.transloco.translate('timeline.track.deleteMessage', {
          count,
        }),
        confirmText: this.transloco.translate('delete'),
        cancelText: this.transloco.translate('cancel'),
      });
      if (!confirmed) return;
    }
    this.timelineService.removeTrack(track.id);
  }

  protected onUndo(): void {
    this.deselect();
    this.timelineService.undo();
    this.keepFocus();
  }

  protected onRedo(): void {
    this.deselect();
    this.timelineService.redo();
    this.keepFocus();
  }

  /** Undoing may disable the focused button, or remove the focused item. */
  private keepFocus(): void {
    afterNextRender(
      () => {
        const focused = document.activeElement;
        if (
          !focused ||
          focused === document.body ||
          focused.matches(':disabled')
        ) {
          this.focusKeys();
        }
      },
      { injector: this.injector }
    );
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Pointer
  // ─────────────────────────────────────────────────────────────────────────

  private laneX(clientX: number): number {
    const left = this.headRef()?.nativeElement.getBoundingClientRect().left;
    return clientX - (left ?? 0);
  }

  protected onWheel(event: WheelEvent): void {
    const zooming = event.ctrlKey || event.metaKey;
    const sideways =
      event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY);
    const eras = this.erasRef()?.nativeElement;
    const scroller = eras?.contains(event.target as Node)
      ? eras
      : (event.currentTarget as HTMLElement);
    // A plain wheel scrolls the tracks, or eras, while there are more than fit.
    if (
      !zooming &&
      !sideways &&
      scroller.scrollHeight > scroller.clientHeight + 1
    ) {
      return;
    }
    event.preventDefault();
    this.deselect();
    if (zooming) {
      const factor = Math.exp(-wheelPixels(event, event.deltaY) * 0.005);
      const x = this.laneX(event.clientX);
      this.setView(zoomAt(this.view(), factor, x, this.minScale()));
      return;
    }
    const delta =
      Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? event.deltaX
        : event.deltaY;
    this.setView(panBy(this.view(), -wheelPixels(event, delta)));
  }

  /** Press on an event or era: the start of a drag, if it can be edited. */
  protected onItemPointerDown(
    event: PointerEvent,
    item: ItemRef,
    kind: DragKind
  ): void {
    const system = this.system();
    const found = this.findItem(item);
    const range = found && system ? itemRange(found, system) : null;
    if (!range || !this.projectState.canWrite()) return;
    // A finger lands on events whenever it pans, so on touch only the
    // selected one can be dragged.
    if (event.pointerType === 'touch' && this.selected()?.id !== item.id) {
      return;
    }
    this.startPress(event, {
      item,
      kind,
      original: range,
      trackId: (found as TimelineEvent).trackId,
    });
  }

  protected onPointerDown(event: PointerEvent): void {
    if (event.pointerType === 'touch') {
      this.touches.set(event.pointerId, event.clientX);
      if (this.touches.size === 2) {
        // A second finger turns whatever was happening into a pinch.
        this.press = null;
        this.drag.set(null);
        return;
      }
    }
    // An item under the pointer has already started its own press.
    if (this.press?.origin !== event) this.startPress(event, null);
  }

  private startPress(event: PointerEvent, drag: Press['drag']): void {
    if (event.button !== 0) return;
    // From here on the view stays put, or a change by someone else would move
    // it under the pointer.
    this.untouched = false;
    cancelAnimationFrame(this.animationFrame);
    this.press = {
      origin: event,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      moved: false,
      drift: 0,
      drag,
    };
  }

  protected onPointerMove(event: PointerEvent): void {
    if (event.pointerType !== 'touch') {
      this.hoverX.set(this.laneX(event.clientX));
    }
    if (this.touches.size === 2) {
      this.pinch(event);
      return;
    }
    // Kept up to date, so that a second finger starts from where this one is.
    if (this.touches.has(event.pointerId)) {
      this.touches.set(event.pointerId, event.clientX);
    }
    const press = this.press;
    if (press?.pointerId !== event.pointerId) return;
    if (event.buttons === 0) {
      // Released somewhere this never heard of it.
      this.endPress();
      return;
    }
    if (!press.moved) {
      const dx = Math.abs(event.clientX - press.startX);
      const dy = Math.abs(event.clientY - press.startY);
      if (Math.max(dx, dy) < DRAG_THRESHOLD) return;
      press.moved = true;
      this.deselect();
      // Captured only now: capturing on press would take the click away from
      // the item under the pointer.
      this.wrapRef()?.nativeElement.setPointerCapture?.(event.pointerId);
    }
    if (press.drag) {
      this.dragItem(press, press.drag, event);
    } else {
      this.setView(panBy(this.view(), event.clientX - press.lastX));
    }
    press.lastX = event.clientX;
  }

  private dragItem(
    press: Press,
    drag: Omit<ItemDrag, 'range'>,
    event: PointerEvent
  ): void {
    const system = this.system();
    if (!system) return;
    const trackId =
      drag.item.kind === 'event' && drag.kind === 'move'
        ? this.trackAt(event.clientY, drag.trackId)
        : drag.trackId;
    const view = this.view();
    let dx = event.clientX - press.startX;
    if (drag.kind === 'move') {
      // Nobody moves straight up or down, and that alone should not change the
      // date, also when the event ends up on its own track again.
      press.drift = Math.max(
        press.drift,
        Math.abs(event.clientY - press.startY) / 2,
        trackId === drag.trackId ? 0 : TRACK_DRIFT
      );
      if (Math.abs(dx) < press.drift) dx = 0;
    }
    const ticks = Math.round(dx / view.scale);
    // Alt drags freely, to the smallest unit.
    const step = event.altKey ? null : snapStep(system, view.scale);
    const range = dragRange(
      drag.kind,
      drag.original,
      BigInt(ticks),
      system,
      step
    );
    this.drag.set({ ...drag, range, trackId });
    this.broadcastRange(range);
  }

  /** The shown track at a height on screen, or `fallback` between tracks. */
  private trackAt(clientY: number, fallback: string): string {
    const top = this.lanesRef()?.nativeElement.getBoundingClientRect().top;
    if (top === undefined) return fallback;
    const y = clientY - top;
    const row = this.rows().find(r => y >= r.y && y < r.y + r.height);
    return row?.track.visible ? row.track.id : fallback;
  }

  private pinch(event: PointerEvent): void {
    const before = [...this.touches.values()];
    if (!this.touches.has(event.pointerId)) return;
    this.touches.set(event.pointerId, event.clientX);
    const after = [...this.touches.values()];
    const middle = (xs: number[]) => this.laneX((xs[0] + xs[1]) / 2);
    const spread = (xs: number[]) => Math.max(20, Math.abs(xs[0] - xs[1]));
    this.deselect();
    const moved = panBy(this.view(), middle(after) - middle(before));
    this.setView(
      zoomAt(
        moved,
        spread(after) / spread(before),
        middle(after),
        this.minScale()
      )
    );
  }

  protected onPointerUp(event: PointerEvent): void {
    this.touches.delete(event.pointerId);
    if (this.press?.pointerId !== event.pointerId) return;
    this.commitDrag();
    // A click on the empty background; items handle their own.
    const onItem = (event.target as Element).closest('button') !== null;
    if (!this.press.moved && !onItem) this.deselect();
    this.endPress();
    if (!onItem) this.focusKeys();
  }

  private focusKeysLater(): void {
    afterNextRender(() => this.focusKeys(), { injector: this.injector });
  }

  /** Point the arrow and zoom keys at the timeline. */
  private focusKeys(): void {
    this.keysRef()?.nativeElement.focus({ preventScroll: true });
  }

  protected onPointerCancel(event: PointerEvent): void {
    this.touches.delete(event.pointerId);
    this.drag.set(null);
    this.press = null;
  }

  protected onPointerLeave(): void {
    this.hoverX.set(null);
  }

  private endPress(): void {
    this.drag.set(null);
    // The click of this press comes next and still has to see it.
    const press = this.press;
    setTimeout(() => {
      if (this.press === press) this.press = null;
    });
  }

  private commitDrag(): void {
    const drag = this.drag();
    const system = this.system();
    if (!drag || !system) return;
    const start = absoluteToTimePoint(drag.range.start, system);
    const end = absoluteToTimePoint(drag.range.end - 1n, system);
    if (drag.item.kind === 'era') {
      this.timelineService.updateEra(drag.item.id, { start, end });
      return;
    }
    const event = this.events().find(e => e.id === drag.item.id);
    if (!event) return;
    // Someone else may have deleted the track under the pointer.
    const trackExists = this.tracks().some(t => t.id === drag.trackId);
    this.timelineService.updateEvent(event.id, {
      trackId: trackExists ? drag.trackId : event.trackId,
      start: { ...event.start, units: start.units },
      ...(event.end ? { end: { ...event.end, units: end.units } } : {}),
    });
  }

  /** Double-click on a track adds an event there. */
  protected onDoubleClick(event: MouseEvent): void {
    const system = this.system();
    if (!system) return;
    void this.onAddEvent({
      start: this.dateAtX(this.laneX(event.clientX), system),
      trackId: this.trackAt(event.clientY, this.tracks().at(-1)?.id ?? ''),
    });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Keyboard
  // ─────────────────────────────────────────────────────────────────────────

  protected onKeydown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement;
    if (event.defaultPrevented || target.closest('input, textarea')) return;
    const key = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey) {
      if (key === 'z' && event.shiftKey) this.onRedo();
      else if (key === 'z') this.onUndo();
      else if (key === 'y') this.onRedo();
      else return;
      event.preventDefault();
      return;
    }
    // The details card has keys of its own.
    if (event.altKey || target.closest('app-timeline-item-card')) return;
    if (!this.wrapRef()?.nativeElement.contains(target)) return;
    const itemId = target.closest<HTMLElement>('[data-item]')?.dataset['item'];
    const item = this.items().find(i => i.id === itemId);
    if (this.handleTimelineKey(event.key, item)) event.preventDefault();
  }

  private handleTimelineKey(key: string, item?: ItemRef): boolean {
    switch (key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        const direction = key === 'ArrowLeft' ? -1 : 1;
        if (item) this.focusNeighbour(item, direction);
        else this.setView(panBy(this.view(), -direction * KEY_PAN));
        return true;
      }
      case '+':
      case '=':
        this.onZoom(1, item);
        return true;
      case '-':
        this.onZoom(-1, item);
        return true;
      case '0':
        this.onFit();
        return true;
      case 'Escape':
        if (!this.drag() && !this.selected()) return false;
        this.cancelGestures();
        this.deselect();
        return true;
      case 'Delete':
      case 'Backspace':
        if (!item || !this.projectState.canWrite()) return false;
        this.onRemove(item);
        return true;
      default:
        return false;
    }
  }

  /** Move focus to the previous or next item of the same kind in time. */
  private focusNeighbour(item: ItemRef, direction: 1 | -1): void {
    const system = this.system();
    // Items folded away with their track can't take focus.
    const hidden = new Set(
      this.tracks()
        .filter(track => !track.visible)
        .map(track => track.id)
    );
    const clustered = new Set(
      this.rows().flatMap(row => row.layout.clusters.flatMap(c => c.ids))
    );
    const candidates = this.items().filter(
      other =>
        other.kind === item.kind &&
        !clustered.has(other.id) &&
        !hidden.has(this.events().find(e => e.id === other.id)?.trackId ?? '')
    );
    const index = candidates.findIndex(other => other.id === item.id);
    const next = candidates[index + direction];
    const found = next && this.findItem(next);
    const range = found && system ? itemRange(found, system) : null;
    if (!next || !range) return;
    // Jump rather than glide: the item has to exist to take focus.
    const x = tickToX(range.start, this.view());
    if (x < 0 || x > this.width() * 0.85) {
      this.setView(centerOn(this.view(), range.start, this.width()));
    }
    this.focusItem(next);
  }

  private broadcastRange(range: TickRange): void {
    this.presence.setSelection({
      kind: 'timeline',
      elementId: untracked(this.elementId),
      start: Number(range.start),
      end: Number(range.end - 1n),
    });
  }
}

/** Left edge of a view, in ticks counted from `from`. */
function leftEdge(view: TimelineViewport, from: bigint): number {
  return Number(view.anchor - from) - view.offset / view.scale;
}

/** Show everything, leaving room for the labels of the last events. */
function fitAll(
  system: TimeSystem,
  events: readonly TimelineEvent[],
  eras: readonly TimelineEra[],
  width: number
): TimelineViewport {
  const range = initialRange(system, events, eras);
  const view = fitRange(range, width, FIT_PADDING);
  const overflow = events.map(event => {
    const box = itemRange(event, system);
    const label = labelWidth(event.title);
    if (!box) return 0;
    const start = tickToX(box.start, view);
    const end = tickToX(box.end, view);
    return (event.end && end - start >= label ? end : end + label) - width;
  });
  const room = Math.min(width * 0.3, Math.max(0, ...overflow));
  return room > 0 ? fitRange(range, width - room, FIT_PADDING) : view;
}

function labelWidth(title: string): number {
  return Math.min(MAX_LABEL, textWidth(title, LABEL_FONT) + LABEL_EXTRA);
}

/** Wheel distance in pixels, whatever unit the browser reports. */
function wheelPixels(event: WheelEvent, delta: number): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return delta * 32;
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return delta * 400;
  return delta;
}

/** `start – end`, or just the start of a moment. */
function formatRange(
  range: TickRange,
  isMoment: boolean,
  system: TimeSystem,
  event?: Pick<TimelineEvent, 'start' | 'end'>
): string {
  const format = (tick: bigint, point?: TimePoint): string =>
    formatTimePoint(
      { ...absoluteToTimePoint(tick, system), circa: point?.circa },
      system
    );
  const start = format(range.start, event?.start);
  if (isMoment) return start;
  return `${start} – ${format(range.end - 1n, event?.end)}`;
}

/** A date in `system`, to show what its dates look like. */
function exampleDate(system: TimeSystem): string {
  try {
    const point = zeroTimePoint(system);
    const top = defaultTopValue(system).toString();
    return formatTimePoint(
      { ...point, units: [top, ...point.units.slice(1)] },
      system
    );
  } catch {
    return '';
  }
}

/** Scroll no further than it takes to show `top` to `bottom`. */
function scrollIntoRange(
  scroller: HTMLElement | null | undefined,
  top: number,
  bottom: number
): void {
  if (!scroller) return;
  if (top < scroller.scrollTop) {
    scroller.scrollTop = top;
  } else if (bottom > scroller.scrollTop + scroller.clientHeight) {
    scroller.scrollTop = bottom - scroller.clientHeight;
  }
}
