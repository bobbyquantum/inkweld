import { describe, expect, it } from 'bun:test';
import { STORED_VALUE_LIMIT } from '../src/durable-objects/do-storage';
import {
  forEachSnapshot,
  hasSnapshot,
  isSnapshotRow,
  writeSnapshot,
} from '../src/durable-objects/yjs-do-snapshot';
import { StorageDouble } from './do-storage-double';

const PREFIX = 'doc:alice:novel:elements:';
const SINGLE = `${PREFIX}snapshot`;
const INDEX = `${PREFIX}snapshot-parts`;
const part = (set: 'a' | 'b', n: string) => `${PREFIX}snapshot-part:${set}:${n}`;

/** A state of this many bytes, unlike the one of any other `seed`. */
function stateOf(bytes: number, seed = 1): Uint8Array {
  const state = new Uint8Array(bytes);
  for (let i = 0; i < bytes; i += 1000) state[i] = (i / 1000 + seed * 7) % 256;
  state[bytes - 1] = seed;
  return state;
}

/** What is stored, in short: the key and the last byte of each snapshot, or that it is broken. */
async function stored(storage: StorageDouble): Promise<[string, number | 'broken' | undefined][]> {
  const found: [string, number | 'broken' | undefined][] = [];
  await forEachSnapshot(storage, PREFIX, ({ key, bytes }) => {
    found.push([key, bytes ? bytes.at(-1) : 'broken']);
  });
  return found;
}

/** Write a snapshot and delete what it takes the place of, as `compact` does. */
async function replaceSnapshot(storage: StorageDouble, state: Uint8Array): Promise<void> {
  const replaced = await writeSnapshot(storage, PREFIX, state);
  if (replaced.length > 0) await storage.delete(replaced);
}

const SMALL = 50_000;
const LARGE = 2 * STORED_VALUE_LIMIT + 1;

describe('snapshots of a document', () => {
  it('finds none before the first', async () => {
    const storage = new StorageDouble();
    expect(await stored(storage)).toEqual([]);
    expect(await hasSnapshot(storage, PREFIX)).toBe(false);
  });

  it('stores a state that fits into a value as one row', async () => {
    const storage = new StorageDouble();
    const state = stateOf(STORED_VALUE_LIMIT);

    expect(await writeSnapshot(storage, PREFIX, state)).toEqual([]);

    expect(storage.keys()).toEqual([SINGLE]);
    expect(await hasSnapshot(storage, PREFIX)).toBe(true);
    const found: unknown[] = [];
    await forEachSnapshot(storage, PREFIX, ({ key, rows, bytes }) => {
      found.push([key, rows, Buffer.compare(bytes as Uint8Array, state)]);
    });
    expect(found).toEqual([[SINGLE, 1, 0]]);
  });

  it('stores a larger one in parts, and reads it as it was', async () => {
    const storage = new StorageDouble();
    const state = stateOf(LARGE);

    await replaceSnapshot(storage, state);

    expect(storage.keys()).toEqual([part('a', '00'), part('a', '01'), part('a', '02'), INDEX]);
    expect(await hasSnapshot(storage, PREFIX)).toBe(true);
    const found: unknown[] = [];
    await forEachSnapshot(storage, PREFIX, ({ key, rows, bytes }) => {
      found.push([key, rows, Buffer.compare(bytes as Uint8Array, state)]);
    });
    expect(found).toEqual([[INDEX, 4, 0]]);
  });

  it('stores the largest state that both sets have names for', async () => {
    const storage = new StorageDouble();
    const huge = {
      byteLength: 63 * STORED_VALUE_LIMIT,
      slice: (start: number) => new Uint8Array([start / STORED_VALUE_LIMIT]),
    };

    await writeSnapshot(storage, PREFIX, huge as unknown as Uint8Array);

    expect(storage.keys()).toHaveLength(64);
    expect(storage.rows.get(part('a', '62'))).toEqual(new Uint8Array([62]));
  });

  it('refuses a state that no isolate could read again, and writes nothing', async () => {
    const storage = new StorageDouble([[SINGLE, stateOf(SMALL)]]);

    await expect(
      writeSnapshot(storage, PREFIX, new Uint8Array(63 * STORED_VALUE_LIMIT + 1))
    ).rejects.toThrow(RangeError);

    expect(storage.keys()).toEqual([SINGLE]);
  });

  it.each<[string, number[], number, string[]]>([
    ['a small one after a small one', [SMALL], SMALL, [SINGLE]],
    [
      'a large one after a small one',
      [SMALL],
      LARGE,
      [part('a', '00'), part('a', '01'), part('a', '02'), INDEX],
    ],
    ['a small one after a large one', [LARGE], SMALL, [SINGLE]],
    ['a small one after two large ones', [LARGE, LARGE], SMALL, [SINGLE]],
    [
      'a large one after a larger one',
      [LARGE + STORED_VALUE_LIMIT],
      LARGE,
      [part('b', '00'), part('b', '01'), part('b', '02'), INDEX],
    ],
  ])('leaves nothing behind of those before: %s', async (_name, before, after, keys) => {
    const storage = new StorageDouble();
    for (const bytes of before) await replaceSnapshot(storage, stateOf(bytes, 1));

    await replaceSnapshot(storage, stateOf(after, 2));

    expect(storage.keys()).toEqual(keys);
    expect((await stored(storage)).map(([, seed]) => seed)).toEqual([2]);
  });

  it.each<[string, number, number]>([
    ['a small one by a small one', SMALL, SMALL],
    ['a small one by a large one', SMALL, LARGE],
    ['a large one by a small one', LARGE, SMALL],
    ['a large one by a large one', LARGE, LARGE + 3 * STORED_VALUE_LIMIT],
  ])('is whole wherever a write is cut off: %s', async (_name, before, after) => {
    // The longest takes eight writes: six parts, their names, and the deletion.
    for (let writes = 0; writes <= 8; writes++) {
      const storage = new StorageDouble();
      await replaceSnapshot(storage, stateOf(before, 1));

      storage.dieAfter(writes);
      await replaceSnapshot(storage, stateOf(after, 2)).catch(() => {});
      storage.revive();

      const seeds = (await stored(storage)).map(([, seed]) => seed);
      expect(seeds).not.toContain('broken');
      expect(seeds.length).toBeGreaterThan(0);

      // The next one is written as if nothing had happened.
      await replaceSnapshot(storage, stateOf(LARGE, 3));
      expect((await stored(storage)).map(([, seed]) => seed)).toEqual([3]);
      expect(storage.keys()).toHaveLength(4);
    }
  });

  it('hands over both, when an older build has written one of its own', async () => {
    const storage = new StorageDouble();
    await replaceSnapshot(storage, stateOf(LARGE, 1));
    await storage.put(SINGLE, stateOf(SMALL, 2));

    expect(await stored(storage)).toEqual([
      [SINGLE, 2],
      [INDEX, 1],
    ]);
  });

  it('reads a snapshot that an older build stored as numbers', async () => {
    const storage = new StorageDouble([[SINGLE, [1, 2, 3]]]);
    const found: unknown[] = [];
    await forEachSnapshot(storage, PREFIX, ({ bytes }) => found.push(bytes));
    expect(found).toEqual([new Uint8Array([1, 2, 3])]);
  });

  it.each<[string, string, Uint8Array | undefined]>([
    ['a part is missing', part('a', '01'), undefined],
    ['its last part is missing', part('a', '02'), undefined],
    ['a part is longer', part('a', '02'), stateOf(9)],
    ['a part is shorter', part('a', '01'), stateOf(9)],
    ['the row with its names is not one of ours', INDEX, stateOf(9)],
    ['that row names no set', INDEX, json({ count: 3, bytes: LARGE })],
    ['that row names no parts', INDEX, json({ set: 'a', bytes: LARGE })],
    [
      'that row names more parts than there can be',
      INDEX,
      json({ set: 'a', count: 64, bytes: LARGE }),
    ],
    ['that row does not say how long it is', INDEX, json({ set: 'a', count: 3 })],
  ])('says that it cannot be read when %s', async (_name, key, row) => {
    const storage = new StorageDouble();
    await replaceSnapshot(storage, stateOf(LARGE));

    if (row) storage.rows.set(key, row);
    else storage.rows.delete(key);

    expect(await stored(storage)).toEqual([[INDEX, 'broken']]);
  });

  it('tells its rows from others of the document', () => {
    expect(
      [SINGLE, INDEX, part('b', '07'), `${PREFIX}revision`, `${PREFIX}update:1:00000000`].map(
        (key) => isSnapshotRow(PREFIX, key)
      )
    ).toEqual([true, true, true, false, false]);
  });
});

function json(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}
