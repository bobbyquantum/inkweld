import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { INT_RE } from '@dialogs/timeline-units';
import { TranslocoModule } from '@jsverse/transloco';
import {
  absoluteToTimePoint,
  type TimePoint,
  type TimeSystem,
  unitMaxValue,
  unitMaxValueFor,
  unitMinValue,
  unitStartTick,
} from '@models/time-system';
import {
  nextPrefix,
  previousPrefix,
  unitValueLabel,
} from '@utils/timeline/ruler';
import { defaultTopValue } from '@utils/timeline/viewport';

/** Which values the grid is showing. */
interface CalendarPage {
  /** Values of the units above the one shown; its length is the level. */
  readonly prefix: readonly string[];
  /** First value in the grid. */
  readonly first: bigint;
}

interface CalendarCell {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
  /** Events that start inside this unit. */
  readonly events: number;
}

/** Top units (years) per page. */
const TOP_PAGE = 20n;
/** Most values of any other unit per page. */
const UNIT_PAGE = 100n;

/**
 * A calendar for any time system. Shows one unit at a time: pick a year, then
 * a month, then a day, however many units the system has and whatever length
 * each one is.
 */
@Component({
  selector: 'app-time-point-calendar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslocoModule],
  templateUrl: './time-point-calendar.component.html',
  styleUrl: './time-point-calendar.component.scss',
})
export class TimePointCalendarComponent {
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly system = input.required<TimeSystem>();
  readonly value = input<TimePoint | null>(null);
  /** Ticks where events start, marked with a dot. */
  readonly eventTicks = input<readonly bigint[]>([]);

  /** The unit values of a complete date. */
  readonly picked = output<string[]>();

  protected readonly page = linkedSignal<TimeSystem, CalendarPage>({
    source: this.system,
    computation: system => untracked(() => this.startPage(system)),
  });

  protected readonly level = computed(() => this.page().prefix.length);
  protected readonly unitLabel = computed(
    () => this.system().unitLabels[this.level()]
  );

  /** The units above the one shown; clicking one goes back to choosing it. */
  protected readonly crumbs = computed(() =>
    this.page().prefix.map((value, level) => ({
      level,
      label: unitValueLabel(this.system(), level, value),
      unit: this.system().unitLabels[level],
    }))
  );

  protected readonly cells = computed<CalendarCell[]>(() => {
    const system = this.system();
    const { prefix, first } = this.page();
    const last = this.lastOnPage(prefix, first);
    const selected = this.value()?.units;
    const inSelected =
      !!selected && prefix.every((value, i) => value === selected[i]);
    const ticks = this.eventTicks();
    const cells: CalendarCell[] = [];
    const min = this.minValue(prefix);
    for (let v = first; v <= last; v++) {
      if (v < min) continue;
      const value = v.toString();
      const path = [...prefix, value];
      const start = unitStartTick(system, path);
      const end = unitStartTick(system, nextPrefix(path, system));
      cells.push({
        value,
        label: unitValueLabel(system, prefix.length, value),
        selected: inSelected && selected[prefix.length] === value,
        events: ticks.filter(tick => tick >= start && tick < end).length,
      });
    }
    return cells;
  });

  /** The first year. */
  protected readonly topMin = computed(() => unitMinValue(this.system(), 0));

  /** Whether there are dates before this page. */
  protected readonly hasPrevious = computed(() => {
    const { prefix, first } = this.page();
    return [...prefix, first.toString()].some(
      (value, level) => BigInt(value) > unitMinValue(this.system(), level)
    );
  });

  /** Fewer columns for names, more for long runs of numbers. */
  protected readonly columns = computed(() => {
    const cells = this.cells();
    if (this.level() === 0) return 5;
    if (cells.some(cell => cell.label.length > 5)) return 3;
    if (this.level() < this.system().unitLabels.length - 1) return 4;
    return this.longestPage() > 42 ? 10 : 7;
  });

  /** Most cells a page of this unit may have: 31 for days, also in February. */
  private readonly longestPage = computed(() => {
    const level = this.level();
    const max = unitMaxValue(this.system(), level);
    if (level === 0) return Number(TOP_PAGE);
    if (max === null) return this.cells().length;
    const count = max - Number(unitMinValue(this.system(), level)) + 1;
    return Math.min(count, Number(UNIT_PAGE));
  });

  /**
   * Rows to keep room for, so the buttons above the grid stay under the
   * pointer when the next month is longer.
   */
  protected readonly rows = computed(() =>
    Math.ceil(this.longestPage() / this.columns())
  );

  /** The cell the Tab key reaches; arrow keys move it. */
  protected readonly activeIndex = linkedSignal(() =>
    Math.max(
      0,
      this.cells().findIndex(cell => cell.selected)
    )
  );

  private startPage(system: TimeSystem): CalendarPage {
    const units = this.value()?.units;
    if (units) {
      return this.pageWith(units.slice(0, -1), BigInt(units.at(-1) ?? '1'));
    }
    return this.pageWith([], this.likelyTopValue(system));
  }

  /** The year to open on: where the story's events are, else a default. */
  private likelyTopValue(system: TimeSystem): bigint {
    const ticks = [...this.eventTicks()].sort((a, b) => (a < b ? -1 : 1));
    const middle = ticks[Math.floor(ticks.length / 2)];
    return middle === undefined
      ? defaultTopValue(system)
      : BigInt(absoluteToTimePoint(middle, system).units[0]);
  }

  /** The page under `prefix` that shows `value`. */
  private pageWith(prefix: readonly string[], value: bigint): CalendarPage {
    if (prefix.length === 0) {
      const offset = ((value % TOP_PAGE) + TOP_PAGE) % TOP_PAGE;
      return { prefix, first: value - offset };
    }
    const min = this.minValue(prefix);
    return { prefix, first: min + ((value - min) / UNIT_PAGE) * UNIT_PAGE };
  }

  private minValue(prefix: readonly string[]): bigint {
    return BigInt(unitMinValue(this.system(), prefix.length));
  }

  private maxValue(prefix: readonly string[]): bigint | null {
    const max = unitMaxValueFor(
      this.system(),
      prefix.length,
      prefix.at(-1) ?? ''
    );
    return max === null ? null : BigInt(max);
  }

  private lastOnPage(prefix: readonly string[], first: bigint): bigint {
    if (prefix.length === 0) return first + TOP_PAGE - 1n;
    const last = first + UNIT_PAGE - 1n;
    const max = this.maxValue(prefix) ?? last;
    return max < last ? max : last;
  }

  protected goToLevel(level: number): void {
    const { prefix } = this.page();
    this.page.set(this.pageWith(prefix.slice(0, level), BigInt(prefix[level])));
    this.focusActive();
  }

  /** The previous or next page, carrying into the units above. */
  protected turnPage(delta: 1 | -1): void {
    if (delta === -1 && !this.hasPrevious()) return;
    const { prefix, first } = this.page();
    if (prefix.length === 0) {
      this.page.set({ prefix, first: first + TOP_PAGE * BigInt(delta) });
      return;
    }
    const target = first + UNIT_PAGE * BigInt(delta);
    const max = this.maxValue(prefix);
    if (target >= this.minValue(prefix) && (max === null || target <= max)) {
      this.page.set({ prefix, first: target });
      return;
    }
    const system = this.system();
    const parent =
      delta === 1 ? nextPrefix(prefix, system) : previousPrefix(prefix, system);
    const value =
      delta === 1
        ? this.minValue(parent)
        : (this.maxValue(parent) ?? this.minValue(parent));
    this.page.set(this.pageWith(parent, value));
  }

  protected choose(value: string): void {
    const path = [...this.page().prefix, value];
    if (path.length === this.system().unitLabels.length) {
      this.picked.emit(path);
      return;
    }
    this.page.set({ prefix: path, first: this.minValue(path) });
    this.focusActive();
  }

  /** Jump to a typed year. */
  protected jumpTo(event: Event): void {
    event.preventDefault();
    const input = event.target as HTMLInputElement;
    const raw = input.value.trim();
    if (!INT_RE.test(raw) || BigInt(raw) < this.minValue([])) {
      // The browser says what is wrong, such as a year before the first.
      input.reportValidity();
      return;
    }
    this.choose(BigInt(raw).toString());
  }

  protected onKeydown(event: KeyboardEvent): void {
    const step = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -this.columns(),
      ArrowDown: this.columns(),
    }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      this.moveActive(this.activeIndex() + step);
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      this.turnPage(event.key === 'PageUp' ? -1 : 1);
      this.focusActive();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      this.moveActive(event.key === 'Home' ? 0 : this.cells().length - 1);
    }
  }

  private moveActive(index: number): void {
    const count = this.cells().length;
    if (index < 0 && !this.hasPrevious()) {
      this.activeIndex.set(0);
    } else if (index < 0) {
      this.turnPage(-1);
      this.activeIndex.set(Math.max(0, this.cells().length + index));
    } else if (index >= count) {
      this.turnPage(1);
      this.activeIndex.set(Math.min(index - count, this.cells().length - 1));
    } else {
      this.activeIndex.set(index);
    }
    this.focusActive();
  }

  private focusActive(): void {
    afterNextRender(
      () =>
        this.host.nativeElement
          .querySelector<HTMLElement>('.cell[tabindex="0"]')
          ?.focus(),
      { injector: this.injector }
    );
  }
}
