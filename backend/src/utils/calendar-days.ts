/**
 * Days of the calendar, written as `YYYY-MM-DD`, in the time zone of whoever
 * looks at them: what somebody writes late in the evening belongs to that day,
 * although it may be the next one in Greenwich already.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Is `tz` an IANA zone the runtime understands? */
export function isValidTimeZone(tz: string | undefined): tz is string {
  if (!tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Finds the day of an instant (epoch ms) in `timeZone`. Ask for it once and
 * use it for all rows: making one takes longer than finding hundreds of days.
 */
export function dayIn(timeZone: string): (ms: number) => string {
  // en-CA gives ISO ordering (YYYY-MM-DD) without needing to reassemble parts.
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return (ms) => format.format(ms);
}

/** The day `n` days after `day` (pure calendar arithmetic, zone-free). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function yearOf(day: string): number {
  return Number(day.slice(0, 4));
}

/** Every day of `year`: 365 or 366. */
export function daysOfYear(year: number): string[] {
  const first = `${year}-01-01`;
  const length = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY_MS;
  return Array.from({ length }, (_, n) => addDays(first, n));
}
