import type { ElementTypeSchema } from '@models/schema-types';
import {
  compareKeys,
  schemaContentHash,
  stableStringify,
} from '@utils/schema-hash';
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
 * from another. Three things prevent that:
 *
 * - Empty fields are not stored at all (`storeValue`).
 * - What the app fills in by itself is written under a low client id
 *   (`writePrepared`), so it loses against anything a person entered, on every
 *   device and on the server.
 * - Older versions stored blanks and defaults under random ids. Where one of
 *   those wins, a document from `createEntryDoc` puts the entered value back.
 */

/** Client ids below this belong to what the app fills in by itself. */
const PREPARED_IDS = 2 ** 16;

/** Client ids from here on belong to people, those between to `putBack`. */
const PERSONAL_IDS = 2 ** 24;

/** Root maps that hold what an entry says. */
const CONTENT_MAPS = ['worldbuilding', 'identity', 'schema'];

/**
 * Root map that holds what a value had `Seen`, where the links that Yjs keeps
 * between the values of a key don't tell it.
 */
const SEEN_MAP = 'seen';

/**
 * A value and all those that were replaced on purpose until it was set, newest
 * first. There is one entry for each device, its client id with the first and
 * the last clock: a device knows all that it had set itself.
 */
type Seen = [device: number, first: number, last: number][];

/** In an entry's local database: the server was asked and has no content. */
const KNOWN_EMPTY_KEY = 'known-empty';

/** Origin of what the app writes by itself. It syncs, but is not an edit. */
export const PREPARED_ORIGIN = 'prepared';

/** Keys of the `schema` map: an entry's own template copy and its base. */
export const SCHEMA_SNAPSHOT_KEY = 'snapshot';
export const SCHEMA_BASE_HASH_KEY = 'baseHash';
export const SCHEMA_BASE_ID_KEY = 'baseSchemaId';

/**
 * A document for an entry. Whenever another copy of the entry is merged into
 * it, what a person had entered and an empty or prepared value displaced is
 * put back. `rowName` is the entry's name in the project tree, where known.
 */
export function createEntryDoc(
  rowName: () => string | undefined = () => undefined
): Y.Doc {
  const ydoc = new Y.Doc();
  if (ydoc.clientID < PERSONAL_IDS) ydoc.clientID += PERSONAL_IDS;
  const schemaMap = ydoc.getMap('schema');
  // Yjs reports the changes of a map only once the map was asked for.
  for (const root of CONTENT_MAPS) ydoc.getMap(root);
  // It discards displaced values right after this event.
  ydoc.on('afterTransaction', (transaction: Y.Transaction) => {
    // An edit replaces on purpose, and an empty document has nothing to lose.
    if (transaction.local || transaction.beforeState.size === 0) return;
    const { size } = ydoc.getMap(SEEN_MAP);
    for (const [type, keys] of transaction.changed) {
      if (!(type instanceof Y.Map)) continue;
      if (type === schemaMap) {
        keepChangedSchema(transaction, type);
        continue;
      }
      for (const key of ([...keys] as string[]).sort(compareKeys)) {
        for (const lost of displacedValues(transaction, type, key)) {
          putBack(type, key, lost, rowName());
        }
      }
    }
    if (ydoc.getMap(SEEN_MAP).size > size) refreshOpenForms(ydoc);
  });
  return ydoc;
}

/**
 * The open form of an earlier version only hears of the outer keys. Without
 * this it goes on showing fields in groups as empty, and empties them again
 * with its next save. All devices store the same here, too.
 */
function refreshOpenForms(ydoc: Y.Doc): void {
  const entry = ydoc.getMap('worldbuilding');
  const present = entry._map.get('lastModified');
  if (!present || present.deleted) return;
  const place = stableStringify(['lastModified', present.lastId]);
  const id = PREPARED_IDS + hash(place, PERSONAL_IDS - PREPARED_IDS);
  if (Y.getState(ydoc.store, id) > 0) return;
  writeAs(ydoc, id, () => entry.set('lastModified', entry.get('lastModified')));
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
  const present = map._map.get(key);
  return !!present && historyOf(present).at(-1)!.id.client < PERSONAL_IDS;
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
    map.doc!.transact(() => {
      map.set(key, value);
      const item = map._map.get(key)!;
      if (looksPrepared(map, key)) noteSeen(item, seenBy(item));
    });
    return;
  }
  const { store, clientID } = map.doc!;
  const clock = Y.getState(store, clientID);
  const id = Y.createID(clientID, clock);
  const content =
    value instanceof Y.AbstractType
      ? new Y.ContentType(value)
      : new Y.ContentAny([value]);
  const item = new Y.Item(id, null, null, null, null, map, key, content);
  const seen = seenBy(map._map.get(key)!);
  map.doc!.transact(transaction => {
    item.integrate(transaction, 0);
    // What the app had filled in by itself is never put back.
    const isFirst = seen.every(([device]) => device < PREPARED_IDS);
    if (isFirst && !looksPrepared(map, key)) return;
    noteSeen(item, [[clientID, clock, clock], ...seen]);
  });
}

/**
 * Whether a person's value could be one of the app's own: empty, a default or
 * the name. A note tells that it was set on purpose, or a device that hasn't
 * heard of it would put the former value back.
 */
function looksPrepared(map: Y.Map<unknown>, key: string): boolean {
  const value = map.get(key);
  if (value instanceof Y.Map) return false;
  const plain = toPlain(value);
  const given = preparedValues(map.doc!, pathOf(map, key), undefined);
  return isBlank(plain) || given.some(other => isSame(other, plain));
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
  const isDefault =
    !!before &&
    historyOf(before).every(({ id: { client } }) => client < PREPARED_IDS);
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

/** A value that lost its key to another one, read before Yjs discards it. */
interface DisplacedValue {
  item: Y.Item;
  seen: Seen;
  value: unknown;
  /** The fields of a group. */
  fields?: Record<string, DisplacedValue>;
}

/** What lost `key` to its present value in this transaction, closest first. */
function displacedValues(
  { deleteSet, beforeState }: Y.Transaction,
  map: Y.Map<unknown>,
  key: string
): DisplacedValue[] {
  const displaced: DisplacedValue[] = [];
  const present = map._map.get(key)!;
  // Usually it was set on top of the value before it, on purpose.
  const [, former] = historyOf(present, 2);
  if (
    former &&
    Y.isDeleted(deleteSet, former.id) &&
    former.id.clock < (beforeState.get(former.id.client) ?? 0)
  ) {
    return displaced;
  }

  const withdrawn = withdrawnFrom(map.doc!);
  // What a value was set on top of was replaced on purpose.
  const replaced = new Set<Y.Item>(historyOf(present));
  for (let item: Y.Item | null = present; item; item = item.left) {
    const isReadable = !(item.content instanceof Y.ContentDeleted);
    if (isReadable && Y.isDeleted(deleteSet, item.id)) {
      withdrawn.set(idKey(item), readDisplaced(item, deleteSet));
    }
    const lost = withdrawn.get(idKey(item));
    if (!lost || replaced.has(item)) continue;
    withdrawn.delete(idKey(item));
    displaced.push(lost);
    for (const older of historyOf(item)) replaced.add(older);
  }
  return displaced;
}

/**
 * Values deleted while nothing has taken their key: either on purpose, or what
 * they lost to arrives with a later message. By id, because Yjs joins the items
 * of values that one device set in a row.
 */
const withdrawnValues = new WeakMap<Y.Doc, Map<string, DisplacedValue>>();

function withdrawnFrom(ydoc: Y.Doc): Map<string, DisplacedValue> {
  const values = withdrawnValues.get(ydoc) ?? new Map<string, DisplacedValue>();
  withdrawnValues.set(ydoc, values);
  return values;
}

function readDisplaced(
  item: Y.Item,
  deleteSet: Y.Transaction['deleteSet']
): DisplacedValue {
  const { content } = item;
  const seen = seenBy(item);
  if (!(content instanceof Y.ContentType)) {
    const value: unknown = content.getContent().at(-1);
    if (!isRecord(value)) return { item, seen, value };
    // A group, as older versions stored it when they restored a snapshot.
    const fields = Object.entries(value).map(
      ([name, field]): [string, DisplacedValue] => [
        name,
        { item, seen, value: field },
      ]
    );
    return { item, seen, value, fields: Object.fromEntries(fields) };
  }
  const { type } = content;
  if (type instanceof Y.Map) {
    const fields: Record<string, DisplacedValue> = {};
    const value: Record<string, unknown> = {};
    for (const [name, field] of type._map) {
      if (!Y.isDeleted(deleteSet, field.id)) continue;
      fields[name] = readDisplaced(field, deleteSet);
      value[name] = fields[name].value;
    }
    return { item, seen, value, fields };
  }
  const value: unknown[] = [];
  for (let entry = type._start; entry; entry = entry.right) {
    if (Y.isDeleted(deleteSet, entry.id)) {
      value.push(...(entry.content.getContent() as unknown[]));
    }
  }
  return { item, seen, value };
}

/** Gives `key` its displaced value back, unless a person's own is there now. */
function putBack(
  map: Y.Map<unknown>,
  key: string,
  lost: DisplacedValue,
  rowName: string | undefined
): void {
  const { value, fields } = lost;
  if (isBlank(value) && !isSetOnPurpose(lost)) return;
  const kept = map.get(key);
  if (fields && (kept === undefined || isRecord(toPlain(kept)))) {
    putFieldsBack(map, key, fields, rowName);
    return;
  }

  const ydoc = map.doc!;
  const path = pathOf(map, key);
  const item = map._map.get(key);
  const prepared = preparedValues(ydoc, path, rowName);
  const isEntered = (writer: Y.Item | undefined, candidate: unknown) =>
    !!writer &&
    writer.id.client >= PREPARED_IDS &&
    !isBlank(candidate) &&
    !prepared.some(given => isSame(given, candidate));
  if (!isSetOnPurpose(lost) && !isEntered(lost.item, value)) return;

  // Someone who had seen the lost value has replaced it since.
  const seen = item && seenBy(item);
  if (seen && includes(seen, lost.seen)) return;
  // Of two entered values the choice of Yjs stays, unless the lost one had
  // been set in place of the kept one.
  const isOutdated = seen && includes(lost.seen, seen);
  // The element's name is what a blank sheet fills in as the full name. Its own
  // copy of that name can be gone by now, so it is compared with the tree's.
  const isName = path[1] !== 'name' && toPlain(kept) === rowName;
  if (isEntered(item, toPlain(kept)) && !isName && !isOutdated) return;
  if (fields) {
    putFieldsBack(map, key, fields, rowName);
    return;
  }

  // All devices that see this write the very same copy, and what a person
  // types here in the meantime wins over it.
  const id =
    PREPARED_IDS +
    hash(
      stableStringify([map._item?.id, path, item?.lastId, lost.item.lastId]),
      PERSONAL_IDS - PREPARED_IDS
    );
  const isShared = Y.getState(ydoc.store, id) === 0;
  writeAs(ydoc, isShared ? id : ydoc.clientID, () => {
    map.set(key, toFieldValue(value));
    noteSeen(map._map.get(key)!, lost.seen);
  });
}

/** Whether a note tells that of a value, or of a field in a group. */
function isSetOnPurpose({ item, fields }: DisplacedValue): boolean {
  return fields
    ? Object.values(fields).some(isSetOnPurpose)
    : seenMapOf(item).has(idKey(item));
}

/**
 * Puts the fields of a group back one by one. Another device may know more or
 * other fields of it, so a copy of the whole group would not be the same there.
 */
function putFieldsBack(
  map: Y.Map<unknown>,
  key: string,
  fields: Record<string, DisplacedValue>,
  rowName: string | undefined
): void {
  const group = openGroup(map, key);
  for (const name of Object.keys(fields).sort(compareKeys)) {
    putBack(group, name, fields[name], rowName);
  }
}

/** The value of `item`, and all that were replaced until it was set. */
function seenBy(item: Y.Item): Seen {
  const notes = seenMapOf(item);
  const seen = new Map<number, Seen[number]>();
  // Yjs joins values that one device set in a row, and `item` may have been
  // set on top of one that is not the last of them.
  let last: Y.ID | null = item.lastId;
  for (const older of historyOf(item)) {
    const { client, clock } = older.id;
    const noted = notes.get(idKey(older)) ?? [[client, clock, last!.clock]];
    // A note repeats those before it, so without joining them the notes would
    // double each time a box is ticked and unticked.
    for (const [device, first, latest] of noted) {
      const known = seen.get(device);
      if (known) known[1] = Math.min(known[1], first);
      else seen.set(device, [device, first, latest]);
    }
    last = older.origin;
  }
  return [...seen.values()];
}

/** Notes what a value had seen: for a copy the same as for its original. */
function noteSeen(item: Y.Item, seen: Seen): void {
  seenMapOf(item).set(idKey(item), seen);
}

function seenMapOf(item: Y.Item): Y.Map<Seen> {
  return (item.parent as Y.Map<unknown>).doc!.getMap<Seen>(SEEN_MAP);
}

/** Whether the newest value of `other` is among those of `seen`. */
function includes(seen: Seen, [[device, , clock]]: Seen): boolean {
  return seen.some(
    ([client, first, last]) =>
      client === device && first <= clock && clock <= last
  );
}

/** What the app may have stored at `path` by itself: a name or a default. */
function preparedValues(
  ydoc: Y.Doc,
  [root, ...path]: string[],
  rowName: string | undefined
): unknown[] {
  if (path[0] === 'name') return [rowName];
  const schemas = latestValues(ydoc.getMap('schema'), SCHEMA_SNAPSHOT_KEY);
  const defaults = schemas.map(copy => {
    const schema = copy as ElementTypeSchema;
    const values: unknown =
      root === 'identity'
        ? { image: schema.defaultImage, appearance: schema.defaultAppearance }
        : schema.defaultValues;
    return path.reduce(
      (group, key) => (isRecord(group) ? group[key] : undefined),
      values
    );
  });
  return [...defaults, ...latestValues(ydoc.getMap(root), 'name')];
}

/**
 * The value of `key` and those that lost to it just now. A blank sheet brings
 * its own name and template copy, which may differ from the entry's by now.
 */
function latestValues(map: Y.Map<unknown>, key: string): unknown[] {
  const values: unknown[] = [];
  let item = map._map.get(key) ?? null;
  for (; item; item = item.left) {
    values.push(...(item.content.getContent() as unknown[]));
  }
  return values;
}

/**
 * Puts an entry's template back when an unchanged copy of the shared one has
 * displaced it that is older or lacks the entry's own changes. With it a tab
 * would leave the sheet, and what is written there would be out of sight.
 */
function keepChangedSchema(
  transaction: Y.Transaction,
  schemaMap: Y.Map<unknown>
): void {
  const isChanged = (copy: Record<string, unknown>) =>
    isRecord(copy[SCHEMA_SNAPSHOT_KEY]) &&
    schemaContentHash(
      copy[SCHEMA_SNAPSHOT_KEY] as unknown as ElementTypeSchema
    ) !== copy[SCHEMA_BASE_HASH_KEY];
  const versionOf = (copy: Record<string, unknown>) =>
    (copy[SCHEMA_SNAPSHOT_KEY] as ElementTypeSchema | undefined)?.version ?? 0;
  const kept = Object.fromEntries(schemaMap.entries());
  const lost = { ...kept };
  for (const key of schemaMap._map.keys()) {
    const [displaced] = displacedValues(transaction, schemaMap, key);
    if (!displaced) continue;
    if (isReplacedOnPurpose(schemaMap, key, displaced)) return;
    lost[key] = displaced.value;
  }
  const isBetter = isChanged(lost) || versionOf(lost) > versionOf(kept);
  if (isChanged(kept) || !isBetter) return;
  schemaMap.doc!.transact(() => {
    for (const [key, value] of Object.entries(lost)) schemaMap.set(key, value);
  }, PREPARED_ORIGIN);
}

/** Notes that what the app stored under `key` was wanted in place of the former. */
export function noteReplaced(map: Y.Map<unknown>, key: string): void {
  const item = map._map.get(key)!;
  const seen = seenBy(item);
  if (seen.every(([device]) => device < PREPARED_IDS)) return;
  map.doc!.transact(() => noteSeen(item, seen), PREPARED_ORIGIN);
}

/** Whether a value that is gone by now had been set in place of `lost`. */
function isReplacedOnPurpose(
  map: Y.Map<unknown>,
  key: string,
  lost: DisplacedValue
): boolean {
  let item = map._map.get(key) ?? null;
  for (; item && item !== lost.item; item = item.left) {
    const seen = seenMapOf(item).get(idKey(item));
    if (seen && includes(seen, lost.seen)) return true;
  }
  return false;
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

/** `item` and the values it was set on top of, up to `limit`, newest first. */
function historyOf(item: Y.Item, limit = Infinity): Y.Item[] {
  const { store } = (item.parent as Y.Map<unknown>).doc!;
  const history = [item];
  let { origin } = item;
  while (origin && history.length < limit) {
    const older = Y.getItem(store, origin);
    history.push(older);
    ({ origin } = older);
  }
  return history;
}

/** The key of a value in the map of what was seen. */
function idKey({ lastId }: Y.Item): string {
  return `${lastId.client}:${lastId.clock}`;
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
