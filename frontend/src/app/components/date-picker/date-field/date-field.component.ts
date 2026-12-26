import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
} from '@angular/core';
import { type FieldTree, FormField } from '@angular/forms/signals';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TranslocoModule } from '@jsverse/transloco';
import type { FieldSchema } from '@models/schema-types';
import {
  formatTimePoint,
  isValidTimePointFor,
  parseTimePoint,
  type TimePoint,
  timePointToInput,
  type TimeSystem,
} from '@models/time-system';
import { TimeSystemLibraryService } from '@services/timeline/time-system-library.service';

import type { PickedDate } from '../picked-date';
import { StoryTimelinesService } from '../story-timelines.service';
import { TimePointPickButtonComponent } from '../time-point-pick-button/time-point-pick-button.component';

/**
 * A date field on a worldbuilding element. The value stays plain text, so
 * "before the war" is as good as a date; a date written the way the calendar
 * expects can also be picked, and is shown spelled out underneath.
 */
@Component({
  selector: 'app-date-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormField,
    MatFormFieldModule,
    MatInputModule,
    TimePointPickButtonComponent,
    TranslocoModule,
  ],
  templateUrl: './date-field.component.html',
  styleUrl: './date-field.component.scss',
})
export class DateFieldComponent {
  private readonly library = inject(TimeSystemLibraryService);
  private readonly storyTimelines = inject(StoryTimelinesService);

  readonly field = input.required<FieldSchema>();
  /** The form node that holds the text. */
  readonly control = input.required<FieldTree<string>>();

  /** Imported data can hold a number where text belongs. */
  private readonly text = computed(() =>
    String(this.control()().value() ?? '')
  );

  /** The calendar last picked from here, for text that several can read. */
  private readonly pickedSystemId = linkedSignal({
    source: this.control,
    computation: () => '',
  });

  /**
   * The calendars to choose from: only the template's, if it set one. When
   * that one is gone the field is plain text, because another calendar would
   * read its dates as something else.
   */
  protected readonly systems = computed<readonly TimeSystem[]>(() => {
    const id = this.field().timeSystemId;
    if (!id) return this.library.systems();
    const fixed = this.library.resolveSystem(id);
    return fixed ? [fixed] : [];
  });

  /**
   * The calendar to read the text with: the one it was picked from, else one
   * that can read it, else the one the project's timelines use, else the first.
   */
  protected readonly system = computed<TimeSystem | null>(() => {
    const systems = this.systems();
    const used = this.storyTimelines
      .timelines()
      .map(timeline => systems.find(s => s.id === timeline.systemId))
      .find(system => system !== undefined);
    const text = this.text();
    const picked = systems.find(s => s.id === this.pickedSystemId());
    if (picked && parseDate(text, picked)) return picked;
    if (used && parseDate(text, used)) return used;
    return (
      systems.find(system => parseDate(text, system)) ??
      used ??
      systems[0] ??
      null
    );
  });

  protected readonly point = computed<TimePoint | null>(() => {
    const system = this.system();
    return system ? parseDate(this.text(), system) : null;
  });

  /** Whether several calendars can read the text, so that one is a guess. */
  private readonly ambiguous = computed(() => {
    const text = this.text();
    return this.systems().filter(s => parseDate(text, s)).length > 1;
  });

  /**
   * The date spelled out, when that says more than the text itself, with the
   * calendar it was read with when it could be another.
   */
  protected readonly formatted = computed(() => {
    const point = this.point();
    const system = this.system();
    if (!point || !system) return '';
    const formatted = formatTimePoint(point, system);
    if (this.ambiguous()) return `${formatted} · ${system.name}`;
    return formatted === this.text().trim() ? '' : formatted;
  });

  protected onPicked({ system, point }: PickedDate): void {
    this.pickedSystemId.set(system.id);
    this.write(timePointToInput(point, system));
  }

  protected write(value: string): void {
    this.control()().value.set(value);
  }
}

/** `text` as a date that exists in `system`, or null. */
function parseDate(text: string, system: TimeSystem): TimePoint | null {
  const point = parseTimePoint(text, system);
  return point && isValidTimePointFor(point, system) ? point : null;
}
