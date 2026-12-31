/**
 * Where the snapshot of a document is stored: its whole state, which takes the
 * place of the update rows written before it.
 *
 * A stored value has a limit ({@link STORED_VALUE_LIMIT}) and a document has
 * none: the drawings of one project can take many megabytes. So a state that
 * fits into a value is one row, `doc:<id>:snapshot`, and a larger one is cut
 * into parts:
 *
 *  - `doc:<id>:snapshot-part:<set>:<n>` are the parts, in one of two sets, and
 *  - `doc:<id>:snapshot-parts` says which set holds the snapshot, and how many
 *    parts and bytes it has.
 *
 * A new snapshot goes into the set that isn't in use, and `snapshot-parts` is
 * written last. That is one row, so a crash or a refused write before it leaves
 * the old snapshot as it was.
 *
 * Both forms can be there at once: when a crash came between writing one and
 * deleting the other, or when an older build, which doesn't know the parts,
 * wrote a snapshot of its own. So all that is there is read. Yjs merges it: a
 * state that another one contains adds nothing.
 *
 * Pure (no Yjs and no `cloudflare:workers` import) so it runs under Bun's test
 * runner.
 */

import { forEachSequential } from '@inkweld/async';
import { type DoStorage, STORED_VALUE_LIMIT, type StoredBytes, toBytes } from './do-storage';

type PartSet = 'a' | 'b';

/** What the `snapshot-parts` row says. */
interface PartsIndex {
  set: PartSet;
  count: number;
  bytes: number;
}

/**
 * Most parts a snapshot has. More than 100 MB don't fit into an isolate's
 * memory anyway, and the names of both sets fit into one `delete` call, which
 * takes 128 keys: parts that a write left behind when it was cut off are
 * deleted by their names, because listing them would read them.
 */
const PARTS_PER_SET = 63;

/** A snapshot as it is stored. */
export interface StoredSnapshot {
  /** The row that stands for it: its only one, or the one that names its parts. */
  key: string;
  /** How many rows it takes. */
  rows: number;
  /** The state, or `null` when a part of it is missing. */
  bytes: Uint8Array | null;
}

/** Storage key of a snapshot that is one row. */
export function snapshotKey(storagePrefix: string): string {
  return `${storagePrefix}snapshot`;
}

/** Storage key of the row that names the parts of a snapshot. */
export function snapshotPartsKey(storagePrefix: string): string {
  return `${storagePrefix}snapshot-parts`;
}

/** Whether a row of the document belongs to a snapshot. */
export function isSnapshotRow(storagePrefix: string, key: string): boolean {
  return (
    key === snapshotKey(storagePrefix) ||
    key === snapshotPartsKey(storagePrefix) ||
    key.startsWith(`${storagePrefix}snapshot-part:`)
  );
}

/** The names of all parts a set can have, in order. */
function partKeys(storagePrefix: string, set: PartSet): string[] {
  return Array.from(
    { length: PARTS_PER_SET },
    (_, n) => `${storagePrefix}snapshot-part:${set}:${String(n).padStart(2, '0')}`
  );
}

/**
 * Bytes, not an object: a renamed project's rows are copied as bytes
 * (yjs-do-transfer.ts).
 */
function encodeIndex(index: PartsIndex): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(index));
}

function decodeIndex(stored: StoredBytes): PartsIndex | null {
  try {
    const index = JSON.parse(new TextDecoder().decode(toBytes(stored))) as PartsIndex;
    return index.count <= PARTS_PER_SET && index.bytes > 0 ? index : null;
  } catch {
    return null;
  }
}

/** The snapshot in parts, or `undefined` when there is none. */
async function readParts(
  storage: DoStorage,
  storagePrefix: string
): Promise<StoredSnapshot | undefined> {
  const key = snapshotPartsKey(storagePrefix);
  const stored = await storage.get<StoredBytes>(key);
  if (!stored) return undefined;
  const index = decodeIndex(stored);
  if (!index) return { key, rows: 1, bytes: null };

  const whole = new Uint8Array(index.bytes);
  let filled = 0;
  // One at a time: only one part is in memory beside the whole.
  await forEachSequential(
    partKeys(storagePrefix, index.set).slice(0, index.count),
    async (partKey) => {
      const part = await storage.get<Uint8Array>(partKey);
      if (part && filled + part.length <= whole.length) {
        whole.set(part, filled);
        filled += part.length;
      }
    }
  );
  // Too short when a part is missing, or isn't the one that was written.
  return { key, rows: index.count + 1, bytes: filled === whole.length ? whole : null };
}

/**
 * Hand every stored snapshot of a document to `use`, one after the other. There
 * is one as a rule, and none before the first; see above for when there are two.
 */
export async function forEachSnapshot(
  storage: DoStorage,
  storagePrefix: string,
  use: (snapshot: StoredSnapshot) => void
): Promise<void> {
  const key = snapshotKey(storagePrefix);
  const row = await storage.get<StoredBytes>(key);
  if (row) use({ key, rows: 1, bytes: toBytes(row) });
  const parts = await readParts(storage, storagePrefix);
  if (parts) use(parts);
}

/** Whether a document has a snapshot. */
export async function hasSnapshot(storage: DoStorage, storagePrefix: string): Promise<boolean> {
  if ((await storage.get(snapshotPartsKey(storagePrefix))) !== undefined) return true;
  return (await storage.get(snapshotKey(storagePrefix))) !== undefined;
}

/**
 * Store `state` as the document's snapshot. Resolves with the rows whose place
 * it takes, which can be deleted then: those of the snapshot before it, and
 * what a write that was cut off may have left. When it rejects, the snapshot
 * before it is still there.
 */
export async function writeSnapshot(
  storage: DoStorage,
  storagePrefix: string,
  state: Uint8Array
): Promise<string[]> {
  const partsKey = snapshotPartsKey(storagePrefix);
  const stored = await storage.get<StoredBytes>(partsKey);

  if (state.byteLength <= STORED_VALUE_LIMIT) {
    await storage.put(snapshotKey(storagePrefix), state);
    if (!stored) return [];
    return [partsKey, ...partKeys(storagePrefix, 'a'), ...partKeys(storagePrefix, 'b')];
  }

  const count = Math.ceil(state.byteLength / STORED_VALUE_LIMIT);
  if (count > PARTS_PER_SET) {
    throw new RangeError(`A state of ${state.byteLength} bytes is too large to be stored`);
  }
  const usedSet = stored && decodeIndex(stored)?.set;
  const set: PartSet = usedSet === 'a' ? 'b' : 'a';
  const keys = partKeys(storagePrefix, set);
  // One at a time, and cut out only when its turn comes: only one part is in
  // memory beside the whole. A copy, because a view would store all of it.
  await forEachSequential(keys.slice(0, count), (key, n) =>
    storage.put(key, state.slice(n * STORED_VALUE_LIMIT, (n + 1) * STORED_VALUE_LIMIT))
  );
  await storage.put(partsKey, encodeIndex({ set, count, bytes: state.byteLength }));
  return [
    snapshotKey(storagePrefix),
    ...partKeys(storagePrefix, set === 'a' ? 'b' : 'a'),
    ...keys.slice(count),
  ];
}
