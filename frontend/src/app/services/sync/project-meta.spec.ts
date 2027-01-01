import {
  PROJECT_LISTS_KEY,
  type ProjectListRow,
  writeRow,
} from '@inkweld/project-library';
import { defaultHomeBlocks, type HomePage } from '@models/home-page';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { type ProjectMeta } from './element-sync-provider.interface';
import {
  observeProjectMeta,
  readProjectMeta,
  writeProjectMeta,
} from './project-meta';

const write = (doc: Y.Doc, meta: Partial<ProjectMeta>): void =>
  doc.transact(() => writeProjectMeta(doc, meta));

function sync(...docs: Y.Doc[]): void {
  for (const from of docs) {
    for (const to of docs) {
      if (from !== to) Y.applyUpdate(to, Y.encodeStateAsUpdate(from));
    }
  }
}

const textBlock = (id: string, markdown: string): HomePage['blocks'][0] => ({
  id,
  type: 'text',
  width: 'full',
  markdown,
});

describe('project metadata', () => {
  it('is nothing until something is stored', () => {
    const doc = new Y.Doc();
    expect(readProjectMeta(doc)).toBeUndefined();
    write(doc, { pinnedElementIds: ['a'] });
    expect(readProjectMeta(doc)).toMatchObject({
      name: '',
      pinnedElementIds: ['a'],
      homePage: undefined,
    });
  });

  it('takes everything that is given, and leaves the rest', () => {
    const doc = new Y.Doc();
    const coverSource = {
      type: 'canvas' as const,
      elementId: 'c',
      frameId: 'f',
    };
    const homePage = { blocks: [textBlock('a', 'Hi')] };
    write(doc, { name: 'Tide', description: 'A novel', coverMediaId: 'm' });
    write(doc, { coverSource, homePage });
    expect(readProjectMeta(doc)).toMatchObject({
      name: 'Tide',
      description: 'A novel',
      coverMediaId: 'm',
      coverSource,
      homePage,
    });

    write(doc, { description: '' });
    expect(readProjectMeta(doc)).toMatchObject({
      name: 'Tide',
      description: '',
      coverSource,
      homePage,
    });
    write(doc, { coverSource: undefined });
    expect(readProjectMeta(doc)).toMatchObject({
      coverSource: undefined,
      homePage,
    });
    write(doc, { homePage: undefined });
    expect(readProjectMeta(doc)?.homePage).toBeUndefined();
  });

  it('says when it was last changed', () => {
    const doc = new Y.Doc();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 4, 1) });
    write(doc, { name: 'Tide' });
    expect(readProjectMeta(doc)?.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    vi.setSystemTime(Date.UTC(2026, 4, 2));
    expect(readProjectMeta(doc)?.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    vi.useRealTimers();
  });

  it('passes over pins and a home page that make no sense', () => {
    const doc = new Y.Doc();
    const meta = doc.getMap<string>('projectMeta');
    meta.set('pinnedElementIds', '{"a":1}');
    meta.set('homePage', '[');
    expect(readProjectMeta(doc)).toMatchObject({
      pinnedElementIds: undefined,
      homePage: undefined,
    });
  });

  it.each([[[1, 2]], [[2, 1]]])(
    'has what two devices did without a connection, client ids %j',
    clients => {
      const [a, b] = clients.map(clientID => {
        const doc = new Y.Doc();
        doc.clientID = clientID;
        return doc;
      });
      const title = textBlock('title', 'Welcome');
      write(a, { name: 'Tide', pinnedElementIds: ['map', 'plan'] });
      write(a, { homePage: { blocks: [title] } });
      sync(a, b);

      write(a, { pinnedElementIds: ['map', 'plan', 'mira'] });
      write(a, { homePage: { blocks: [textBlock('title', 'Ahoy')] } });
      write(b, { name: 'High Tide' });
      write(b, { pinnedElementIds: ['plan'] });
      write(b, { homePage: { blocks: [title, textBlock('news', 'Out!')] } });
      sync(a, b);

      for (const doc of [a, b]) {
        expect(readProjectMeta(doc)).toMatchObject({
          name: 'High Tide',
          pinnedElementIds: ['plan', 'mira'],
          homePage: {
            blocks: [textBlock('title', 'Ahoy'), textBlock('news', 'Out!')],
          },
        });
      }
    }
  );

  describe.each([[[1, 2]], [[2, 1]]])(
    'has what two devices did to the default page, client ids %j',
    clients => {
      const [header, pinned, recent] = defaultHomeBlocks();
      const wide = { ...pinned, width: 'full' as const };
      const news = textBlock('news', 'Out!');
      const devices = () =>
        clients.map(clientID => {
          const doc = new Y.Doc();
          doc.clientID = clientID;
          return doc;
        });

      it('when nothing was stored before', () => {
        const [a, b] = devices();
        write(a, { homePage: { blocks: [header, pinned] } });
        write(b, { homePage: { blocks: [header, wide, recent] } });
        sync(a, b);
        for (const doc of [a, b]) {
          expect(readProjectMeta(doc)?.homePage?.blocks).toEqual([
            header,
            wide,
          ]);
        }
      });

      it('when one of them went back to it', () => {
        const [a, b] = devices();
        write(a, { homePage: { blocks: [header, pinned, recent, news] } });
        sync(a, b);
        write(a, { homePage: undefined });
        write(b, { homePage: { blocks: [header, wide, recent, news] } });
        sync(a, b);
        for (const doc of [a, b]) {
          expect(readProjectMeta(doc)?.homePage?.blocks).toEqual([
            header,
            wide,
            recent,
          ]);
        }
      });
    }
  );

  it('stores no home page while nobody has changed it', () => {
    const doc = new Y.Doc();
    write(doc, { name: 'Tide', homePage: undefined });
    expect(doc.getMap('projectMeta').has('homePage')).toBe(false);
    expect(doc.getArray(PROJECT_LISTS_KEY)).toHaveLength(0);
  });

  it('does not write what stays the same', () => {
    const [a, b] = [1, 2].map(clientID => {
      const doc = new Y.Doc();
      doc.clientID = clientID;
      return doc;
    });
    const link = (frameId: string) =>
      ({ type: 'canvas', elementId: 'c', frameId }) as const;
    write(a, { name: 'Tide', description: 'A novel', coverSource: link('f') });
    sync(a, b);

    // Whoever saves a title hands in the description as well.
    write(a, { description: 'A sad novel', coverSource: link('g') });
    write(b, {
      name: 'High Tide',
      description: 'A novel',
      coverSource: link('f'),
    });
    sync(a, b);

    for (const doc of [a, b]) {
      expect(readProjectMeta(doc)).toMatchObject({
        name: 'High Tide',
        description: 'A sad novel',
        coverSource: link('g'),
      });
    }
  });

  it('tells of a change that comes with the rows alone', () => {
    const [a, b] = [1, 2].map(clientID => {
      const doc = new Y.Doc();
      doc.clientID = clientID;
      return doc;
    });
    write(a, { pinnedElementIds: ['x'] });
    sync(a, b);
    write(a, { pinnedElementIds: ['x', 'from a'] });
    write(b, { pinnedElementIds: ['x', 'from b'] });
    const seen = vi.fn<(pins: string[] | undefined) => void>();
    observeProjectMeta(b, () => seen(readProjectMeta(b)?.pinnedElementIds));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(new Set(seen.mock.lastCall?.[0])).toEqual(
      new Set(['x', 'from a', 'from b'])
    );

    seen.mockClear();
    b.transact(() =>
      writeRow(b.getArray<ProjectListRow>(PROJECT_LISTS_KEY), {
        id: 'pinnedElementIds',
        value: ['y'],
      })
    );
    expect(seen).toHaveBeenLastCalledWith(['y']);

    seen.mockClear();
    write(b, { name: 'Tide' });
    expect(seen).toHaveBeenCalled();
  });
});
