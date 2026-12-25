import { describe, expect, it, vi } from 'vitest';

import { confirmLoss } from './confirm-loss';

describe('confirmLoss', () => {
  it('asks once when nothing changes', async () => {
    const ask = vi.fn().mockResolvedValue(true);
    expect(await confirmLoss(() => 2, ask)).toBe(true);
    expect(ask.mock.calls).toEqual([[2]]);
  });

  it('asks again while more would go than was shown', async () => {
    let count = 0;
    const ask = vi.fn(() => {
      if (count < 2) count++;
      return Promise.resolve(true);
    });
    expect(await confirmLoss(() => count, ask)).toBe(true);
    expect(ask.mock.calls).toEqual([[0], [1], [2]]);
  });

  it('stops at a no', async () => {
    const ask = vi.fn().mockResolvedValue(false);
    expect(await confirmLoss(() => 1, ask)).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
