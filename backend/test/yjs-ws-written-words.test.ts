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
import { and, eq } from 'drizzle-orm';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import { getDatabase } from '../src/db/index';
import {
  activityEvents,
  projectCollaborators,
  projects,
  writingSessions,
} from '../src/db/schema/index';
import { fileStorageService } from '../src/services/file-storage.service';
import { writingSessionService } from '../src/services/writing-session.service';
import { yjsService } from '../src/services/yjs.service';
import { SESSION_RECHECK_MS } from '../src/utils/session-validity';
import { enablePasswordLoginForTests, startTestServer, stopTestServer } from './server-test-helper';
import {
  connectYjsSocket,
  createWsFixture,
  removeWsFixture,
  waitForSocket,
  type CollectedSocket,
  type WsFixture,
} from './ws-test-helper';

/**
 * On the Bun route, the words that come over a socket go into the statistics
 * of whoever sends them, once the socket closes or after a quarter of an hour.
 */

const ALICE = 'wordswsalice';
const TOMAS = 'wordswstomas';
const SLUG = 'words-ws';
const CHAPTER = 'chapter-1';
const QUARTER_MS = 15 * 60 * 1000;

/** Somebody at a device: a socket, and the copy of the document behind it. */
class Device {
  private readonly copy = new Y.Doc();

  constructor(readonly socket: CollectedSocket) {
    this.copy.on('update', (update: Uint8Array) => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.writeUpdate(encoder, update);
      socket.ws.send(encoding.toUint8Array(encoder));
    });
  }

  write(words: string): void {
    const paragraph = new Y.XmlElement('paragraph');
    paragraph.push([new Y.XmlText(words)]);
    this.copy.getXmlFragment('prosemirror').push([paragraph]);
  }

  addToTree(id: string, name: string): void {
    this.copy.getArray('elements').push([{ id, name, type: 'ITEM', level: 0 }]);
  }

  /** Wait until the server has everything that was sent: it answers in order. */
  async settled(): Promise<void> {
    const answered = new Promise((resolve) => {
      this.socket.ws.addEventListener('message', resolve, { once: true });
    });
    this.socket.ws.send(new Uint8Array([0, 0, 1, 0]));
    await answered;
  }

  async close(): Promise<void> {
    this.socket.ws.close();
    await this.socket.closed;
  }
}

describe('words written over the sockets of the Bun route', () => {
  let baseUrl = '';
  let alice: WsFixture;
  let tomas: WsFixture;
  let projectId = '';
  let slug = SLUG;
  const open: CollectedSocket[] = [];
  /** What the server does every five minutes for each open socket. */
  let rechecks: (() => void)[];
  let intervals: { mockRestore(): void };

  beforeAll(async () => {
    ({ baseUrl } = await startTestServer());
    await enablePasswordLoginForTests();
    alice = await createWsFixture(baseUrl, ALICE, SLUG);
    tomas = await createWsFixture(baseUrl, TOMAS, `${SLUG}-own`);

    const db = getDatabase();
    const [project] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.userId, alice.userId), eq(projects.slug, SLUG)));
    projectId = project.id;
    await db.insert(projectCollaborators).values({
      projectId,
      userId: tomas.userId,
      collaboratorType: 'user',
      role: 'editor',
      status: 'accepted',
      invitedBy: alice.userId,
      invitedAt: Date.now(),
    });
    const tree = await connect(alice, 'elements');
    tree.addToTree('folder-1', 'Part One');
    tree.addToTree(CHAPTER, 'The Storm');
    await tree.settled();
    await tree.close();
  });

  beforeEach(() => {
    rechecks = [];
    const setRealInterval = globalThis.setInterval;
    intervals = spyOn(globalThis, 'setInterval').mockImplementation(((
      run: () => void,
      ms: number
    ) => {
      if (ms === SESSION_RECHECK_MS) rechecks.push(run);
      return setRealInterval(run, ms);
    }) as never);
  });

  afterEach(async () => {
    intervals.mockRestore();
    setSystemTime();
    const db = getDatabase();
    await db.delete(writingSessions).where(eq(writingSessions.projectId, projectId));
    await db.delete(activityEvents).where(eq(activityEvents.projectId, projectId));
  });

  afterAll(async () => {
    await askForProject('DELETE');
    await removeWsFixture(alice, open);
    await removeWsFixture(tomas, []);
    await stopTestServer();
  });

  /** Open a document of Alice's project for this person, with its id as the app sends it. */
  async function connect({ token }: WsFixture, documentName = CHAPTER): Promise<Device> {
    const socket = await connectYjsSocket(baseUrl, `${ALICE}:${slug}:${documentName}/`);
    open.push(socket);
    socket.ws.send(token);
    await waitForSocket(() => socket.texts.includes('authenticated'));
    return new Device(socket);
  }

  /** Let Alice change or delete her project. */
  async function askForProject(method: string, body = {}): Promise<void> {
    const response = await fetch(`${baseUrl}/api/v1/projects/${ALICE}/${slug}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${alice.token}` },
      body: JSON.stringify(body),
    });
    expect(response.ok).toBe(true);
  }

  const readRows = () =>
    getDatabase()
      .select()
      .from(writingSessions)
      .where(eq(writingSessions.projectId, projectId))
      .orderBy(writingSessions.sessionEnd);

  /** Who has written how many words, once this many stretches are recorded. */
  async function recorded(count: number): Promise<[string, number | null][]> {
    const waitForRows = async (triesLeft: number): ReturnType<typeof readRows> => {
      const rows = await readRows();
      if (rows.length >= count || triesLeft === 0) return rows;
      await Bun.sleep(10);
      return waitForRows(triesLeft - 1);
    };
    const names = { [alice.userId]: 'alice', [tomas.userId]: 'tomas' };
    return (await waitForRows(300)).map(({ userId, wordsDelta }) => [names[userId], wordsDelta]);
  }

  it('are recorded for whoever sent them, and not for somebody who reads along', async () => {
    const [writing, reading] = [await connect(alice), await connect(tomas)];
    writing.write('The lamp was out.');
    await writing.settled();
    await reading.close();
    writing.write('Nobody saw it.');
    await writing.close();

    expect(await recorded(1)).toEqual([['alice', 7]]);
    const feed = await getDatabase()
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.projectId, projectId));
    expect(feed.filter(({ eventType }) => eventType === 'document_edit')).toEqual([
      expect.objectContaining({
        userId: alice.userId,
        entityId: CHAPTER,
        entityName: 'The Storm',
        metadata: expect.objectContaining({ wordsDelta: 7 }),
      }),
    ]);
  });

  it('count once for somebody who has the chapter open on two devices', async () => {
    const [desk, phone] = [await connect(alice), await connect(alice)];
    desk.write('The lamp was out.');
    await desk.settled();
    phone.write('Nobody saw it.');
    await phone.settled();
    desk.write('She waited for them all night.');
    await phone.close();
    await desk.close();

    const words = (await recorded(2)).map(([, delta]) => delta);
    expect(words.toSorted((a = 0, b = 0) => Number(a) - Number(b))).toEqual([3, 10]);
  });

  it('are recorded after a quarter of an hour, though the chapter stays open', async () => {
    const start = Date.now();
    const device = await connect(alice);
    device.write('The lamp was out.');
    await device.settled();
    expect(rechecks).toHaveLength(1);
    const [recheck] = rechecks;
    recheck();
    await Bun.sleep(20);
    expect(await recorded(0)).toEqual([]);

    setSystemTime(start + QUARTER_MS + 5000);
    recheck();
    expect(await recorded(1)).toEqual([['alice', 4]]);
    expect(device.socket.ws.readyState).toBe(WebSocket.OPEN);

    device.write('Nobody saw it.');
    await device.close();
    expect(await recorded(2)).toEqual([
      ['alice', 4],
      ['alice', 3],
    ]);
  });

  it('go on to everybody when they can’t be recorded', async () => {
    const record = spyOn(writingSessionService, 'record');
    record.mockRejectedValueOnce(new Error('The disk is full'));
    const [writing, reading] = [await connect(alice), await connect(tomas)];
    writing.write('The lamp was out.');
    await writing.close();
    await reading.settled();
    reading.write('Nobody saw it.');
    await reading.close();

    expect(await recorded(1)).toEqual([['tomas', 3]]);
    expect(record).toHaveBeenCalledTimes(2);
    record.mockRestore();
  });

  it('are recorded when the project gets a new address', async () => {
    const getElements = spyOn(yjsService, 'getElements');
    const device = await connect(tomas);
    device.write('The lamp was out.');
    await device.settled();

    const newSlug = `${SLUG}-moved`;
    // From a run that was cut off
    await fileStorageService.deleteProjectDirectory(ALICE, newSlug);
    await askForProject('PUT', { slug: newSlug });
    slug = newSlug;
    await device.socket.closed;

    expect(await recorded(1)).toEqual([['tomas', 4]]);
    // Looking for the chapter's name at the old address would make a store there
    expect(getElements).not.toHaveBeenCalled();
    getElements.mockRestore();
  });
});
