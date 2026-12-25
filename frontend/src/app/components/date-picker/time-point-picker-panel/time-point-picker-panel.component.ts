import { A11yModule } from '@angular/cdk/a11y';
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
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { TranslocoModule } from '@jsverse/transloco';
import {
  formatTimePoint,
  isValidTimePointFor,
  type TimePoint,
  type TimeSystem,
} from '@models/time-system';
import { safeTick } from '@utils/timeline/viewport';

import type { PickedDate } from '../picked-date';
import { StoryTimelinesService } from '../story-timelines.service';
import { TimePointCalendarComponent } from '../time-point-calendar/time-point-calendar.component';
import { TimePointTimelineComponent } from '../time-point-timeline/time-point-timeline.component';

/**
 * The date picker: a calendar for any time system, and the project's own
 * timelines to pick a date from. Each choice is reported at once; choosing a
 * day in the calendar also closes the picker.
 */
@Component({
  selector: 'app-time-point-picker-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    A11yModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatSelectModule,
    TimePointCalendarComponent,
    TimePointTimelineComponent,
    TranslocoModule,
  ],
  templateUrl: './time-point-picker-panel.component.html',
  styleUrl: './time-point-picker-panel.component.scss',
})
export class TimePointPickerPanelComponent {
  private readonly storyTimelines = inject(StoryTimelinesService);

  readonly systems = input.required<readonly TimeSystem[]>();
  readonly systemId = input.required<string>();
  readonly value = input<TimePoint | null>(null);
  readonly allowCirca = input(false);
  readonly allowClear = input(false);
  /** Accessible name of the dialog. */
  readonly label = input.required<string>();

  readonly picked = output<PickedDate>();
  readonly cleared = output<void>();
  readonly done = output<void>();
  /** The panel changed size, so whatever places it should do so again. */
  readonly resized = output<void>();

  protected readonly tab = signal<'calendar' | 'timeline'>('calendar');

  protected readonly selectedSystemId = linkedSignal(() => this.systemId());
  protected readonly system = computed(
    () =>
      this.systems().find(system => system.id === this.selectedSystemId()) ??
      this.systems()[0]
  );

  /** The current date, when it is in the calendar being shown. */
  protected readonly point = computed<TimePoint | null>(() => {
    const value = this.value();
    return value && isValidTimePointFor(value, this.system()) ? value : null;
  });

  protected readonly circa = linkedSignal(() => this.value()?.circa ?? false);

  protected readonly summary = computed(() => {
    const point = this.point();
    return point ? formatTimePoint(point, this.system()) : '';
  });

  protected readonly timelines = computed(() =>
    this.storyTimelines.withContent(this.system())
  );

  protected readonly activeTab = computed(() =>
    this.timelines().length > 0 ? this.tab() : 'calendar'
  );

  /** Start of every event on those timelines, for the calendar's dots. */
  protected readonly eventTicks = computed(() =>
    this.timelines()
      .flatMap(timeline => timeline.events)
      .map(event => safeTick(event.start, this.system()))
      .filter(tick => tick !== null)
  );

  constructor() {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => this.resized.emit());
    observer.observe(inject<ElementRef<HTMLElement>>(ElementRef).nativeElement);
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }

  protected onPicked(units: readonly string[], close: boolean): void {
    this.emit(units);
    if (close) this.done.emit();
  }

  protected onCirca(circa: boolean): void {
    this.circa.set(circa);
    const point = this.point();
    if (point) this.emit(point.units);
  }

  protected onClear(): void {
    this.cleared.emit();
    this.done.emit();
  }

  private emit(units: readonly string[]): void {
    const system = this.system();
    this.picked.emit({
      system,
      point: {
        systemId: system.id,
        units,
        ...(this.allowCirca() && this.circa() ? { circa: true } : {}),
      },
    });
  }
}
