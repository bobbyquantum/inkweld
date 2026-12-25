import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule } from '@jsverse/transloco';
import {
  absoluteToTimePoint,
  formatTimePoint,
  type TimePoint,
  type TimeSystem,
} from '@models/time-system';
import type { TimelineEvent } from '@models/timeline.model';
import { layoutTrack, stackSpans } from '@utils/timeline/layout';
import {
  buildRuler,
  floorToStep,
  nextStep,
  snapStep,
} from '@utils/timeline/ruler';
import { textWidth } from '@utils/timeline/text-width';
import {
  centerOn,
  fitRange,
  initialRange,
  itemRange,
  panBy,
  safeTick,
  tickToX,
  type TimelineViewport,
  xToTick,
  zoomAt,
} from '@utils/timeline/viewport';

import type { StoryTimeline } from '../story-timelines.service';

const LANE_HEIGHT = 26;
const ERA_HEIGHT = 22;
const MAX_LANES = 4;
const MAX_LABEL = 150;
/** Room beside a label for the marker and padding. */
const LABEL_EXTRA = 24;
const LABEL_FONT = '12px Roboto, sans-serif';
/** Pointer travel before a press counts as a drag. */
const DRAG_THRESHOLD = 4;
/** How far past the content zooming out may go. */
const ZOOM_OUT_LIMIT = 0.2;

/**
 * Pick a date from one of the project's timelines: click anywhere on it, or
 * click an event to use the event's date.
 */
@Component({
  selector: 'app-time-point-timeline',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatSelectModule,
    MatTooltipModule,
    TooltipAriaLabelDirective,
    TranslocoModule,
  ],
  templateUrl: './time-point-timeline.component.html',
  styleUrl: './time-point-timeline.component.scss',
})
export class TimePointTimelineComponent {
  readonly system = input.required<TimeSystem>();
  /** Timelines in `system` with something on them; at least one. */
  readonly timelines = input.required<readonly StoryTimeline[]>();
  readonly value = input<TimePoint | null>(null);

  readonly picked = output<string[]>();

  private readonly area = viewChild<ElementRef<HTMLElement>>('area');
  protected readonly width = signal(560);

  protected readonly timelineId = signal('');
  protected readonly timeline = computed(
    () =>
      this.timelines().find(t => t.id === this.timelineId()) ??
      this.timelines()[0]
  );

  private readonly shownId = computed(() => this.timeline().id);

  /**
   * The visible window: the whole timeline, moved to show the date. It stays
   * where it is while others change what is on the timeline.
   */
  protected readonly view = linkedSignal<TimelineViewport>(() => {
    const system = this.system();
    this.shownId();
    const { events, eras } = untracked(this.timeline);
    const width = this.width();
    const range = initialRange(system, events, eras);
    const view = fitRange(range, width, 32);
    const tick = untracked(() => safeTick(this.value() ?? undefined, system));
    return tick !== null && (tick < range.start || tick >= range.end)
      ? centerOn(view, tick, width)
      : view;
  });

  private readonly minScale = computed(() => {
    const { events, eras } = this.timeline();
    const range = initialRange(this.system(), events, eras);
    return fitRange(range, this.width(), 32).scale * ZOOM_OUT_LIMIT;
  });

  protected readonly ruler = computed(() =>
    buildRuler(this.view(), this.width(), this.system())
  );

  private readonly eraLanes = computed(() =>
    stackSpans(
      this.timeline().eras.flatMap(era => {
        const range = itemRange(era, this.system());
        return range ? [{ id: era.id, ...range }] : [];
      })
    )
  );

  protected readonly erasHeight = computed(
    () =>
      Math.max(0, ...[...this.eraLanes().values()].map(l => l + 1)) * ERA_HEIGHT
  );

  protected readonly eras = computed(() => {
    const view = this.view();
    const width = this.width();
    return this.timeline().eras.flatMap(era => {
      const range = itemRange(era, this.system());
      if (!range) return [];
      // Clamped to the view so the name stays readable while it is on screen.
      const left = Math.max(-8, tickToX(range.start, view));
      const right = Math.min(width + 8, tickToX(range.end, view));
      if (right <= 0 || left >= width) return [];
      return [
        {
          id: era.id,
          name: era.name,
          color: era.color,
          left,
          width: Math.max(2, right - left),
          top: (this.eraLanes().get(era.id) ?? 0) * ERA_HEIGHT,
        },
      ];
    });
  });

  /** Rows depend on the zoom only, so panning never reshuffles them. */
  private readonly layout = computed(() => {
    const scale = this.scale();
    const origin = this.contentOrigin();
    const items = this.timeline().events.flatMap(event => {
      const range = itemRange(event, this.system());
      if (!range) return [];
      return [
        {
          id: event.id,
          x: Number(range.start - origin) * scale,
          length: event.end ? Number(range.end - range.start) * scale : 0,
          labelWidth:
            Math.min(MAX_LABEL, textWidth(event.title, LABEL_FONT)) +
            LABEL_EXTRA,
        },
      ];
    });
    return layoutTrack(items, MAX_LANES);
  });
  private readonly scale = computed(() => this.view().scale);
  private readonly contentOrigin = computed(() => {
    const { events, eras } = this.timeline();
    return initialRange(this.system(), events, eras).start;
  });

  /**
   * The same at any zoom, chips included, or the panel would grow and shrink
   * and move its buttons from under the pointer.
   */
  protected readonly lanesHeight = (MAX_LANES + 1) * LANE_HEIGHT + 8;

  protected readonly events = computed(() => {
    const view = this.view();
    const width = this.width();
    const system = this.system();
    const { events, tracks } = this.timeline();
    const byId = new Map(events.map(event => [event.id, event]));
    const trackColors = new Map(tracks.map(t => [t.id, t.color]));
    return this.layout().placed.flatMap(({ id, lane, labelInside }) => {
      const event = byId.get(id);
      const range = event && itemRange(event, system);
      if (!range) return [];
      const start = tickToX(range.start, view);
      const length = event.end
        ? Math.max(6, tickToX(range.end, view) - start)
        : 0;
      if (start > width || start + length + MAX_LABEL + LABEL_EXTRA < 0) {
        return [];
      }
      return [
        {
          event,
          labelInside,
          color:
            event.color ??
            trackColors.get(event.trackId) ??
            'var(--sys-primary)',
          left: start,
          length,
          top: lane * LANE_HEIGHT + 6,
          date: formatTimePoint(event.start, system),
        },
      ];
    });
  });

  protected readonly clusters = computed(() => {
    const view = this.view();
    const { laneCount, clusters } = this.layout();
    const originX = tickToX(this.contentOrigin(), view);
    return clusters
      .map(cluster => ({
        ...cluster,
        left: cluster.x + originX,
        top: (laneCount - 1) * LANE_HEIGHT + 6,
      }))
      .filter(cluster => cluster.left > -60 && cluster.left < this.width());
  });

  /** Where the current date is, or null when it is off screen. */
  protected readonly marker = computed(() => {
    const tick = safeTick(this.value() ?? undefined, this.system());
    if (tick === null) return null;
    const x = tickToX(tick, this.view());
    return x >= 0 && x <= this.width() ? { x } : null;
  });

  private readonly hoverX = signal<number | null>(null);
  /** The date a click would pick. */
  protected readonly hover = computed(() => {
    const x = this.hoverX();
    if (x === null) return null;
    const tick = this.snappedTick(x);
    const point = absoluteToTimePoint(tick, this.system());
    return {
      x: Math.max(0, tickToX(tick, this.view())),
      label: formatTimePoint(point, this.system()),
    };
  });

  private press: { id: number; x: number; moved: boolean } | null = null;

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width);
      if (width > 0) this.width.set(width);
    });
    observer.observe(host);
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }

  private snappedTick(x: number): bigint {
    const system = this.system();
    const view = this.view();
    return floorToStep(xToTick(x, view), system, snapStep(system, view.scale));
  }

  private localX(event: MouseEvent): number {
    const left = this.area()?.nativeElement.getBoundingClientRect().left ?? 0;
    return event.clientX - left;
  }

  protected onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    this.press = { id: event.pointerId, x: event.clientX, moved: false };
  }

  protected onPointerMove(event: PointerEvent): void {
    this.hoverX.set(event.pointerType === 'touch' ? null : this.localX(event));
    const press = this.press;
    if (press?.id !== event.pointerId) return;
    if (event.buttons === 0) {
      // Released where this never heard of it.
      this.press = null;
      return;
    }
    const dx = event.clientX - press.x;
    if (!press.moved && Math.abs(dx) < DRAG_THRESHOLD) return;
    if (!press.moved) {
      // Captured only now: capturing on press would take the click away from
      // the event under the pointer.
      this.area()?.nativeElement.setPointerCapture?.(event.pointerId);
    }
    this.press = { ...press, x: event.clientX, moved: true };
    this.view.update(view => panBy(view, dx));
  }

  protected onPointerUp(): void {
    // The click of this press comes first and still has to see it.
    if (this.press) setTimeout(() => (this.press = null));
  }

  protected onPointerLeave(): void {
    this.hoverX.set(null);
  }

  /** Arrow keys walk a cursor over the timeline; a click picks its date. */
  protected onKeydown(event: KeyboardEvent): void {
    const x = this.cursorX();
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight':
        this.moveCursor(x, event.key === 'ArrowLeft' ? -1 : 1);
        break;
      case '+':
      case '=':
        this.zoom(2, x);
        break;
      case '-':
        this.zoom(0.5, x);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  private cursorX(): number {
    return this.hoverX() ?? this.marker()?.x ?? this.width() / 2;
  }

  /** Move the cursor to the next snapped date, bringing it into view. */
  private moveCursor(x: number, direction: 1 | -1): void {
    const system = this.system();
    const from = this.snappedTick(x);
    const step = snapStep(system, this.view().scale);
    const to =
      direction === -1
        ? floorToStep(from - 1n, system, step)
        : nextStep(from, system, step);
    const at = tickToX(to, this.view());
    if (at < 0 || at > this.width()) {
      this.view.update(view => centerOn(view, to, this.width()));
    }
    // Just inside the date, so rounding can't fall back to the one before.
    this.hoverX.set(tickToX(to, this.view()) + 1);
  }

  protected onPointerCancel(): void {
    this.press = null;
  }

  protected onClick(event: MouseEvent): void {
    const dragged = this.press?.moved ?? false;
    this.press = null;
    if (dragged) return;
    // Enter, Space and screen readers click without a position.
    this.pickAt(event.detail === 0 ? this.cursorX() : this.localX(event));
  }

  private pickAt(x: number): void {
    const tick = this.snappedTick(x);
    this.picked.emit([...absoluteToTimePoint(tick, this.system()).units]);
  }

  protected onEventClick(click: Event, event: TimelineEvent): void {
    // A drag that started on the event ends here; let the area ignore it.
    if (this.press?.moved) return;
    click.stopPropagation();
    this.press = null;
    const tick = safeTick(event.start, this.system());
    if (tick === null) return;
    const x = tickToX(tick, this.view());
    if (x < 0 || x > this.width()) {
      this.view.update(view => centerOn(view, tick, this.width()));
    }
    this.picked.emit([...event.start.units]);
  }

  protected onClusterClick(click: Event, ids: readonly string[]): void {
    if (this.press?.moved) return;
    click.stopPropagation();
    this.press = null;
    const events = this.timeline().events.filter(e => ids.includes(e.id));
    this.view.set(
      fitRange(initialRange(this.system(), events, []), this.width(), 60)
    );
  }

  protected onWheel(event: WheelEvent): void {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      this.zoom(Math.exp(-event.deltaY * 0.01), this.localX(event));
      return;
    }
    const delta =
      Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? event.deltaX
        : event.deltaY;
    this.view.update(view => panBy(view, -delta));
  }

  protected zoom(factor: number, pivot = this.width() / 2): void {
    this.view.update(view => zoomAt(view, factor, pivot, this.minScale()));
  }
}
