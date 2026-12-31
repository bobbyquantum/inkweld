import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { writeElementRows } from '@inkweld/project-library';
import * as Y from 'yjs';
import { activityService } from '../src/services/activity.service';
import { StorageDouble } from './do-storage-double';
import {
  HibernatedSocket,
  ownerRequest,
  ownerToken,
  type ProjectObject,
  sendChange,
  yjsDoHarness,
} from './yjs-do-harness';

/**
 * Who adds, renames or deletes an element stands in the project's activity
 * feed. The object sleeps after a few seconds without a message while the
 * sockets stay open, so most changes wake it up.
 */

const TREE = 'alice:proj:elements';
const TOMAS = { userId: 'tomas-1', username: 'tomas' };

interface Row {
  id: string;
  name: string;
  type: string;
  order: number;
}

/** The tree with one chapter for each name, `chapter-1` first. */
function writeTree(doc: Y.Doc, ...names: string[]): void {
  const rows = names.map((name, order) => ({
    id: `chapter-${order + 1}`,
    name,
    type: 'ITEM',
    order,
  }));
  doc.transact(() => writeElementRows<Row>(doc.getArray('elements'), rows));
}

describe('the activity feed of a project on Cloudflare', () => {
  let harness: Awaited<ReturnType<typeof yjsDoHarness>>;
  let recordSpy: ReturnType<typeof spyOn<typeof activityService, 'record'>>;
  let storage: StorageDouble;
  let copy: Y.Doc;

  beforeAll(async () => {
    harness = await yjsDoHarness();
    recordSpy = spyOn(activityService, 'record').mockResolvedValue(undefined);
  });

  beforeEach(() => {
    recordSpy.mockClear();
    storage = new StorageDouble();
    copy = new Y.Doc();
  });

  afterAll(() => {
    recordSpy.mockRestore();
    harness.restore();
  });

  /** Send a new tree over this socket. */
  const send = (object: ProjectObject, ws: HibernatedSocket, ...names: string[]) =>
    sendChange(object, ws, copy, () => writeTree(copy, ...names));

  const feed = () =>
    recordSpy.mock.calls.map(([, { projectId, userId, eventType, entityName }]) => [
      projectId,
      userId,
      eventType,
      entityName,
    ]);

  it('goes on after the object has slept', async () => {
    const [alice, tomas] = [new HibernatedSocket(TREE), new HibernatedSocket(TREE, TOMAS)];
    const wake = () => harness.wake(storage, [alice, tomas]);
    await send(wake(), alice, 'The Storm', 'The Lamp');
    await send(wake(), tomas, 'The Storm', 'The Lamp Goes Out');
    await send(wake(), alice, 'The Storm');

    expect(feed()).toEqual([
      ['project-1', 'owner-1', 'element_created', 'The Storm'],
      ['project-1', 'owner-1', 'element_created', 'The Lamp'],
      ['project-1', 'tomas-1', 'element_renamed', 'The Lamp Goes Out'],
      ['project-1', 'owner-1', 'element_deleted', 'The Lamp Goes Out'],
    ]);
  });

  it('knows who has just signed in', async () => {
    const alice = new HibernatedSocket(TREE, { authenticated: false, projectDbId: undefined });
    const object = harness.wake(storage, [alice]);
    await object.webSocketMessage(alice, await ownerToken());
    await send(object, alice, 'The Storm');

    expect(feed()).toEqual([['project-1', 'owner-1', 'element_created', 'The Storm']]);
  });

  it('doesn’t give the next person what an assistant has done', async () => {
    const alice = new HibernatedSocket(TREE);
    const object = harness.wake(storage, [alice]);
    await send(object, alice, 'The Storm');
    recordSpy.mockClear();

    writeTree(copy, 'Prologue', 'An Epilogue');
    const yUpdate = Buffer.from(Y.encodeStateAsUpdate(copy)).toString('base64');
    const body = JSON.stringify({ yUpdate });
    const request = await ownerRequest('/api/document', TREE, {}, { method: 'POST', body });
    expect((await object.fetch(request)).status).toBe(200);
    // The assistant's tool records this itself.
    expect(feed()).toEqual([]);

    await send(object, alice, 'Prologue', 'Epilogue');
    expect(feed()).toEqual([['project-1', 'owner-1', 'element_renamed', 'Epilogue']]);
  });
});
