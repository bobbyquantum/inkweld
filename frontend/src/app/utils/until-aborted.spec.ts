import { beforeEach, describe, expect, it, vi } from 'vitest';

import { untilAborted } from './until-aborted';

describe('untilAborted', () => {
  const reason = new Error('Cancelled');
  let waiting: AbortController;

  beforeEach(() => {
    waiting = new AbortController();
  });

  it('gives what the work gives, and then leaves the signal alone', async () => {
    const removed = vi.spyOn(AbortController.prototype, 'abort');

    await expect(
      untilAborted(() => Promise.resolve('book'), waiting.signal)
    ).resolves.toBe('book');

    expect(removed).toHaveBeenCalledOnce();
    removed.mockRestore();
  });

  it('fails as the work fails', async () => {
    const failure = new Error('no program');

    await expect(
      untilAborted(() => Promise.reject(failure), waiting.signal)
    ).rejects.toBe(failure);
  });

  it('does not wait for work that goes on', async () => {
    const result = untilAborted(() => new Promise(() => {}), waiting.signal);

    waiting.abort(reason);

    await expect(result).rejects.toBe(reason);
  });

  it('gives nothing that was finished in the moment of the abort', async () => {
    const work = () => {
      waiting.abort(reason);
      return Promise.resolve('book');
    };

    await expect(untilAborted(work, waiting.signal)).rejects.toBe(reason);
  });

  it('does not begin when nobody waits any more', async () => {
    const work = vi.fn<() => Promise<void>>();
    waiting.abort(reason);

    await expect(untilAborted(work, waiting.signal)).rejects.toBe(reason);
    expect(work).not.toHaveBeenCalled();
  });
});
