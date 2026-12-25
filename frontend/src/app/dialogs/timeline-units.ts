import {
  isValidTimePointFor,
  type TimePoint,
  timePointToAbsolute,
  type TimeSystem,
  unitDropdownOptions,
  unitMaxValueFor,
  unitMinValue,
} from '@models/time-system';

const INT_RE = /^-?\d+$/;

/**
 * Build a {@link TimePoint} from an array of string unit values, validating
 * that each unit is an integer. Returns `null` if any unit fails the check.
 */
export function unitsToTimePoint(
  units: readonly string[],
  system: TimeSystem
): TimePoint | null {
  if (units.some(u => !INT_RE.test(String(u).trim()))) return null;
  return {
    systemId: system.id,
    units: units.map(u => String(u).trim()),
  };
}

/**
 * Unit values to start a date editor with: those of `point`, or the first
 * date of the calendar when there is none (or it is in another calendar).
 */
export function seedUnits(
  system: TimeSystem,
  point: TimePoint | undefined
): string[] {
  if (point?.systemId === system.id) {
    return point.units.slice(0, system.unitLabels.length).map(String);
  }
  return system.unitLabels.map((_, i) => String(unitMinValue(system, i)));
}

/** What is wrong with a date, or a start and end, being entered. */
export type DateRangeError = 'incomplete' | 'invalidPoint' | 'endBeforeStart';

/** Check a date being entered; `endUnits` is null when it has no end. */
export function dateRangeError(
  startUnits: readonly string[],
  endUnits: readonly string[] | null,
  system: TimeSystem
): DateRangeError | null {
  const start = unitsToTimePoint(startUnits, system);
  const end = endUnits ? unitsToTimePoint(endUnits, system) : start;
  if (!start || !end) return 'incomplete';
  if (
    !isValidTimePointFor(start, system) ||
    !isValidTimePointFor(end, system)
  ) {
    return 'invalidPoint';
  }
  return timePointToAbsolute(end, system) < timePointToAbsolute(start, system)
    ? 'endBeforeStart'
    : null;
}

/**
 * A unit value outside what its parent holds, such as day 31 of a 30-day
 * month, for the hint under a date editor.
 */
export interface UnitRangeProblem {
  /** Index of the unit that is out of range (never the top unit). */
  readonly index: number;
  /** Label of that unit, e.g. `Day`. */
  readonly unit: string;
  /** Label of its parent, e.g. `Month`. */
  readonly parent: string;
  /** The parent unit's value, as entered. */
  readonly parentValue: string;
  readonly min: number;
  readonly max: number;
}

/**
 * The first unit below the top whose value is outside what its parent's own
 * length allows (overrides included), or null. A unit that is empty or not
 * an integer, or whose parent isn't, is left to the form's own validators.
 */
export function unitRangeProblem(
  units: readonly string[],
  system: TimeSystem
): UnitRangeProblem | null {
  for (let i = 1; i < system.unitLabels.length; i++) {
    const raw = String(units[i] ?? '').trim();
    const parentValue = String(units[i - 1] ?? '').trim();
    if (!INT_RE.test(raw) || !INT_RE.test(parentValue)) return null;
    const min = unitMinValue(system, i);
    const max = unitMaxValueFor(system, i, parentValue);
    const value = Number(raw);
    if (max !== null && (value < min || value > max)) {
      return {
        index: i,
        unit: system.unitLabels[i],
        parent: system.unitLabels[i - 1],
        parentValue,
        min,
        max,
      };
    }
  }
  return null;
}

/**
 * Dropdown options for unit `i` of the date being edited: a unit below the
 * top lists only the values its parent (`units[i - 1]`) holds, so a 28-day
 * month offers 28 days.
 */
export function unitOptionsFor(
  system: TimeSystem,
  i: number,
  units: readonly string[] | undefined
): readonly { readonly value: string; readonly label: string }[] {
  const parent = i > 0 ? String(units?.[i - 1] ?? '').trim() : '';
  return INT_RE.test(parent)
    ? unitDropdownOptions(system, i, parent)
    : unitDropdownOptions(system, i);
}

export { INT_RE };
