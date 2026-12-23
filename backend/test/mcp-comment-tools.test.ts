/**
 * Tests for the MCP comment tools (`list_comments`, `reply_to_comment`,
 * `resolve_comment`) and for reading documents with comment marks whose
 * cached attributes hold XML-special characters (issue #1806).
 */
import { describe, it, expect, afterEach, spyOn } from 'bun:test';
import * as Y from 'yjs';
import { yjsService } from '../src/services/yjs.service';
import { activityService } from '../src/services/activity.service';
import { commentService } from '../src/services/comment.service';
import '../src/mcp';
import { handleMcpRequest } from '../src/mcp/mcp.handler';
import { MCP_PROTOCOL_VERSION, META_KEYS } from '../src/mcp/mcp.types';
import { MCP_PERMISSIONS } from '../src/mcp/mcp-permissions';
import { findCommentAnchors, updateCommentMarks } from '../src/mcp/tools/comment-marks';
import { yjsFragmentToXml } from '../src/utils/xml-utils';

const READ = [MCP_PERMISSIONS.READ_ELEMENTS];
const WRITE = [MCP_PERMISSIONS.READ_ELEMENTS, MCP_PERMISSIONS.WRITE_ELEMENTS];

interface ToolJson {
  error?: { message: string };
  result?: {
    content?: { text: string }[];
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
  };
}

async function call(
  name: string,
  args: Record<string, unknown>,
  permissions: string[] = WRITE
): Promise<ToolJson> {
  const mcpContext = {
    type: 'oauth',
    userId: 'u1',
    username: 'alice',
    grants: [
      { projectId: 'id-novel', username: 'alice', slug: 'novel', role: 'editor', permissions },
    ],
  };
  const body = {
    jsonrpc: '2.0',
    method: 'tools/call',
    id: 1,
    params: {
      name,
      arguments: { project: 'alice/novel', ...args },
      _meta: {
        [META_KEYS.protocolVersion]: MCP_PROTOCOL_VERSION,
        [META_KEYS.clientInfo]: { name: 'test', version: '1.0.0' },
        [META_KEYS.clientCapabilities]: {},
      },
    },
  };
  const c = {
    req: { header: () => undefined, json: async () => body },
    get: (key: string) => (key === 'mcpContext' ? mcpContext : {}),
    json: (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status }),
  };
  const res = await handleMcpRequest(c as never);
  return (await res.json()) as ToolJson;
}

function textOf(json: ToolJson): string {
  return json.result?.content?.[0]?.text ?? '';
}

const THREAD_ID = '11111111-1111-4111-8111-111111111111';
const LOCAL_ID = '22222222-2222-4222-8222-222222222222';

/** A preview with a quote and then a `<`: Yjs's toString() breaks on it. */
const NASTY_PREVIEW = 'the "granite" bit <is> weird & should go';

function paragraph(text: string, marks?: Record<string, unknown>): Y.XmlElement {
  return runs([text, marks]);
}

/** A paragraph of consecutive runs, each with its own marks. */
function runs(...parts: [string, Record<string, unknown>?][]): Y.XmlElement {
  const p = new Y.XmlElement('paragraph');
  const t = new Y.XmlText();
  let index = 0;
  for (const [text, marks] of parts) {
    t.insert(index, text, marks ?? {});
    index += text.length;
  }
  p.insert(0, [t]);
  return p;
}

/** A document with a stored comment, a local-only comment and plain text around them. */
function storyDoc(): Y.Doc {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment('prosemirror');
  const intro = runs(
    ['The camp pile. '],
    [
      'Two bedrolls',
      {
        'comment--abc': {
          commentId: THREAD_ID,
          preview: NASTY_PREVIEW,
          messageCount: 1,
          resolved: false,
          localOnly: false,
          messages: null,
        },
      },
    ]
  );
  fragment.insert(0, [
    intro,
    paragraph('They did not speak.', {
      comment: {
        commentId: LOCAL_ID,
        authorName: 'Bobby',
        localOnly: true,
        resolved: false,
        messages: JSON.stringify([{ id: 'm', authorName: 'Bobby', text: 'offline note' }]),
      },
    }),
    paragraph('The rest of the story.'),
    paragraph('The end.'),
  ]);
  return doc;
}

const elements = [{ id: 'doc-1', name: 'Fold', type: 'ITEM', parentId: null, level: 0, order: 0 }];

const storedThread = {
  id: THREAD_ID,
  documentId: 'alice:novel:doc-1',
  projectId: 'id-novel',
  authorId: 'u1',
  authorName: 'Bobby',
  authorUsername: 'bobby',
  resolved: false,
  resolvedBy: null,
  resolvedAt: null,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  messages: [
    {
      id: 'msg-1',
      threadId: THREAD_ID,
      authorId: 'u1',
      authorName: 'Bobby',
      authorUsername: 'bobby',
      text: 'A'.repeat(150),
      createdAt: 1_700_000_000_000,
      editedAt: null,
    },
    {
      id: 'msg-2',
      threadId: THREAD_ID,
      authorId: 'u1',
      authorName: 'Bobby',
      authorUsername: 'bobby',
      text: NASTY_PREVIEW,
      createdAt: 1_700_000_001_000,
      editedAt: null,
    },
  ],
};

const spies: Array<{ mockRestore: () => void }> = [];
afterEach(() => {
  while (spies.length > 0) spies.pop()?.mockRestore();
});

function seed(doc = storyDoc()) {
  spies.push(spyOn(yjsService, 'getElements').mockResolvedValue(elements as never));
  spies.push(
    spyOn(yjsService, 'getDocument').mockImplementation(((docId: string) =>
      docId === 'alice:novel:doc-1/'
        ? Promise.resolve({ doc })
        : Promise.reject(new Error(`unexpected doc ${docId}`))) as never)
  );
  const activity = spyOn(activityService, 'record').mockResolvedValue(undefined);
  spies.push(activity);
  return { doc, activity };
}

function commentAttrs(doc: Y.Doc, commentId: string): Record<string, unknown> | undefined {
  return findCommentAnchors(doc.getXmlFragment('prosemirror')).get(commentId)?.attrs;
}

describe('reading documents with comment marks (#1806)', () => {
  it('serializes mark attributes escaped, unlike Y.XmlFragment.toString()', () => {
    const fragment = storyDoc().getXmlFragment('prosemirror');
    expect(fragment.toString()).toContain(`preview="${NASTY_PREVIEW}"`);
    const xml = yjsFragmentToXml(fragment);
    expect(xml).toContain('preview="the &quot;granite&quot; bit &lt;is> weird &amp; should go"');
  });

  it('returns the whole document as markdown when a comment preview has a quote and a <', async () => {
    seed();
    const json = await call(
      'get_document_content',
      { elementId: 'doc-1', format: 'markdown' },
      READ
    );
    const md = textOf(json);
    expect(md).toContain('Two bedrolls');
    expect(md).toContain('They did not speak.');
    expect(md).toContain('The rest of the story.');
    expect(md).toContain('The end.');
  });

  it('returns well-formed XML that keeps the preview', async () => {
    seed();
    const json = await call('get_document_content', { elementId: 'doc-1' }, READ);
    expect(textOf(json)).toContain('&quot;granite&quot;');
    expect(textOf(json)).toContain('<paragraph>The end.</paragraph>');
  });
});

describe('comment marks helpers', () => {
  it('joins runs split by formatting as they read, and separate stretches with a space', () => {
    const doc = new Y.Doc();
    const comment = { comment: { commentId: 'c' } };
    doc
      .getXmlFragment('prosemirror')
      .insert(0, [
        runs(['bed', comment], ['rolls', { ...comment, bold: {} }], [' and '], ['more', comment]),
        paragraph('next para', comment),
      ]);
    expect(findCommentAnchors(doc.getXmlFragment('prosemirror')).get('c')?.text).toBe(
      'bedrolls more next para'
    );
  });

  it('finds anchors under both the plain and the hashed mark name', () => {
    const anchors = findCommentAnchors(storyDoc().getXmlFragment('prosemirror'));
    expect(anchors.get(THREAD_ID)?.text).toBe('Two bedrolls');
    expect(anchors.get(LOCAL_ID)?.text).toBe('They did not speak.');
  });

  it('updates every run of a mark and leaves the text alone', () => {
    const doc = storyDoc();
    const fragment = doc.getXmlFragment('prosemirror');
    expect(updateCommentMarks(doc, fragment, THREAD_ID, { resolved: true })).toBe(1);
    expect(commentAttrs(doc, THREAD_ID)).toMatchObject({ resolved: true, preview: '' });
    expect(commentAttrs(doc, LOCAL_ID)?.resolved).toBe(false);
    expect(fragment.toString()).toContain('The camp pile. ');
    expect(updateCommentMarks(doc, fragment, 'missing', { resolved: true })).toBe(0);
  });

  it('keeps the text of a local-only comment, which has no other store', () => {
    const doc = storyDoc();
    const fragment = doc.getXmlFragment('prosemirror');
    updateCommentMarks(doc, fragment, LOCAL_ID, { resolved: true });
    expect(commentAttrs(doc, LOCAL_ID)).toMatchObject({ resolved: true, authorName: 'Bobby' });
  });
});

describe('list_comments', () => {
  it('returns every message in full, the anchored text and local-only comments', async () => {
    seed();
    const list = spyOn(commentService, 'listByDocumentId').mockResolvedValue([
      storedThread,
    ] as never);
    spies.push(list);

    const json = await call('list_comments', { elementId: 'doc-1' }, READ);
    expect(json.result?.isError).toBeUndefined();
    expect(list).toHaveBeenCalledWith(expect.anything(), 'id-novel', 'alice:novel:doc-1');
    const out = json.result?.structuredContent as {
      threadCount: number;
      threads: Record<string, unknown>[];
    };
    expect(out.threadCount).toBe(2);
    const [stored, local] = out.threads;
    expect(stored).toMatchObject({ threadId: THREAD_ID, anchoredText: 'Two bedrolls' });
    expect((stored.messages as { text: string }[]).map((m) => m.text)).toEqual([
      'A'.repeat(150),
      NASTY_PREVIEW,
    ]);
    expect(local).toMatchObject({
      threadId: LOCAL_ID,
      localOnly: true,
      anchoredText: 'They did not speak.',
      messages: [{ id: 'm', authorName: 'Bobby', text: 'offline note' }],
    });
  });

  it('filters by status', async () => {
    seed();
    spies.push(
      spyOn(commentService, 'listByDocumentId').mockResolvedValue([
        { ...storedThread, resolved: true, resolvedAt: 1_700_000_002_000 },
      ] as never)
    );
    const open = await call('list_comments', { elementId: 'doc-1', status: 'open' }, READ);
    expect((open.result?.structuredContent as { threadCount: number }).threadCount).toBe(1);
    const resolved = await call('list_comments', { elementId: 'doc-1', status: 'resolved' }, READ);
    const threads = (resolved.result?.structuredContent as { threads: { threadId: string }[] })
      .threads;
    expect(threads.map((t) => t.threadId)).toEqual([THREAD_ID]);
  });

  it('rejects an unknown element and a bad status', async () => {
    seed();
    expect(textOf(await call('list_comments', { elementId: 'nope' }, READ))).toContain(
      'element "nope" not found'
    );
    expect(
      textOf(await call('list_comments', { elementId: 'doc-1', status: 'closed' }, READ))
    ).toContain('status must be');
  });
});

describe('reply_to_comment', () => {
  it('adds the reply, records activity and refreshes the mark cache', async () => {
    const { doc, activity } = seed();
    spies.push(spyOn(commentService, 'findById').mockResolvedValue(storedThread as never));
    const add = spyOn(commentService, 'addMessage').mockResolvedValue({
      ...storedThread.messages[1],
      id: 'msg-3',
    } as never);
    spies.push(add);
    const reply = 'Done: I cut the granite. '.repeat(6);
    spies.push(
      spyOn(commentService, 'getThread').mockResolvedValue({
        ...storedThread,
        messages: [
          ...storedThread.messages,
          { ...storedThread.messages[1], id: 'msg-3', text: reply.trim() },
        ],
      } as never)
    );

    const json = await call('reply_to_comment', { threadId: THREAD_ID, text: reply });
    expect(json.result?.isError).toBeUndefined();
    expect(add).toHaveBeenCalledWith(expect.anything(), {
      threadId: THREAD_ID,
      authorId: 'u1',
      text: reply.trim(),
    });
    expect(activity).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ eventType: 'comment_reply_added', entityId: THREAD_ID })
    );
    expect(json.result?.structuredContent).toMatchObject({ messageCount: 3, markUpdated: true });
    expect(commentAttrs(doc, THREAD_ID)).toMatchObject({
      messageCount: 3,
      authorName: '',
      preview: '',
    });
  });

  it('refuses a thread from another project, empty text, and read-only grants', async () => {
    seed();
    spies.push(
      spyOn(commentService, 'findById').mockResolvedValue({
        ...storedThread,
        projectId: 'other',
      } as never)
    );
    expect(textOf(await call('reply_to_comment', { threadId: THREAD_ID, text: 'hi' }))).toContain(
      'not found in this project'
    );
    const readOnly = await call('reply_to_comment', { threadId: THREAD_ID, text: 'hi' }, READ);
    expect(readOnly.error?.message ?? textOf(readOnly)).toMatch(/write:elements|permission/i);
  });

  it('refuses empty text', async () => {
    seed();
    spies.push(spyOn(commentService, 'findById').mockResolvedValue(storedThread as never));
    expect(textOf(await call('reply_to_comment', { threadId: THREAD_ID, text: '  ' }))).toContain(
      'text must be'
    );
  });
});

describe('reply_to_comment (cache refresh)', () => {
  it('caches the stored message count, including replies made meanwhile, and no text', async () => {
    const { doc } = seed();
    spies.push(spyOn(commentService, 'findById').mockResolvedValue(storedThread as never));
    spies.push(spyOn(commentService, 'addMessage').mockResolvedValue({ id: 'msg-3' } as never));
    // Another reply landed after this one.
    spies.push(
      spyOn(commentService, 'getThread').mockResolvedValue({
        ...storedThread,
        messages: [
          ...storedThread.messages,
          { ...storedThread.messages[1], id: 'msg-3', text: 'mine' },
          { ...storedThread.messages[1], id: 'msg-4', text: 'theirs, later' },
        ],
      } as never)
    );

    await call('reply_to_comment', { threadId: THREAD_ID, text: 'mine' });
    expect(commentAttrs(doc, THREAD_ID)).toMatchObject({
      messageCount: 4,
      preview: '',
    });
  });

  it('still reports the reply as sent when reading the thread back fails', async () => {
    seed();
    spies.push(spyOn(commentService, 'findById').mockResolvedValue(storedThread as never));
    spies.push(spyOn(commentService, 'addMessage').mockResolvedValue({ id: 'msg-3' } as never));
    spies.push(spyOn(commentService, 'getThread').mockRejectedValue(new Error('db down')));

    const json = await call('reply_to_comment', { threadId: THREAD_ID, text: 'hi' });
    expect(json.result?.isError).toBeUndefined();
    expect(json.result?.structuredContent).toMatchObject({
      success: true,
      messageId: 'msg-3',
      messageCount: null,
      markUpdated: false,
    });
  });
});

/** findById reporting the thread's stored resolved state, which resolve/unresolve change. */
function statefulThread(initiallyResolved = false) {
  let resolved = initiallyResolved;
  spies.push(
    spyOn(commentService, 'findById').mockImplementation((() =>
      Promise.resolve({ ...storedThread, resolved })) as never)
  );
  const resolve = spyOn(commentService, 'resolve').mockImplementation((() => {
    resolved = true;
    return Promise.resolve();
  }) as never);
  const unresolve = spyOn(commentService, 'unresolve').mockImplementation((() => {
    resolved = false;
    return Promise.resolve();
  }) as never);
  spies.push(resolve, unresolve);
  return {
    resolve,
    unresolve,
    set: (value: boolean) => (resolved = value),
  };
}

describe('resolve_comment', () => {
  it('resolves the thread and marks the highlight resolved', async () => {
    const { doc } = seed();
    const { resolve } = statefulThread();

    const json = await call('resolve_comment', { threadId: THREAD_ID });
    expect(json.result?.isError).toBeUndefined();
    expect(resolve).toHaveBeenCalledWith(expect.anything(), THREAD_ID, 'u1');
    expect(json.result?.structuredContent).toMatchObject({ resolved: true, markUpdated: true });
    expect(commentAttrs(doc, THREAD_ID)?.resolved).toBe(true);
  });

  it('reopens with resolved: false', async () => {
    const doc = storyDoc();
    updateCommentMarks(doc, doc.getXmlFragment('prosemirror'), THREAD_ID, { resolved: true });
    seed(doc);
    const { unresolve } = statefulThread(true);

    const json = await call('resolve_comment', { threadId: THREAD_ID, resolved: false });
    expect(unresolve).toHaveBeenCalledWith(expect.anything(), THREAD_ID);
    expect(json.result?.structuredContent).toMatchObject({ resolved: false });
    expect(commentAttrs(doc, THREAD_ID)?.resolved).toBe(false);
  });

  it('still resolves the thread when the document has no mark for it', async () => {
    seed(new Y.Doc());
    statefulThread();
    const json = await call('resolve_comment', { threadId: THREAD_ID });
    expect(json.result?.structuredContent).toMatchObject({ resolved: true, markUpdated: false });
  });

  it('caches the stored state when a reopen lands between the resolve and its refresh', async () => {
    const { doc } = seed();
    const thread = statefulThread();
    thread.resolve.mockImplementation((() => {
      // A reopen from someone else wins the race to the database.
      thread.set(false);
      return Promise.resolve();
    }) as never);

    await call('resolve_comment', { threadId: THREAD_ID });
    expect(commentAttrs(doc, THREAD_ID)?.resolved).toBe(false);
  });

  it('rejects a non-boolean resolved and an unknown thread', async () => {
    seed();
    expect(
      textOf(await call('resolve_comment', { threadId: THREAD_ID, resolved: 'yes' }))
    ).toContain('resolved must be true or false');
    spies.push(spyOn(commentService, 'findById').mockResolvedValue(undefined));
    expect(textOf(await call('resolve_comment', { threadId: 'nope' }))).toContain(
      'not found in this project'
    );
  });
});
