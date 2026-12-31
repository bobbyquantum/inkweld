import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { getDatabase } from '../src/db/index';
import { projects } from '../src/db/schema/index';
import { yjsService } from '../src/services/yjs.service';
import { COPY_PROJECT_ID_PARAM } from '../src/utils/sync-client-gate';
import { WS_CLOSE_FORBIDDEN, WS_CLOSE_OTHER_PROJECT } from '../src/utils/ws-close-codes';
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
 * An address can be given to another project, and a device finds its copy by
 * the address. The Bun sync route refuses a client whose copy is of another
 * project than the one that is there now, before the document is opened.
 */
describe('Yjs WebSocket route with the copy of another project', () => {
  let baseUrl = '';
  let owner: WsFixture;
  let stranger: WsFixture;
  let projectId = '';
  const open: CollectedSocket[] = [];

  beforeAll(async () => {
    ({ baseUrl } = await startTestServer());
    await enablePasswordLoginForTests();
    owner = await createWsFixture(baseUrl, 'copyowner', 'novel');
    stranger = await createWsFixture(baseUrl, 'copystranger', 'other');
    const [project] = await getDatabase()
      .select()
      .from(projects)
      .where(eq(projects.userId, owner.userId));
    projectId = project.id;
  });

  afterAll(async () => {
    await removeWsFixture(owner, open);
    await removeWsFixture(stranger, []);
    await stopTestServer();
  });

  async function signIn(
    copyOf: string | undefined,
    { token, documentId = owner.documentId }: { token: string; documentId?: string }
  ): Promise<CollectedSocket> {
    const query = copyOf === undefined ? {} : { [COPY_PROJECT_ID_PARAM]: copyOf };
    const socket = await connectYjsSocket(baseUrl, documentId, query);
    open.push(socket);
    socket.ws.send(token);
    await waitForSocket(() => socket.texts.length > 0);
    return socket;
  }

  it('syncs a copy of the project at the address, and a client that names none', async () => {
    const named = await signIn(projectId, owner);
    const unnamed = await signIn(undefined, owner);
    expect([named.texts, unnamed.texts]).toEqual([['authenticated'], ['authenticated']]);
  });

  it('refuses the copy of a project that had the address before', async () => {
    // A document that no accepted socket opens, so that opening it would show
    const documentId = owner.documentId.replace('elements', 'chapter-of-the-old-one');
    const socket = await signIn('00000000-0000-4000-8000-000000000000', {
      token: owner.token,
      documentId,
    });

    const closed = await socket.closed;
    expect({ code: closed.code, texts: socket.texts }).toEqual({
      code: WS_CLOSE_OTHER_PROJECT,
      texts: ['access-denied:other-project'],
    });
    const { docs } = yjsService as unknown as { docs: Map<string, unknown> };
    expect(docs.has(documentId) || docs.has(`${documentId}/`)).toBe(false);
  });

  it('does not tell somebody without access whether an id is right', async () => {
    const guesses = await Promise.all(
      [projectId, 'a-wrong-guess'].map(async (guess) => {
        const socket = await signIn(guess, { token: stranger.token });
        return { code: (await socket.closed).code, texts: socket.texts };
      })
    );
    const refused = { code: WS_CLOSE_FORBIDDEN, texts: ['access-denied:forbidden'] };
    expect(guesses).toEqual([refused, refused]);
  });
});
