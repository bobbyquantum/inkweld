import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import {
  PROJECT_LISTS_KEY,
  type ProjectListName,
  type ProjectListRow,
  readProjectList,
  writeProjectList,
} from '../src/project-lists';

const metaOf = (doc: Y.Doc) => doc.getMap<string>('projectMeta');
const rowsOf = (doc: Y.Doc) => doc.getArray<ProjectListRow>(PROJECT_LISTS_KEY);
const read = (doc: Y.Doc, name: ProjectListName) =>
  readProjectList(metaOf(doc), rowsOf(doc), name);
const write = (doc: Y.Doc, name: ProjectListName, value: unknown) =>
  doc.transact(() => writeProjectList(metaOf(doc), rowsOf(doc), name, value));

/** Stores a list as a build from before this module does. */
const writeText = (doc: Y.Doc, name: ProjectListName, value: unknown) =>
  metaOf(doc).set(name, JSON.stringify(value));

function sync(...docs: Y.Doc[]): void {
  for (const from of docs) {
    for (const to of docs) {
      if (from !== to) Y.applyUpdate(to, Y.encodeStateAsUpdate(from));
    }
  }
}

function devices(clients: readonly number[]): [Y.Doc, Y.Doc] {
  const [a, b] = clients.map((clientID) => {
    const doc = new Y.Doc();
    doc.clientID = clientID;
    return doc;
  });
  return [a, b];
}

/** In one order for all: whose things come first says nothing here. */
const sorted = (names: string[]): string[] => {
  const copy = [...names];
  copy.sort((a, b) => a.localeCompare(b));
  return copy;
};

const block = (id: string, markdown = id) => ({
  id,
  type: 'text',
  width: 'full',
  markdown,
});

describe('the pinned elements and the home page of a project', () => {
  it('are what was stored, for every build', () => {
    const doc = new Y.Doc();
    expect(read(doc, 'pinnedElementIds')).toBeUndefined();
    write(doc, 'pinnedElementIds', ['a', 'b']);
    write(doc, 'homePage', { blocks: [block('x')] });
    expect(read(doc, 'pinnedElementIds')).toEqual(['a', 'b']);
    expect(read(doc, 'homePage')).toEqual({ blocks: [block('x')] });
    expect(JSON.parse(metaOf(doc).get('pinnedElementIds')!)).toEqual([
      'a',
      'b',
    ]);

    write(doc, 'homePage', undefined);
    expect(read(doc, 'homePage')).toBeUndefined();
    expect(JSON.parse(metaOf(doc).get('homePage')!)).toBeNull();
  });

  it('are read from a project that an older build stored', () => {
    const doc = new Y.Doc();
    writeText(doc, 'pinnedElementIds', ['a']);
    expect(read(doc, 'pinnedElementIds')).toEqual(['a']);
    metaOf(doc).set('homePage', 'not JSON ');
    expect(read(doc, 'homePage')).toBeUndefined();
  });

  it.each([[[1, 2]], [[2, 1]]])(
    'have what was changed on both of two devices, client ids %j',
    (clients) => {
      const [a, b] = devices(clients);
      writeText(a, 'pinnedElementIds', ['old', 'stays']);
      write(a, 'homePage', { blocks: [block('top'), block('bottom')] });
      sync(a, b);

      write(a, 'pinnedElementIds', ['stays', 'from a']);
      write(b, 'pinnedElementIds', ['old', 'stays', 'from b']);
      write(a, 'homePage', {
        blocks: [block('top', 'Hello!'), block('bottom')],
      });
      write(b, 'homePage', {
        blocks: [block('top'), block('news'), block('bottom')],
      });
      sync(a, b);

      for (const doc of [a, b]) {
        const pins = read(doc, 'pinnedElementIds') as string[];
        expect(sorted(pins)).toEqual(['from a', 'from b', 'stays']);
        expect(read(doc, 'homePage')).toEqual({
          blocks: [block('top', 'Hello!'), block('news'), block('bottom')],
        });
      }

      write(b, 'pinnedElementIds', ['only']);
      sync(a, b);
      expect(read(a, 'pinnedElementIds')).toEqual(['only']);
      expect(
        rowsOf(a)
          .toArray()
          .filter(({ id }) => id !== 'homePage'),
      ).toHaveLength(1);
    },
  );

  it('are as an older build left them, if that was the last to change them', () => {
    const [now, older] = devices([1, 2]);
    write(now, 'pinnedElementIds', ['a', 'b']);
    write(now, 'homePage', { blocks: [block('x')] });
    sync(now, older);
    writeText(older, 'pinnedElementIds', ['b']);
    metaOf(older).delete('homePage');
    sync(now, older);
    expect(read(now, 'pinnedElementIds')).toEqual(['b']);
    expect(read(now, 'homePage')).toBeUndefined();

    write(now, 'pinnedElementIds', ['b', 'c']);
    expect(read(now, 'pinnedElementIds')).toEqual(['b', 'c']);
  });

  it('start from what people see while nothing is stored', () => {
    const [a, b] = devices([1, 2]);
    const seen = { blocks: [block('top'), block('bottom')] };
    const save = (doc: Y.Doc, value: unknown) =>
      writeProjectList(metaOf(doc), rowsOf(doc), 'homePage', value, seen);
    save(a, seen);
    expect(metaOf(a).has('homePage')).toBe(false);
    expect(rowsOf(a)).toHaveLength(0);

    save(a, { blocks: [block('top')] });
    save(b, { blocks: [block('top', 'Hello!'), block('bottom')] });
    sync(a, b);
    for (const doc of [a, b]) {
      expect(read(doc, 'homePage')).toEqual({
        blocks: [block('top', 'Hello!')],
      });
    }
  });

  it('are not written again without a change', () => {
    const doc = new Y.Doc();
    write(doc, 'pinnedElementIds', ['a']);
    write(doc, 'pinnedElementIds', ['a', 'b']);
    let updates = 0;
    doc.on('update', () => updates++);
    write(doc, 'pinnedElementIds', ['a', 'b']);
    expect(updates).toBe(0);
  });
});
