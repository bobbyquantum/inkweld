import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import {
  readElementRows,
  readRows,
  uniqueRows,
  withOrder,
  writeElementRows,
  writeRows,
} from '../src/rows';

interface Item {
  id: string;
  name: string;
  order: number;
  level: number;
  metadata?: Record<string, string>;
}

const item = (id: string, order = 0, extra: Partial<Item> = {}): Item => ({
  id,
  name: id,
  order,
  level: 0,
  ...extra,
});

const tree = (ids: string): Item[] => withOrder([...ids].map((id) => item(id)));
const elementsOf = (doc: Y.Doc) => doc.getArray<Item>('elements');
const read = (doc: Y.Doc): Item[] => readElementRows(elementsOf(doc));
const idsOf = (rows: Item[]): string => rows.map((r) => r.id).join('');
const storedIds = (doc: Y.Doc): string => idsOf(elementsOf(doc).toArray());

function write(doc: Y.Doc, elements: Item[]): void {
  doc.transact(() => writeElementRows(elementsOf(doc), elements));
}

/** What builds from before `rows.ts` do. */
function writeWhole(doc: Y.Doc, elements: Item[]): void {
  const array = elementsOf(doc);
  doc.transact(() => {
    array.delete(0, array.length);
    array.insert(0, elements);
  });
}

function sync(...docs: Y.Doc[]): void {
  for (const from of docs) {
    for (const to of docs) {
      if (from !== to) Y.applyUpdate(to, Y.encodeStateAsUpdate(from));
    }
  }
}

/** Two synced devices. Client ids are fixed: Yjs breaks ties by them. */
function twoDevices(ids: string, clients = [1, 2]): [Y.Doc, Y.Doc] {
  const [a, b] = clients.map((clientID) => {
    const doc = new Y.Doc();
    doc.clientID = clientID;
    return doc;
  });
  write(a, tree(ids));
  sync(a, b);
  return [a, b];
}

const change = (rows: Item[], id: string, patch: Partial<Item>): Item[] =>
  rows.map((row) => (row.id === id ? { ...row, ...patch } : row));

const move = (rows: Item[], id: string, to: number): Item[] => {
  const rest = rows.filter((r) => r.id !== id);
  rest.splice(to, 0, rows.find((r) => r.id === id)!);
  return withOrder(rest);
};

const add = (rows: Item[], row: Item, at: number): Item[] => {
  const next = [...rows];
  next.splice(at, 0, row);
  return withOrder(next);
};

/** Structs inserted and rows deleted by one write. */
function countWrites(doc: Y.Doc, elements: Item[]) {
  const counts = { inserted: 0, deleted: 0 };
  const observer = (event: Y.YArrayEvent<Item>) => {
    for (const change of event.changes.delta) {
      counts.inserted += (change.insert as unknown[] | undefined)?.length ?? 0;
      counts.deleted += change.delete ?? 0;
    }
  };
  elementsOf(doc).observe(observer);
  write(doc, elements);
  elementsOf(doc).unobserve(observer);
  return counts;
}

describe('simultaneous edits', () => {
  it('duplicated the whole tree when lists were replaced whole', () => {
    const [a, b] = twoDevices('abcdef');
    writeWhole(a, change(read(a), 'b', { name: 'B' }));
    writeWhole(b, change(read(b), 'e', { name: 'E' }));
    sync(a, b);
    expect(elementsOf(a).length).toBe(12);
  });

  for (const clients of [
    [1, 2],
    [2, 1],
  ]) {
    describe(`with client ids ${clients.join(' and ')}`, () => {
      it('keeps both edits to different elements, without duplicates', () => {
        const [a, b] = twoDevices('abcdef', clients);
        write(a, change(read(a), 'b', { name: 'B' }));
        write(b, change(read(b), 'c', { name: 'C' }));
        sync(a, b);
        expect(storedIds(a)).toBe('abcdef');
        expect(read(a).map((r) => r.name)).toEqual([...'aBCdef']);
        expect(read(b)).toEqual(read(a));
      });

      it('keeps an edit made while another device adds, moves and deletes', () => {
        const [a, b] = twoDevices('abcdef', clients);
        write(a, add(read(a), item('x'), 0));
        write(a, move(read(a), 'f', 1));
        write(
          a,
          withOrder(read(a).filter((r) => r.id !== 'b')),
        );
        write(b, change(read(b), 'd', { name: 'D' }));
        sync(a, b);
        expect(storedIds(a)).toBe('xfacde');
        expect(read(a).find((r) => r.id === 'd')?.name).toBe('D');
        expect(read(a).map((r) => r.order)).toEqual([0, 1, 2, 3, 4, 5]);
        expect(read(b)).toEqual(read(a));
      });

      it('settles two edits of one element on the same one everywhere', () => {
        const [a, b] = twoDevices('abc', clients);
        write(a, change(read(a), 'b', { name: 'from a' }));
        write(b, change(read(b), 'b', { name: 'from b' }));
        sync(a, b);
        expect(idsOf(read(a))).toBe('abc');
        expect(read(b)).toEqual(read(a));

        // The next write of anything drops the copy that lost.
        const kept = read(a)[1].name;
        write(a, change(read(a), 'c', { name: 'C' }));
        sync(a, b);
        expect(storedIds(b)).toBe('abc');
        expect(read(b).map((r) => r.name)).toEqual(['a', kept, 'C']);
      });

      it("keeps a folder's new first child below it when it is renamed", () => {
        const [a, b] = twoDevices('abc', clients);
        write(a, change(read(a), 'b', { name: 'B' }));
        write(b, add(read(b), item('x', 0, { level: 1 }), 2));
        sync(a, b);
        expect(storedIds(a)).toBe('abxc');
      });

      it('shows each element once when the other device runs an older build', () => {
        const [a, b] = twoDevices('abcdef', clients);
        write(a, change(read(a), 'b', { name: 'B' }));
        writeWhole(b, change(read(b), 'e', { name: 'E' }));
        sync(a, b);
        expect(idsOf(read(a))).toBe('abcdef');
        expect(read(b)).toEqual(read(a));
      });
    });
  }

  it('heals a tree that is already doubled, with whichever edit comes next', () => {
    const [a, b] = twoDevices('abcdef');
    writeWhole(a, read(a));
    writeWhole(b, read(b));
    sync(a, b);
    expect(elementsOf(a).length).toBe(12);
    expect(idsOf(read(a))).toBe('abcdef');

    // Both devices at once, even.
    write(a, change(read(a), 'a', { name: 'A' }));
    write(b, change(read(b), 'f', { name: 'F' }));
    sync(a, b);
    expect(storedIds(a)).toBe('abcdef');
    expect(read(a).map((r) => r.name)).toEqual([...'AbcdeF']);
  });

  it('deletes every copy of a deleted element', () => {
    const doc = new Y.Doc();
    elementsOf(doc).insert(0, [...tree('abc'), ...tree('abc')]);
    write(
      doc,
      read(doc).filter((r) => r.id !== 'b'),
    );
    expect(storedIds(doc)).toBe('ac');
  });

  it('stores exactly what was written, over random edits and merges', () => {
    // A small fixed-seed generator, so a failure can be repeated.
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    const [a, b] = twoDevices('abcdefgh');
    let created = 0;
    for (let round = 0; round < 300; round++) {
      for (const doc of [a, b]) {
        const rows = read(doc);
        const target = rows[random(rows.length)];
        let next: Item[];
        switch (rows.length > 4 ? random(4) : 1) {
          case 0:
            next = withOrder(rows.filter((r) => r !== target));
            break;
          case 1:
            next = add(rows, item(`n${created++}`), random(rows.length + 1));
            break;
          case 2:
            next = move(rows, target.id, random(rows.length));
            break;
          default:
            next = change(rows, target.id, { name: `r${round}` });
        }
        write(doc, next);
        expect(read(doc)).toEqual(next);
        expect(elementsOf(doc).length).toBe(next.length);
        // Older builds and the server sort by the stored order.
        const orders = elementsOf(doc).map((r) => r.order);
        expect(orders).toEqual([...orders].sort((x, y) => x - y));
      }
      sync(a, b);
      expect(read(b)).toEqual(read(a));
    }
  });
});

describe('writeElementRows', () => {
  it('writes only the element that changed, was added or was moved', () => {
    const [doc] = twoDevices('abcdefgh');
    const one = { inserted: 1, deleted: 1 };
    expect(countWrites(doc, read(doc))).toEqual({ inserted: 0, deleted: 0 });
    expect(countWrites(doc, change(read(doc), 'c', { name: 'C' }))).toEqual(
      one,
    );
    expect(countWrites(doc, move(read(doc), 'a', 7))).toEqual(one);
    expect(countWrites(doc, move(read(doc), 'a', 0))).toEqual(one);
    expect(countWrites(doc, add(read(doc), item('x'), 1))).toEqual({
      inserted: 1,
      deleted: 0,
    });
  });

  it('stores the index as the order of a list written for the first time', () => {
    const [doc] = twoDevices('abc');
    expect(elementsOf(doc).map((r) => r.order)).toEqual([0, 1, 2]);
  });

  it('repairs stored orders that disagree with the tree', () => {
    const doc = new Y.Doc();
    elementsOf(doc).insert(0, [item('a', 5), item('b', 1), item('c', 9)]);
    write(doc, read(doc));
    expect(storedIds(doc)).toBe('abc');
    expect(elementsOf(doc).map((r) => r.order)).toEqual([5, 5, 9]);
  });

  it('empties the list', () => {
    const [doc] = twoDevices('abc');
    write(doc, []);
    expect(elementsOf(doc).length).toBe(0);
  });
});

describe('writeRows and readRows', () => {
  it('sees a change made in place to a row that was read', () => {
    const doc = new Y.Doc();
    const array = doc.getArray<Item>('schemas');
    writeRows(array, [item('a', 0, { metadata: { icon: 'x' } })]);
    const rows = readRows(array);
    rows[0].metadata!.icon = 'y';
    expect(array.get(0).metadata).toEqual({ icon: 'x' });
    writeRows(array, rows);
    expect(array.get(0).metadata).toEqual({ icon: 'y' });
  });

  it('treats an undefined property as absent', () => {
    const doc = new Y.Doc();
    const array = doc.getArray<Item>('schemas');
    writeRows(array, [item('a')]);
    let events = 0;
    array.observe(() => events++);
    writeRows(array, [item('a', 0, { metadata: undefined })]);
    expect(events).toBe(0);
  });

  it('identifies rows by the given key', () => {
    const doc = new Y.Doc();
    const array = doc.getArray<{ id: string; tag: string }>('elementTags');
    const byTag = (row: { tag: string }) => row.tag;
    array.insert(0, [
      { id: '1', tag: 'x' },
      { id: '2', tag: 'x' },
      { id: '3', tag: 'y' },
    ]);
    expect(readRows(array, byTag).map((r) => r.id)).toEqual(['1', '3']);
    writeRows(array, readRows(array, byTag), byTag);
    expect(array.map((r) => r.id)).toEqual(['1', '3']);
  });

  it('keeps rows that have no id', () => {
    expect(uniqueRows([{ id: '' }, { id: '' }, null, { id: 'a' }])).toHaveLength(
      4,
    );
  });
});
