import type { TimePoint, TimeSystem } from '@models/time-system';

/** A date chosen in a picker, with the calendar it is in. */
export interface PickedDate {
  readonly system: TimeSystem;
  readonly point: TimePoint;
}
