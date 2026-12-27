import type { ElementTypeSchema } from '@models/schema-types';
import { schemaContentHash } from '@utils/schema-hash';
import { describe, expect, it, vi } from 'vitest';
import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';

import {
  createEntryDoc,
  enterValue,
  hasContent,
  isKnownEmpty,
  noteKnownEmpty,
  noteReplaced,
  openGroup,
  PREPARED_ORIGIN,
  readingIsOver,
  replaceValues,
  restoreValues,
  SCHEMA_BASE_HASH_KEY,
  SCHEMA_SNAPSHOT_KEY,
  storeValue,
  writePrepared,
} from './entry-values';

/** Of two values under one key Yjs keeps that of the higher client id. */
const LOWEST_DEVICE = 2 ** 24;
const HIGHEST_DEVICE = 2 ** 32 - 1;

const TEMPLATE = {
  id: 'character-v1',
  name: 'Character',
  icon: 'person',
  description: '',
  version: 1,
  tabs: [],
  defaultValues: { status: 'alive' },
  defaultImage: 'media://default.png',
} as ElementTypeSchema;

const valuesOf = (ydoc: Y.Doc) => ydoc.getMap('worldbuilding');
const identityOf = (ydoc: Y.Doc) => ydoc.getMap('identity');

/** An entry on a device with this version of the app. */
function device(
  values: Record<string, unknown> = {},
  clientID = LOWEST_DEVICE
): Y.Doc {
  const ydoc = createEntryDoc(() => 'Mira');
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

  describe('a sheet that an older version stored blank', () => {
    const FILLED_IN = {
      age: '42',
      tags: ['pilot', 'smuggler'],
      isAlive: true,
      looks: { hair: 'red', marks: ['scar'] },
    };
    const BLANK = {
      age: '',
      tags: [],
      isAlive: '',
      looks: { hair: '', marks: [], eyes: '' },
      job: '',
    };

    it.each([
      ['the older version', olderDevice],
      ['this version', device],
    ])('does not erase what was filled in with %s', (_name, make) => {
      const filledIn = device();
      send(make(FILLED_IN, LOWEST_DEVICE), filledIn);
      const blank = olderDevice(BLANK);

      connect(filledIn, blank);

      expect(sharedValues(filledIn, blank)).toMatchObject(FILLED_IN);
    });

    it('is not joined by a second copy when two devices put a text back', () => {
      const here = device({ age: '42' });
      const there = device({}, LOWEST_DEVICE + 1);
      send(here, there);
      const blank = olderDevice(BLANK);

      send(blank, here);
      send(blank, there);

      expect(Y.encodeStateVector(here)).toEqual(Y.encodeStateVector(there));
      expect(sharedValues(here, there)).toMatchObject({ age: '42' });
    });

    it('joins what two devices put back into a group', () => {
      // The template had a text field under the key of today's group.
      const blank = olderDevice({ looks: '' });
      const a = device({ looks: { hair: 'red' } });
      const b = device({ looks: { eyes: 'green' } }, LOWEST_DEVICE + 1);

      send(blank, a);
      send(blank, b);
      connect(a, b);

      expect(sharedValues(a, b)).toEqual({
        looks: { hair: 'red', eyes: 'green' },
      });
    });

    it('does not erase a text while its own message is still on the way', () => {
      const here = device({ looks: { hair: 'brown' } });
      storeValue(valuesOf(here), 'looks', { hair: 'red' });
      const there = device({ looks: { eyes: 'green' } }, LOWEST_DEVICE + 1);
      const server = olderDevice(BLANK);
      // Both devices made the same group, which has lost on the server. That
      // it did reaches this device first, what it lost to only afterwards.
      server.on('update', (update: Uint8Array) =>
        Y.applyUpdate(here, update, 'socket')
      );
      send(there, server);
      expect(valuesOf(here).has('looks')).toBe(false);

      connect(server, here, there);

      expect(sharedValues(here, there, server)).toMatchObject({
        looks: { hair: 'red', eyes: 'green' },
      });
    });

    it('gives a text back that was typed in two goes before it lost', () => {
      const here = device({ age: '41' });
      storeValue(valuesOf(here), 'age', '42');
      const server = olderDevice(BLANK);
      send(here, server);

      // That the text lost arrives alone, what it lost to only afterwards.
      const loss = Y.encodeStateAsUpdate(server, Y.encodeStateVector(server));
      Y.applyUpdate(here, loss, 'socket');
      expect(valuesOf(here).has('age')).toBe(false);
      send(server, here);

      expect(valuesOf(here).get('age')).toBe('42');
    });

    it('gives a text back once, not after it was changed or emptied', () => {
      const filledIn = device({ age: '42', job: 'pilot' });
      const late = device({}, LOWEST_DEVICE + 1);
      send(filledIn, late);
      const blank = olderDevice(BLANK);
      connect(filledIn, blank);
      storeValue(valuesOf(filledIn), 'age', '43');
      storeValue(valuesOf(filledIn), 'job', '');

      connect(filledIn, blank, late);

      expect(sharedValues(filledIn, blank, late)).toMatchObject({
        age: '43',
        job: '',
      });
    });

    it('does not bring an older text back in place of a newer one', () => {
      const typing = device({ age: '42' });
      const other = device({}, HIGHEST_DEVICE - 1);
      send(typing, other);
      storeValue(valuesOf(typing), 'age', '43');
      send(olderDevice(BLANK), other);
      expect(valuesOf(other).get('age')).toBe('42');

      connect(typing, other);

      expect(sharedValues(typing, other)).toMatchObject({ age: '43' });
    });

    it('does not bring back what was emptied or removed on purpose', () => {
      const here = device({ age: '42', looks: { hair: 'red' } });
      const there = device({}, HIGHEST_DEVICE);
      identityOf(here).set(
        'appearance',
        new Y.Map([
          ['menu', 'blue'],
          ['content', 'green'],
        ])
      );
      connect(here, there);

      storeValue(valuesOf(here), 'age', '');
      valuesOf(here).delete('looks');
      (identityOf(here).get('appearance') as Y.Map<unknown>).delete('menu');
      connect(here, there);

      expect(sharedValues(here, there)).toEqual({ age: '' });
      expect(identityOf(there).toJSON()).toEqual({
        appearance: { content: 'green' },
      });
    });

    it('keeps a newer text in the place of a copy of the older one', () => {
      const older = olderDevice({ looks: { hair: 'red' } }, 2 ** 30);
      const here = device();
      const there = device({}, HIGHEST_DEVICE - 1);
      send(older, here);
      send(older, there);
      // The group of another device wins, so both put a copy into it.
      const blank = olderDevice({ looks: { eyes: '' } });
      send(blank, here);
      send(blank, there);
      storeValue(valuesOf(here), 'looks', { hair: 'grey' });
      // The same again, before the newer text has got around.
      setAll(valuesOf(blank).get('looks') as Y.Map<unknown>, { hair: '' });
      send(blank, there);

      connect(here, there);

      expect(sharedValues(here, there)).toMatchObject({
        looks: { hair: 'grey' },
      });
    });

    it('does not displace a value with the name or a default it brought', () => {
      const filledIn = device({ status: 'missing', name: 'Mira Voss' });
      enterValue(identityOf(filledIn), 'image', 'media://portrait.png');
      const blank = olderDevice({ status: 'alive', name: 'Mira' });
      blank.getMap('identity').set('image', TEMPLATE.defaultImage);
      blank.getMap('schema').set(SCHEMA_SNAPSHOT_KEY, TEMPLATE);

      connect(filledIn, blank);

      expect(sharedValues(filledIn, blank)).toEqual({
        status: 'missing',
        name: 'Mira Voss',
      });
      expect(identityOf(blank).get('image')).toBe('media://portrait.png');
    });

    it('knows the name and the defaults that a sheet was made with', () => {
      // The element was renamed since, and its template has another default.
      const blank = device();
      const sheet = { status: 'alive', name: 'Mira', fullName: 'Mira' };
      const older = olderDevice(sheet, HIGHEST_DEVICE - 1);
      older.getMap('schema').set(SCHEMA_SNAPSHOT_KEY, TEMPLATE);
      send(older, blank);
      const filledIn = device({ name: 'Mira Voss' }, HIGHEST_DEVICE);
      const template = { ...TEMPLATE, defaultValues: { status: 'unknown' } };
      filledIn.getMap('schema').set(SCHEMA_SNAPSHOT_KEY, template);
      filledIn.clientID = LOWEST_DEVICE;
      const entered = { status: 'missing', fullName: 'Mira Elena Voss' };
      setAll(valuesOf(filledIn), entered);

      send(filledIn, blank);

      expect(valuesOf(blank).toJSON()).toMatchObject(entered);
    });

    it('does not bring back a default that a person emptied', () => {
      const emptied = device({}, HIGHEST_DEVICE);
      emptied.getMap('schema').set(SCHEMA_SNAPSHOT_KEY, TEMPLATE);
      writePrepared(emptied, () => valuesOf(emptied).set('status', 'alive'));
      storeValue(valuesOf(emptied), 'status', '');

      send(olderDevice({ status: 'alive' }, LOWEST_DEVICE), emptied);

      expect(valuesOf(emptied).toJSON()).toEqual({ status: '' });
    });

    it.each([
      ['ranks lower', LOWEST_DEVICE],
      ['ranks higher', HIGHEST_DEVICE],
    ])('joins the fields of a restored plain group that %s', (_name, id) => {
      const restored = olderDevice({}, id);
      valuesOf(restored).set('looks', { hair: 'red', eyes: '' });
      const filledIn = device();
      const older = olderDevice(
        { looks: { hair: '', eyes: 'green' } },
        2 ** 30
      );
      send(older, filledIn);

      send(restored, filledIn);

      expect(valuesOf(filledIn).toJSON()).toEqual({
        looks: { hair: 'red', eyes: 'green' },
      });
    });

    it('gives a text back that was set on top of a prepared value', () => {
      const prepared = olderDevice({ status: 'alive' }, 1);
      const typed = new Y.Doc();
      send(prepared, typed);
      valuesOf(typed).set('status', 'missing');
      const filledIn = device();
      send(typed, filledIn);

      // Prepared on another device, from a template with another default.
      send(olderDevice({ status: 'unknown' }, 2), filledIn);

      expect(valuesOf(filledIn).get('status')).toBe('missing');
    });

    it('does not lower the rank of what a person enters in place of a copy', () => {
      const here = device({ looks: { hair: 'red' } });
      const older = olderDevice({ looks: { eyes: '' } });
      send(older, here);
      storeValue(valuesOf(here), 'looks', { hair: 'grey' });
      // In the same group, by a device that has seen neither of the two.
      older.clientID = LOWEST_DEVICE - 1;
      (valuesOf(older).get('looks') as Y.Map<unknown>).set('hair', '');

      send(here, older);

      expect(valuesOf(older).toJSON()).toEqual({
        looks: { eyes: '', hair: 'grey' },
      });
    });

    it('notes in short what a text had replaced', () => {
      const filledIn = device();
      for (let age = 0; age < 50; age++) {
        storeValue(valuesOf(filledIn), 'age', `${age}`);
        storeValue(valuesOf(filledIn), 'job', `pilot for ${age} years`);
      }

      send(olderDevice(BLANK), filledIn);

      const notes = Object.values(filledIn.getMap('seen').toJSON());
      expect(notes).toEqual([
        [[LOWEST_DEVICE, 0, 98]],
        [[LOWEST_DEVICE, 1, 99]],
      ]);
    });

    // Like those of a group: if these change, versions stop being compatible.
    it('puts values back under ids that stay the same in every version', () => {
      const here = device({ age: '42', lastModified: '1' });
      send(olderDevice({ age: '', lastModified: '2' }), here);

      const idOf = (key: string) => valuesOf(here)._map.get(key)!.id;
      expect(valuesOf(here).toJSON()).toEqual({ age: '42', lastModified: '2' });
      expect([idOf('age'), idOf('lastModified')]).toEqual([
        Y.createID(7621737, 0),
        Y.createID(4269261, 0),
      ]);
    });

    it('notes no more each time a box is ticked and unticked', () => {
      const here = device({ isAlive: true });
      const there = device({}, LOWEST_DEVICE + 1);
      for (let round = 0; round < 10; round++) {
        storeValue(valuesOf(here), 'isAlive', false);
        send(here, there);
        storeValue(valuesOf(there), 'isAlive', true);
        send(there, here);
      }

      const notes = Object.values(here.getMap<unknown[]>('seen').toJSON());
      expect(notes).toHaveLength(10);
      for (const note of notes) expect(note.length).toBeLessThanOrEqual(2);
    });

    it.each([
      ['an emptied text', 'job', 'pilot', ''],
      ['an emptied list', 'tags', ['pilot'], []],
      ['an unticked box', 'isAlive', true, false],
      ['an emptied field of a group', 'looks', { hair: 'red' }, { hair: '' }],
      ['a value set back to the default', 'status', 'missing', 'alive'],
      ['a full name set back to the name', 'fullName', 'Mira Voss', 'Mira'],
    ])(
      'does not bring back what %s had replaced',
      (_name, key, former, now) => {
        const here = device({ name: 'Mira', [key]: former });
        here.getMap('schema').set(SCHEMA_SNAPSHOT_KEY, TEMPLATE);
        const away = device({}, LOWEST_DEVICE + 1);
        send(here, away);
        storeValue(valuesOf(here), key, now);
        const server = new Y.Doc();
        send(here, server);

        const sheet = { status: 'alive', name: 'Mira', fullName: 'Mira' };
        const blank = olderDevice({ ...BLANK, ...sheet });
        blank.getMap('schema').set(SCHEMA_SNAPSHOT_KEY, TEMPLATE);
        send(blank, server);
        connect(here, server);
        connect(away, server);

        expect(sharedValues(here, away, server)).toMatchObject({ [key]: now });
      }
    );

    it('lets the open form of an older version see a text put back', () => {
      const filledIn = device({ looks: { hair: 'red' }, lastModified: '1' });
      const older = olderDevice({ looks: { hair: '' }, lastModified: '2' });
      // It listens to the outer keys only.
      let form: unknown;
      valuesOf(older).observe(() => (form = valuesOf(older).toJSON()));

      connect(filledIn, older);

      expect(form).toEqual({ looks: { hair: 'red' }, lastModified: '2' });
    });

    it('tells the name of a renamed element from a full name', () => {
      const first = { name: 'Anna', fullName: 'Anna' };
      const typing = device();
      const other = device({}, LOWEST_DEVICE + 1);
      const older = olderDevice(first, LOWEST_DEVICE + 2);
      send(older, typing);
      send(older, other);
      // Made after the element was renamed. What it brought as the name has
      // given way to the former one before the typed full name arrives.
      send(olderDevice({ name: 'Mira', fullName: 'Mira' }), other);
      expect(valuesOf(other).get('name')).toBe('Anna');
      storeValue(valuesOf(typing), 'fullName', 'Mira Voss');

      connect(typing, other);

      expect(sharedValues(typing, other)).toMatchObject({
        fullName: 'Mira Voss',
      });
    });

    it('notes the same on a device that a replaced text has not reached', () => {
      const writer = device({ age: '41' });
      const corrected = device({}, HIGHEST_DEVICE - 1);
      const behind = device({}, LOWEST_DEVICE + 1);
      const upToDate = device({}, LOWEST_DEVICE + 2);
      send(writer, corrected);
      send(writer, behind);
      // Typed right after the first one, and unknown to the one who corrects.
      storeValue(valuesOf(writer), 'age', '42');
      storeValue(valuesOf(corrected), 'age', '43');
      send(writer, upToDate);

      const blank = olderDevice({ age: '' });
      for (const reader of [behind, upToDate]) {
        send(corrected, reader);
        send(blank, reader);
      }

      expect(valuesOf(upToDate).get('age')).toBe('43');
      expect(upToDate.getMap('seen').toJSON()).toEqual(
        behind.getMap('seen').toJSON()
      );
    });
  });

  it("keeps an entry's changed template when an unchanged copy arrives", () => {
    const baseHash = schemaContentHash(TEMPLATE);
    const changed = { ...TEMPLATE, name: 'Pilot' };
    const here = device();
    here.getMap('schema').set(SCHEMA_SNAPSHOT_KEY, changed);
    here.getMap('schema').set(SCHEMA_BASE_HASH_KEY, baseHash);
    const blank = olderDevice({});
    blank.getMap('schema').set(SCHEMA_SNAPSHOT_KEY, TEMPLATE);
    blank.getMap('schema').set(SCHEMA_BASE_HASH_KEY, baseHash);

    connect(here, blank);

    for (const ydoc of [here, blank]) {
      expect(ydoc.getMap('schema').toJSON()).toEqual({
        [SCHEMA_SNAPSHOT_KEY]: changed,
        [SCHEMA_BASE_HASH_KEY]: baseHash,
      });
    }
  });

  it('keeps the newer template when a copy of the older one arrives', () => {
    const copyOf = (template: ElementTypeSchema) => ({
      [SCHEMA_SNAPSHOT_KEY]: template,
      [SCHEMA_BASE_HASH_KEY]: schemaContentHash(template),
    });
    const newer = {
      ...TEMPLATE,
      version: 2,
      tabs: [{ key: 'story', label: 'Story', type: 'prose' }],
    } as ElementTypeSchema;
    const here = device();
    for (const template of [TEMPLATE, newer]) {
      for (const [key, value] of Object.entries(copyOf(template))) {
        here.getMap('schema').set(key, value);
      }
    }
    const blank = olderDevice({});
    for (const [key, value] of Object.entries(copyOf(TEMPLATE))) {
      blank.getMap('schema').set(key, value);
    }

    connect(here, blank);

    for (const ydoc of [here, blank]) {
      expect(ydoc.getMap('schema').toJSON()).toEqual(copyOf(newer));
    }
  });

  it('does not bring back a changed template that was given up', () => {
    const baseHash = schemaContentHash(TEMPLATE);
    const schemaOf = (ydoc: Y.Doc) => ydoc.getMap('schema');
    const here = device();
    const changed = { ...TEMPLATE, name: 'Pilot' };
    schemaOf(here).set(SCHEMA_SNAPSHOT_KEY, changed);
    schemaOf(here).set(SCHEMA_BASE_HASH_KEY, baseHash);
    const away = device({}, LOWEST_DEVICE + 1);
    send(here, away);
    schemaOf(here).delete(SCHEMA_SNAPSHOT_KEY);
    const origins: unknown[] = [];
    here.on('update', (_update, origin) => origins.push(origin));
    writePrepared(here, () =>
      schemaOf(here).set(SCHEMA_SNAPSHOT_KEY, TEMPLATE)
    );
    noteReplaced(schemaOf(here), SCHEMA_SNAPSHOT_KEY);
    // Neither of the two counts as an edit.
    expect(origins).toEqual([PREPARED_ORIGIN, PREPARED_ORIGIN]);

    const server = new Y.Doc();
    send(here, server);
    const blank = olderDevice({});
    schemaOf(blank).set(SCHEMA_SNAPSHOT_KEY, TEMPLATE);
    schemaOf(blank).set(SCHEMA_BASE_HASH_KEY, baseHash);
    send(blank, server);
    connect(here, server);
    connect(away, server);

    for (const ydoc of [here, away, server]) {
      expect(schemaOf(ydoc).get(SCHEMA_SNAPSHOT_KEY)).toEqual(TEMPLATE);
    }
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
