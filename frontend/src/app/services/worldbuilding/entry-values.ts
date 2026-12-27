import { compareKeys, stableStringify } from '@utils/schema-hash';
import type { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';

/*
 * How the values of a worldbuilding entry are stored, so that nothing a person
 * entered is lost when two devices fill in the same entry without knowing of
 * each other.
 *
 * Of two such values under one key Yjs keeps the one whose writer has the
 * higher client id, together with everything set on top of it later. The ids
 * are random, so a blank sheet prepared on one device could erase the text
 * from another. Two things prevent that:
 *
 * - Empty fields are not stored at all (`storeValue`).
 * - What the app fills in by itself is written under a low client id
 *   (`writePrepared`), so it loses against anything a person entered, on every
 *   device and on the server.
 */

/** Client ids below this belong to what the app fills in by itself. */
const PREPARED_IDS = 2 ** 16;

/** Client ids from here on belong to people. */
const PERSONAL_IDS = 2 ** 24;

/** Root maps that hold what an entry says. */
const CONTENT_MAPS = ['worldbuilding', 'identity', 'schema'];

/** In an entry's local database: the server was asked and has no content. */
const KNOWN_EMPTY_KEY = 'known-empty';

/** Origin of what the app writes by itself. It syncs, but is not an edit. */
export const PREPARED_ORIGIN = 'prepared';

/** Keys of the `schema` map: an entry's own template copy and its base. */
export const SCHEMA_SNAPSHOT_KEY = 'snapshot';
export const SCHEMA_BASE_HASH_KEY = 'baseHash';
export const SCHEMA_BASE_ID_KEY = 'baseSchemaId';

/** A document for an entry, where a person's values rank above prepared ones. */
export function createEntryDoc(): Y.Doc {
  const ydoc = new Y.Doc();
  if (ydoc.clientID < PERSONAL_IDS) ydoc.clientID += PERSONAL_IDS;
  return ydoc;
}

/** Whether anything of the entry has reached this document. */
export function hasContent(ydoc: Y.Doc): boolean {
  return CONTENT_MAPS.some(root => ydoc.getMap(root).size > 0);
}

/** Notes in an entry's local database that the server has no content for it. */
export async function noteKnownEmpty(
  database: IndexeddbPersistence
): Promise<void> {
  await database.set(KNOWN_EMPTY_KEY, 1);
}

/** Whether that was noted, now or in an earlier session. */
export async function isKnownEmpty(
  database: IndexeddbPersistence
): Promise<boolean> {
  return (await database.get(KNOWN_EMPTY_KEY)) === 1;
}

/**
 * Resolves when an opened database has been read, and also when that failed,
 * which y-indexeddb doesn't tell. It reads the updates in one transaction, and
 * this one can only start after that.
 */
export async function readingIsOver({
  db,
}: IndexeddbPersistence): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const count = db!.transaction('updates').objectStore('updates').count();
    count.onsuccess = () => resolve();
    count.onerror = () => reject(count.error!);
  });
}

/** Stores what the app fills in by itself: it gives way to entered values. */
export function writePrepared(ydoc: Y.Doc, write: () => void): void {
  writeAs(ydoc, Math.ceil(Math.random() * (PREPARED_IDS - 1)), write);
}

/** Whether the value under `key` ranks below anything a person enters. */
export function isPrepared(map: Y.Map<unknown>, key: string): boolean {
  let item = map._map.get(key);
  while (item?.origin) item = Y.getItem(map.doc!.store, item.origin);
  return !!item && item.id.client < PERSONAL_IDS;
}

/**
 * Stores what a person entered. On top of a prepared value it would rank as
 * low as that one, so there it goes in as a first value of its own.
 */
export function enterValue(
  map: Y.Map<unknown>,
  key: string,
  value: unknown
): void {
  if (!isPrepared(map, key)) {
    map.set(key, value);
    return;
  }
  const { store, clientID } = map.doc!;
  const id = Y.createID(clientID, Y.getState(store, clientID));
  const content =
    value instanceof Y.AbstractType
      ? new Y.ContentType(value)
      : new Y.ContentAny([value]);
  const item = new Y.Item(id, null, null, null, null, map, key, content);
  map.doc!.transact(transaction => item.integrate(transaction, 0));
}

/**
 * Stores a field, or a group of fields given as an object, where it differs
 * from what is stored. Returns whether anything did.
 */
export function storeValue(
  map: Y.Map<unknown>,
  key: string,
  value: unknown
): boolean {
  const stored = map.get(key);
  if (!isRecord(value)) {
    if (isStored(stored, value)) return false;
    enterValue(map, key, toFieldValue(value));
    return true;
  }

  const plain = toPlain(stored);
  const before = isRecord(plain) ? plain : {};
  const changes = Object.entries(value).filter(
    ([name, field]) => field !== undefined && !isStored(before[name], field)
  );
  if (changes.length === 0) return false;
  const group = openGroup(map, key);
  for (const [name, field] of changes) {
    enterValue(group, name, toFieldValue(field));
  }
  return true;
}

/** Values the app keeps for itself, which no form shows. */
const OWN_KEYS = new Set(['id', 'schemaId', 'createdDate', 'lastModified']);

/**
 * Puts all fields back to what a snapshot holds. A field that it lacks was
 * empty: that one is emptied, not removed, because an open form goes on
 * showing what it has for a field that is gone, and would store it again.
 */
export function restoreValues(
  map: Y.Map<unknown>,
  snapshot: Record<string, unknown>
): void {
  const target = { ...snapshot };
  for (const [key, stored] of Object.entries(map.toJSON())) {
    const kept = snapshot[key];
    const empty = emptied(stored);
    if (isRecord(kept) && isRecord(empty)) {
      target[key] = { ...empty, ...kept };
    } else if (kept === undefined && !OWN_KEYS.has(key)) {
      target[key] = empty;
    }
  }
  for (const [key, value] of Object.entries(target)) {
    storeValue(map, key, value);
  }
}

/**
 * Puts a map back to what a snapshot holds, which is all that it held then.
 * What is the same already is not stored again, so that a default goes on
 * giving way to what somebody else has entered in the meantime.
 */
export function replaceValues(
  map: Y.Map<unknown>,
  snapshot: Record<string, unknown>
): void {
  for (const key of Array.from(map.keys())) {
    if (!(key in snapshot)) map.delete(key);
  }
  for (const [key, value] of Object.entries(snapshot)) {
    if (isSame(toPlain(map.get(key)), value)) continue;
    if (isRecord(value)) replaceValues(openGroup(map, key), value);
    else enterValue(map, key, value);
  }
}

/** What a field that holds `value` holds when it is empty. */
function emptied(value: unknown): unknown {
  if (Array.isArray(value)) return [];
  if (isRecord(value)) {
    const fields = Object.entries(value);
    return Object.fromEntries(
      fields.map(([name, field]) => [name, emptied(field)])
    );
  }
  return typeof value === 'boolean' ? false : '';
}

/**
 * The group of fields under `key`, created with its first field. Devices that
 * create it without knowing of each other create the very same group, so each
 * keeps what it puts there. For that, what is written here must stay the same
 * in every version. The id lies in the middle of all ids, so the group ranks
 * like that of any other writer.
 */
export function openGroup(map: Y.Map<unknown>, key: string): Y.Map<unknown> {
  const stored = map.get(key);
  if (stored instanceof Y.Map) return stored as Y.Map<unknown>;
  const ydoc = map.doc!;
  const before = map._map.get(key);
  // Other devices can have other defaults here, or none. They get the same
  // group, and the defaults in it go on giving way to entered values.
  const isDefault = isPrepared(map, key) && before!.id.client < PREPARED_IDS;
  const former = isDefault ? undefined : before?.lastId;
  const place = stableStringify([map._item?.id, pathOf(map, key), former]);
  const id = 2 ** 31 + hash(place, 2 ** 30);
  const isShared = Y.getState(ydoc.store, id) === 0;
  const group = new Y.Map<unknown>();
  // Older versions stored a plain object when they restored a snapshot.
  const fields = isRecord(stored) ? stored : {};
  const addFields = () => {
    for (const name of Object.keys(fields).sort(compareKeys)) {
      group.set(name, toFieldValue(fields[name]));
    }
  };
  writeAs(ydoc, isShared ? id : ydoc.clientID, () => {
    enterValue(map, key, group);
    if (!isDefault) {
      addFields();
      return;
    }
    // One copy for all devices with the same defaults, so that a default which
    // was removed on one of them is gone on the others too.
    const copyId = 1 + hash(place + stableStringify(fields), PREPARED_IDS - 1);
    if (Y.getState(ydoc.store, copyId) > 0) writePrepared(ydoc, addFields);
    else writeAs(ydoc, copyId, addFields);
  });
  return group;
}

/** Runs `write` under another client id than that of this device. */
function writeAs(ydoc: Y.Doc, clientId: number, write: () => void): void {
  ydoc.transact(() => {
    const ownId = ydoc.clientID;
    ydoc.clientID = clientId;
    try {
      write();
    } finally {
      ydoc.clientID = ownId;
    }
  }, PREPARED_ORIGIN);
}

/** Where a value is: the name of its root map, then the keys down to it. */
function pathOf(map: Y.Map<unknown>, key: string): string[] {
  const item = map._item;
  return item
    ? [...pathOf(item.parent as Y.Map<unknown>, item.parentSub!), key]
    : [Y.findRootTypeKey(map), key];
}

/** A list is stored as a Y.Array, anything else as it is. */
function toFieldValue(value: unknown): unknown {
  return Array.isArray(value) ? Y.Array.from(value) : value;
}

function toPlain(value: unknown): unknown {
  return value instanceof Y.AbstractType ? (value.toJSON() as unknown) : value;
}

/** Whether `value` is stored already. What says nothing needs no storing. */
function isStored(stored: unknown, value: unknown): boolean {
  return stored === undefined ? isBlank(value) : isSame(toPlain(stored), value);
}

function isSame(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

/** Whether a value says nothing: no text, an empty list, an unticked box. */
function isBlank(value: unknown): boolean {
  if (Array.isArray(value)) return value.length === 0;
  if (isRecord(value)) return Object.values(value).every(isBlank);
  return (
    value === undefined || value === null || value === '' || value === false
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Y.AbstractType)
  );
}

/** FNV-1a: a number below `limit`, the same for a text on every device. */
function hash(text: string, limit: number): number {
  let result = 0x811c9dc5;
  for (const char of text) {
    result = Math.imul(result ^ char.codePointAt(0)!, 0x01000193);
  }
  return (result >>> 0) % limit;
}
