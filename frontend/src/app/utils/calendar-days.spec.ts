import { afterEach, describe, expect, it, vi } from 'vitest';

import { addDays, browserTimeZone, todayIn } from './calendar-days';

describe('days of the calendar', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('todayIn resolves the calendar date in the given zone', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-06T23:30:00Z'));
    expect(todayIn('UTC')).toBe('2026-09-06');
    expect(todayIn('Pacific/Auckland')).toBe('2026-09-07');
    expect(todayIn('Not/AZone')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('addDays counts on across months, leap days and New Year', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-02', -3)).toBe('2026-12-30');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-14', 0)).toBe('2026-03-14');
  });

  it('browserTimeZone names the zone of this browser', () => {
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    expect(browserTimeZone()).toBe(timeZone);
  });

  it('browserTimeZone says nothing where the browser names no zone', () => {
    const options = Intl.DateTimeFormat().resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      ...options,
      timeZone: '',
    });
    expect(browserTimeZone()).toBeUndefined();
  });

  it('browserTimeZone says nothing where the browser refuses to tell', () => {
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new RangeError('no zone');
    });
    expect(browserTimeZone()).toBeUndefined();
  });
});
