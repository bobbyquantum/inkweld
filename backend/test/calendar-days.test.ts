import { describe, expect, it } from 'bun:test';
import { addDays, dayIn, daysOfYear, isValidTimeZone, yearOf } from '../src/utils/calendar-days';

describe('days of the calendar', () => {
  it('accepts IANA zones and rejects junk', () => {
    expect(isValidTimeZone('Europe/London')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Not/AZone')).toBe(false);
    expect(isValidTimeZone(undefined)).toBe(false);
    expect(isValidTimeZone('x'.repeat(65))).toBe(false);
  });

  it('finds the day of an instant in the zone', () => {
    // 23:30 UTC on Mar 14 is already Mar 15 in Tokyo, still Mar 14 in London.
    const ms = Date.UTC(2026, 2, 14, 23, 30);
    expect(dayIn('UTC')(ms)).toBe('2026-03-14');
    expect(dayIn('Asia/Tokyo')(ms)).toBe('2026-03-15');
    expect(dayIn('America/Los_Angeles')(ms)).toBe('2026-03-14');
  });

  it('counts on across months, leap days and New Year', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-03-14', 0)).toBe('2026-03-14');
    expect(yearOf('2026-12-31')).toBe(2026);
  });

  it('lists 365 days of a year, or 366 in a leap year, in order', () => {
    const days = daysOfYear(2026);
    expect(days).toHaveLength(365);
    expect(days[0]).toBe('2026-01-01');
    expect(days.at(-1)).toBe('2026-12-31');
    expect(daysOfYear(2028)).toHaveLength(366);
  });
});
