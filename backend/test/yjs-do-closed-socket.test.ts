import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import * as Y from 'yjs';
import { WS_CLOSE_ACCESS_CHANGED, WS_CLOSE_FORBIDDEN } from '../src/utils/ws-close-codes';
import { StorageDouble } from './do-storage-double';
import {
  HibernatedSocket,
  ownerRequest,
  sendChange,
  yjsDoHarness,
  type ProjectObject,
} from './yjs-do-harness';

/**
 * An app answers when the server closes its socket, and is gone. A changed one
 * can keep the line open instead, and go on sending: the runtime still hands
 * over what comes.
 */

const CHAPTER = 'alice:proj:chapter-1';
const BOB = { userId: 'bob-1', username: 'bob' };

describe('a socket that the project’s object has closed', () => {
  let harness: Awaited<ReturnType<typeof yjsDoHarness>>;
  let storage: StorageDouble;
  let object: ProjectObject;
  let alice: HibernatedSocket;
  let bob: HibernatedSocket;
  let copy: Y.Doc;

  beforeAll(async () => {
    harness = await yjsDoHarness();
  });

  afterAll(() => {
    harness.restore();
  });

  const sleep = () => {
    object = harness.wake(storage, [alice, bob]);
  };

  const write = (words: string) =>
    sendChange(object, bob, copy, () => copy.getText('chapter').insert(0, words));

  const stored = async () => {
    sleep();
    const answer = await object.fetch(await ownerRequest('/api/document-state', CHAPTER));
    const doc = new Y.Doc();
    Y.applyUpdate(doc, new Uint8Array(await answer.arrayBuffer()));
    return doc.getText('chapter').toJSON();
  };

  beforeEach(async () => {
    storage = new StorageDouble();
    alice = new HibernatedSocket(CHAPTER);
    bob = new HibernatedSocket(CHAPTER, BOB);
    copy = new Y.Doc();
    sleep();
    await write('Allowed.');
  });

  it.each([
    { reason: 'removed', code: WS_CLOSE_FORBIDDEN },
    { reason: 'changed', code: WS_CLOSE_ACCESS_CHANGED },
  ])('writes no more once access was $reason, not even after a sleep', async ({ reason, code }) => {
    const body = JSON.stringify({ userId: BOB.userId, reason });
    await object.fetch(await ownerRequest('/api/revoke', CHAPTER, {}, { method: 'POST', body }));
    expect(bob.closes[0].code).toBe(code);
    const told = alice.sent.length;

    await write('At once. ');
    sleep();
    await write('Later. ');

    expect(alice.sent).toHaveLength(told);
    expect(await stored()).toBe('Allowed.');
  });
});
