import { describe, expect, it, vi } from 'vitest';
import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';

import {
  createEntryDoc,
  enterValue,
  hasContent,
  isKnownEmpty,
  noteKnownEmpty,
  openGroup,
  PREPARED_ORIGIN,
  readingIsOver,
  replaceValues,
  restoreValues,
  storeValue,
  writePrepared,
} from './entry-values';

/** Of two values under one key Yjs keeps that of the higher client id. */
const LOWEST_DEVICE = 2 ** 24;
const HIGHEST_DEVICE = 2 ** 32 - 1;

const valuesOf = (ydoc: Y.Doc) => ydoc.getMap('worldbuilding');
const identityOf = (ydoc: Y.Doc) => ydoc.getMap('identity');

/** An entry on a device with this version of the app. */
function device(
  values: Record<string, unknown> = {},
  clientID = LOWEST_DEVICE
): Y.Doc {
  const ydoc = createEntryDoc();
  ydoc.clientID = clientID;
  for (const [key, value] of Object.entries(values)) {
    storeValue(valuesOf(ydoc), key, value);
  }
  return ydoc;
}

/** What an older version stores: every value as it is, blanks included. */
function olderDevice(
  values: Record<string, unknown>,
  clientID = HIGHEST_DEVICE
): Y.Doc {
  const ydoc = new Y.Doc();
  ydoc.clientID = clientID;
  setAll(valuesOf(ydoc), values);
  return ydoc;
}

function setAll(map: Y.Map<unknown>, values: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(values)) {
    const isGroup = value?.constructor === Object;
    const group = new Y.Map<unknown>();
    const list = Array.isArray(value) ? Y.Array.from(value) : value;
    map.set(key, isGroup ? group : list);
    if (isGroup) setAll(group, value as Record<string, unknown>);
  }
}

/** Every device gets what the others have, until nothing is new to anyone. */
function connect(...ydocs: Y.Doc[]): void {
  for (let round = 0; round < ydocs.length + 1; round++) {
    for (const from of ydocs) {
      for (const to of ydocs) if (from !== to) send(from, to);
    }
  }
}

function send(from: Y.Doc, to: Y.Doc): void {
  const missing = Y.encodeStateAsUpdate(from, Y.encodeStateVector(to));
  Y.applyUpdate(to, missing, 'socket');
}

/** What each of the documents says, which must be the same. */
function sharedValues(...ydocs: Y.Doc[]): Record<string, unknown> {
  const [first, ...others] = ydocs.map(ydoc => valuesOf(ydoc).toJSON());
  for (const other of others) expect(other).toEqual(first);
  return first;
}

describe('entry values', () => {
  describe('storing a form', () => {
    it('stores what differs and tells whether anything did', () => {
      const ydoc = device();
      const values = valuesOf(ydoc);

      expect(storeValue(values, 'age', '42')).toBe(true);
      expect(storeValue(values, 'age', '42')).toBe(false);
      expect(storeValue(values, 'tags', ['pilot'])).toBe(true);
      expect(storeValue(values, 'tags', ['pilot'])).toBe(false);
      expect(storeValue(values, 'looks', { hair: 'red' })).toBe(true);
      expect(storeValue(values, 'looks', { hair: 'red' })).toBe(false);

      expect(values.toJSON()).toEqual({
        age: '42',
        tags: ['pilot'],
        looks: { hair: 'red' },
      });
      expect(values.get('looks')).toBeInstanceOf(Y.Map);
    });

    it('stores no empty field, but does empty one that said something', () => {
      const ydoc = device();
      const values = valuesOf(ydoc);
      const blank = { age: '', tags: [], alive: false, looks: { hair: '' } };

      for (const [key, value] of Object.entries(blank)) {
        expect(storeValue(values, key, value)).toBe(false);
      }
      expect(hasContent(ydoc)).toBe(false);

      storeValue(values, 'age', '42');
      storeValue(values, 'looks', { hair: 'red', eyes: 'green' });
      expect(storeValue(values, 'age', '')).toBe(true);
      expect(storeValue(values, 'looks', { hair: '', eyes: 'green' })).toBe(
        true
      );
      expect(values.toJSON()).toEqual({
        age: '',
        looks: { hair: '', eyes: 'green' },
      });
    });

    it('keeps the fields of a group that is stored as a plain object', () => {
      const ydoc = device();
      const values = valuesOf(ydoc);
      values.set('looks', { hair: 'red', marks: ['scar'] });

      expect(storeValue(values, 'looks', { eyes: 'green' })).toBe(true);

      expect(values.get('looks')).toBeInstanceOf(Y.Map);
      expect(values.toJSON()).toEqual({
        looks: { hair: 'red', marks: ['scar'], eyes: 'green' },
      });
    });
  });

  describe('what the app fills in by itself', () => {
    it('is stored below any id that a device works under', () => {
      // One of 256 random ids would do for the app's own values.
      const ids = Array.from({ length: 3000 }, () => createEntryDoc().clientID);

      expect(Math.min(...ids)).toBeGreaterThanOrEqual(LOWEST_DEVICE);
    });

    it('gives way to what a person entered on any other device', () => {
      const looked = device({}, HIGHEST_DEVICE);
      writePrepared(looked, () => valuesOf(looked).set('status', 'alive'));
      const filledIn = device({ status: 'missing' });

      connect(looked, filledIn);

      expect(sharedValues(looked, filledIn)).toEqual({ status: 'missing' });
    });

    it('does not lower the rank of what a person enters in its place', () => {
      const filledIn = device();
      writePrepared(filledIn, () => valuesOf(filledIn).set('status', 'alive'));
      storeValue(valuesOf(filledIn), 'status', 'missing');
      // Its ids lie above any that the app prepares values with.
      const older = olderDevice({ status: 'alive' }, 2 ** 20);

      send(filledIn, older);

      expect(valuesOf(older).get('status')).toBe('missing');
    });

    it('is told apart from an edit by its origin', () => {
      const ydoc = device();
      const origins: unknown[] = [];
      ydoc.on('update', (_update: Uint8Array, origin: unknown) =>
        origins.push(origin)
      );

      writePrepared(ydoc, () => valuesOf(ydoc).set('status', 'alive'));
      storeValue(valuesOf(ydoc), 'age', '42');

      expect(origins).toEqual([PREPARED_ORIGIN, null]);
    });
  });

  describe('two devices that fill in an entry without knowing of it', () => {
    it('keeps what each entered, in one group too', () => {
      const here = device({ age: '42', looks: { hair: 'red' } });
      const there = device(
        { job: 'pilot', looks: { eyes: 'green' } },
        HIGHEST_DEVICE
      );
      // The server only merges, and the devices need not hear of each other.
      const server = new Y.Doc();
      send(here, server);
      send(there, server);

      connect(here, there);

      expect(sharedValues(server, here, there)).toEqual({
        age: '42',
        job: 'pilot',
        looks: { hair: 'red', eyes: 'green' },
      });
    });

    it('keeps both when an older version had restored the group', () => {
      const restored = olderDevice({});
      valuesOf(restored).set('looks', { hair: 'red', eyes: 'green' });
      const here = device();
      const there = device({}, HIGHEST_DEVICE);
      send(restored, here);
      send(restored, there);

      storeValue(valuesOf(here), 'looks', { hair: 'grey', eyes: 'green' });
      storeValue(valuesOf(there), 'looks', { hair: 'red', eyes: 'blue' });
      connect(here, there);

      expect(sharedValues(here, there)).toEqual({
        looks: { hair: 'grey', eyes: 'blue' },
      });
    });

    it('keeps what each entered in a group that has defaults', () => {
      // The ids of defaults are random, so once could be luck.
      for (let round = 0; round < 20; round++) {
        const here = device();
        const there = device({}, HIGHEST_DEVICE);
        const newest = device({}, LOWEST_DEVICE + 1);
        writePrepared(here, () =>
          valuesOf(here).set('traits', { mood: 'calm', luck: 'bad' })
        );
        writePrepared(there, () =>
          valuesOf(there).set('traits', { mood: 'grim' })
        );

        storeValue(valuesOf(here), 'traits', { mood: 'wild', luck: 'bad' });
        storeValue(valuesOf(there), 'traits', { mood: 'grim', fear: 'fire' });
        storeValue(valuesOf(newest), 'traits', { luck: 'has seven lives' });
        const server = new Y.Doc();
        for (const ydoc of [here, there, newest]) send(ydoc, server);
        connect(here, there, newest);

        expect(sharedValues(server, here, there, newest)).toEqual({
          traits: { mood: 'wild', luck: 'has seven lives', fear: 'fire' },
        });
      }
    });

    it('brings no default back that one of them removed', () => {
      const here = device();
      const there = device({}, HIGHEST_DEVICE);
      const defaults = { menu: 'dark', content: 'light', border: 'thin' };
      for (const [ydoc, removed] of [
        [here, 'menu'],
        [there, 'content'],
      ] as const) {
        const identity = identityOf(ydoc);
        writePrepared(ydoc, () => identity.set('appearance', defaults));
        openGroup(identity, 'appearance').delete(removed);
      }

      connect(here, there);

      for (const ydoc of [here, there]) {
        expect(identityOf(ydoc).toJSON()).toEqual({
          appearance: { border: 'thin' },
        });
      }
    });

    it('ends with one of two values for the same field', () => {
      const here = device({ age: '42', looks: { hair: 'red' } });
      const there = device(
        { age: '43', looks: { hair: 'grey' } },
        HIGHEST_DEVICE
      );

      connect(here, there);

      expect(sharedValues(here, there)).toEqual({
        age: '43',
        looks: { hair: 'grey' },
      });
    });
  });

  // Devices with different versions must compute the same ids: if these numbers
  // change, two of them store different things under one id for good.
  describe('the ids of a group', () => {
    const DEFAULTS = { menu: { mode: 'auto' }, content: 'blue' };

    const prepared = (defaults: Record<string, unknown>) => {
      const ydoc = device({}, 1);
      const identity = identityOf(ydoc);
      identity.set('appearance', defaults);
      ydoc.clientID = LOWEST_DEVICE;
      return identity;
    };

    /** The id of the group under `key`, then those of its fields. */
    const idsOf = (map: Y.Map<unknown>, key: string) => {
      const group = openGroup(map, key);
      const fields = [...group._map].map(([name, { id }]) => [
        name,
        id.client,
        id.clock,
      ]);
      return [group._item!.id.client, ...fields];
    };

    it('stay the same in every version', () => {
      const restored = valuesOf(device());
      restored.set('appearance', DEFAULTS);
      const outer = openGroup(valuesOf(device()), 'appearance');

      expect({
        empty: idsOf(identityOf(device()), 'appearance'),
        withDefaults: idsOf(prepared(DEFAULTS), 'appearance'),
        restored: idsOf(restored, 'appearance'),
        nested: idsOf(outer, 'menu'),
      }).toEqual({
        empty: [2667889861],
        withDefaults: [2667889861, ['content', 6881, 0], ['menu', 6881, 1]],
        restored: [
          2174804054,
          ['content', 2174804054, 1],
          ['menu', 2174804054, 2],
        ],
        nested: [2615916787],
      });
    });

    it('differ for the copies of different defaults, not for the group', () => {
      const [group, field] = idsOf(prepared({ menu: 'red' }), 'appearance');
      const [same, other] = idsOf(prepared({ menu: 'blue' }), 'appearance');
      expect(same).toBe(group);
      expect(other).not.toEqual(field);
    });
  });

  it('restores a snapshot: a field that it lacks was empty', () => {
    const ydoc = device({
      schemaId: 'character-v1',
      age: '42',
      tags: ['pilot'],
      isAlive: true,
      looks: { hair: 'red', marks: ['scar'] },
      past: { home: 'Mars' },
    });

    restoreValues(valuesOf(ydoc), { age: '41', looks: { hair: 'brown' } });

    expect(valuesOf(ydoc).toJSON()).toEqual({
      schemaId: 'character-v1',
      age: '41',
      tags: [],
      isAlive: false,
      looks: { hair: 'brown', marks: [] },
      past: { home: '' },
    });
  });

  describe('restoring picture, description and colours', () => {
    const menu = { type: 'color', value: '#111111' };
    const snapshot = {
      image: 'media://default.png',
      description: 'Grey',
      appearance: { menu },
    };

    it('brings back what differs, in a group too, and removes the rest', () => {
      const ydoc = device();
      setAll(identityOf(ydoc), {
        description: 'White',
        appearance: { menu: { type: 'image', intensity: 9 }, content: menu },
      });

      replaceValues(identityOf(ydoc), snapshot);

      expect(identityOf(ydoc).toJSON()).toEqual(snapshot);
    });

    it('lets a default that was there go on giving way', () => {
      const ann = device({}, HIGHEST_DEVICE);
      const identity = identityOf(ann);
      writePrepared(ann, () => identity.set('image', 'media://default.png'));
      identity.set('description', 'White');
      const bob = device({}, LOWEST_DEVICE);
      connect(ann, bob);

      replaceValues(identity, snapshot);
      enterValue(identityOf(bob), 'image', 'media://own.png');
      connect(ann, bob);

      const restored = { ...snapshot, image: 'media://own.png' };
      expect(identity.toJSON()).toEqual(restored);
      expect(identityOf(bob).toJSON()).toEqual(restored);
    });
  });

  it('notes in the local database that the server has no content', async () => {
    const database = new IndexeddbPersistence('entry', new Y.Doc());

    expect(await isKnownEmpty(database)).toBe(false);
    await noteKnownEmpty(database);
    expect(await isKnownEmpty(database)).toBe(true);
  });

  it('knows when y-indexeddb has read a database', async () => {
    const library =
      await vi.importActual<typeof import('y-indexeddb')>('y-indexeddb');
    const ydoc = device({ age: '42' });
    const database = new library.IndexeddbPersistence('stored', ydoc);
    await database.whenSynced;
    await database.destroy();

    const later = new library.IndexeddbPersistence('stored', new Y.Doc());
    expect(await isKnownEmpty(later)).toBe(false);
    await readingIsOver(later);

    expect(later.synced).toBe(true);
    expect(valuesOf(later.doc).toJSON()).toEqual({ age: '42' });
    await later.destroy();
  });
});
