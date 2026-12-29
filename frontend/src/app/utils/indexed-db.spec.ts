import { afterEach, describe, expect, it, vi } from 'vitest';

import { openInTime } from './indexed-db';

describe('openInTime', () => {
  const db = { close: vi.fn() } as unknown as IDBDatabase;

  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(db.close).mockClear();
  });

  it('gives what the browser opened', async () => {
    await expect(openInTime(Promise.resolve(db))).resolves.toBe(db);
    expect(db.close).not.toHaveBeenCalled();
  });

  it('gives the reason of a failure', async () => {
    const reason = new Error('Internal error');
    await expect(openInTime(Promise.reject(reason))).rejects.toBe(reason);
  });

  it('gives up on a browser that does not answer, and closes what comes later', async () => {
    const limit = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    let answer!: (late: IDBDatabase) => void;
    const opening = new Promise<IDBDatabase>(resolve => (answer = resolve));

    const waiting = openInTime(opening);
    limit.abort();
    await expect(waiting).rejects.toThrow('did not answer in time');

    answer(db);
    await opening;
    expect(db.close).toHaveBeenCalled();
  });
});
