import { describe, expect, it } from 'bun:test';
import { COMPACT_BYTES, COMPACT_ROWS, DocCompactor } from '../src/durable-objects/yjs-do-compactor';

/** What a document was loaded with. */
function loadedWith(rows: number, incrementalBytes = rows * 100, hadSnapshot = true) {
  const incrementalKeys = Array.from({ length: rows }, (_, i) => `old-${i}`);
  return {
    totalRowsRead: rows,
    hadSnapshot,
    incrementalKeys,
    incrementalBytes,
    corruptedKeys: [],
  };
}

/** A compactor whose compactions end when the test says so. */
function setUp() {
  /** The rows that each compaction so far was given. */
  const compactions: string[][] = [];
  const endings: ((rowsLeft: string[]) => void)[] = [];
  const compactor = new DocCompactor((rowKeys) => {
    compactions.push(rowKeys);
    return new Promise((resolve) => endings.push(resolve));
  });
  return {
    compactor,
    compactions,
    /** Store `count` rows of `bytes` bytes. */
    store: (count: number, name: string, bytes = 100) => {
      for (let i = 0; i < count; i++) compactor.stored(`${name}-${i}`, bytes);
    },
    /** End the compaction that is running, with these rows still stored. */
    end: async (rowsLeft: string[] = []) => {
      endings.shift()?.(rowsLeft);
      await Bun.sleep(0);
    },
  };
}

const named = (name: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${name}-${i}`);

describe('DocCompactor', () => {
  it('compacts after a number of rows, those found at loading included', async () => {
    const { compactor, compactions, store } = setUp();
    compactor.loaded(loadedWith(3));

    store(COMPACT_ROWS - 4, 'new');
    await Bun.sleep(0);
    expect(compactions).toEqual([]);

    store(1, 'last');
    await Bun.sleep(0);
    expect(compactions).toEqual([
      [...named('old', 3), ...named('new', COMPACT_ROWS - 4), 'last-0'],
    ]);
  });

  it('compacts after a number of bytes, however few rows hold them', async () => {
    const { compactor, compactions, store } = setUp();
    compactor.loaded(loadedWith(1, COMPACT_BYTES / 2));

    store(1, 'new', COMPACT_BYTES / 2 - 1);
    await Bun.sleep(0);
    expect(compactions).toEqual([]);

    store(1, 'last', 1);
    await Bun.sleep(0);
    expect(compactions).toEqual([['old-0', 'new-0', 'last-0']]);
  });

  it.each([
    ['many rows', loadedWith(COMPACT_ROWS)],
    ['large rows', loadedWith(2, COMPACT_BYTES)],
    ['rows, but no snapshot', loadedWith(1, 100, false)],
  ])('compacts at once what was loaded with %s', async (_name, loaded) => {
    const { compactor, compactions } = setUp();
    compactor.loaded(loaded);
    await Bun.sleep(0);
    expect(compactions).toEqual([loaded.incrementalKeys]);
  });

  it('writes the first snapshot of a document with its first row', async () => {
    const { compactor, compactions, store } = setUp();
    compactor.loaded(loadedWith(0, 0, false));
    await Bun.sleep(0);
    expect(compactions).toEqual([]);

    store(1, 'first');
    await Bun.sleep(0);
    expect(compactions).toEqual([['first-0']]);
  });

  it('starts counting again with each compaction', async () => {
    const { compactor, compactions, store, end } = setUp();
    compactor.loaded(loadedWith(COMPACT_ROWS, COMPACT_BYTES));
    await Bun.sleep(0);
    // Stored while the snapshot is being written, which doesn't hold it.
    store(1, 'meanwhile');
    await end();

    store(COMPACT_ROWS - 2, 'new');
    await Bun.sleep(0);
    expect(compactions).toHaveLength(1);

    store(1, 'last');
    await Bun.sleep(0);
    expect(compactions[1]).toEqual(['meanwhile-0', ...named('new', COMPACT_ROWS - 2), 'last-0']);
  });

  it('gives rows that are still stored to the next compaction, without hurrying it', async () => {
    const { compactor, compactions, store, end } = setUp();
    compactor.loaded(loadedWith(COMPACT_ROWS));
    await Bun.sleep(0);
    await end(['old-0', 'old-1']);

    store(COMPACT_ROWS - 1, 'new');
    await Bun.sleep(0);
    expect(compactions).toHaveLength(1);

    store(1, 'last');
    await Bun.sleep(0);
    expect(compactions[1]).toEqual(['old-0', 'old-1', ...named('new', COMPACT_ROWS - 1), 'last-0']);
  });

  it('writes one snapshot at a time, and one for all who ask meanwhile', async () => {
    const { compactor, compactions, store, end } = setUp();
    compactor.loaded(loadedWith(1));
    const done: string[] = [];
    void compactor.compact().then(() => done.push('first'));
    await Bun.sleep(0);
    expect(compactions).toEqual([['old-0']]);

    store(1, 'a');
    void compactor.compact().then(() => done.push('second'));
    store(1, 'b');
    void compactor.compact().then(() => done.push('third'));
    void compactor.finished().then(() => done.push('all'));
    await Bun.sleep(0);
    expect(compactions).toHaveLength(1);
    expect(done).toEqual([]);

    await end();
    expect(done).toEqual(['first']);
    // It begins only now, so it holds the row that came after it was asked for.
    expect(compactions.slice(1)).toEqual([['a-0', 'b-0']]);

    await end();
    expect(done).toEqual(['first', 'second', 'third', 'all']);
    expect(compactions).toHaveLength(2);
  });

  it('has nothing to finish before the first', async () => {
    const { compactor, compactions } = setUp();
    await compactor.finished();
    expect(compactions).toEqual([]);
  });
});
