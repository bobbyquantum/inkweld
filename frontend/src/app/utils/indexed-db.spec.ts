import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { deleteDatabase, refuseWrites } from '../../testing/document-database';
import { commit, openInTime, whenComplete } from './indexed-db';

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

describe('commit', () => {
  const NAME = 'commit';
  let db: IDBDatabase;

  beforeEach(async () => {
    db = await new Promise(resolve => {
      const request = indexedDB.open(NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('words');
      request.onsuccess = () => resolve(request.result);
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    db.close();
    await deleteDatabase(NAME);
  });

  function put(word: string): Promise<void> {
    const transaction = db.transaction('words', 'readwrite');
    transaction.objectStore('words').put(word, 'last');
    return commit(transaction);
  }

  async function storedWord(): Promise<unknown> {
    const transaction = db.transaction('words');
    const word = transaction.objectStore('words').get('last');
    await whenComplete(transaction);
    return word.result as unknown;
  }

  it('resolves once what was asked is stored', async () => {
    const transactions = vi.spyOn(IDBTransaction.prototype, 'commit');
    const stored = put('time');
    expect(transactions).toHaveBeenCalledOnce();
    await stored;
    expect(await storedWord()).toBe('time');
  });

  it('gives the reason when there is no room', async () => {
    refuseWrites();
    await expect(put('time')).rejects.toThrow('No room');
    expect(await storedWord()).toBeUndefined();
  });
});
