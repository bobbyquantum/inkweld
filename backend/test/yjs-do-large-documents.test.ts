import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import * as Y from 'yjs';
import { STORED_VALUE_LIMIT } from '../src/durable-objects/do-storage';
import { COMPACT_BYTES, COMPACT_ROWS } from '../src/durable-objects/yjs-do-compactor';
import { RENAME_LOCK_KEY } from '../src/durable-objects/yjs-do-transfer';
import { RENAME_NEXT_CURSOR_HEADER, RENAME_ROUTES } from '../src/utils/project-durable-object';
import { StorageDouble } from './do-storage-double';
import {
  framesOf,
  HibernatedSocket,
  ownerRequest,
  type ProjectObject,
  updateFrame,
  yjsDoHarness,
} from './yjs-do-harness';

/**
 * A project of any size is stored, opened, renamed and deleted: the drawings
 * of one project can take many megabytes, a stored value takes two, and the
 * object has 128 MB for everything.
 */

const DOC_ID = 'alice:proj:elements';
const PREFIX = `doc:${DOC_ID}:`;
const MB = 1024 * 1024;

/** Text that can't be told from any other, of this many bytes. */
function randomText(bytes: number): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(Math.ceil(bytes / 2)))).toString('hex');
}

/** What a canvas is copied to: one long text on its element, written anew each time. */
function drawInto(doc: Y.Doc, bytes: number): string {
  const drawing = randomText(bytes);
  doc.getMap('drawings').set('canvas-1', drawing);
  return drawing;
}

describe('a large project in its Durable Object', () => {
  let harness: Awaited<ReturnType<typeof yjsDoHarness>>;

  beforeAll(async () => {
    harness = await yjsDoHarness();
  });

  afterEach(() => {
    harness.addresses.slugs = null;
  });

  afterAll(() => harness.restore());

  /** The document as an object that has just been woken up reads it. */
  async function readDocument(storage: StorageDouble, documentId = DOC_ID): Promise<Y.Doc> {
    const response = await harness
      .wake(storage)
      .fetch(await ownerRequest('/api/document-state', documentId));
    expect(response.status).toBe(200);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, new Uint8Array(await response.arrayBuffer()));
    return doc;
  }

  async function getJson(object: ProjectObject, path: string): Promise<unknown> {
    const response = await object.fetch(await ownerRequest(path, DOC_ID));
    expect(response.status).toBe(200);
    return response.json();
  }

  /** Storage that holds this document as one snapshot. */
  async function stored(doc: Y.Doc): Promise<StorageDouble> {
    const storage = new StorageDouble();
    const ws = new HibernatedSocket(DOC_ID);
    const object = harness.wake(storage, [ws]);
    await object.webSocketMessage(ws, updateFrame(Y.encodeStateAsUpdate(doc)).buffer);
    await object.webSocketClose(ws);
    await Bun.sleep(5);
    expect(storage.keys(`${PREFIX}update:`)).toEqual([]);
    return storage;
  }

  it('keeps a first upload that does not fit into one value', async () => {
    const storage = new StorageDouble();
    const ws = new HibernatedSocket(DOC_ID);
    const object = harness.wake(storage, [ws]);
    const doc = new Y.Doc();
    const drawing = drawInto(doc, 5 * MB);
    const release = storage.holdWrites(PREFIX);

    await object.webSocketMessage(ws, updateFrame(Y.encodeStateAsUpdate(doc)).buffer);
    const revisions = getJson(object, '/api/revisions');
    await Bun.sleep(5);
    release();

    // Who asks for them waits until it is stored.
    expect(await revisions).toMatchObject({ unsaved: [] });
    expect((await readDocument(storage)).getMap('drawings').get('canvas-1')).toBe(drawing);
    expect(storage.keys(`${PREFIX}update:`)).toEqual([]);
  });

  it('says that an upload is only in memory when it cannot be stored', async () => {
    const storage = new StorageDouble();
    const ws = new HibernatedSocket(DOC_ID);
    const object = harness.wake(storage, [ws]);
    const doc = new Y.Doc();
    drawInto(doc, 2 * MB);
    storage.dieAfter(0);

    await object.webSocketMessage(ws, updateFrame(Y.encodeStateAsUpdate(doc)).buffer);

    expect(await getJson(object, '/api/revisions')).toMatchObject({ unsaved: [DOC_ID] });

    // The next snapshot holds it.
    storage.revive();
    const [more] = framesOf(doc, () => drawInto(doc, 2 * MB));
    await object.webSocketMessage(ws, more.buffer);
    expect(await getJson(object, '/api/revisions')).toMatchObject({ unsaved: [] });
  });

  it('opens a project that older builds left with too much to read, and tidies it up', async () => {
    const doc = new Y.Doc();
    const storage = new StorageDouble();
    let drawing = '';
    for (let i = 0; i < 40; i++) {
      const [frame] = framesOf(doc, () => {
        drawing = drawInto(doc, 0.5 * MB);
      });
      storage.rows.set(`${PREFIX}update:${1_700_000_000_000 + i}:00000000`, frame);
    }
    expect(storage.size()).toBeGreaterThan(20 * MB);

    const opened = await readDocument(storage);
    expect(opened.getMap('drawings').get('canvas-1')).toBe(drawing);
    expect(storage.largestList).toBeLessThan(5 * MB);

    // Each copy replaced the one before it, so one of them is left to store.
    await Bun.sleep(5);
    expect(storage.keys()).toEqual([`${PREFIX}revision`, `${PREFIX}snapshot`]);
    expect((await readDocument(storage)).getMap('drawings').get('canvas-1')).toBe(drawing);
  });

  it('never leaves more to read than it can hold, however long somebody draws', async () => {
    const doc = new Y.Doc();
    drawInto(doc, 2.5 * MB);
    const storage = await stored(doc);
    const ws = new HibernatedSocket(DOC_ID);
    const object = harness.wake(storage, [ws]);
    let drawing = '';
    let most = 0;

    for (let i = 0; i < 30; i++) {
      const [frame] = framesOf(doc, () => {
        drawing = drawInto(doc, 1.5 * MB);
      });
      await object.webSocketMessage(ws, frame.buffer);
      // Written now, not merged with the next one.
      await object.webSocketClose(ws);
      await Bun.sleep(0);
      most = Math.max(most, storage.size(`${PREFIX}update:`));
    }

    expect(most).toBeLessThan(COMPACT_BYTES);
    expect((await readDocument(storage)).getMap('drawings').get('canvas-1')).toBe(drawing);
  });

  it('writes one row for a small change in a large project, not all of it again', async () => {
    const doc = new Y.Doc();
    drawInto(doc, 3 * MB);
    const storage = await stored(doc);
    const before = storage.keys();
    const ws = new HibernatedSocket(DOC_ID);
    const object = harness.wake(storage, [ws]);

    const [frame] = framesOf(doc, () => doc.getMap('names').set('chapter-1', 'The Lamp Room'));
    await object.webSocketMessage(ws, frame.buffer);
    await object.webSocketClose(ws);
    await Bun.sleep(5);

    const added = storage.keys().filter((key) => !before.includes(key));
    expect(added).toHaveLength(1);
    expect(added[0]).toStartWith(`${PREFIX}update:`);
    // Nor when it is opened again.
    const reopened = await readDocument(storage);
    await Bun.sleep(5);
    expect(reopened.getMap('names').get('chapter-1')).toBe('The Lamp Room');
    expect(storage.keys()).toEqual([...before, ...added].sort());
  });

  it('reads the stored snapshot once, although it writes a new one', async () => {
    const doc = new Y.Doc();
    drawInto(doc, 3 * MB);
    const storage = await stored(doc);
    for (let i = 0; i < COMPACT_ROWS; i++) {
      const [frame] = framesOf(doc, () => doc.getMap('names').set('chapter-1', `Draft ${i}`));
      storage.rows.set(`${PREFIX}update:${1_700_000_000_000 + i}:00000000`, frame);
    }
    storage.reads.length = 0;

    const opened = await readDocument(storage);
    await Bun.sleep(5);

    expect(opened.getMap('names').get('chapter-1')).toBe(`Draft ${COMPACT_ROWS - 1}`);
    expect(storage.keys(`${PREFIX}snapshot-part:`)).toEqual([
      `${PREFIX}snapshot-part:b:00`,
      `${PREFIX}snapshot-part:b:01`,
    ]);
    expect(storage.reads.filter((key) => key === `${PREFIX}snapshot-part:a:00`)).toHaveLength(1);
  });

  it.each([
    ['no snapshot could be written', 1],
    ['its rows could not be deleted', 3],
  ])('leaves no rows behind once there is a next snapshot when %s', async (_name, writes) => {
    const storage = new StorageDouble();
    const ws = new HibernatedSocket(DOC_ID);
    const object = harness.wake(storage, [ws]);
    const doc = new Y.Doc();
    // The first row of a document is followed by its snapshot, its revision and the deletion.
    storage.dieAfter(writes);
    const [first] = framesOf(doc, () => doc.getMap('names').set('chapter-1', 'The Lamp Room'));
    await object.webSocketMessage(ws, first.buffer);
    await Bun.sleep(5);
    expect(storage.keys(`${PREFIX}update:`)).toHaveLength(1);

    storage.revive();
    const [large] = framesOf(doc, () => drawInto(doc, 2 * MB));
    await object.webSocketMessage(ws, large.buffer);
    await object.webSocketClose(ws);

    expect(storage.keys(`${PREFIX}update:`)).toEqual([]);
    expect((await readDocument(storage)).getMap('names').get('chapter-1')).toBe('The Lamp Room');
  });

  it('counts the rows of a snapshot that is stored in parts', async () => {
    const doc = new Y.Doc();
    drawInto(doc, 2 * STORED_VALUE_LIMIT);
    const storage = await stored(doc);

    const object = harness.wake(storage);
    expect(await getJson(object, '/api/stats')).toEqual({
      documentId: DOC_ID,
      hasSnapshot: true,
      incrementalRows: 0,
      totalRows: 4,
      loadedInMemory: false,
    });
    expect(await getJson(object, '/api/storage-keys')).toMatchObject({
      canonical: {
        snapshot: { key: `${PREFIX}snapshot-parts`, elementCount: 0 },
        updateRows: 0,
        updateBytes: 0,
      },
    });
  });

  it.each<[string, number, (storage: StorageDouble) => void]>([
    [
      'a part of it is missing',
      3 * MB,
      (storage) => storage.rows.delete(`${PREFIX}snapshot-part:a:01`),
    ],
    [
      'it is cut off',
      1 * MB,
      (storage) => {
        const snapshot = storage.rows.get(`${PREFIX}snapshot`) as Uint8Array;
        storage.rows.set(`${PREFIX}snapshot`, snapshot.slice(0, 1000));
      },
    ],
  ])(
    'keeps a snapshot that cannot be read, and what builds on it: %s',
    async (_n, bytes, damage) => {
      const doc = new Y.Doc();
      drawInto(doc, bytes);
      const storage = await stored(doc);
      const [frame] = framesOf(doc, () => doc.getMap('names').set('chapter-1', 'The Lamp Room'));
      storage.rows.set(`${PREFIX}update:1700000000000:00000000`, frame);
      damage(storage);
      const before = new Map(storage.rows);

      // Without the snapshot the document is blank, whatever the row says.
      expect((await readDocument(storage)).getMap('names').size).toBe(0);
      await Bun.sleep(5);

      expect(storage.rows).toEqual(before);
    }
  );

  describe('that gets a new address', () => {
    const NEW_ID = 'alice:new-name:elements';
    const slugs = { from: 'proj', to: 'new-name' };

    async function step(
      object: ProjectObject,
      path: string,
      documentId: string,
      init: RequestInit = {},
      query: Record<string, string> = {}
    ): Promise<Response> {
      const response = await object.fetch(
        await ownerRequest(path, documentId, { ...slugs, ...query }, { method: 'POST', ...init })
      );
      expect(response.status).toBe(200);
      return response;
    }

    /** Copy every row to the new object, as the Worker does. */
    async function copy(from: ProjectObject, to: ProjectObject): Promise<number> {
      let pages = 0;
      let startAfter: string | null = '';
      do {
        const page: Response = await step(
          from,
          RENAME_ROUTES.export,
          DOC_ID,
          { method: 'GET' },
          startAfter ? { startAfter } : {}
        );
        await step(to, RENAME_ROUTES.import, NEW_ID, { body: await page.arrayBuffer() });
        const next = page.headers.get(RENAME_NEXT_CURSOR_HEADER);
        startAfter = next && decodeURIComponent(next);
        pages++;
      } while (startAfter);
      return pages;
    }

    it('takes a snapshot in parts along, and what was written last', async () => {
      harness.addresses.slugs = ['proj'];
      const doc = new Y.Doc();
      const drawing = drawInto(doc, 12 * MB);
      const oldStorage = await stored(doc);
      const newStorage = new StorageDouble();
      const ws = new HibernatedSocket(DOC_ID);
      const object = harness.wake(oldStorage, [ws]);
      const [frame] = framesOf(doc, () => doc.getMap('names').set('chapter-1', 'The Lamp Room'));
      await object.webSocketMessage(ws, frame.buffer);

      await step(object, RENAME_ROUTES.lock, DOC_ID);
      const pages = await copy(object, harness.wake(newStorage));

      expect(pages).toBeGreaterThan(1);
      expect(newStorage.keys()).toEqual(
        oldStorage.keys('doc:').map((key) => key.replace('alice:proj:', 'alice:new-name:'))
      );
      expect(newStorage.size()).toBe(oldStorage.size('doc:'));
      harness.addresses.slugs = ['new-name'];
      const moved = await readDocument(newStorage, NEW_ID);
      expect(moved.getMap('drawings').get('canvas-1')).toBe(drawing);
      expect(moved.getMap('names').get('chapter-1')).toBe('The Lamp Room');
    });

    it('takes along what arrives while it is being locked', async () => {
      harness.addresses.slugs = ['proj'];
      const doc = new Y.Doc();
      doc.getMap('names').set('chapter-1', 'The Lamp Room');
      const storage = await stored(doc);
      const ws = new HibernatedSocket(DOC_ID);
      const object = harness.wake(storage, [ws]);
      const write = async (name: string) => {
        const [frame] = framesOf(doc, () => doc.getMap('names').set('chapter-1', name));
        await object.webSocketMessage(ws, frame.buffer);
      };
      await write('The Lamp');
      const release = storage.holdWrites(RENAME_LOCK_KEY);
      const locked = step(object, RENAME_ROUTES.lock, DOC_ID);
      await Bun.sleep(5);

      // Held back, to be written together with what comes within a second.
      await write('Last Light');
      release();
      await locked;

      const newStorage = new StorageDouble();
      await copy(object, harness.wake(newStorage));
      harness.addresses.slugs = ['new-name'];
      const moved = await readDocument(newStorage, NEW_ID);
      expect(moved.getMap('names').get('chapter-1')).toBe('Last Light');
    });

    it('waits for the snapshot that opening it asked for', async () => {
      harness.addresses.slugs = ['proj'];
      const doc = new Y.Doc();
      const [frame] = framesOf(doc, () => drawInto(doc, 1 * MB));
      const storage = new StorageDouble([[`${PREFIX}update:1700000000000:00000000`, frame]]);
      const release = storage.holdWrites(PREFIX);
      const object = harness.wake(storage);
      await getJson(object, '/api/elements');

      let isAnswered = false;
      const locked = step(object, RENAME_ROUTES.lock, DOC_ID).then(() => {
        isAnswered = true;
      });
      await Bun.sleep(5);
      expect(isAnswered).toBe(false);

      release();
      await locked;
      expect(storage.keys(PREFIX)).toEqual([`${PREFIX}revision`, `${PREFIX}snapshot`]);
    });

    it('waits until a snapshot is written before its rows are copied', async () => {
      harness.addresses.slugs = ['proj'];
      const doc = new Y.Doc();
      drawInto(doc, 3 * MB);
      const storage = new StorageDouble();
      const ws = new HibernatedSocket(DOC_ID);
      const object = harness.wake(storage, [ws]);
      const release = storage.holdWrites(PREFIX);
      await object.webSocketMessage(ws, updateFrame(Y.encodeStateAsUpdate(doc)).buffer);

      let isAnswered = false;
      const locked = step(object, RENAME_ROUTES.lock, DOC_ID).then(() => {
        isAnswered = true;
      });
      await Bun.sleep(5);
      expect(isAnswered).toBe(false);

      release();
      await locked;
      // Two parts, their names and the revision, and nothing changes any more.
      const rows = storage.keys(PREFIX);
      expect(rows).toHaveLength(4);
      await Bun.sleep(5);
      expect(storage.keys(PREFIX)).toEqual(rows);
    });
  });

  it('is gone when it was deleted while somebody was opening it', async () => {
    const doc = new Y.Doc();
    const [frame] = framesOf(doc, () => drawInto(doc, 1 * MB));
    const storage = new StorageDouble([
      // A row that says nothing, from an older build: opening deletes it last.
      [`${PREFIX}update:1700000000000:00000000`, new Uint8Array([1, 0])],
      [`${PREFIX}update:1700000000001:00000000`, frame],
    ]);
    const release = storage.holdWrites(PREFIX);
    const object = harness.wake(storage);
    const opened = getJson(object, '/api/elements');
    await Bun.sleep(5);

    const deletion = object.fetch(
      await ownerRequest('/api/destroy', DOC_ID, {}, { method: 'POST' })
    );
    await Bun.sleep(5);
    release();

    expect((await deletion).status).toBe(200);
    await opened;
    await Bun.sleep(5);
    expect(storage.keys()).toEqual([]);
  });

  it('is gone when it was deleted, also what was still being written', async () => {
    const doc = new Y.Doc();
    drawInto(doc, 3 * MB);
    const storage = await stored(doc);
    const ws = new HibernatedSocket(DOC_ID);
    const object = harness.wake(storage, [ws]);
    const [large] = framesOf(doc, () => drawInto(doc, 3 * MB));
    const release = storage.holdWrites(PREFIX);
    await object.webSocketMessage(ws, large.buffer);

    const deletion = object.fetch(
      await ownerRequest('/api/destroy', DOC_ID, {}, { method: 'POST' })
    );
    await Bun.sleep(5);
    release();

    expect((await deletion).status).toBe(200);
    await Bun.sleep(5);
    expect(storage.keys()).toEqual([]);
  });
});
