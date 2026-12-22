import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { TranslocoModule } from '@jsverse/transloco';
import type { TimeSystem } from '@models/time-system';
import type {
  TimelineEra,
  TimelineEvent,
  TimelineTrack,
} from '@models/timeline.model';
import {
  contentRange,
  fitRange,
  itemRange,
  type TickRange,
  tickToX,
  xToTick,
} from '@utils/timeline/viewport';

const PADDING = 16;
/** Smallest the window marker gets, in pixels, so it can still be grabbed. */
const MIN_WINDOW = 14;
/** Height events are spread over, in pixels. */
const EVENTS_HEIGHT = 18;

/**
 * The whole timeline in one strip, with a window marking the visible part.
 * Click or drag to go somewhere else.
 */
@Component({
  selector: 'app-timeline-overview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoModule],
  templateUrl: './timeline-overview.component.html',
  styleUrl: './timeline-overview.component.scss',
})
export class TimelineOverviewComponent {
  readonly system = input.required<TimeSystem>();
  readonly events = input.required<readonly TimelineEvent[]>();
  readonly eras = input.required<readonly TimelineEra[]>();
  readonly tracks = input.required<readonly TimelineTrack[]>();
  /** What the timeline shows now. */
  readonly visible = input.required<TickRange>();

  /** The tick to put in the middle of the timeline. */
  readonly centerChange = output<bigint>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly width = signal(800);
  private dragging = false;

  private readonly view = computed(() => {
    const range = contentRange(this.system(), this.events(), this.eras());
    return range ? fitRange(range, this.width(), PADDING) : null;
  });

  protected readonly window = computed(() => {
    const view = this.view();
    if (!view) return null;
    const width = this.width();
    const clamp = (x: number) => Math.min(width, Math.max(0, x));
    const start = clamp(tickToX(this.visible().start, view));
    const end = clamp(tickToX(this.visible().end, view));
    const size = Math.max(MIN_WINDOW, end - start);
    return { left: Math.min(start, width - size), width: size };
  });

  protected readonly eraMarks = computed(() =>
    this.eras().flatMap(era => {
      const box = this.box(era);
      return box ? [{ id: era.id, color: era.color, ...box }] : [];
    })
  );

  protected readonly eventMarks = computed(() => {
    const tracks = this.tracks().filter(track => track.visible);
    const rows = new Map(tracks.map((track, i) => [track.id, i]));
    const rowHeight = EVENTS_HEIGHT / Math.max(1, tracks.length);
    return this.events().flatMap(event => {
      const row = rows.get(event.trackId);
      const box = this.box(event);
      if (row === undefined || !box) return [];
      return [
        {
          id: event.id,
          color: event.color ?? tracks[row].color,
          top: row * rowHeight,
          ...box,
        },
      ];
    });
  });

  constructor() {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width);
      if (width > 0) this.width.set(width);
    });
    observer.observe(this.host.nativeElement);
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }

  private box(
    item: Pick<TimelineEvent, 'start' | 'end'>
  ): { left: number; width: number } | null {
    const view = this.view();
    const range = itemRange(item, this.system());
    if (!view || !range) return null;
    const left = tickToX(range.start, view);
    return { left, width: Math.max(3, tickToX(range.end, view) - left) };
  }

  protected onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    this.dragging = true;
    // The element that listens for the moves has to be the one that gets them.
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    this.moveTo(event);
  }

  protected onPointerMove(event: PointerEvent): void {
    if (this.dragging) this.moveTo(event);
  }

  protected onPointerUp(): void {
    this.dragging = false;
  }

  private moveTo(event: PointerEvent): void {
    const view = this.view();
    if (!view) return;
    const left = this.host.nativeElement.getBoundingClientRect().left;
    this.centerChange.emit(xToTick(event.clientX - left, view));
  }
}
