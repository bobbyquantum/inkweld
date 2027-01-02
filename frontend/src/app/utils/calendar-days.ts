/**
 * Days of the calendar as `YYYY-MM-DD`, in the time zone of whoever looks at
 * them. The server counts words by such days.
 */

/** The IANA zone of this browser, or undefined where it doesn't tell. */
export function browserTimeZone(): string | undefined {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/** Today in `timeZone` (falls back to the browser's zone). */
export function todayIn(timeZone?: string): string {
  const opts: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  };
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat('en-CA', { ...opts, timeZone });
  } catch {
    fmt = new Intl.DateTimeFormat('en-CA', opts);
  }
  // en-CA formats as YYYY-MM-DD.
  return fmt.format(new Date());
}

/** The day `n` days after `day` (before it, for a negative number). */
export function addDays(day: string, n: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
}
