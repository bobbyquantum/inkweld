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
 * - **Readers** use `readRows` / `readElementRows`, which settle on one copy
 *   of each row. Two edits to the *same* row still leave two copies, as do
 *   builds from before this module; every client and the server must settle
 *   on the same one. The next write makes one row of them.
 *
 * In most lists the first copy counts. Not in `elements`: a drag also writes
 * rows that nobody changed, and the copy of such a row that somebody else did
 * change can end up behind them, or inside another folder. So a stored element
 * says what was done to it:
 *
 * - `version` goes up when its content changes. The copy with the highest one
 *   gives the name, the icon, the metadata, ...
 * - `moves` goes up when its place changes. The copy with the highest one
 *   gives the place. Going to another folder counts far more than being
 *   written elsewhere because of a drag nearby. Only this module knows the
 *   field; readers don't hand it out.
 * - `parentId` decides the folder, wherever in the array the row is. Builds
 *   from before May 2026 didn't keep it up to date, so it only counts once a
 *   row has `moves`: the first write puts right those that are wrong.
 *
 * Whoever deletes a copy of an element that differs from the one that counts
 * also writes the element again. Two devices may not have the same copies yet,
 * and could otherwise each delete the one that counts for the other. The other
 * lists don't need that, as their rows are not moved, and shouldn't do it:
 * nothing there tells such a copy from a change somebody made.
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

/** What this module reads and writes of a stored element. */
interface StoredElement extends OrderedRow {
  level?: number;
  parentId?: string | null;
  version?: number;
  moves?: number;
}

/** What going to another folder adds to `moves`. */
const NEW_FOLDER = 1000;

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
    const element = copyPlain({ ...row, order });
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
  const next = uniqueRows(rows, key);
  const first = new Map<string | undefined, number>();
  stored.forEach((row, index) => {
    const k = key(row);
    if (k !== undefined && !first.has(k)) first.set(k, index);
  });
  const kept = matchInPlace(next.map((row) => first.get(key(row)) ?? -1));
  applyRows(array, stored.length, next, kept, (index) =>
    sameContent(stored[kept[index]], next[index]),
  );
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

  // The rows that can stay as they are, orders included.
  const untouched = new Array<boolean>(next.length).fill(false);
  let last = Number.NEGATIVE_INFINITY;
  const counted = next.map((element, index) => {
    const entry = known[index];
    if (!entry) return { ...element, moves: 0 };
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
    if (untouched[index]) last = row.order;
    // A new copy counts at least as much as those it replaces, and stands
    // before them if it doesn't count more. So whatever other devices do, the
    // copy that counts most never goes without another one taking its place.
    let moves = countOf(row.moves);
    if (newFolder) moves += NEW_FOLDER;
    else if (elsewhere) moves += 1;
    return {
      ...element,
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
 * One entry per element, in the sequence of the array: the content of the copy
 * with the highest `version`, at the place of the copy with the most `moves`.
 * Of two copies with the same number, the first one counts.
 */
function settle(stored: readonly StoredElement[]): SettledElement[] {
  const entries: { content: number; place: number; differs: boolean }[] = [];
  const byId = new Map<string, (typeof entries)[number]>();
  stored.forEach((row, index) => {
    if (typeof row !== 'object' || row === null) return;
    const id = rowId(row);
    const known = id === undefined ? undefined : byId.get(id);
    if (!known) {
      const entry = { content: index, place: index, differs: false };
      entries.push(entry);
      if (id !== undefined) byId.set(id, entry);
      return;
    }
    const content = stored[known.content];
    const place = stored[known.place];
    known.differs ||= !sameContent(
      { ...place, order: 0 },
      { ...row, order: 0 },
    );
    if (countOf(row.version) > countOf(content.version)) known.content = index;
    if (countOf(row.moves) > countOf(place.moves)) known.place = index;
  });
  entries.sort((a, b) => a.place - b.place);
  return entries.map(({ content, place, differs }) => {
    const { order, level, parentId, moves } = stored[place];
    const row =
      content === place
        ? stored[place]
        : { ...stored[content], order, level, parentId, moves };
    return { row, index: place, differs };
  });
}

/** Laid over two rows, to compare the rest of them. */
const NO_PLACE = { order: 0, level: 0, parentId: null, version: 0, moves: 0 };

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
export function sameContent(a: unknown, b: unknown): boolean {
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
