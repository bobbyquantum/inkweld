import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { waitAtMost } from './wait-at-most';

describe('waitAtMost', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('ends with the work and leaves no timer behind', async () => {
    await waitAtMost(Promise.resolve(), 1000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ends after the limit while the work goes on', async () => {
    const ended = vi.fn();
    void waitAtMost(new Promise(() => {}), 1000).then(ended);

    await vi.advanceTimersByTimeAsync(999);
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('fails when the work fails in time', async () => {
    await expect(
      waitAtMost(Promise.reject(new Error('refused')), 1000)
    ).rejects.toThrow('refused');
  });
});
