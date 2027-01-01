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
 * - **Readers** use `readRows` / `readElementRows`, which make one row of the
 *   copies of each. Two edits to the *same* row still leave two copies, as do
 *   builds from before this module; every client and the server must make the
 *   same row of them. The next write stores it.
 *
 * A row says itself what was changed in it, and when (`changed`, see
 * `row-changes.ts`), so the row made of two copies has both edits. Where that
 * doesn't tell, the first copy counts. Not in `elements`: a drag also writes
 * rows that nobody changed, and the copy of such a row that somebody else did
 * change can end up behind them, or inside another folder. So a stored element
 * also counts what was done to it:
 *
 * - `version` goes up when its content changes. The copy with the highest one
 *   gives what `changed` doesn't tell.
 * - `moves` goes up when its place changes. The copy with the highest one
 *   gives the place. Going to another folder counts far more than being
 *   written elsewhere because of a drag nearby. Only this module knows the
 *   field; readers don't hand it out.
 * - `parentId` decides the folder, wherever in the array the row is. Builds
 *   from before May 2026 didn't keep it up to date, so it only counts once a
 *   row has `moves`: the first write puts right those that are wrong.
 *
 * Whoever deletes a copy of a row also stores what it had that counts. Two
 * devices may not have the same copies yet, and could otherwise each delete
 * the one that counts for the other.
 *
 * No dependencies: the array is described structurally, and a `Y.Array` fits.
 */

import { copyPlain, sameContent } from './plain-data';
import {
  changeTime,
  joinCopies,
  withChanges,
  withoutChanges,
} from './row-changes';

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

/** What this module reads and writes of a stored element. */
interface StoredElement extends OrderedRow {
  level?: number;
  parentId?: string | null;
  version?: number;
  moves?: number;
  changed?: unknown;
}

/** What going to another folder adds to `moves`. */
const NEW_FOLDER = 1000;

/** The `id` of a row. */
export function rowId(row: unknown): string | undefined {
  const id = (row as { id?: unknown } | null | undefined)?.id;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

/**
 * The first row of each key. Rows without a key are all kept. Not for rows as
 * they are stored: see {@link joinRows}.
 */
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
  return joinRows(array.toArray(), key);
}

/** Like {@link readRows}, for rows that were taken out of their array. */
export function joinRows<T>(
  stored: readonly T[],
  key: RowKey<T> = rowId,
): T[] {
  return joinedRows(stored, key).map(({ row }) =>
    copyPlain(isRow(row) ? withoutChanges(row) : row),
  );
}

/** What the stored copies of one row say together. */
interface JoinedRow<T> {
  row: T;
  /** Where the first copy is in the array. */
  index: number;
}

/** One entry per key, in the sequence of the array. */
function joinedRows<T>(stored: readonly T[], key: RowKey<T>): JoinedRow<T>[] {
  const entries: JoinedRow<T>[] = [];
  const byKey = new Map<string, JoinedRow<T>>();
  stored.forEach((row, index) => {
    const k = key(row);
    const known = k === undefined ? undefined : byKey.get(k);
    if (known && isRow(known.row) && isRow(row)) {
      known.row = joinCopies(known.row, row);
    } else if (!known) {
      const entry = { row, index };
      entries.push(entry);
      if (k !== undefined) byKey.set(k, entry);
    }
  });
  return entries;
}

const isRow = (row: unknown): row is object =>
  typeof row === 'object' && row !== null;

/**
 * Like {@link readRows}, for `elements`: the project tree from top to bottom.
 * `order`, `level` and `parentId` always agree with the sequence.
 */
export function readElementRows<T extends OrderedRow>(
  array: Pick<RowArray<T>, 'toArray'>,
): T[] {
  const stored = array.toArray() as unknown as StoredElement[];
  const entries = settle(stored);
  const rows = entries.map((entry) => entry.row);
  const tree = rows.some((row) => row.moves !== undefined)
    ? byParent(rows)
    : byParent(foldersAbove(stored, entries));
  return tree.map((row, order) => {
    const element = copyPlain(withoutChanges({ ...row, order }));
    delete element.moves;
    return element;
  }) as unknown as T[];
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
  const joined = new Map(
    joinedRows(stored, key).map((entry) => [key(entry.row), entry]),
  );
  joined.delete(undefined);
  const now = changeTime();
  const next = uniqueRows(rows, key).map((row) => {
    if (!isRow(row)) return row;
    const known = joined.get(key(row));
    return known && isRow(known.row)
      ? withChanges(known.row, row, now)
      : withoutChanges(row);
  });
  const kept = matchInPlace(
    next.map((row) => joined.get(key(row))?.index ?? -1),
  );
  applyRows(array, stored.length, next, kept, (index) =>
    sameContent(stored[kept[index]], next[index]),
  );
}

/** Store one row, in the place of the one with its key or at the end. */
export function writeRow<T>(
  array: RowArray<T>,
  row: T,
  key: RowKey<T> = rowId,
): void {
  const rows = readRows(array, key);
  const index = rows.findIndex((other) => key(other) === key(row));
  rows.splice(index < 0 ? rows.length : index, index < 0 ? 0 : 1, row);
  writeRows(array, rows, key);
}

/**
 * Like {@link writeRows}, for `elements`. The sequence and the levels of
 * `elements` say what the tree looks like; `parentId`, `version` and `moves`
 * follow from them and from what is stored, whatever a caller hands in.
 *
 * Adding or moving one element shifts the `order` of all those after it, and
 * writing them all would bring the conflicts back. So a row that differs only
 * in `order` is left alone, and a row that is written gets an `order` between
 * its neighbours'. The values one write stores can then repeat, but never
 * decrease, so a build that sorts by them still gets the right sequence. Two
 * merged writes can leave values that do decrease, until the next write.
 */
export function writeElementRows<T extends OrderedRow>(
  array: RowArray<T>,
  elements: readonly T[],
): void {
  const stored: StoredElement[] = array.toArray();
  const settled = new Map<string | undefined, SettledElement>(
    settle(stored).map((entry) => [rowId(entry.row), entry]),
  );
  settled.delete(undefined);
  const next = bySequence(uniqueRows<StoredElement>(elements));
  const known = next.map((element) => settled.get(rowId(element)));
  const kept = matchInPlace(known.map((entry) => entry?.index ?? -1));
  const now = changeTime();

  // The rows that can stay as they are, orders included.
  const untouched = new Array<boolean>(next.length).fill(false);
  let last = Number.NEGATIVE_INFINITY;
  const counted = next.map((element, index) => {
    const entry = known[index];
    if (!entry) return { ...withoutChanges(element), moves: 0 };
    const { row, differs } = entry;
    const changed = !sameContent(
      { ...row, ...NO_PLACE },
      { ...element, ...NO_PLACE },
    );
    const newFolder = (row.parentId ?? null) !== (element.parentId ?? null);
    const elsewhere = kept[index] < 0;
    untouched[index] =
      !elsewhere &&
      !newFolder &&
      !changed &&
      !differs &&
      countOf(row.level) === countOf(element.level) &&
      Number.isFinite(row.order) &&
      row.order >= last;
    if (untouched[index]) {
      last = row.order;
      return row;
    }
    // A new copy counts at least as much as those it replaces, and stands
    // before them if it doesn't count more. So whatever other devices do, the
    // copy that counts most never goes without another one taking its place.
    let moves = countOf(row.moves);
    if (newFolder) moves += NEW_FOLDER;
    else if (elsewhere) moves += 1;
    return {
      ...withChanges(row, element, now, COUNTED),
      version: countOf(row.version) + (changed ? 1 : 0),
      moves,
    };
  });

  // From the end, for the order of the next untouched row; then forwards.
  const ceilings: number[] = new Array<number>(next.length);
  let ceiling = Number.POSITIVE_INFINITY;
  for (let i = next.length - 1; i >= 0; i--) {
    if (untouched[i]) ceiling = stored[kept[i]].order;
    ceilings[i] = ceiling;
  }
  let floor = Number.NEGATIVE_INFINITY;
  const ordered = counted.map((element, index) => {
    floor = untouched[index]
      ? stored[kept[index]].order
      : Math.max(floor, Math.min(index, ceilings[index]));
    return { ...element, order: floor };
  });

  applyRows(
    array as unknown as RowArray<StoredElement>,
    stored.length,
    ordered,
    kept,
    (index) => untouched[index],
  );
}

/** Change one stored element, if it is there. Call inside a transaction. */
export function updateElementRow<T extends OrderedRow>(
  array: RowArray<T>,
  id: string,
  change: (element: T) => T,
): void {
  const elements = readElementRows(array);
  const index = elements.findIndex((element) => element.id === id);
  if (index < 0) return;
  elements[index] = change(elements[index]);
  writeElementRows(array, elements);
}

/**
 * The rows with the folder that stands above them in the stored array. A list
 * that an earlier build doubled holds what only one side had added in the
 * second copy of the list, below the second copy of its folder.
 */
function foldersAbove(
  stored: readonly StoredElement[],
  entries: readonly SettledElement[],
): StoredElement[] {
  const above: (string | null)[] = [];
  const path: { level: number; id: string | null }[] = [];
  stored.forEach((row, index) => {
    if (typeof row !== 'object' || row === null) return;
    const level = countOf(row.level);
    while ((path.at(-1)?.level ?? -Infinity) >= level) path.pop();
    above[index] = path.at(-1)?.id ?? null;
    path.push({ level, id: rowId(row) ?? null });
  });
  return entries.map(({ row, index }) => ({ ...row, parentId: above[index] }));
}

/** What the stored copies of one element say together. */
interface SettledElement {
  row: StoredElement;
  /** Where the copy that gives the place is in the array. */
  index: number;
  /** Whether two copies differ in more than their `order`. */
  differs: boolean;
}

/**
 * One entry per element, in the sequence of the array: the content of all its
 * copies, joined, at the place of the copy with the most `moves`. Of two copies
 * with the same number, the first one counts.
 */
function settle(stored: readonly StoredElement[]): SettledElement[] {
  const entries: { copies: StoredElement[]; place: number }[] = [];
  const byId = new Map<string, (typeof entries)[number]>();
  stored.forEach((row, index) => {
    if (!isRow(row)) return;
    const id = rowId(row);
    const known = id === undefined ? undefined : byId.get(id);
    if (!known) {
      const entry = { copies: [row], place: index };
      entries.push(entry);
      if (id !== undefined) byId.set(id, entry);
      return;
    }
    known.copies.push(row);
    if (countOf(row.moves) > countOf(stored[known.place].moves)) {
      known.place = index;
    }
  });
  entries.sort((a, b) => a.place - b.place);
  return entries.map(({ copies, place }) => {
    const { order, level, parentId, moves } = stored[place];
    const [first, ...others] = copies;
    const differs = others.some(
      (copy) => !sameContent({ ...first, order: 0 }, { ...copy, order: 0 }),
    );
    const row = differs
      ? { ...joinElements(copies), order, level, parentId, moves }
      : stored[place];
    return { row, index: place, differs };
  });
}

/** The content of several copies of one element. */
function joinElements(copies: readonly StoredElement[]): StoredElement {
  const [first, ...others] = [...copies].sort(
    (a, b) => countOf(b.version) - countOf(a.version),
  );
  const joined = others.reduce(
    (row, copy) => joinCopies(row, copy, COUNTED),
    first,
  );
  // For builds that go by the version alone.
  const isNew = !sameContent(withoutChanges(joined), withoutChanges(first));
  return isNew ? { ...joined, version: countOf(first.version) + 1 } : joined;
}

/** Laid over two rows, to compare the rest of them. */
const NO_PLACE = {
  order: 0,
  level: 0,
  parentId: null,
  version: 0,
  moves: 0,
  changed: undefined,
};

/** What this module counts itself, and `changed` doesn't tell. */
const COUNTED = ['order', 'level', 'parentId', 'version', 'moves'];

const countOf = (value: number | undefined): number =>
  Number.isFinite(value) ? (value as number) : 0;

/** `row` with the given place in the tree. */
function placed(
  row: StoredElement,
  level: number,
  parentId: string | null,
): StoredElement {
  return row.level === level && (row.parentId ?? null) === parentId
    ? row
    : { ...row, level, parentId };
}

/** The tree that the sequence and the levels of `rows` describe. */
function bySequence(rows: readonly StoredElement[]): StoredElement[] {
  /** The row before, below all the rows it is in. */
  const path: StoredElement[] = [];
  return rows.map((row) => {
    while (path.length && countOf(path.at(-1)?.level) >= countOf(row.level)) {
      path.pop();
    }
    const parentId = rowId(path.at(-1)) ?? null;
    path.push(row);
    return placed(row, path.length - 1, parentId);
  });
}

/**
 * The tree that the `parentId`s of `rows` describe; the rows of one folder
 * stay in the sequence they have.
 *
 * A row whose folder was deleted meanwhile goes to the top level, and so does
 * one of two folders that two people dragged into each other. So every row is
 * in the tree, and following `parentId` always ends.
 */
function byParent(rows: readonly StoredElement[]): StoredElement[] {
  const parents = parentsOf(rows);
  const children = new Map<StoredElement | undefined, StoredElement[]>();
  for (const row of rows) {
    const siblings = children.get(parents.get(row));
    if (siblings) siblings.push(row);
    else children.set(parents.get(row), [row]);
  }
  const tree: StoredElement[] = [];
  // Not recursive: nothing limits how deep a stored tree is. Last in, first
  // out, so the children go on in reverse.
  const pending = (children.get(undefined) ?? [])
    .map((row) => ({ row, level: 0, parentId: null as string | null }))
    .reverse();
  for (let next = pending.pop(); next; next = pending.pop()) {
    const { row, level, parentId } = next;
    tree.push(placed(row, level, parentId));
    const below = children.get(row) ?? [];
    for (let i = below.length - 1; i >= 0; i--) {
      pending.push({ row: below[i], level: level + 1, parentId: row.id });
    }
  }
  return tree;
}

/** The row that holds each row, or undefined at the top level. No circles. */
function parentsOf(
  rows: readonly StoredElement[],
): Map<StoredElement, StoredElement | undefined> {
  const byId = new Map(rows.map((row) => [rowId(row), row]));
  byId.delete(undefined);
  const parents = new Map(
    rows.map((row) => [row, byId.get(row.parentId ?? undefined)]),
  );
  /** Rows known to lead to the top level. */
  const checked = new Set<StoredElement>();
  for (const start of rows) {
    const path = new Set<StoredElement>();
    let row: StoredElement | undefined = start;
    while (row && !checked.has(row) && !path.has(row)) {
      path.add(row);
      row = parents.get(row);
    }
    if (row && path.has(row)) parents.set(row, undefined);
    for (const passed of path) checked.add(passed);
  }
  return parents;
}

/**
 * Which rows can stay where they are stored. `matches` has, for each row to
 * write, the index of its stored copy, or -1; so has the result, with -1 for
 * the rows to write elsewhere as well. Its indices increase, and as many rows
 * as possible stay (the longest increasing subsequence), so moving one row
 * past a hundred writes one.
 */
function matchInPlace(matches: readonly number[]): number[] {
  // tails[n]: position in `matches` ending the best run of n + 1 matches.
  const tails: number[] = [];
  const previous: number[] = new Array<number>(matches.length).fill(-1);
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

  const kept: number[] = new Array<number>(matches.length).fill(-1);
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
