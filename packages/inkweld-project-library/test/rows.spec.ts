import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import {
  readElementRows,
  readRows,
  uniqueRows,
  updateElementRow,
  withOrder,
  writeElementRows,
  writeRows,
} from '../src/rows';

interface Item {
  id: string;
  name: string;
  order: number;
  level: number;
  parentId?: string | null;
  version?: number;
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
  rest.splice(
    to,
    0,
    rows.find((r) => r.id === id)!,
  );
  return withOrder(rest);
};

const add = (rows: Item[], row: Item, at: number): Item[] => {
  const next = [...rows];
  next.splice(at, 0, row);
  return withOrder(next);
};

/** What a caller hands in: the version is counted by the writer. */
const withoutVersion = ({ version: _, ...row }: Item): Omit<Item, 'version'> =>
  row;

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
    expect(elementsOf(a)).toHaveLength(12);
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
        write(a, withOrder(read(a).filter((r) => r.id !== 'b')));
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
    expect(elementsOf(a)).toHaveLength(12);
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
        expect(read(doc).map(withoutVersion)).toEqual(next.map(withoutVersion));
        expect(elementsOf(doc)).toHaveLength(next.length);
        // Older builds and the server sort by the stored order.
        const orders = elementsOf(doc).map((r) => r.order);
        expect(orders).toEqual([...orders].sort((x, y) => x - y));
      }
      sync(a, b);
      expect(read(b)).toEqual(read(a));
    }
  });
});

describe('a tree with folders', () => {
  /** Rows from an outline: one row per word, `>` for each level. */
  const outline = (text: string): Item[] =>
    withOrder(
      text.split(' ').map((word) => {
        const id = word.replace(/^>+/, '');
        return item(id, 0, { level: word.length - id.length });
      }),
    );
  const outlineOf = (rows: Item[]): string =>
    rows.map((r) => '>'.repeat(r.level) + r.id).join(' ');
  const devices = (text: string, clients: number[]): Y.Doc[] => {
    const docs = clients.map((clientID) => {
      const doc = new Y.Doc();
      doc.clientID = clientID;
      return doc;
    });
    write(docs[0], outline(text));
    sync(...docs);
    return docs;
  };
  const rowOf = (doc: Y.Doc, id: string): Item =>
    read(doc).find((r) => r.id === id)!;
  /** Following `parentId` ends at the top level, for every row. */
  const expectNoCircle = (rows: Item[]): void => {
    const parents = new Map(rows.map((r) => [r.id, r.parentId ?? null]));
    for (const { id } of rows) {
      const seen = new Set<string>();
      for (let at: string | null = id; at; at = parents.get(at) ?? null) {
        expect(seen.has(at)).toBe(false);
        seen.add(at);
      }
    }
  };

  for (const clients of [
    [1, 2],
    [2, 1],
  ]) {
    describe(`with client ids ${clients.join(' and ')}`, () => {
      it('keeps what was changed in a part that another part is moved past', () => {
        const [a, b] = devices('p1 >a >b >c p2 >d >e', clients);
        write(b, change(read(b), 'd', { metadata: { synopsis: 'storm' } }));
        write(b, change(read(b), 'b', { name: 'B' }));
        write(a, outline('p2 >d >e p1 >a >b >c'));
        sync(a, b);
        expect(outlineOf(read(a))).toBe('p2 >d >e p1 >a >b >c');
        expect(rowOf(a, 'd').metadata).toEqual({ synopsis: 'storm' });
        expect(rowOf(a, 'b').name).toBe('B');
        expect(read(b)).toEqual(read(a));
      });

      it('keeps both a move and a change of the same element', () => {
        const [a, b] = devices('p1 >a >b p2 >c', clients);
        write(a, outline('p1 >b p2 >c >a'));
        write(b, change(read(b), 'a', { name: 'A' }));
        sync(a, b);
        expect(outlineOf(read(a))).toBe('p1 >b p2 >c >a');
        expect(rowOf(b, 'a').name).toBe('A');
      });

      it('leaves the children where they are when a folder is added above theirs', () => {
        const [a, b] = devices('p1 >a p2 >b >c', clients);
        write(a, add(read(a), item('new'), 2));
        write(b, change(read(b), 'p2', { name: 'P2' }));
        sync(a, b);
        expect(rowOf(a, 'b').parentId).toBe('p2');
        expect(rowOf(a, 'c').parentId).toBe('p2');
        expect(rowOf(a, 'p2').name).toBe('P2');
        expect(read(a).filter((r) => r.level === 0)).toHaveLength(3);
        expect(read(b)).toEqual(read(a));
      });

      it('takes two folders apart that were moved into each other', () => {
        const [a, b] = devices('p1 >a p2 >b p3 >c', clients);
        write(a, outline('p1 >a >p2 >>b p3 >c'));
        write(b, outline('p2 >b >p1 >>a p3 >c'));
        sync(a, b);
        const rows = read(a);
        expect(rows).toHaveLength(6);
        expectNoCircle(rows);
        expect(rowOf(a, 'a').parentId).toBe('p1');
        expect(rowOf(a, 'b').parentId).toBe('p2');
        expect(read(b)).toEqual(rows);
      });

      it('shows an element at the top level when its folder was deleted', () => {
        const [a, b] = devices('p1 >a >p2 >>b', clients);
        write(a, outline('p1 >a'));
        write(b, outline('p1 >a >p2 >>b >>new'));
        sync(a, b);
        expect(outlineOf(read(a))).toBe('p1 >a new');
        expect(rowOf(b, 'new').parentId).toBeNull();
      });

      it('never loses an element that two devices changed apart', () => {
        for (let first = 0; first < 6; first++) {
          for (let second = 0; second < 6; second++) {
            const [a, b, server] = devices('one two x four five six', [
              ...clients,
              3,
            ]);
            write(a, move(read(a), 'x', first));
            sync(a, server);
            write(a, move(read(a), 'x', second)); // not sent yet
            write(b, change(read(b), 'x', { name: 'X' }));
            sync(b, server);
            sync(a, server);
            write(a, change(read(a), 'one', { name: '1' }));
            sync(a, server);
            write(b, change(read(b), 'six', { name: '6' })); // not received yet
            sync(a, b, server);
            expect(rowOf(server, 'x').name).toBe('X');
          }
        }
      });
    });
  }

  it('goes by the sequence while the project was written by older builds only', () => {
    const doc = new Y.Doc();
    // They moved `b` out of `p1` without telling it.
    elementsOf(doc).insert(0, [
      item('p1', 0, { parentId: null }),
      item('a', 1, { level: 1, parentId: 'p1' }),
      item('p2', 2, { parentId: null }),
      item('b', 3, { level: 1, parentId: 'p1' }),
    ]);
    expect(outlineOf(read(doc))).toBe('p1 >a p2 >b');
    expect(rowOf(doc, 'b').parentId).toBe('p2');

    // The first write puts it right, whatever it is about.
    write(doc, change(read(doc), 'a', { name: 'A' }));
    expect(elementsOf(doc).get(3).parentId).toBe('p2');
    expect(outlineOf(read(doc))).toBe('p1 >a p2 >b');
  });

  it('reads rows with a level below zero', () => {
    const doc = new Y.Doc();
    elementsOf(doc).insert(0, [
      item('a', 0, { level: -1 }),
      item('b', 1, { level: 0 }),
      item('c', 2, { level: -1 }),
    ]);
    expect(outlineOf(read(doc))).toBe('a >b c');
    write(doc, read(doc));
    expect(outlineOf(read(doc))).toBe('a >b c');
  });

  it('reads a tree of any depth', () => {
    const doc = new Y.Doc();
    const rows = Array.from({ length: 20_000 }, (_, i) =>
      item(`r${i}`, i, { level: i }),
    );
    write(doc, rows);
    const deep = read(doc);
    expect(deep).toHaveLength(20_000);
    expect(deep.at(-1)).toMatchObject({ level: 19_999, parentId: 'r19998' });
  });

  describe('in a project that an older build doubled', () => {
    const doubled = (first: string, second: string): Y.Doc => {
      const doc = new Y.Doc();
      // Without a right `parentId`, like projects from before May 2026.
      elementsOf(doc).insert(0, [...outline(first), ...outline(second)]);
      return doc;
    };
    for (const [what, first, second, expected] of [
      [
        'a scene that only the first copy of the list has',
        'c1 >a >new c2 >b last >z',
        'c1 >a c2 >b last >z',
        'c1 >a >new c2 >b last >z',
      ],
      [
        'a scene that only the second copy of the list has',
        'c1 >a c2 >b last >z',
        'c1 >a >new c2 >b last >z',
        'c1 >a >new c2 >b last >z',
      ],
      [
        'a chapter whose first copy was deleted by hand',
        'book >c2 >>b last >z',
        'book >c1 >>a >c2 >>b last >z',
        'book >c2 >>b >c1 >>a last >z',
      ],
    ]) {
      it(`leaves ${what} in its folder`, () => {
        const doc = doubled(first, second);
        expect(outlineOf(read(doc))).toBe(expected);
        // And the first write stores it like that.
        write(doc, change(read(doc), 'z', { name: 'Z' }));
        expect(outlineOf(read(doc))).toBe(expected);
        expect(elementsOf(doc)).toHaveLength(expected.split(' ').length);
      });
    }
  });

  it('counts changes itself, and hands out no counter of moves', () => {
    const [doc] = devices('p1 >a >b', [1]);
    write(doc, change(read(doc), 'a', { name: 'A', version: 70 }));
    expect(rowOf(doc, 'a').version).toBe(1);
    write(
      doc,
      outline('p1 >b >a').map((r) => ({ ...rowOf(doc, r.id), ...r })),
    );
    expect(read(doc).some((r) => 'moves' in r)).toBe(false);
  });

  it('agrees on one tree, with everything in it, over random edits and merges', () => {
    let seed = 11;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    const docs = devices('p1 >a >b p2 >c >d p3 >e', [5, 9, 7]);
    const alive = new Set('p1 a b p2 c d p3 e'.split(' '));
    for (let round = 0; round < 400; round++) {
      const doc = docs[random(3)];
      const rows = read(doc);
      const at = random(rows.length);
      if (random(3) === 0) {
        const id = `n${round}`;
        alive.add(id);
        write(doc, add(rows, item(id, 0, { level: rows[at].level }), at));
      } else if (random(2) === 0) {
        write(doc, change(rows, rows[at].id, { name: `r${round}` }));
      } else {
        // A folder of the top level with all it holds, into or behind another.
        let end = at + 1;
        while (end < rows.length && rows[end].level > rows[at].level) end++;
        const block = rows.splice(at, end - at);
        const to = random(rows.length + 1);
        const level = to > 0 ? rows[to - 1].level + random(2) : 0;
        const shift = Math.max(level, rows[to]?.level ?? 0) - block[0].level;
        rows.splice(
          to,
          0,
          ...block.map((r) => ({ ...r, level: r.level + shift })),
        );
        write(doc, withOrder(rows));
      }
      if (random(4) === 0) sync(doc, docs[random(3)]);
      if (random(12) > 0) continue;
      sync(...docs);
      const merged = read(docs[0]);
      expect(read(docs[1])).toEqual(merged);
      expect(read(docs[2])).toEqual(merged);
      expect(merged.map((r) => r.id).sort()).toEqual([...alive].sort());
      expectNoCircle(merged);
      write(docs[0], merged); // the tree it shows is the tree it stores
      expect(read(docs[0]).map(withoutVersion)).toEqual(
        merged.map(withoutVersion),
      );
      sync(...docs);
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

  it('only deletes a copy of an element that has another order', () => {
    const doc = new Y.Doc();
    elementsOf(doc).insert(0, [
      item('a', 0, { parentId: null }),
      item('b', 1, { parentId: null }),
      item('b', 3, { parentId: null }),
    ]);
    expect(countWrites(doc, read(doc))).toEqual({ inserted: 0, deleted: 1 });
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
    expect(elementsOf(doc)).toHaveLength(0);
  });

  it('notes what was changed in an element, but not that it was moved', () => {
    const odd = { changed: { name: 1 } } as Partial<Item>;
    const doc = new Y.Doc();
    write(doc, [item('a', 0, odd), item('b'), item('c')]);
    write(doc, move(read(doc), 'c', 0));
    write(doc, change(read(doc), 'a', { level: 1, ...odd }));
    expect(storedIds(doc)).toBe('cab');
    expect(
      elementsOf(doc)
        .toJSON()
        .some((row: object) => 'changed' in row),
    ).toBe(false);

    write(doc, change(read(doc), 'a', { name: 'A', ...odd }));
    expect(elementsOf(doc).toJSON()[1]).toMatchObject({
      name: 'A',
      changed: { name: expect.any(Number) as number },
    });
  });
});

describe('the version of an element with two copies', () => {
  const stored = (...copies: Partial<Item>[]): Y.Doc => {
    const doc = new Y.Doc();
    elementsOf(doc).insert(
      0,
      copies.map((copy) => item('a', 0, copy)),
    );
    return doc;
  };

  it.each([
    [1, 3, 'second'],
    [3, 1, 'first'],
    [2, 2, 'first'],
  ])(
    'decides if older builds wrote them, %i against %i',
    (one, other, name) => {
      const doc = stored(
        { name: 'first', version: one },
        { name: 'second', version: other },
      );
      expect(read(doc)).toEqual([
        item('a', 0, { name, version: Math.max(one, other), parentId: null }),
      ]);
    },
  );

  it('is higher than theirs if the two are joined, for older builds', () => {
    const [a, b] = twoDevices('ab');
    write(a, change(read(a), 'a', { name: 'A' }));
    write(a, change(read(a), 'a', { name: 'AA' }));
    write(b, change(read(b), 'a', { metadata: { icon: 'x' } }));
    sync(a, b);
    expect(read(a)[0]).toMatchObject({ name: 'AA', version: 3 });
    expect(read(b)).toEqual(read(a));
  });

  it('stays if one of them has all there is', () => {
    const [a, b] = twoDevices('abc');
    write(a, change(read(a), 'a', { name: 'A' }));
    write(b, move(read(b), 'a', 2));
    sync(a, b);
    expect(storedIds(a)).toBe('abca');
    expect(read(a)[2]).toMatchObject({ name: 'A', version: 1 });
  });
});

describe('updateElementRow', () => {
  const rename = (doc: Y.Doc, id: string, name: string): void =>
    doc.transact(() =>
      updateElementRow(elementsOf(doc), id, (element) => ({
        ...element,
        name,
      })),
    );

  it('changes the one element, and leaves the others as they are stored', () => {
    const [a] = twoDevices('abc');
    const stored = elementsOf(a).toArray();

    rename(a, 'b', 'Renamed');

    expect(read(a).map(({ name, version }) => [name, version])).toEqual([
      ['a', undefined],
      ['Renamed', 1],
      ['c', undefined],
    ]);
    const [first, , last] = elementsOf(a).toArray();
    expect(first).toBe(stored[0]);
    expect(last).toBe(stored[2]);
  });

  it('changes what two devices made of the element together', () => {
    const [a, b] = twoDevices('abc');
    rename(a, 'b', 'Renamed');
    write(b, change(read(b), 'b', { metadata: { synopsis: 'New' } }));
    sync(a, b);
    expect(storedIds(a)).toBe('abbc');

    a.transact(() =>
      updateElementRow(elementsOf(a), 'b', (element) => ({
        ...element,
        metadata: { ...element.metadata, icon: 'map' },
      })),
    );

    expect(storedIds(a)).toBe('abc');
    expect(read(a)[1]).toMatchObject({
      name: 'Renamed',
      metadata: { synopsis: 'New', icon: 'map' },
    });
  });

  it('writes nothing without a change, or without the element', () => {
    const [a] = twoDevices('abc');
    const updates = vi.fn();
    const edit = vi.fn((element: Item) => element);
    a.on('update', updates);

    rename(a, 'b', 'b');
    updateElementRow(elementsOf(a), 'gone', edit);

    expect(edit).not.toHaveBeenCalled();
    expect(updates).not.toHaveBeenCalled();
  });
});

describe('writeRows and readRows', () => {
  for (const clients of [
    [1, 2],
    [2, 1],
  ]) {
    it(`keeps a change to a row with two copies while another row is changed, with client ids ${clients.join(' and ')}`, () => {
      const [a, b] = clients.map((clientID) => {
        const doc = new Y.Doc();
        doc.clientID = clientID;
        return doc;
      });
      const schemas = (doc: Y.Doc) => doc.getArray<Item>('schemas');
      const rename = (doc: Y.Doc, id: string, name: string) =>
        doc.transact(() =>
          writeRows(
            schemas(doc),
            change(readRows(schemas(doc)), id, { name }),
          ),
        );
      schemas(a).insert(0, tree('xy'));
      sync(a, b);
      rename(a, 'x', 'from a');
      rename(b, 'x', 'from b');
      sync(a, b);
      expect(schemas(a)).toHaveLength(3);

      rename(a, 'x', 'later');
      rename(b, 'y', 'Y');
      sync(a, b);
      expect(readRows(schemas(a)).map((r) => r.name)).toEqual(['later', 'Y']);
      expect(readRows(schemas(b))).toEqual(readRows(schemas(a)));
    });
  }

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

  it('hands out copies of the lists in a row as well', () => {
    const doc = new Y.Doc();
    const array = doc.getArray<{ id: string; tabs: { key: string }[] }>(
      'schemas',
    );
    writeRows(array, [{ id: 'a', tabs: [{ key: 'x' }] }]);
    const [row] = readRows(array);
    row.tabs[0].key = 'y';
    row.tabs.push({ key: 'z' });
    expect(array.get(0).tabs).toEqual([{ key: 'x' }]);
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
    expect(
      uniqueRows([{ id: '' }, { id: '' }, null, { id: 'a' }]),
    ).toHaveLength(4);
  });
});
