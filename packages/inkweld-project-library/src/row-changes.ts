/**
 * Joining two copies of one row.
 *
 * Two devices that change the same row before they have synced leave two copies
 * of it (see `rows.ts`). Nothing tells what the row was like before, so a row
 * says itself what was changed in it: `changed` holds the time of the last
 * change of each part, and of two copies the one with the later time gives the
 * part. So both changes count, unless they are about the same part.
 *
 * What a part is follows from the value:
 *
 * - Each field of a row is one, and so is each field of an object in it
 *   (`metadata`, a plan's `options`).
 * - So is each thing in a list whose things can be told apart: the events of a
 *   timeline, the chapters of a plan, the fields of a template. What such a
 *   thing says about itself is one part, as its fields belong together: the
 *   start from one device and the end from another could make an event that
 *   ends before it starts. Only the lists in it are looked into further.
 * - A text that holds an object as JSON (`timelineConfig`, `canvasConfig`) is
 *   taken apart like that object.
 * - Everything else is one value: a date, a place, a background, a list of
 *   numbers. So are the months and the rest of a calendar, all but its name.
 *
 * Only this module and `rows.ts` know `changed`; readers don't hand it out.
 */

import { isDeeperThan, isPlainObject, sameContent } from './plain-data';

/**
 * When the parts of a value were changed, in seconds since `START`. A number
 * counts for everything in the value. Of something that was removed it is all
 * that is left, so that another copy can't bring it back.
 */
export type Changes = number | { [part: string]: Changes };

type Row = Record<string, unknown>;
type Parts = Map<string, unknown>;

/** In `Changes`, the name of the value as a whole ... */
const WHOLE = '';
/** ... of the sequence of the things in a list ... */
const SEQUENCE = '\n';
/** ... and of the fields of a thing or a calendar that belong together. */
const TOGETHER = '\t';

/** So that the times stay small numbers: Yjs stores those in five bytes. */
const START = Date.UTC(2026, 0, 1) / 1000;

/**
 * How long a time is kept. A device that was offline for longer can bring back
 * what was deleted meanwhile; without a limit, a canvas would keep a note of
 * every stroke that was ever erased.
 */
const KEPT_FOR = 90 * 24 * 60 * 60;

/**
 * How deep an object in a text may go to be taken apart. Each level compares
 * all that is below it, and a text can hold any depth: without a limit, one
 * small text could keep a server busy for half a minute.
 */
const MAX_DEPTH = 64;

/** What `value` is one part of. */
type Kind = 'row' | 'value' | 'thing' | 'together';

/** Now, as `Changes` count it. */
export function changeTime(): number {
  return Math.floor(Date.now() / 1000) - START;
}

/**
 * `next`, to be stored in place of `stored`: what differs is noted in it with
 * the time `now`, besides what `stored` has noted. Fields named in `apart` are
 * the caller's business.
 */
export function withChanges<T extends object>(
  stored: T,
  next: T,
  now: number,
  apart: readonly string[] = [],
): T {
  const known = changesOf(stored);
  const [before, after] = [fieldsOf(stored, apart), fieldsOf(next, apart)];
  if (sameContent(before, after)) return withNotes(next, known);
  const noted = note(before, after, known, 0, 'row', now);
  return withNotes(next, recent(noted, now - KEPT_FOR));
}

/** `row` without what is noted about its changes. */
export function withoutChanges<T extends object>(row: T): T {
  return withNotes(row, undefined);
}

/**
 * One row from two copies of it, with the parts that were changed last. Where
 * nothing tells, `a` counts, but what only one of them has stays. The fields
 * named in `apart` are those of `a`.
 *
 * Copies that say nothing about their changes are from builds before this
 * module, and can be of any age: then the row is `a`.
 */
export function joinCopies<T extends object>(
  a: T,
  b: T,
  apart: readonly string[] = [],
): T {
  const changes = [changesOf(a), changesOf(b)];
  if (changes[0] === undefined && changes[1] === undefined) return a;
  const joined = join(
    { value: fieldsOf(a, apart), changes: changes[0], since: 0 },
    { value: fieldsOf(b, apart), changes: changes[1], since: 0 },
    'row',
    0,
  );
  const row = { ...(joined.value as Row) };
  for (const name of apart) {
    if (Object.hasOwn(a, name)) row[name] = (a as Row)[name];
  }
  return withNotes(row, joined.changes) as T;
}

/**
 * `theirs` with what was changed in `mine` since both were like `base`. For an
 * editor that holds a row for a while and saves it whole.
 */
export function changesOnTop<T extends object>(base: T, mine: T, theirs: T): T {
  const [from, own, other] = [base, mine, theirs].map((row) => fieldsOf(row));
  return join(
    {
      value: other,
      changes: note(from, other, undefined, 0, 'row', 1),
      since: 0,
    },
    { value: own, changes: note(from, own, undefined, 0, 'row', 2), since: 0 },
    'row',
    0,
  ).value as T;
}

// ─── What was changed ───────────────────────────────────────────────────────

/** `known`, and the time `now` for each part in which two values differ. */
function note(
  before: unknown,
  after: unknown,
  known: Changes | undefined,
  /** The time noted for what the value is in. */
  since: number,
  kind: Kind,
  now: number,
): Changes | undefined {
  if (sameValue(before, after, kind)) return known;
  // Something new says so part by part: another device can make the same thing
  // at the same time, and what is missing here is no news for that one.
  const notedParts = [...notesOf(known).keys()];
  const division = divide(before ?? emptyLike(after), after, kind, notedParts);
  // Later than all that is noted there, whatever the clocks of other devices
  // say: this change was made with the others in sight.
  if (!division) return Math.max(now, latest(known, since) + 1);

  const whole = Math.max(since, timeOf(known));
  const notes = notesOf(known);
  for (const name of namesOf(division.a, division.b)) {
    const noted = note(
      division.a.get(name),
      division.b.get(name),
      notes.get(name),
      whole,
      division.kindOf(name),
      now,
    );
    if (noted !== undefined) notes.set(name, noted);
  }
  if (division.isList && isReordered(division.a, division.b)) {
    const last = latest(notes.get(SEQUENCE), whole);
    notes.set(SEQUENCE, Math.max(now, last + 1));
  }
  return changesFrom(notes);
}

/** Of the same form as `value`, with nothing in it. */
function emptyLike(value: unknown): unknown {
  if (Array.isArray(value)) return [];
  if (typeof value === 'string') return '{}';
  return isPlainObject(value) ? {} : undefined;
}

/** Whether what two lists both have stands in another sequence. */
function isReordered(a: Parts, b: Parts): boolean {
  const before = [...a.keys()].filter((name) => b.has(name));
  const after = [...b.keys()].filter((name) => a.has(name));
  return before.some((name, index) => name !== after[index]);
}

/** `changes` without the times before `limit`. */
function recent(
  changes: Changes | undefined,
  limit: number,
): Changes | undefined {
  if (!isPlainObject(changes)) {
    return typeof changes === 'number' && changes >= limit
      ? changes
      : undefined;
  }
  const kept = new Map<string, Changes>();
  for (const [name, noted] of notesOf(changes)) {
    const left = recent(noted, limit);
    if (left !== undefined) kept.set(name, left);
  }
  return changesFrom(kept);
}

// ─── Joining ────────────────────────────────────────────────────────────────

interface Copy {
  value: unknown;
  changes: Changes | undefined;
  /** The time noted for what the value is in. */
  since: number;
}

interface Joined {
  value: unknown;
  changes: Changes | undefined;
  /** Whether it is what one of the copies has, or both. */
  isA: boolean;
  isB: boolean;
}

function join(a: Copy, b: Copy, kind: Kind, since: number): Joined {
  if (sameValue(a.value, b.value, kind)) {
    const changes = laterOf(a.changes, b.changes);
    return { value: a.value, changes, isA: true, isB: true };
  }
  const noted = [...namesOf(notesOf(a.changes), notesOf(b.changes))];
  const division = divide(a.value, b.value, kind, noted);
  return division ? joinParts(a, b, division, since) : laterCopy(a, b);
}

/**
 * The copy that was changed last, or the one that still has the value.
 *
 * When something was deleted on one device and changed later on another, it
 * stays with all that is in it by then, also what a third device had added
 * before the deletion. Nothing tells whether whoever changed it had seen that.
 */
function laterCopy(a: Copy, b: Copy): Joined {
  const difference = latest(a.changes, a.since) - latest(b.changes, b.since);
  const isA = difference === 0 ? a.value !== undefined : difference > 0;
  const { value, changes } = isA ? a : b;
  return { value, changes, isA, isB: !isA };
}

function joinParts(
  a: Copy,
  b: Copy,
  division: Division,
  since: number,
): Joined {
  const [inA, inB] = [a, b].map(({ changes, since: outer }) => ({
    notes: notesOf(changes),
    whole: Math.max(outer, timeOf(changes)),
  }));
  const whole = Math.max(inA.whole, inB.whole);
  const notes = new Map<string, Changes>();
  if (whole > since) notes.set(WHOLE, whole);

  const parts: Parts = new Map();
  let isA = true;
  let isB = true;
  const names = namesOf(division.a, division.b, inA.notes, inB.notes);
  names.delete(WHOLE);
  names.delete(SEQUENCE);
  for (const name of names) {
    const part = join(
      {
        value: division.a.get(name),
        changes: inA.notes.get(name),
        since: inA.whole,
      },
      {
        value: division.b.get(name),
        changes: inB.notes.get(name),
        since: inB.whole,
      },
      division.kindOf(name),
      whole,
    );
    if (part.value !== undefined) parts.set(name, part.value);
    if (part.changes !== undefined) notes.set(name, part.changes);
    isA &&= part.isA;
    isB &&= part.isB;
  }

  let joined = parts;
  if (division.isList) {
    const [first, second] = [inA, inB].map((copy) =>
      latest(copy.notes.get(SEQUENCE), copy.whole),
    );
    if (Math.max(first, second) > whole) {
      notes.set(SEQUENCE, Math.max(first, second));
    }
    joined =
      first >= second
        ? inSequence(parts, division.a, division.b)
        : inSequence(parts, division.b, division.a);
    isA &&= !isReordered(joined, division.a);
    isB &&= !isReordered(joined, division.b);
  }

  const changes = changesFrom(notes);
  if (isA) return { value: a.value, changes, isA, isB };
  if (isB) return { value: b.value, changes, isA, isB };
  return { value: division.toValue(joined), changes, isA, isB };
}

/**
 * `parts` in the sequence of `leading`. What only `other` has comes before the
 * next thing that both have, as it did there, or at the end.
 */
function inSequence(parts: Parts, leading: Parts, other: Parts): Parts {
  const before = new Map<string | undefined, string[]>();
  let extra: string[] = [];
  for (const name of other.keys()) {
    if (!parts.has(name)) continue;
    if (leading.has(name)) {
      before.set(name, extra);
      extra = [];
    } else {
      extra.push(name);
    }
  }
  before.set(undefined, extra);

  const sequence = [...leading.keys(), undefined].flatMap((name) => [
    ...(before.get(name) ?? []),
    ...(name !== undefined && parts.has(name) ? [name] : []),
  ]);
  return new Map(sequence.map((name) => [name, parts.get(name)]));
}

/** For each part the later of two times. */
function laterOf(
  a: Changes | undefined,
  b: Changes | undefined,
): Changes | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  if (typeof a === 'number' && typeof b === 'number') return Math.max(a, b);
  const notes = notesOf(a);
  for (const [name, noted] of notesOf(b)) {
    notes.set(name, laterOf(notes.get(name), noted) ?? noted);
  }
  return changesFrom(notes);
}

// ─── The parts of a value ───────────────────────────────────────────────────

/** Two values taken apart in the same way. */
interface Division {
  a: Parts;
  b: Parts;
  isList: boolean;
  kindOf: (name: string) => Kind;
  /** The value that has these parts. */
  toValue: (parts: Parts) => unknown;
}

/**
 * The parts of two values, or undefined if they are one value each. `noted`
 * names the parts that something is noted for.
 */
function divide(
  a: unknown,
  b: unknown,
  kind: Kind,
  noted: readonly string[] = [],
): Division | undefined {
  if (kind === 'together') return undefined;
  if (Array.isArray(a) && Array.isArray(b)) return divideLists(a, b);
  if (typeof a === 'string' && typeof b === 'string') return divideTexts(a, b);
  if (!isPlainObject(a) || !isPlainObject(b)) return undefined;
  if (kind === 'thing') return divideThings(a, b, noted);
  if (kind === 'value' && (isOneValue(a) || isOneValue(b))) return undefined;
  if (kind === 'row' && (isCalendar(a) || isCalendar(b))) {
    return divideBy(a, b, ['name']);
  }
  return {
    a: new Map(Object.entries(a)),
    b: new Map(Object.entries(b)),
    isList: false,
    kindOf: () => 'value',
    toValue: (parts) => Object.fromEntries(parts),
  };
}

/** Two texts that hold an object as JSON. */
function divideTexts(a: string, b: string): Division | undefined {
  const [first, second] = [objectIn(a), objectIn(b)];
  if (!first || !second) return undefined;
  const division = divide(first, second, 'value');
  return (
    division && {
      ...division,
      toValue: (parts) => JSON.stringify(division.toValue(parts)),
    }
  );
}

function objectIn(text: string): Row | undefined {
  if (!text.startsWith('{')) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return isPlainObject(value) && !isDeeperThan(value, MAX_DEPTH)
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

/** Two lists whose things can be told apart, by the same field in both. */
function divideLists(
  a: readonly unknown[],
  b: readonly unknown[],
): Division | undefined {
  for (const field of IDENTITIES) {
    const first = byIdentity(a, field);
    const second = first && byIdentity(b, field);
    if (!second) continue;
    return {
      a: first,
      b: second,
      isList: true,
      kindOf: () => 'thing',
      toValue: (parts) => [...parts.values()],
    };
  }
  return undefined;
}

/**
 * What tells the things in a list apart: the thing itself, if it is a text, or
 * one of its fields. `key` comes before `id`: the fields of a template have
 * their key from the start, but get an id when somebody opens the editor.
 */
const IDENTITIES = [undefined, 'key', 'id', 'text', 'value'] as const;

function byIdentity(
  list: readonly unknown[],
  field: string | undefined,
): Parts | undefined {
  const things: Parts = new Map();
  for (const thing of list) {
    const identity =
      field === undefined ? thing : isPlainObject(thing) && thing[field];
    if (typeof identity !== 'string' || things.has(identity)) return undefined;
    if (identity === WHOLE || identity === SEQUENCE) return undefined;
    things.set(identity, thing);
  }
  return things;
}

/**
 * Two things from a list: only the lists in them are parts of their own. A list
 * that is gone from both still is one, if its removal is noted: otherwise that
 * would count as a change of all the rest.
 */
function divideThings(
  a: Row,
  b: Row,
  noted: readonly string[],
): Division | undefined {
  const names = new Set([...Object.keys(a), ...Object.keys(b), ...noted]);
  for (const name of [WHOLE, SEQUENCE, TOGETHER]) names.delete(name);
  const lists = [...names].filter((name) => {
    const [first, second] = [a[name] ?? [], b[name] ?? []];
    return (
      Array.isArray(first) &&
      Array.isArray(second) &&
      divideLists(first, second) !== undefined
    );
  });
  return lists.length > 0 ? divideBy(a, b, lists, []) : undefined;
}

/** The fields named are parts; all others together are one. */
function divideBy(
  a: Row,
  b: Row,
  names: readonly string[],
  absent?: unknown,
): Division {
  const partsOf = (value: Row): Parts => {
    const parts: Parts = new Map([[TOGETHER, fieldsOf(value, names)]]);
    for (const name of names) parts.set(name, value[name] ?? absent);
    return parts;
  };
  return {
    a: partsOf(a),
    b: partsOf(b),
    isList: false,
    kindOf: (name) => (name === TOGETHER ? 'together' : 'value'),
    toValue: (parts) => {
      const { [TOGETHER]: rest, ...others } = Object.fromEntries(
        [...parts].filter(
          ([name]) => name === TOGETHER || name in a || name in b,
        ),
      );
      return { ...(rest as Row), ...others };
    },
  };
}

/** Months, their lengths and how a date is written must fit each other. */
const isCalendar = (row: Row): boolean => Array.isArray(row['unitLabels']);

/**
 * A date, a place, and an object whose `type` says what its other fields mean
 * (a background is a colour or a picture).
 */
function isOneValue(value: Row): boolean {
  return (
    ('systemId' in value && 'units' in value) ||
    ('x' in value && 'y' in value) ||
    'type' in value ||
    [WHOLE, SEQUENCE, TOGETHER].some((name) => name in value)
  );
}

/** Whether nobody can tell two values apart. */
function sameValue(a: unknown, b: unknown, kind: Kind): boolean {
  if (sameContent(a, b)) return true;
  if (kind !== 'thing' && kind !== 'together') return false;
  // What is told apart by its key gets an id only for the editor's use.
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  if (typeof a['key'] !== 'string' || a['key'] !== b['key']) return false;
  return sameContent({ ...a, id: undefined }, { ...b, id: undefined });
}

// ─── Reading and writing what is noted ──────────────────────────────────────

/** `changes` by name. Whatever isn't a time counts as nothing. */
function notesOf(changes: Changes | undefined): Map<string, Changes> {
  if (typeof changes === 'number') return new Map([[WHOLE, changes]]);
  return new Map(isPlainObject(changes) ? Object.entries(changes) : []);
}

function changesFrom(notes: Map<string, Changes>): Changes | undefined {
  return notes.size > 0 ? Object.fromEntries(notes) : undefined;
}

/** The time noted for a value as a whole, or 0. */
function timeOf(changes: Changes | undefined): number {
  const time = isPlainObject(changes) ? changes[WHOLE] : changes;
  return typeof time === 'number' && Number.isFinite(time) ? time : 0;
}

/** The last time noted for a value or for anything in it, at least `since`. */
function latest(changes: Changes | undefined, since: number): number {
  let last = Math.max(since, timeOf(changes));
  if (!isPlainObject(changes)) return last;
  for (const noted of Object.values(changes)) {
    last = latest(noted as Changes, last);
  }
  return last;
}

function changesOf(row: object): Changes | undefined {
  const changes = (row as { changed?: unknown }).changed;
  return isPlainObject(changes) ? (changes as Changes) : undefined;
}

function withNotes<T extends object>(row: T, changed: Changes | undefined): T {
  const { changed: _, ...rest } = row as { changed?: unknown };
  return (changed === undefined ? rest : { ...rest, changed }) as T;
}

/** The fields of `row`, but not those named in `apart`. */
function fieldsOf(row: object, apart: readonly string[] = []): Row {
  return Object.fromEntries(
    Object.entries(row).filter(
      ([name, value]) =>
        name !== 'changed' && value !== undefined && !apart.includes(name),
    ),
  );
}

function namesOf(...maps: Map<string, unknown>[]): Set<string> {
  return new Set(maps.flatMap((map) => [...map.keys()]));
}
