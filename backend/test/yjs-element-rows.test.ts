import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import * as Y from 'yjs';
import {
  getElements,
  getRelationships,
  getSchemas,
  replaceAllElements,
  replaceAllRelationships,
} from '../src/mcp/tools/yjs-runtime';
import { yjsService } from '../src/services/yjs.service';

/**
 * The Bun side of the elements document's lists: an MCP write merges with an
 * edit someone makes in the app at the same moment, and a document that
 * already holds rows twice is read with each row once. (`rows.ts` in
 * `@inkweld/project-library` has the merge cases; the Durable Object is
 * covered in yjs-do-wake-reattach.test.ts.)
 */
const ctx = {} as never;

function element(id: string, order: number, name = id) {
  return {
    id,
    name,
    type: 'ITEM',
    parentId: null,
    order,
    level: 0,
    expandable: false,
    version: 0,
    metadata: {},
  };
}

function link(id: string, note?: string) {
  return { id, sourceElementId: 'a', targetElementId: 'b', relationshipTypeId: 't', note };
}

describe('elements document lists on Bun', () => {
  afterEach(() => {
    (yjsService.getDocument as unknown as { mockRestore?: () => void }).mockRestore?.();
  });

  function project(): Y.Doc {
    const doc = new Y.Doc();
    spyOn(yjsService, 'getDocument').mockResolvedValue({ doc } as never);
    return doc;
  }

  /** What the app does to a copy of `doc`: replace the last row of a list. */
  function editElsewhere(doc: Y.Doc, list: string, row: unknown): Uint8Array {
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
    const array = copy.getArray(list);
    copy.transact(() => {
      array.delete(array.length - 1, 1);
      array.push([row]);
    });
    return Y.encodeStateAsUpdate(copy);
  }

  it('merges an MCP element write with a simultaneous edit in the app', async () => {
    const doc = project();
    doc.getArray('elements').push([element('a', 0), element('b', 1), element('c', 2)]);
    const theirs = editElsewhere(doc, 'elements', element('c', 2, 'theirs'));

    const elements = await getElements(ctx, 'alice', 'novel');
    await replaceAllElements(ctx, 'alice', 'novel', [
      { ...elements[0], name: 'ours' },
      ...elements.slice(1),
    ]);
    Y.applyUpdate(doc, theirs);

    const merged = await getElements(ctx, 'alice', 'novel');
    expect(merged.map((e) => e.name)).toEqual(['ours', 'b', 'theirs']);
    expect(merged.map((e) => e.order)).toEqual([0, 1, 2]);
  });

  it('merges an MCP relationship write with a simultaneous edit in the app', async () => {
    const doc = project();
    doc.getArray('relationships').push([link('r1'), link('r2')]);
    const theirs = editElsewhere(doc, 'relationships', link('r2', 'theirs'));

    await replaceAllRelationships(ctx, 'alice', 'novel', [link('r1', 'ours'), link('r2')] as never);
    Y.applyUpdate(doc, theirs);

    expect(doc.getArray('relationships').map((r) => (r as { note?: string }).note)).toEqual([
      'ours',
      'theirs',
    ]);
  });

  it('reads each row of a duplicated document once', async () => {
    const doc = project();
    const elements = [element('a', 0), element('b', 1)];
    doc.getArray('elements').push([...elements, ...elements]);
    doc.getArray('relationships').push([link('r1'), link('r1', 'old')]);
    doc.getArray('schemas').push([{ id: 's' }, { id: 's' }]);

    expect((await getElements(ctx, 'alice', 'novel')).map((e) => e.id)).toEqual(['a', 'b']);
    expect(await getRelationships(ctx, 'alice', 'novel')).toHaveLength(1);
    expect(await getSchemas(ctx, 'alice', 'novel')).toHaveLength(1);
  });
});
