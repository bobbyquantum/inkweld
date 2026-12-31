import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  setSystemTime,
  spyOn,
} from 'bun:test';
import * as Y from 'yjs';
import { writingSessionService, type WrittenWords } from '../src/services/writing-session.service';
import { RENAME_ROUTES } from '../src/utils/project-durable-object';
import { StorageDouble } from './do-storage-double';
import {
  framesOf,
  HibernatedSocket,
  ownerRequest,
  type ProjectObject,
  yjsDoHarness,
} from './yjs-do-harness';

/**
 * The words that come over a socket go into the statistics of whoever sends
 * them, however the socket ends. The object sleeps between two messages after a
 * few seconds, so in most cases it has forgotten the chapter by then.
 */

const TREE = 'alice:proj:elements';
const CHAPTER = 'alice:proj:chapter-1';
const TOMAS = { userId: 'tomas-1', username: 'tomas' };
const EVENING = Date.UTC(2026, 11, 24, 20);
const MINUTE_MS = 60 * 1000;
const QUARTER_MS = 15 * MINUTE_MS;

describe('words written over the sockets of a project', () => {
  let harness: Awaited<ReturnType<typeof yjsDoHarness>>;
  let recordSpy: { mockRestore(): void; mockRejectedValueOnce(error: Error): unknown };
  let recorded: (WrittenWords & { name: string | null })[];
  let storage: StorageDouble;

  beforeAll(async () => {
    harness = await yjsDoHarness();
    recordSpy = spyOn(writingSessionService, 'record').mockImplementation(
      async (_db, written, elementName) => {
        recorded.push({ ...written, name: await elementName() });
      }
    );
  });

  beforeEach(async () => {
    setSystemTime(EVENING);
    harness.addresses.slugs = ['proj'];
    recorded = [];
    storage = new StorageDouble();
    const tree = new HibernatedSocket(TREE);
    const doc = new Y.Doc();
    const chapter = { id: 'chapter-1', name: 'The Storm', type: 'ITEM', level: 0 };
    await send(harness.wake(storage, [tree]), tree, doc, () =>
      doc.getArray('elements').push([chapter])
    );
  });

  afterEach(() => setSystemTime());

  afterAll(() => {
    recordSpy.mockRestore();
    harness.restore();
  });

  /** Send what `change` does to this device's copy, and let the object store it. */
  async function send(
    object: ProjectObject,
    ws: HibernatedSocket,
    copy: Y.Doc,
    change: () => void
  ): Promise<void> {
    for (const frame of framesOf(copy, change)) await object.webSocketMessage(ws, frame.buffer);
    await Bun.sleep(1);
  }

  /** Write a paragraph on this device, and send it. */
  async function write(
    object: ProjectObject,
    ws: HibernatedSocket,
    copy: Y.Doc,
    words: string
  ): Promise<void> {
    await send(object, ws, copy, () => {
      const paragraph = new Y.XmlElement('paragraph');
      paragraph.push([new Y.XmlText(words)]);
      copy.getXmlFragment('prosemirror').push([paragraph]);
    });
  }

  /** Let the project's owner ask something of the object. */
  async function ask(
    object: ProjectObject,
    path: string,
    body: unknown = {},
    query: Record<string, string> = {}
  ): Promise<void> {
    const init = { method: 'POST', body: JSON.stringify(body) };
    const response = await object.fetch(await ownerRequest(path, CHAPTER, query, init));
    expect(response.status).toBe(200);
  }

  const lockForRename = (object: ProjectObject) =>
    ask(object, RENAME_ROUTES.lock, {}, { from: 'proj', to: 'new-name' });

  const words = () => recorded.map(({ userId, stretch }) => [userId, stretch.wordsDelta]);

  it('are recorded for whoever sent them, with the name of the chapter', async () => {
    const alice = new HibernatedSocket(CHAPTER);
    const tomas = new HibernatedSocket(CHAPTER, TOMAS);
    const object = harness.wake(storage, [alice, tomas]);
    const copy = new Y.Doc();
    await write(object, tomas, new Y.Doc(), 'He wrote this before.');
    await write(object, alice, copy, 'The lamp was out.');
    setSystemTime(EVENING + MINUTE_MS);
    await write(object, alice, copy, 'Nobody saw it.');
    await object.webSocketClose(alice);

    expect(recorded).toEqual([
      {
        projectId: 'project-1',
        elementId: 'chapter-1',
        userId: 'owner-1',
        name: 'The Storm',
        stretch: {
          startedAt: EVENING,
          changedAt: EVENING + MINUTE_MS,
          startWordCount: 4,
          endWordCount: 11,
          wordsDelta: 7,
        },
      },
    ]);
    await object.webSocketClose(tomas);
    expect(words()).toEqual([
      ['owner-1', 7],
      ['tomas-1', 4],
    ]);
  });

  it('are none for somebody who only reads along', async () => {
    const alice = new HibernatedSocket(CHAPTER);
    const tomas = new HibernatedSocket(CHAPTER, TOMAS);
    const object = harness.wake(storage, [alice, tomas]);
    // A question for what the server has, as every device asks it
    await object.webSocketMessage(tomas, new Uint8Array([0, 0, 1, 0]).buffer);
    await write(object, alice, new Y.Doc(), 'The lamp was out.');
    await object.webSocketClose(tomas);

    expect(recorded).toEqual([]);
  });

  it('are nobody’s when an assistant has written them', async () => {
    const alice = new HibernatedSocket(CHAPTER);
    const object = harness.wake(storage, [alice]);
    await write(object, alice, new Y.Doc(), 'The lamp was out.');
    await ask(object, '/api/document', {
      prosemirrorXml: '<paragraph>Three hundred words of an assistant.</paragraph>',
    });
    await object.webSocketClose(alice);

    expect(words()).toEqual([['owner-1', 4]]);
  });

  it('are known after the object has slept', async () => {
    const alice = new HibernatedSocket(CHAPTER);
    const copy = new Y.Doc();
    await write(harness.wake(storage, [alice]), alice, copy, 'The lamp was out.');
    await write(harness.wake(storage, [alice]), alice, copy, 'Nobody saw it.');
    await harness.wake(storage, [alice]).webSocketClose(alice);

    expect(recorded).toEqual([expect.objectContaining({ name: 'The Storm' })]);
    expect(recorded[0].stretch).toMatchObject({ startWordCount: 0, wordsDelta: 7 });
  });

  it('count when they came right before the socket closed', async () => {
    const alice = new HibernatedSocket(CHAPTER);
    const object = harness.wake(storage, [alice]);
    const copy = new Y.Doc();
    await write(object, alice, copy, 'The lamp was out.');
    // Held for up to a second before they are stored, like all but the first
    await Promise.all([write(object, alice, copy, 'Nobody saw it.'), object.webSocketClose(alice)]);

    expect(words()).toEqual([['owner-1', 7]]);
  });

  it('count when they came while the chapter was still being opened', async () => {
    const alice = new HibernatedSocket(CHAPTER, { authenticated: false });
    const object = harness.wake(storage, [alice]);
    const { headers } = await ownerRequest('/', CHAPTER);
    const token = headers.get('Authorization')?.replace('Bearer ', '') ?? '';
    const signedIn = object.webSocketMessage(alice, token);
    await write(object, alice, new Y.Doc(), 'The lamp was out.');
    await signedIn;
    expect(alice.sent[0]).toBe('authenticated');
    await object.webSocketClose(alice);

    expect(recorded).toEqual([
      expect.objectContaining({ projectId: 'project-1', userId: 'owner-1', name: 'The Storm' }),
    ]);
    expect(words()).toEqual([['owner-1', 4]]);
  });

  it.each([
    [
      'the writer’s role changes',
      (object: ProjectObject) =>
        ask(object, '/api/revoke', { userId: 'tomas-1', reason: 'changed' }),
    ],
    ['the project gets a new address', lockForRename],
  ])('are recorded once when %s', async (_what, end) => {
    const tomas = new HibernatedSocket(CHAPTER, TOMAS);
    const object = harness.wake(storage, [tomas]);
    await write(object, tomas, new Y.Doc(), 'The lamp was out.');
    await end(object);
    expect(tomas.closes).toHaveLength(1);
    expect(words()).toEqual([['tomas-1', 4]]);

    await object.webSocketClose(tomas);
    expect(recorded).toHaveLength(1);
  });

  it('are recorded when the session of the writer has ended', async () => {
    const tomas = new HibernatedSocket(CHAPTER, { ...TOMAS, exp: EVENING / 1000 + 60 });
    const object = harness.wake(storage, [tomas]);
    await write(object, tomas, new Y.Doc(), 'The lamp was out.');
    setSystemTime(EVENING + 5 * MINUTE_MS);
    await object.alarm();

    expect(tomas.closes).toHaveLength(1);
    expect(words()).toEqual([['tomas-1', 4]]);
  });

  it('are recorded when the socket breaks', async () => {
    const alice = new HibernatedSocket(CHAPTER);
    const object = harness.wake(storage, [alice]);
    await write(object, alice, new Y.Doc(), 'The lamp was out.');
    await object.webSocketError(alice, new Error('Network connection lost.'));

    expect(words()).toEqual([['owner-1', 4]]);
  });

  it('are forgotten with a project that is deleted', async () => {
    const alice = new HibernatedSocket(CHAPTER);
    const object = harness.wake(storage, [alice]);
    await write(object, alice, new Y.Doc(), 'The lamp was out.');
    await ask(object, '/api/destroy');
    await object.webSocketClose(alice);

    expect(recorded).toEqual([]);
    expect(storage.keys()).toEqual([]);
  });

  it('are recorded after a quarter of an hour, though the chapter stays open', async () => {
    const alice = new HibernatedSocket(CHAPTER);
    const copy = new Y.Doc();
    await write(harness.wake(storage, [alice]), alice, copy, 'The lamp was out.');
    setSystemTime(EVENING + QUARTER_MS - 1);
    await harness.wake(storage, [alice]).alarm();
    expect(recorded).toEqual([]);

    setSystemTime(EVENING + QUARTER_MS);
    await harness.wake(storage, [alice]).alarm();
    expect(words()).toEqual([['owner-1', 4]]);
    expect(alice.closes).toEqual([]);

    const object = harness.wake(storage, [alice]);
    await object.alarm();
    await write(object, alice, copy, 'Nobody saw it.');
    await object.webSocketClose(alice);
    expect(words()).toEqual([
      ['owner-1', 4],
      ['owner-1', 3],
    ]);
    expect(recorded[1].stretch).toMatchObject({ startedAt: EVENING + QUARTER_MS });
  });

  it('are recorded without a name while the project gets a new address', async () => {
    const alice = new HibernatedSocket(CHAPTER);
    await write(harness.wake(storage, [alice]), alice, new Y.Doc(), 'The lamp was out.');
    const object = harness.wake(storage, [alice]);
    await lockForRename(object);

    expect(recorded).toEqual([expect.objectContaining({ userId: 'owner-1', name: null })]);
  });

  it('are recorded with the name then when somebody has the tree open', async () => {
    const [tree, alice] = [new HibernatedSocket(TREE), new HibernatedSocket(CHAPTER)];
    const object = harness.wake(storage, [tree, alice]);
    await object.webSocketMessage(tree, new Uint8Array([0, 0, 1, 0]).buffer);
    await write(object, alice, new Y.Doc(), 'The lamp was out.');
    await lockForRename(object);

    expect(recorded).toEqual([expect.objectContaining({ name: 'The Storm' })]);
  });

  it('don’t keep a socket from closing when they can’t be recorded', async () => {
    const [alice, tomas] = [new HibernatedSocket(CHAPTER), new HibernatedSocket(CHAPTER, TOMAS)];
    const object = harness.wake(storage, [alice, tomas]);
    await write(object, alice, new Y.Doc(), 'The lamp was out.');
    recordSpy.mockRejectedValueOnce(new Error('D1 exploded'));
    await object.webSocketClose(alice);
    expect(alice.closes).toHaveLength(1);

    await write(object, tomas, new Y.Doc(), 'Nobody saw it.');
    recordSpy.mockRejectedValueOnce(new Error('D1 exploded'));
    await ask(object, '/api/revoke', { userId: 'tomas-1', reason: 'removed' });
    expect(tomas.closes).toHaveLength(1);
    expect(recorded).toEqual([]);
  });

  it('are stored when they can’t be noted at their socket', async () => {
    const [alice, tomas] = [new HibernatedSocket(CHAPTER), new HibernatedSocket(CHAPTER, TOMAS)];
    const object = harness.wake(storage, [alice, tomas]);
    alice.serializeAttachment = () => {
      throw new Error('The socket is gone');
    };
    await write(object, alice, new Y.Doc(), 'The lamp was out.');
    await write(object, tomas, new Y.Doc(), 'Nobody saw it.');
    await object.webSocketClose(tomas);

    expect(words()).toEqual([['tomas-1', 3]]);
    const state = await ownerRequest('/api/document-state', CHAPTER);
    const stored = new Y.Doc();
    Y.applyUpdate(stored, await (await harness.wake(storage, []).fetch(state)).bytes());
    // Which of the two paragraphs comes first is left to chance.
    const text = stored.getXmlFragment('prosemirror').toJSON();
    expect(text).toContain('<paragraph>The lamp was out.</paragraph>');
    expect(text).toContain('<paragraph>Nobody saw it.</paragraph>');
  });
});
