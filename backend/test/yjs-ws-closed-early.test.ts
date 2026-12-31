import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { eq } from 'drizzle-orm';
import { encodePresenceFrame, writeHello } from '@inkweld/presence';
import { getDatabase } from '../src/db/index';
import { projects } from '../src/db/schema/index';
import { presenceService } from '../src/services/presence.service';
import { projectService } from '../src/services/project.service';
import { yjsService } from '../src/services/yjs.service';
import { PUBLIC_VIEW_TOKEN } from '../src/utils/yjs-document-utils';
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
 * Signing in waits for the database and for the project's store. Somebody who
 * reloads the page in that moment has closed their socket before it is signed
 * in, and its end isn't reported again: nothing of it may stay on the server.
 */

const USERNAME = 'closedearlywsuser';
const SLUG = 'closed-early';
const PING_INTERVAL_MS = 30_000;

const hello = (sessionId: string) =>
  encodePresenceFrame((encoder) =>
    writeHello(encoder, {
      sessionId,
      user: { id: 'anyone', username: 'anyone', color: '#123456' },
      status: 'active',
      location: { kind: 'elements' },
      lastActivityAt: 1,
    })
  );

describe('Yjs WebSocket closed while it signs in', () => {
  let baseUrl = '';
  let fixture: WsFixture;
  const open: CollectedSocket[] = [];
  const handleClose = spyOn(presenceService, 'removeSocket');
  const startTimer = spyOn(globalThis, 'setInterval');

  beforeAll(async () => {
    ({ baseUrl } = await startTestServer());
    await enablePasswordLoginForTests();
    fixture = await createWsFixture(baseUrl, USERNAME, SLUG);
  });

  afterEach(() => {
    handleClose.mockClear();
    startTimer.mockClear();
  });

  afterAll(async () => {
    handleClose.mockRestore();
    startTimer.mockRestore();
    await removeWsFixture(fixture, open);
    await stopTestServer();
  });

  /** Open the project, and leave again before the server lets go of `held`. */
  const leaveWhile = async (token: string, held: { asked: () => boolean; letGo: () => void }) => {
    const socket = await connectYjsSocket(baseUrl, fixture.documentId);
    socket.ws.send(hello('left-early'));
    socket.ws.send(token);
    await waitForSocket(held.asked);
    socket.ws.close();
    await waitForSocket(() => handleClose.mock.calls.length > 0);
    held.letGo();
  };

  /** Somebody who opens the project afterwards, and stays. */
  const enter = async () => {
    const socket = await connectYjsSocket(baseUrl, fixture.documentId);
    open.push(socket);
    socket.ws.send(fixture.token);
    await waitForSocket(() => socket.texts.includes('authenticated'));
    socket.ws.send(hello('stays'));
    await waitForSocket(
      () => presenceService.getProjectSessions(`${USERNAME}:${SLUG}`)?.has('stays') ?? false
    );
    return socket;
  };

  const pings = () => startTimer.mock.calls.filter(([, delay]) => delay === PING_INTERVAL_MS);

  it('leaves nobody online who has gone while the project was loading', async () => {
    const loading = Promise.withResolvers<void>();
    const load = yjsService.getDocument.bind(yjsService);
    const getDocument = spyOn(yjsService, 'getDocument').mockImplementationOnce(async (id) => {
      await loading.promise;
      return load(id);
    });

    await leaveWhile(fixture.token, {
      asked: () => getDocument.mock.calls.length > 0,
      letGo: loading.resolve,
    });

    const { presence } = await enter();
    getDocument.mockRestore();
    expect(presence).toEqual([]);
    expect((await yjsService.getDocument(fixture.documentId)).conns.size).toBe(1);
    expect(pings()).toHaveLength(1);
  });

  it('goes on with nothing for a visitor who has gone in the last moment', async () => {
    const db = getDatabase();
    const ofFixture = eq(projects.userId, fixture.userId);
    await db.update(projects).set({ isPublic: true }).where(ofFixture);
    const looking = Promise.withResolvers<void>();
    const look = projectService.findById.bind(projectService);
    const findById = spyOn(projectService, 'findById').mockImplementationOnce(async (...args) => {
      await looking.promise;
      return look(...args);
    });

    await leaveWhile(PUBLIC_VIEW_TOKEN, {
      asked: () => findById.mock.calls.length > 0,
      letGo: looking.resolve,
    });

    await enter();
    findById.mockRestore();
    expect(pings()).toHaveLength(1);
  });
});
