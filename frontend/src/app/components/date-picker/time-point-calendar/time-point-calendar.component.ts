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

/** Values per page of a unit with many of them: years, mostly. */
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

  /** Whether there are more values than fit on a page, so one can be typed. */
  protected readonly canJump = computed(() => {
    const max = this.maxValue(this.page().prefix);
    const min = this.minValue(this.page().prefix);
    return max === null || max - min >= this.pageSize(this.level());
  });

  /** The values that can be typed. */
  protected readonly jumpRange = computed(() => {
    const { prefix } = this.page();
    return {
      min: this.minValue(prefix).toString(),
      max: this.maxValue(prefix)?.toString() ?? null,
    };
  });

  /** Whether there are dates before this page. */
  protected readonly hasPrevious = computed(() => {
    const { prefix, first } = this.page();
    return [...prefix, first.toString()].some(
      (value, level) => BigInt(value) > unitMinValue(this.system(), level)
    );
  });

  /** Fewer columns for names, more for long runs of numbers. */
  protected readonly columns = computed(() => {
    const longest = Math.max(...this.cells().map(cell => cell.label.length));
    if (this.pageSize(this.level()) === TOP_PAGE) {
      if (longest <= 7) return 5;
      if (longest <= 12) return 3;
      return longest <= 20 ? 2 : 1;
    }
    if (longest > 5) return 3;
    if (this.level() < this.system().unitLabels.length - 1) return 4;
    return this.longestPage() > 42 ? 10 : 7;
  });

  /** Most cells a page of this unit may have: 31 for days, also in February. */
  private readonly longestPage = computed(() => {
    const level = this.level();
    const max = unitMaxValue(this.system(), level);
    const size = Number(this.pageSize(level));
    if (level === 0) return size;
    if (max === null) return this.cells().length;
    const count = max - Number(unitMinValue(this.system(), level)) + 1;
    return Math.min(count, size);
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

  /**
   * Values per page of a unit. The last one, days mostly, shows as many as it
   * can at once; a longer list above it is paged like years.
   */
  private pageSize(level: number): bigint {
    if (level === 0) return TOP_PAGE;
    const system = this.system();
    const max = unitMaxValue(system, level);
    const isLast = level === system.unitLabels.length - 1;
    const long =
      max === null ||
      BigInt(max) - BigInt(unitMinValue(system, level)) >= UNIT_PAGE;
    return !isLast && long ? TOP_PAGE : UNIT_PAGE;
  }

  /** The page under `prefix` that shows `value`. */
  private pageWith(prefix: readonly string[], value: bigint): CalendarPage {
    if (prefix.length === 0) {
      const offset = ((value % TOP_PAGE) + TOP_PAGE) % TOP_PAGE;
      return { prefix, first: value - offset };
    }
    const min = this.minValue(prefix);
    const size = this.pageSize(prefix.length);
    return { prefix, first: min + ((value - min) / size) * size };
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
    const last = first + this.pageSize(prefix.length) - 1n;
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
    const target = first + this.pageSize(prefix.length) * BigInt(delta);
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

  /** Jump to a typed value, such as a year. */
  protected jumpTo(event: Event): void {
    event.preventDefault();
    const input = event.target as HTMLInputElement;
    const raw = input.value.trim();
    const { prefix } = this.page();
    const max = this.maxValue(prefix);
    if (
      !INT_RE.test(raw) ||
      BigInt(raw) < this.minValue(prefix) ||
      (max !== null && BigInt(raw) > max)
    ) {
      // The browser says what is wrong, such as a year before the first.
      input.reportValidity();
      return;
    }
    const value = BigInt(raw);
    if (prefix.length < this.system().unitLabels.length - 1) {
      this.choose(value.toString());
      return;
    }
    // Show the day rather than pick it, which would close the picker.
    this.page.set(this.pageWith(prefix, value));
    this.activeIndex.set(
      this.cells().findIndex(cell => cell.value === value.toString())
    );
    this.focusActive();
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
