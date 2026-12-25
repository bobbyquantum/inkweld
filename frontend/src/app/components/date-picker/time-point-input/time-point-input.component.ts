import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import {
  unitOptionsFor,
  type UnitRangeProblem,
  unitRangeProblem,
  unitsToTimePoint,
} from '@dialogs/timeline-units';
import { TranslocoModule } from '@jsverse/transloco';
import {
  isValidTimePointFor,
  type TimePoint,
  type TimeSystem,
  unitInputModeFor,
} from '@models/time-system';

import { TimePointPickButtonComponent } from '../time-point-pick-button/time-point-pick-button.component';

/**
 * A date in one calendar, for dialogs: a box per unit, and a button that
 * opens the date picker. The owner keeps the unit values and decides what is
 * valid to save.
 */
@Component({
  selector: 'app-time-point-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    TimePointPickButtonComponent,
    TranslocoModule,
  ],
  templateUrl: './time-point-input.component.html',
  styleUrl: './time-point-input.component.scss',
})
export class TimePointInputComponent {
  readonly system = input.required<TimeSystem>();
  /** One value per unit, as typed; may be empty or not a number. */
  readonly units = input.required<readonly string[]>();
  readonly readOnly = input(false);
  /** Prefix of the test ids and element ids of the boxes. */
  readonly testIdPrefix = input.required<string>();
  /** What the date is, e.g. "Start". Names the group and the button. */
  readonly label = input.required<string>();

  readonly unitsChange = output<string[]>();

  /**
   * What is in the boxes now. Two boxes can change before the owner's values
   * come back round, and the second must not undo the first.
   */
  private readonly current = linkedSignal(() => this.units());

  /** The boxes; dropdowns list only what their parent unit holds. */
  protected readonly boxes = computed(() => {
    const system = this.system();
    const units = this.current();
    return system.unitLabels.map((label, index) => {
      const dropdown = unitInputModeFor(system, index) === 'dropdown';
      return {
        index,
        label,
        dropdown,
        value: units[index] ?? '',
        options: dropdown ? unitOptionsFor(system, index, units) : [],
      };
    });
  });

  protected readonly systems = computed(() => [this.system()]);

  /** The first unit past its parent's length, for the hint. */
  protected readonly rangeProblem = computed<UnitRangeProblem | null>(() =>
    unitRangeProblem(this.current(), this.system())
  );

  /** The date, once every box makes sense. */
  protected readonly point = computed<TimePoint | null>(() => {
    const system = this.system();
    const point = unitsToTimePoint(this.current(), system);
    return point && isValidTimePointFor(point, system) ? point : null;
  });

  protected setUnit(index: number, value: string): void {
    const next = this.system().unitLabels.map(
      (_, i) => this.current()[i] ?? ''
    );
    next[index] = value;
    this.change(next);
  }

  protected onPicked(point: TimePoint): void {
    this.change([...point.units]);
  }

  private change(units: string[]): void {
    this.current.set(units);
    this.unitsChange.emit(units);
  }
}
