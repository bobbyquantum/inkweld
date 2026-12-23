/**
 * Reading and writing the lists of the project elements document: its
 * top-level arrays of plain objects (`elements`, `relationships`, `schemas`,
 * `publishPlans`, tags, ...), one row per id.
 *
 * Callers hold a whole list and hand back a whole list, but it must never be
 * stored that way. Emptying the array and inserting everything again makes
 * two edits made at the same moment (or on two offline devices) merge into
 * two full copies of the list, since each side inserted its own. So:
 *
 * - **Writers** use `writeRows` / `writeElementRows`, which touch only the
 *   rows that changed. Edits to different rows then merge.
 * - **Readers** use `readRows` / `readElementRows`, which keep the first row
 *   of each id. Two edits to the *same* row still leave two rows, as do
 *   builds from before this module; every client and the server must settle on
 *   the same one. The next write deletes the others.
 *
 * No dependencies: the array is described structurally, and a `Y.Array` fits.
 */

/** The parts of a `Y.Array` used here. */
export interface RowArray<T> {
  toArray(): T[];
  insert(index: number, rows: T[]): void;
  delete(index: number, length?: number): void;
}

/** What identifies a row, or undefined for a row that nothing identifies. */
export type RowKey<T> = (row: T) => string | undefined;

/** A row of the `elements` array, as far as ordering it goes. */
export interface OrderedRow {
  id: string;
  order: number;
}

/** The `id` of a row. */
export function rowId(row: unknown): string | undefined {
  const id = (row as { id?: unknown } | null | undefined)?.id;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

/** The first row of each key. Rows without a key are all kept. */
export function uniqueRows<T>(rows: readonly T[], key: RowKey<T> = rowId): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const k = key(row);
    if (k === undefined) return true;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * The rows of `array`, one per key. They are copies: a caller that changes
 * one in place must not change what the document holds, or `writeRows` would
 * find nothing to write.
 */
export function readRows<T>(
  array: Pick<RowArray<T>, 'toArray'>,
  key: RowKey<T> = rowId,
): T[] {
  return uniqueRows(array.toArray(), key).map(copyPlain);
}

/**
 * Like {@link readRows}, for `elements`. The array's own sequence is the tree
 * order; `order` is filled in from it, because the stored values are not
 * exact (see {@link writeElementRows}).
 */
export function readElementRows<T extends OrderedRow>(
  array: Pick<RowArray<T>, 'toArray'>,
): T[] {
  return withOrder(readRows(array));
}

/** `rows` with each one's index as its `order`. */
export function withOrder<T extends OrderedRow>(rows: readonly T[]): T[] {
  return rows.map((row, order) =>
    row.order === order ? row : { ...row, order },
  );
}

/**
 * Make `array` hold `rows`, writing only the rows that are new, changed, moved
 * or gone. Call inside a transaction.
 */
export function writeRows<T>(
  array: RowArray<T>,
  rows: readonly T[],
  key: RowKey<T> = rowId,
): void {
  const stored = array.toArray();
  const next = uniqueRows(rows, key);
  const kept = matchInPlace(stored, next, key);
  applyRows(array, stored.length, next, kept, (index) =>
    sameContent(stored[kept[index]], next[index]),
  );
}

/**
 * Like {@link writeRows}, for `elements`.
 *
 * Adding or moving one element shifts the `order` of all those after it, and
 * writing them all would bring the conflicts back. So a row that differs only
 * in `order` is left alone, and a row that is written gets an `order` between
 * its neighbours'. The values one write stores can then repeat, but never
 * decrease, so a build that sorts by them still gets the right sequence. Two
 * merged writes can leave values that do decrease, until the next write.
 *
 * Swapping two neighbours rewrites one of them, not always the one the user
 * dragged: an edit another device makes to that one at the same moment
 * conflicts with the move.
 */
export function writeElementRows<T extends OrderedRow>(
  array: RowArray<T>,
  elements: readonly T[],
): void {
  const stored = array.toArray();
  const next = uniqueRows(elements);
  const kept = matchInPlace(stored, next, rowId);

  // The rows that can stay as they are, orders included.
  let last = Number.NEGATIVE_INFINITY;
  const untouched = next.map((element, index) => {
    const row = stored[kept[index]];
    if (!row || !Number.isFinite(row.order) || row.order < last) return false;
    if (!sameContent({ ...row, order: 0 }, { ...element, order: 0 })) {
      return false;
    }
    last = row.order;
    return true;
  });

  // From the end, for the order of the next untouched row; then forwards.
  const ceilings: number[] = new Array<number>(next.length);
  let ceiling = Number.POSITIVE_INFINITY;
  for (let i = next.length - 1; i >= 0; i--) {
    if (untouched[i]) ceiling = stored[kept[i]].order;
    ceilings[i] = ceiling;
  }
  let floor = Number.NEGATIVE_INFINITY;
  const ordered = next.map((element, index) => {
    floor = untouched[index]
      ? stored[kept[index]].order
      : Math.max(floor, Math.min(index, ceilings[index]));
    return { ...element, order: floor };
  });

  applyRows(array, stored.length, ordered, kept, (index) => untouched[index]);
}

/**
 * For each row of `next`, the index of the stored row it can stay at, or -1.
 * The indices increase, and as many rows as possible stay (the longest
 * increasing subsequence), so moving one row past a hundred writes one.
 */
function matchInPlace<T>(
  stored: readonly T[],
  next: readonly T[],
  key: RowKey<T>,
): number[] {
  const storedIndex = new Map<string, number>();
  stored.forEach((row, index) => {
    const k = key(row);
    if (k !== undefined && !storedIndex.has(k)) storedIndex.set(k, index);
  });
  const matches = next.map((row) => {
    const k = key(row);
    return k === undefined ? -1 : (storedIndex.get(k) ?? -1);
  });

  // tails[n]: position in `next` ending the best run of n + 1 matches.
  const tails: number[] = [];
  const previous: number[] = new Array<number>(next.length).fill(-1);
  matches.forEach((match, position) => {
    if (match < 0) return;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (matches[tails[middle]] < match) low = middle + 1;
      else high = middle;
    }
    if (low > 0) previous[position] = tails[low - 1];
    tails[low] = position;
  });

  const kept: number[] = new Array<number>(next.length).fill(-1);
  let position = tails.at(-1) ?? -1;
  while (position >= 0) {
    kept[position] = matches[position];
    position = previous[position];
  }
  return kept;
}

/**
 * Turn the array into `next`, given where rows stay. Works from the end, so
 * the indices before the current row stay valid, and rewrites a changed row
 * at its own place, so rows others insert around it stay around it.
 */
function applyRows<T>(
  array: RowArray<T>,
  storedLength: number,
  next: readonly T[],
  kept: readonly number[],
  isUntouched: (index: number) => boolean,
): void {
  let end = storedLength;
  let added: T[] = [];
  /** Put the collected rows at `start` and drop the stored ones up to `end`. */
  const fillGap = (start: number): void => {
    added.reverse();
    if (added.length > 0) array.insert(start, added);
    if (end > start) array.delete(start + added.length, end - start);
    added = [];
  };

  for (let i = next.length - 1; i >= 0; i--) {
    const index = kept[i];
    if (index < 0) {
      added.push(copyPlain(next[i]));
      continue;
    }
    fillGap(index + 1);
    if (!isUntouched(i)) {
      // Before the old copy, so a row someone else adds right after this one
      // (a folder's first child) still comes after it.
      array.insert(index, [copyPlain(next[i])]);
      array.delete(index + 1, 1);
    }
    end = index;
  }
  fillGap(0);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  // Not `=== Object.prototype`: structuredClone can return objects of another
  // realm (in tests), whose own Object.prototype still ends the chain.
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}

/** A deep copy of plain data. Anything else (a nested Y type) is kept as is. */
function copyPlain<T>(value: T): T {
  if (Array.isArray(value)) return value.map(copyPlain) as T;
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, child]) => [name, copyPlain(child)]),
  ) as T;
}

/** Deep equality of plain data; a property set to undefined counts as absent. */
function sameContent(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return (
      a.length === b.length &&
      a.every((item, index) => sameContent(item, b[index]))
    );
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...names].every((name) => sameContent(a[name], b[name]));
}
