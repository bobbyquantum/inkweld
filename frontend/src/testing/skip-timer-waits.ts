import { vi } from 'vitest';

/**
 * Makes every timer started from now on fire as soon as the code waiting for
 * it yields, in due order and with `Date` moving along, so a test of a 400 ms
 * debounce or a "let the UI catch up" pause doesn't sit through it.
 *
 * Call it after the TestBed is set up. `setup-vitest.ts` puts the real timers
 * back after each test. Don't use it where a test asserts that something has
 * *not* happened yet: use `vi.useFakeTimers()` and advance the clock by hand.
 */
export function skipTimerWaits(): void {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'Date',
    ],
  });
  vi.setTimerTickMode('nextTimerAsync');
}
