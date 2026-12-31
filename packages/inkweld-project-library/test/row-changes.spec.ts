import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { changesOnTop, joinCopies, withChanges } from '../src/row-changes';
import {
  readElementRows,
  readRows,
  type RowKey,
  writeElementRows,
  writeRow,
  writeRows,
} from '../src/rows';

interface Row {
  id: string;
  [field: string]: unknown;
}

const START = Date.UTC(2026, 11, 31);
let clock = START;

/** Seconds later on every device. */
const wait = (seconds: number): void => {
  clock += seconds * 1000;
};

beforeEach(() => {
  clock = START;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
});
afterEach(() => vi.restoreAllMocks());

const rowsOf = (doc: Y.Doc) => doc.getArray<Row>('rows');
const read = (doc: Y.Doc): Row[] => readRows(rowsOf(doc));
const stored = (doc: Y.Doc): Row[] => rowsOf(doc).toArray();
const write = (doc: Y.Doc, ...rows: Row[]): void =>
  doc.transact(() => writeRows(rowsOf(doc), rows));

/** Change the only row as the app does: read it, and hand all of it back. */
const change = (doc: Y.Doc, edit: (row: Row) => Row): void =>
  write(doc, ...read(doc).map(edit));

function sync(...docs: Y.Doc[]): void {
  for (const from of docs) {
    for (const to of docs) {
      if (from !== to) Y.applyUpdate(to, Y.encodeStateAsUpdate(from));
    }
  }
}

function devices(clients: readonly number[], ...rows: Row[]): Y.Doc[] {
  const docs = clients.map((clientID) => {
    const doc = new Y.Doc();
    doc.clientID = clientID;
    return doc;
  });
  write(docs[0], ...rows);
  sync(...docs);
  return docs;
}

/** What two devices have after each has changed `row` without the other. */
function apart(
  clients: readonly number[],
  row: Row,
  first: (row: Row) => Row,
  second: (row: Row) => Row,
): Row {
  const [a, b] = devices(clients, row);
  wait(60);
  change(a, first);
  wait(60);
  change(b, second);
  sync(a, b);
  expect(stored(a)).toHaveLength(2);
  expect(read(b)).toEqual(read(a));
  expect(read(a)).toHaveLength(1);
  return read(a)[0];
}

const event = (id: string, day = '1', more: object = {}) => ({
  id,
  trackId: 'main',
  title: id,
  start: { systemId: 'gregorian', units: ['2026', '5', day] },
  ...more,
});

type Config = Record<string, unknown>;

/** An element with a timeline (a chart, a canvas), as the app stores it. */
const withConfig = (config: Config): Row => ({
  id: 'timeline',
  name: 'War',
  metadata: { config: JSON.stringify(config) },
});
const configOf = (row: Row): Config =>
  JSON.parse((row['metadata'] as { config: string }).config) as Config;
const editConfig =
  (edit: (config: Config) => Config) =>
  (row: Row): Row => ({
    ...row,
    metadata: { config: JSON.stringify(edit(configOf(row))) },
  });
const list = (config: Config, name: string) => config[name] as { id: string }[];
const ids = (things: readonly { id: string }[]) => things.map(({ id }) => id);
/** In one order for all: whose things come first says nothing here. */
const sorted = (names: string[]): string[] => {
  const copy = [...names];
  copy.sort((a, b) => a.localeCompare(b));
  return copy;
};

const set =
  (fields: object) =>
  (row: Row): Row => ({ ...row, ...fields });
const setMeta =
  (fields: object) =>
  (row: Row): Row => ({
    ...row,
    metadata: { ...(row['metadata'] as object), ...fields },
  });

describe.each([[[1, 2]], [[2, 1]]])(
  'a row that two devices changed apart, with client ids %j',
  (clients) => {
    it('has the name from one and the synopsis from the other', () => {
      const row = { id: 'a', name: 'Chapter 1', metadata: { status: 'draft' } };
      expect(
        apart(
          clients,
          row,
          set({ name: 'The storm' }),
          setMeta({ synopsis: 'They meet.' }),
        ),
      ).toEqual({
        id: 'a',
        name: 'The storm',
        metadata: { status: 'draft', synopsis: 'They meet.' },
      });
    });

    it('has the later of two changes to one part', () => {
      const row = { id: 'a', name: 'Chapter 1' };
      expect(
        apart(clients, row, set({ name: 'Storm' }), set({ name: 'Rain' })),
      ).toEqual({ id: 'a', name: 'Rain' });
    });

    it('goes without what one device removed', () => {
      const row = { id: 'a', name: 'A', note: 'x', metadata: { icon: 'y' } };
      const joined = apart(
        clients,
        row,
        ({ note: _, ...rest }) => ({ ...rest, metadata: {} }),
        set({ name: 'B' }),
      );
      expect(joined).toEqual({ id: 'a', name: 'B', metadata: {} });
    });

    it.each([
      ['before', undefined],
      ['after', 'They meet.'],
    ])('knows what was written %s all of it was removed', (when, synopsis) => {
      const write = setMeta({ synopsis: 'They meet.' });
      const removeAll = ({ metadata: _, ...rest }: Row): Row => rest;
      const [a, b] = devices(clients, { id: 'a', metadata: { icon: 'x' } });
      if (when === 'before') change(b, write);
      wait(1);
      change(a, removeAll);
      wait(1);
      if (when === 'after') change(b, write);
      change(a, set({ metadata: { icon: 'y' } }));
      sync(a, b);
      expect(read(a)).toEqual([{ id: 'a', metadata: { icon: 'y', synopsis } }]);
      expect(read(b)).toEqual(read(a));
    });

    it('keeps something that was changed after another device removed it', () => {
      const row = { id: 'a', metadata: { icon: 'x', status: 'draft' } };
      const joined = apart(
        clients,
        row,
        () => ({ id: 'a' }),
        setMeta({ icon: 'y' }),
      );
      expect(joined).toEqual({
        id: 'a',
        metadata: { icon: 'y', status: 'draft' },
      });
    });

    it('has the events that each device added to a timeline', () => {
      const base = {
        version: 1,
        tracks: [{ id: 'main' }],
        events: [event('old')],
      };
      const add = (...names: string[]) =>
        editConfig((config) => ({
          ...config,
          events: [...list(config, 'events'), ...names.map((n) => event(n))],
        }));
      const joined = apart(
        clients,
        withConfig(base),
        add('a1', 'a2'),
        add('b1', 'b2'),
      );
      const { events, ...rest } = configOf(joined);
      expect(sorted(ids(events as { id: string }[]))).toEqual([
        'a1',
        'a2',
        'b1',
        'b2',
        'old',
      ]);
      expect((events as { id: string }[])[0].id).toBe('old');
      expect(rest).toEqual({ version: 1, tracks: [{ id: 'main' }] });
    });

    it('goes without an event that one device deleted', () => {
      const joined = apart(
        clients,
        withConfig({ events: [event('a'), event('b'), event('c')] }),
        editConfig(() => ({ events: [event('a'), event('c')] })),
        editConfig(() => ({
          events: [event('a'), event('b'), event('c', '9'), event('d')],
        })),
      );
      expect(configOf(joined)).toEqual({
        events: [event('a'), event('c', '9'), event('d')],
      });
    });

    it.each([
      ['changed after it was deleted', true],
      ['deleted after it was changed', false],
    ])('decides by the later change about an event that was %s', (_, stays) => {
      const drop = editConfig(() => ({ events: [event('a')] }));
      const edit = editConfig(() => ({
        events: [event('a'), event('b', '7')],
      }));
      const joined = apart(
        clients,
        withConfig({ events: [event('a'), event('b')] }),
        stays ? drop : edit,
        stays ? edit : drop,
      );
      expect(configOf(joined)).toEqual({
        events: stays ? [event('a'), event('b', '7')] : [event('a')],
      });
    });

    it('takes an event whole, so that it never ends before it starts', () => {
      const day = (units: string) => ({ systemId: 'g', units: [units] });
      const from = { id: 'a', start: day('5'), end: day('6'), title: 'x' };
      const joined = apart(
        clients,
        withConfig({ events: [from] }),
        editConfig(() => ({ events: [{ ...from, end: day('8') }] })),
        editConfig(() => ({ events: [{ ...from, start: day('2') }] })),
      );
      expect(configOf(joined)).toEqual({
        events: [{ ...from, start: day('2') }],
      });
    });

    it('looks only into the lists of an event or a stroke that name things', () => {
      const from = { id: 'a', start: 1, end: 2, points: [1, 2], colour: 'red' };
      const joined = apart(
        clients,
        withConfig({ events: [from] }),
        editConfig(() => ({
          events: [{ ...from, end: 8, points: [1, 9], tagIds: ['x', 'first'] }],
        })),
        editConfig(() => ({
          events: [
            { ...from, start: 0, colour: 'blue', tagIds: ['x', 'second'] },
          ],
        })),
      );
      const [{ tagIds, ...rest }] = configOf(joined)['events'] as {
        tagIds: string[];
      }[];
      expect(rest).toEqual({ ...from, start: 0, colour: 'blue' });
      expect(sorted(tagIds)).toEqual(['first', 'second', 'x']);
    });

    it('goes without a tag that was the last one of an event', () => {
      const tagged = (...tagIds: string[]) => ({
        events: [{ id: 'a', tagIds }],
      });
      const joined = apart(
        clients,
        withConfig(tagged('x')),
        editConfig(() => ({ events: [{ id: 'a' }] })),
        editConfig(() => tagged('x', 'y')),
      );
      expect(configOf(joined)).toEqual(tagged('y'));
    });

    it.each([
      ['an empty text', ['', 'a']],
      ['a line break', ['\n', 'a']],
      ['the same text twice', ['a', 'a']],
      ['numbers', [1, 2]],
    ])('takes a list with %s as one value', (_, texts) => {
      const joined = apart(
        clients,
        { id: 'a', list: texts },
        set({ list: [...texts, 'x'] }),
        set({ list: [...texts, 'y'] }),
      );
      expect(joined).toEqual({ id: 'a', list: [...texts, 'y'] });
    });

    it('keeps both timelines when each device made the first one', () => {
      const first = (track: string) =>
        setMeta({
          config: JSON.stringify({
            version: 1,
            tracks: [{ id: track }],
            events: [event(`on ${track}`)],
          }),
        });
      const joined = apart(
        clients,
        { id: 'timeline', name: 'War', metadata: {} },
        first('a'),
        first('b'),
      );
      const config = configOf(joined);
      expect(sorted(ids(list(config, 'tracks')))).toEqual(['a', 'b']);
      expect(sorted(ids(list(config, 'events')))).toEqual(['on a', 'on b']);
    });

    it('keeps the sequence that one device gave to a list', () => {
      const plan = (names: string, title = 'T'): Row => ({
        id: 'plan',
        metadata: { title, author: 'Ann' },
        items: [...names].map((id) => ({ id, type: 'element' })),
      });
      const joined = apart(
        clients,
        plan('abcd'),
        () => plan('dbac'),
        () => plan('axbcdy', 'New'),
      );
      // x stood before b, and y at the end.
      expect(joined).toEqual(plan('dxbacy', 'New'));
      expect(
        apart(
          clients,
          plan('abcd'),
          () => plan('abcdx'),
          () => plan('dcab'),
        ),
      ).toEqual(plan('dcabx'));
    });

    it('has what each device did to the fields of a template', () => {
      const field = (key: string, label = key, more: object = {}) => ({
        key,
        label,
        type: 'text',
        ...more,
      });
      const tab = (label: string, ...fields: object[]): Row => ({
        id: 'character',
        name: 'Character',
        version: 1,
        tabs: [{ key: 'basics', label, order: 0, fields }],
      });
      const joined = apart(
        clients,
        tab('Basics', field('age'), field('job')),
        // Opening the editor gives every field an id.
        () =>
          tab(
            'About',
            field('age', 'age', { id: '1' }),
            field('job', 'Work', { id: '2' }),
            field('eyes', 'Eyes', { id: '3' }),
          ),
        () =>
          tab(
            'Basics',
            field('age', 'How old', { id: '4' }),
            field('job', 'job', { id: '5' }),
            field('hair', 'Hair', { id: '6' }),
          ),
      );
      const [basics] = joined['tabs'] as { label: string; fields: Row[] }[];
      expect(basics.label).toBe('About');
      expect(
        Object.fromEntries(basics.fields.map((f) => [f['key'], f['label']])),
      ).toEqual({ age: 'How old', job: 'Work', eyes: 'Eyes', hair: 'Hair' });
    });

    it.each([
      ['removes', undefined],
      ['empties', []],
    ])('keeps a new label when the other also %s the choices', (_, options) => {
      const field = { key: 'mood', type: 'select', label: 'Mood' };
      const row = {
        id: 't',
        tabs: [{ key: 'main', fields: [{ ...field, options: ['glad'] }] }],
      };
      const withField = (next: object) => (old: Row) => ({
        ...old,
        tabs: [{ key: 'main', fields: [next] }],
      });
      const joined = apart(
        clients,
        row,
        withField({ ...field, label: 'Feeling' }),
        withField(options ? { ...field, options } : field),
      );
      const [tab] = joined['tabs'] as { fields: Row[] }[];
      expect(tab.fields).toHaveLength(1);
      expect(tab.fields[0]).toMatchObject({ label: 'Feeling' });
      expect(tab.fields[0]['options'] ?? []).toEqual([]);
    });

    it('has the choices that each device added to a field', () => {
      const offering = (...values: string[]): Row => ({
        id: 'character',
        tabs: [
          {
            key: 'basics',
            fields: [
              { key: 'mood', options: values.map((value) => ({ value })) },
            ],
          },
        ],
      });
      const joined = apart(
        clients,
        offering('glad'),
        () => offering('glad', 'sad'),
        () => offering('calm', 'glad'),
      );
      expect(joined).toEqual(offering('calm', 'glad', 'sad'));
    });

    it('has the lines that each device added to a generator', () => {
      const generator = (...names: string[]): Row => ({
        id: 'names',
        template: '#first#',
        rules: [{ key: 'first', entries: names.map((text) => ({ text })) }],
      });
      const joined = apart(
        clients,
        generator('Ada', 'Ben'),
        () => generator('Ada', 'Ben', 'Cleo'),
        () => generator('Ada', 'Dan'),
      );
      const [{ entries }] = joined['rules'] as {
        entries: { text: string }[];
      }[];
      expect(sorted(entries.map(({ text }) => text))).toEqual([
        'Ada',
        'Cleo',
        'Dan',
      ]);
    });

    it('never mixes the months of two calendars', () => {
      const calendar = (name: string, ...unitLabels: string[]): Row => ({
        id: 'elvish',
        name,
        unitLabels,
        format: unitLabels.map((_, n) => `{${n}}`).join('-'),
      });
      expect(
        apart(
          clients,
          calendar('Elvish', 'Year', 'Moon'),
          () => calendar('High Elvish', 'Year', 'Moon', 'Day'),
          () => calendar('Elvish', 'Age', 'Year', 'Moon', 'Day'),
        ),
      ).toEqual(calendar('High Elvish', 'Age', 'Year', 'Moon', 'Day'));

      // A format alone would name a month that isn't there.
      const { format: _, ...rest } = calendar('Elvish', 'Year', 'Moon');
      expect(
        apart(
          clients,
          calendar('Elvish', 'Year', 'Moon'),
          () => calendar('Elvish', 'Year', 'Moon', 'Day'),
          () => ({ ...rest, format: '{1} of {0}' }) as Row,
        ),
      ).toEqual({ ...rest, format: '{1} of {0}' });
    });

    it('takes a date, a place and a background as one value', () => {
      const row: Row = {
        id: 'a',
        born: { systemId: 'g', units: ['1', '2'], circa: true },
        place: { x: 1, y: 1 },
        look: { type: 'color', value: '#fff' },
        page: { size: 'a4', columns: 1 },
        odd: { '': 0, n: 0, m: 0 },
      };
      const joined = apart(
        clients,
        row,
        set({
          born: { systemId: 'h', units: ['7', '7'] },
          place: { x: 5, y: 1 },
          look: { type: 'image', value: 'media:1', mode: 'auto' },
          page: { size: 'a5', columns: 1 },
          odd: { '': 1, n: 1, m: 0 },
        }),
        set({
          born: { systemId: 'g', units: ['1', '3'], circa: true },
          place: { x: 1, y: 5 },
          look: { type: 'color', value: '#000' },
          page: { size: 'a4', columns: 2 },
          odd: { '': 0, n: 0, m: 1 },
        }),
      );
      expect(joined).toEqual({
        id: 'a',
        born: { systemId: 'g', units: ['1', '3'], circa: true },
        place: { x: 1, y: 5 },
        look: { type: 'color', value: '#000' },
        page: { size: 'a5', columns: 2 },
        odd: { '': 0, n: 0, m: 1 },
      });
    });

    it.each([
      [{ type: 'color', value: '#000' }, { mode: 'auto' }],
      [{ mode: 'auto' }, { type: 'color', value: '#000' }],
    ])('does not mix %j with %j', (one, other) => {
      const joined = apart(
        clients,
        { id: 'a', look: { mode: 'tile', value: 'media:1' } },
        set({ look: one }),
        set({ look: other }),
      );
      expect(joined).toEqual({ id: 'a', look: other });
    });

    it('has the filters and the places of a relationship chart', () => {
      const joined = apart(
        clients,
        withConfig({ filters: { ids: ['x'] }, places: { x: { x: 0, y: 0 } } }),
        editConfig(() => ({
          filters: { ids: ['x', 'a'], orphans: true },
          places: { x: { x: 9, y: 0 } },
        })),
        editConfig(() => ({
          filters: { ids: ['b'] },
          places: { x: { x: 0, y: 0 }, b: { x: 1, y: 1 } },
        })),
      );
      const { filters, places } = configOf(joined) as {
        filters: { ids: string[]; orphans: boolean };
        places: object;
      };
      expect(sorted(filters.ids)).toEqual(['a', 'b']);
      expect(filters.orphans).toBe(true);
      expect(places).toEqual({ x: { x: 9, y: 0 }, b: { x: 1, y: 1 } });
    });

    it('is stored as one row by the next change of any row', () => {
      const [a, b] = devices(clients, { id: 'a', n: 0 }, { id: 'b', n: 0 });
      wait(1);
      change(a, (row) => (row.id === 'a' ? { ...row, x: 1 } : row));
      wait(1);
      change(b, (row) => (row.id === 'a' ? { ...row, y: 1 } : row));
      sync(a, b);
      expect(stored(a)).toHaveLength(3);

      change(b, (row) => (row.id === 'b' ? { ...row, n: 1 } : row));
      expect(stored(b)).toHaveLength(2);
      sync(a, b);
      expect(read(a)).toEqual([
        { id: 'a', n: 0, x: 1, y: 1 },
        { id: 'b', n: 1 },
      ]);
    });

    it('counts a change by somebody who knew the other, whatever the clocks say', () => {
      const [a, b] = devices(clients, { id: 'a', name: 'x' });
      change(a, set({ name: 'from a' }));
      sync(a, b);
      wait(-3600);
      change(b, set({ name: 'from b' }));
      wait(1800);
      change(a, set({ note: 'n' }));
      sync(a, b);
      expect(read(a)).toEqual([{ id: 'a', name: 'from b', note: 'n' }]);
      expect(read(b)).toEqual(read(a));
    });

    it('counts a sequence that was given to a list the same way', () => {
      const [a, b] = devices(clients, { id: 'a', list: ['x', 'y', 'z'] });
      change(a, set({ list: ['y', 'x', 'z'] }));
      sync(a, b);
      wait(-3600);
      change(b, set({ list: ['z', 'y', 'x'] }));
      wait(1800);
      change(a, set({ note: 'n' }));
      sync(a, b);
      expect(read(a)).toEqual([{ id: 'a', list: ['z', 'y', 'x'], note: 'n' }]);
      expect(read(b)).toEqual(read(a));
    });

    it('keeps a change by an older build in another part', () => {
      const [a, b] = devices(clients, { id: 'a', name: 'x' });
      change(a, set({ name: 'new' }));
      const array = rowsOf(b);
      b.transact(() => {
        array.delete(0, 1);
        array.insert(0, [{ id: 'a', name: 'x', note: 'old build' }]);
      });
      sync(a, b);
      expect(read(a)).toEqual([{ id: 'a', name: 'new', note: 'old build' }]);
      expect(read(b)).toEqual(read(a));
    });
  },
);

describe('what a row says about its changes', () => {
  const changedIn = (doc: Y.Doc) => stored(doc)[0]['changed'];

  it('is only what was changed, and nobody gets to see it', () => {
    const [doc] = devices([1], { id: 'a', name: 'x', metadata: { icon: 'y' } });
    expect(stored(doc)[0]).toEqual({
      id: 'a',
      name: 'x',
      metadata: { icon: 'y' },
    });
    change(doc, setMeta({ synopsis: 's' }));
    expect(changedIn(doc)).toEqual({
      metadata: { synopsis: expect.any(Number) as number },
    });
    expect(read(doc)[0]).not.toHaveProperty('changed');
  });

  it('is a small number for many years to come', () => {
    clock = Date.UTC(2080, 0, 1);
    const [doc] = devices([1], { id: 'a', name: 'x' });
    change(doc, set({ name: 'y' }));
    const { name } = changedIn(doc) as { name: number };
    expect(name).toBeLessThan(2 ** 31);
  });

  it('comes from this module only', () => {
    const [doc] = devices([1], { id: 'a', name: 'x', changed: { name: 1 } });
    expect(stored(doc)).toEqual([{ id: 'a', name: 'x' }]);
    change(doc, set({ name: 'y', changed: { id: 9e9 } }));
    expect(changedIn(doc)).toEqual({ name: expect.any(Number) as number });
  });

  it('is written with the row, not without a change', () => {
    const [doc] = devices([1], { id: 'a', name: 'x' }, { id: 'b' });
    change(doc, (row) => (row.id === 'a' ? { ...row, name: 'y' } : row));
    let events = 0;
    rowsOf(doc).observe(() => events++);
    wait(100 * 24 * 3600);
    write(doc, ...read(doc));
    expect(events).toBe(0);
  });

  it('is kept for three months', () => {
    const [doc] = devices([1], withConfig({ events: [event('a')] }));
    const drop = (id: string) =>
      editConfig(({ events }) => ({
        events: (events as { id: string }[]).filter((e) => e.id !== id),
      }));
    change(
      doc,
      editConfig(() => ({ events: ['a', 'b', 'c'].map((id) => event(id)) })),
    );
    change(doc, drop('a'));
    wait(60 * 24 * 3600);
    change(doc, drop('b'));
    const noted = () =>
      (changedIn(doc) as { metadata: { config: { events: object } } }).metadata
        .config.events;
    expect(Object.keys(noted())).toEqual(['b', 'c', 'a']);
    wait(60 * 24 * 3600);
    change(doc, drop('c'));
    expect(Object.keys(noted())).toEqual(['b', 'c']);
  });

  it.each([
    [5],
    ['x'],
    [null],
    [{ name: 'x', metadata: null }],
    [{ name: { deep: [] }, metadata: { icon: Number.NaN } }],
  ])('can be anything without breaking the row: %j', (changed) => {
    const [a, b] = devices([1, 2], { id: 'a', name: 'x', metadata: {} });
    b.transact(() => {
      rowsOf(b).delete(0, 1);
      rowsOf(b).insert(0, [{ id: 'a', name: 'b', metadata: {}, changed }]);
    });
    change(a, set({ name: 'from a' }));
    sync(a, b);
    expect(read(a)).toEqual(read(b));
    expect(read(a)).toHaveLength(1);
    change(b, setMeta({ icon: 'y' }));
    expect(read(b)[0]['metadata']).toEqual({ icon: 'y' });
  });

  it('takes nothing away from fields with odd names', () => {
    const odd = { '': 'empty', '\n': 'n', '\t': 't', changed: 'c' };
    const joined = apart(
      [1, 2],
      { id: 'a', metadata: odd },
      set({ name: 'x' }),
      set({ note: 'y' }),
    );
    expect(joined['metadata']).toEqual(odd);
    expect(joined).toMatchObject({ name: 'x', note: 'y' });
  });
});

it('stores one row in the place of the one it replaces, or at the end', () => {
  const [doc] = devices([1], { id: 'a' }, { id: 'b' });
  writeRow(rowsOf(doc), { id: 'a', name: 'x' });
  writeRow(rowsOf(doc), { id: 'c' });
  expect(read(doc)).toEqual([{ id: 'a', name: 'x' }, { id: 'b' }, { id: 'c' }]);
  expect(stored(doc)[0]).toHaveProperty('changed.name');
});

it('stores one row of a list that has another key', () => {
  const doc = new Y.Doc();
  const byTag: RowKey<Row> = (row) => row['tag'] as string;
  write(doc);
  writeRow(rowsOf(doc), { id: '1', tag: 'x' }, byTag);
  writeRow(rowsOf(doc), { id: '1', tag: 'y' }, byTag);
  writeRow(rowsOf(doc), { id: '2', tag: 'x' }, byTag);
  expect(read(doc)).toEqual([
    { id: '2', tag: 'x' },
    { id: '1', tag: 'y' },
  ]);
});

describe('joinCopies', () => {
  it('takes the first of two copies by older builds as it is', () => {
    const [a, b] = [
      { id: 'a', name: 'x' },
      { id: 'a', name: 'y', note: 'n' },
    ];
    expect(joinCopies<Row>(a, b)).toBe(a);
    expect(joinCopies<Row>({ ...a, changed: 'odd' }, b)).toEqual({
      ...a,
      changed: 'odd',
    });
  });

  it('leaves the fields that are named to the first copy', () => {
    const base = { id: 'a', name: 'x', n: 1 };
    const [a, b] = [
      withChanges(base, { ...base, n: 2 }, 5, ['n']),
      withChanges(base, { ...base, name: 'y', n: 3 }, 6, ['n']),
    ];
    expect(a).toEqual({ id: 'a', name: 'x', n: 2 });
    expect(joinCopies(a, b, ['n'])).toMatchObject({ id: 'a', name: 'y', n: 2 });
    expect(joinCopies(b, a, ['n'])).toMatchObject({ id: 'a', name: 'y', n: 3 });
  });

  it('makes the same of several copies, whichever comes first', () => {
    const base: Row = {
      id: 'a',
      name: 'x',
      metadata: { icon: 'x', status: 'draft' },
      look: { colour: 'white' },
      list: ['x', 'y', 'z'],
    };
    const later = (row: Row, now: number, fields: object): Row =>
      withChanges(row, { ...row, ...fields }, now);
    const copies = [
      // Changed as in the third copy, but before the second one.
      later(base, 10, {
        name: 'same',
        metadata: { icon: 'x', status: 'final' },
        look: { colour: 'red' },
        list: ['x', 'z', 'y'],
      }),
      later(base, 20, {
        name: 'other',
        metadata: { icon: 'y', status: 'draft' },
        look: { colour: 'blue' },
        list: ['z', 'y', 'x'],
      }),
      // Without a status since all of its metadata was removed.
      later(later(base, 25, { name: 'same', metadata: undefined }), 30, {
        metadata: { icon: 'x' },
        look: { colour: 'red' },
        list: ['y', 'x', 'z'],
      }),
    ];
    const orders = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];
    for (const order of orders) {
      const [a, b, c] = order.map((n) => copies[n]);
      expect([order, joinCopies(joinCopies(a, b), c)]).toEqual([
        order,
        {
          id: 'a',
          name: 'same',
          metadata: { icon: 'x' },
          look: { colour: 'red' },
          list: ['y', 'x', 'z'],
          changed: expect.any(Object) as object,
        },
      ]);
    }
  });
});

describe('an object in a text', () => {
  const nested = (depth: number, end: string) =>
    `${'{"a":'.repeat(depth)}${end}${'}'.repeat(depth)}`;
  /** What two devices have whose texts differ at the very end. */
  const joined = (depth: number) => {
    const [first, second] = ['{"b":1}', '{"c":2}'].map((end) =>
      nested(depth - 1, end),
    );
    const row = apart(
      [1, 2],
      { id: 'x', text: nested(depth - 1, '{}') },
      (old) => ({ ...old, text: first }),
      (old) => ({ ...old, text: second }),
    );
    return { text: row['text'], second };
  };

  it('is taken apart as deep as anything goes that people make', () => {
    expect(joined(64).text).toBe(nested(63, '{"b":1,"c":2}'));
  });

  it('is one value if it goes deeper, and takes no time', () => {
    for (const depth of [65, 100_000]) {
      const { text, second } = joined(depth);
      expect(text).toBe(second);
    }
  });
});

describe('changesOnTop', () => {
  it('puts what was changed in an editor on top of what came in meanwhile', () => {
    const fields = (...keys: string[]) => keys.map((key) => ({ key }));
    const base = {
      id: 's',
      name: 'A',
      tabs: [{ key: 't', fields: fields('a', 'b', 'c') }],
    };
    const mine = {
      ...base,
      name: 'Mine',
      tabs: [{ key: 't', fields: fields('a', 'c', 'm') }],
    };
    const theirs = {
      ...base,
      icon: 'x',
      tabs: [{ key: 't', fields: fields('a', 'b', 'x') }],
    };
    expect(changesOnTop(base, mine, theirs)).toEqual({
      id: 's',
      name: 'Mine',
      icon: 'x',
      tabs: [{ key: 't', fields: fields('a', 'x', 'm') }],
    });
  });

  it('prefers what was changed in the editor', () => {
    expect(
      changesOnTop({ id: 'a', n: 1 }, { id: 'a', n: 2 }, { id: 'a', n: 3 }),
    ).toEqual({ id: 'a', n: 2 });
  });
});

describe('random changes on three devices', () => {
  /** A small random number generator, the same in every run. */
  const random = (seed: number) => (max: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % max;
  };

  /** One value for each part, and when it was written; for the last one wins. */
  type Model = Map<string, { value: unknown; time: number }>;

  const learn = (model: Model, other: Model): void => {
    for (const [part, theirs] of other) {
      if (theirs.time > (model.get(part)?.time ?? 0)) model.set(part, theirs);
    }
  };

  it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    'keep the last one of each part, run %i',
    (run) => {
      const next = random(run * 7919);
      const names = ['r1', 'r2'];
      const docs = [1, 2, 3].map((clientID) => {
        const doc = new Y.Doc();
        doc.clientID = 10 * next(90) + clientID;
        return doc;
      });
      const elements = (doc: Y.Doc) =>
        doc.getArray<Row & { order: number }>('elements');
      const readTree = (doc: Y.Doc) => readElementRows(elements(doc));
      const writeTree = (doc: Y.Doc, rows: (Row & { order: number })[]) =>
        doc.transact(() => writeElementRows(elements(doc), rows));

      const first = names.map((id, order) => ({
        ...withConfig({ events: [event('e0'), event('e1')] }),
        id,
        order,
        level: 0,
      }));
      writeTree(docs[0], first);
      write(docs[0], ...first);
      sync(...docs);
      const started = ['tree', 'rows'].flatMap((where) =>
        names.flatMap((id) =>
          ['e0', 'e1'].map((e) => [`${where}/${id}/events.${e}`, e] as const),
        ),
      );
      const models: Model[] = docs.map(
        () =>
          new Map(started.map(([part, value]) => [part, { value, time: 0 }])),
      );

      for (let step = 0; step < 120; step++) {
        wait(1 + next(3));
        const device = next(docs.length);
        const doc = docs[device];
        const id = names[next(names.length)];
        const inTree = next(2) === 0;
        const kind = next(5);
        const value = `v${step}`;
        const thing = `e${next(6)}`;
        const part = [
          inTree ? 'tree' : 'rows',
          id,
          [
            'name',
            'metadata.x',
            `events.${thing}`,
            `events.${thing}`,
            'config.zoom',
          ][kind],
        ].join('/');
        const edit = [
          set({ name: value }),
          setMeta({ x: value }),
          editConfig((config) => ({
            ...config,
            events: [
              ...list(config, 'events').filter((e) => e.id !== thing),
              { ...event(thing), title: value },
            ],
          })),
          editConfig((config) => ({
            ...config,
            events: list(config, 'events').filter((e) => e.id !== thing),
          })),
          editConfig((config) => ({ ...config, zoom: value })),
        ][kind];
        const patch = (row: Row): Row => {
          const { config: _, ...others } = row['metadata'] as Record<
            string,
            string
          >;
          const edited = edit(row);
          return kind >= 2
            ? {
                ...edited,
                metadata: { ...others, ...(edited['metadata'] as object) },
              }
            : edited;
        };
        if (inTree) {
          const rows = readTree(doc).map((row) =>
            row.id === id ? (patch(row) as typeof row) : row,
          );
          if (next(4) === 0) rows.reverse();
          writeTree(doc, rows);
        } else {
          change(doc, (row) => (row.id === id ? patch(row) : row));
        }
        // Deleting what isn't there says nothing.
        if (kind !== 3 || models[device].get(part)?.value !== undefined) {
          models[device].set(part, {
            value: kind === 3 ? undefined : value,
            time: clock,
          });
        }
        if (next(6) === 0) {
          const other = (device + 1 + next(2)) % docs.length;
          sync(doc, docs[other]);
          learn(models[device], models[other]);
          learn(models[other], models[device]);
        }
      }
      sync(...docs);
      for (const model of models.slice(1)) learn(models[0], model);

      const [a, b, c] = docs.map((doc) => ({
        tree: readTree(doc),
        rows: read(doc),
      }));
      expect(b).toEqual(a);
      expect(c).toEqual(a);
      for (const [part, { value }] of models[0]) {
        const [where, id, what] = part.split('/');
        const row = (a[where as 'tree' | 'rows'] as Row[]).find(
          (r) => r.id === id,
        )!;
        const config = configOf(row);
        const [name, key] = what.split('.');
        const found = {
          name: () => row['name'],
          metadata: () => (row['metadata'] as Record<string, unknown>)[key],
          config: () => config[key],
          events: () =>
            (list(config, 'events') as { id: string; title?: string }[]).find(
              (e) => e.id === key,
            )?.title,
        }[name as 'name']();
        expect([part, found]).toEqual([part, value]);
      }
    },
  );
});
