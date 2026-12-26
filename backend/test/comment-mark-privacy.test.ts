import { afterAll, afterEach, beforeAll, describe, expect, it, mock, spyOn } from 'bun:test';
import { and, eq } from 'drizzle-orm';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import { getDatabase } from '../src/db/index';
import { projects } from '../src/db/schema/index';
import {
  clearCommentMarkText,
  findCommentAnchors,
  updateCommentMarks,
} from '../src/mcp/tools/comment-marks';
import { projectService } from '../src/services/project.service';
import { yjsService } from '../src/services/yjs.service';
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
 * Older versions cached a comment's author and the start of its text in the
 * document's comment mark. A public reader is sent the whole document, so
 * that text must be gone from it, history included, before a reader of a
 * project with hidden comments syncs.
 */

mock.module('cloudflare:workers', () => ({
  DurableObject: class DurableObjectStub {
    ctx: unknown;
    env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

const THREAD_ID = '11111111-1111-4111-8111-111111111111';
const LOCAL_ID = '22222222-2222-4222-8222-222222222222';
const AUTHOR = 'Private Author Name';
const PREVIEW = 'legal says cut this chapter';
const LOCAL_TEXT = 'offline note';
/** Where the text of a worldbuilding element's prose tab is kept. */
const PROSE_TAB = 'prose:back%20story';

/** Write a paragraph with a stored comment as older versions marked it. */
function addOldComment(doc: Y.Doc, fragment = 'prosemirror'): void {
  const text = new Y.XmlText();
  text.insert(0, 'Commented words', {
    'comment--abc': {
      commentId: THREAD_ID,
      authorName: AUTHOR,
      preview: PREVIEW,
      messageCount: 3,
      resolved: false,
      createdAt: 1,
      localOnly: false,
      messages: null,
    },
  });
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.insert(0, [text]);
  doc.getXmlFragment(fragment).insert(0, [paragraph]);
}

/** Write a paragraph with a comment that exists only in its mark. */
function addLocalComment(doc: Y.Doc): void {
  const text = new Y.XmlText();
  text.insert(0, 'Other words', {
    comment: {
      commentId: LOCAL_ID,
      authorName: 'Bobby',
      preview: LOCAL_TEXT,
      messageCount: 1,
      resolved: false,
      localOnly: true,
      messages: JSON.stringify([{ id: 'm', authorName: 'Bobby', text: LOCAL_TEXT }]),
    },
  });
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.insert(0, [text]);
  doc.getXmlFragment('prosemirror').insert(0, [paragraph]);
}

function holds(bytes: Uint8Array, text: string): boolean {
  return Buffer.from(bytes).includes(text);
}

function markOf(doc: Y.Doc, commentId: string, fragment = 'prosemirror') {
  return findCommentAnchors(doc.getXmlFragment(fragment)).get(commentId);
}

/** The text of the document's first paragraph, without its marks. */
function plainText(doc: Y.Doc): string {
  const paragraph = doc.getXmlFragment('prosemirror').get(0) as Y.XmlElement;
  const delta = (paragraph.get(0) as Y.XmlText).toDelta() as { insert: string }[];
  return delta.map((op) => op.insert).join('');
}

describe('clearCommentMarkText', () => {
  it('removes the author and preview from the document and what it syncs', () => {
    const doc = new Y.Doc();
    addOldComment(doc);
    expect(holds(Y.encodeStateAsUpdate(doc), PREVIEW)).toBe(true);

    expect(clearCommentMarkText(doc)).toBe(true);

    const synced = Y.encodeStateAsUpdate(doc);
    expect(holds(synced, PREVIEW)).toBe(false);
    expect(holds(synced, AUTHOR)).toBe(false);
    expect(markOf(doc, THREAD_ID)).toMatchObject({
      text: 'Commented words',
      attrs: { commentId: THREAD_ID, messageCount: 3, resolved: false },
    });
  });

  it('removes text left behind after a mark was updated or its words deleted', () => {
    const updated = new Y.Doc();
    addOldComment(updated);
    updateCommentMarks(updated, updated.getXmlFragment('prosemirror'), THREAD_ID, {
      resolved: true,
    });
    const deleted = new Y.Doc();
    addOldComment(deleted);
    const paragraph = deleted.getXmlFragment('prosemirror').get(0) as Y.XmlElement;
    (paragraph.get(0) as Y.XmlText).delete(0, 'Commented'.length);

    for (const doc of [updated, deleted]) {
      const before = plainText(doc);
      expect(holds(Y.encodeStateAsUpdate(doc), PREVIEW)).toBe(true);
      expect(clearCommentMarkText(doc)).toBe(true);
      expect(holds(Y.encodeStateAsUpdate(doc), PREVIEW)).toBe(false);
      expect(plainText(doc)).toBe(before);
    }
    expect(markOf(updated, THREAD_ID)?.attrs.resolved).toBe(true);
  });

  it('keeps other formatting and overlapping comments in place', () => {
    const doc = new Y.Doc();
    addOldComment(doc);
    const text = (doc.getXmlFragment('prosemirror').get(0) as Y.XmlElement).get(0) as Y.XmlText;
    text.format(4, 5, { strong: {} });
    text.format(2, 8, { 'comment--def': { commentId: LOCAL_ID, localOnly: true, preview: 'x' } });
    const shape = () =>
      (text.toDelta() as { insert: string; attributes?: object }[]).map((op) => [
        op.insert,
        Object.keys(op.attributes ?? {}).sort(),
      ]);
    const before = shape();
    clearCommentMarkText(doc);
    expect(shape()).toEqual(before);
    expect(holds(Y.encodeStateAsUpdate(doc), PREVIEW)).toBe(false);
  });

  it('cleans every prose tab, in a document that was only received', () => {
    const source = new Y.Doc();
    source.getMap('worldbuilding').set('name', 'Elena');
    addOldComment(source, PROSE_TAB);
    addOldComment(source, 'prose:notes');
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(source));

    expect(clearCommentMarkText(doc)).toBe(true);

    const synced = Y.encodeStateAsUpdate(doc);
    expect(holds(synced, PREVIEW)).toBe(false);
    expect(holds(synced, AUTHOR)).toBe(false);
    expect(doc.getMap('worldbuilding').get('name')).toBe('Elena');
    for (const fragment of [PROSE_TAB, 'prose:notes']) {
      expect(markOf(doc, THREAD_ID, fragment)).toMatchObject({
        text: 'Commented words',
        attrs: { messageCount: 3 },
      });
    }
    expect(clearCommentMarkText(doc)).toBe(false);
  });

  it('keeps a comment that exists only in its mark', () => {
    const doc = new Y.Doc();
    addLocalComment(doc);
    expect(clearCommentMarkText(doc)).toBe(false);
    expect(markOf(doc, LOCAL_ID)?.attrs).toMatchObject({
      authorName: 'Bobby',
      preview: LOCAL_TEXT,
    });
  });

  it('does not write to a document that is already clean', () => {
    const doc = new Y.Doc();
    addOldComment(doc);
    clearCommentMarkText(doc);
    let updates = 0;
    doc.on('update', () => updates++);
    expect(clearCommentMarkText(doc)).toBe(false);
    expect(updates).toBe(0);
  });
});

describe('public readers on the Bun route', () => {
  const OWNER = 'commentmarkowner';
  const SLUG = 'comment-marks';
  let baseUrl = '';
  let owner: WsFixture;
  const open: CollectedSocket[] = [];

  beforeAll(async () => {
    ({ baseUrl } = await startTestServer());
    await enablePasswordLoginForTests();
    owner = await createWsFixture(baseUrl, OWNER, SLUG);
  });

  afterAll(async () => {
    await removeWsFixture(owner, open);
    await stopTestServer();
  });

  /** Everything the server sends an anonymous reader who syncs `documentId`. */
  async function readAsPublic(documentId: string): Promise<Uint8Array> {
    const socket = await connectYjsSocket(baseUrl, documentId);
    open.push(socket);
    const received: Uint8Array[] = [];
    let synced = false;
    socket.ws.addEventListener('message', (event) => {
      if (typeof event.data === 'string') return;
      const bytes = new Uint8Array(event.data as ArrayBuffer);
      received.push(bytes);
      const decoder = decoding.createDecoder(bytes);
      if (decoding.readVarUint(decoder) === 0 && decoding.readVarUint(decoder) === 1) synced = true;
    });
    socket.ws.send('public-view');
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, 0);
    syncProtocol.writeSyncStep1(encoder, new Y.Doc());
    // Sent before `authenticated`, so the server answers it from its queue.
    socket.ws.send(encoding.toUint8Array(encoder));
    await waitForSocket(() => synced);
    return Buffer.concat(received);
  }

  async function share(publicComments: boolean): Promise<void> {
    await getDatabase()
      .update(projects)
      .set({ isPublic: true, publicComments })
      .where(and(eq(projects.userId, owner.userId), eq(projects.slug, SLUG)));
  }

  it('sends no comment text while comments are hidden', async () => {
    const documentId = `${OWNER}:${SLUG}:hidden/`;
    addOldComment((await yjsService.getDocument(documentId)).doc);
    await share(false);

    const received = await readAsPublic(documentId);
    expect(holds(received, 'Commented words')).toBe(true);
    expect(holds(received, PREVIEW)).toBe(false);
    expect(holds(received, AUTHOR)).toBe(false);
  });

  it('sends no comment text of a prose tab while comments are hidden', async () => {
    const documentId = `${OWNER}:${SLUG}:hidden-tab/`;
    addOldComment((await yjsService.getDocument(documentId)).doc, PROSE_TAB);
    await share(false);

    const received = await readAsPublic(documentId);
    expect(holds(received, 'Commented words')).toBe(true);
    expect(holds(received, PREVIEW)).toBe(false);
    expect(holds(received, AUTHOR)).toBe(false);
  });

  it('leaves the document alone while comments are shown', async () => {
    const documentId = `${OWNER}:${SLUG}:shown/`;
    addOldComment((await yjsService.getDocument(documentId)).doc);
    await share(true);
    expect(holds(await readAsPublic(documentId), PREVIEW)).toBe(true);
  });
});

describe('public readers on the Durable Object', () => {
  const spies: { mockRestore: () => void }[] = [];
  afterEach(() => {
    while (spies.length > 0) spies.pop()?.mockRestore();
  });

  /** Run the check made between loading the document and syncing a socket. */
  async function admit(isPublicViewer: boolean, publicComments: boolean): Promise<Y.Doc> {
    const { YjsProject } = await import('../src/durable-objects/yjs-project.do');
    const doc = new Y.Doc();
    addOldComment(doc);
    addOldComment(doc, PROSE_TAB);
    spies.push(
      spyOn(projectService, 'findById').mockResolvedValue({
        isPublic: true,
        publicComments,
      } as never)
    );
    const check = (
      YjsProject.prototype as unknown as {
        closeIfNoLongerPublic(...args: unknown[]): Promise<boolean>;
      }
    ).closeIfNoLongerPublic;
    expect(await check({}, {}, 'project-1', isPublicViewer, doc)).toBe(false);
    return doc;
  }

  it('clears comment text only for a public reader of hidden comments', async () => {
    const hidden = await admit(true, false);
    const shown = await admit(true, true);
    const member = await admit(false, false);
    for (const fragment of ['prosemirror', PROSE_TAB]) {
      expect(markOf(hidden, THREAD_ID, fragment)?.attrs.preview).toBe('');
      expect(markOf(shown, THREAD_ID, fragment)?.attrs.preview).toBe(PREVIEW);
      expect(markOf(member, THREAD_ID, fragment)?.attrs.preview).toBe(PREVIEW);
    }
  });
});
