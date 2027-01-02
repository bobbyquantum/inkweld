import {
  HttpClientTestingModule,
  HttpTestingController,
  type TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Schema } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clickAfter,
  linesIn,
  OpenChapter,
  paragraph,
  type,
} from '../../../testing/open-chapter';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { commentMarkSpec } from '../../components/comment-mark/comment-mark-schema';
import { undo } from '../../components/editor-history';
import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { UnifiedUserService } from '../user/unified-user.service';
import {
  commentPreview,
  CommentService,
  commentThreadPath,
  isCommentId,
} from './comment.service';

const THREAD_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const MESSAGE_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

/** Values that are not UUIDs. */
const NON_COMMENT_IDS = [
  '../x',
  'a/b',
  '%2e%2e/x',
  '..%2fx',
  '..\\x',
  'x?y',
  'x#y',
  `${THREAD_ID}?x`,
  `${THREAD_ID}#x`,
  `${THREAD_ID}/..`,
  '.',
  '..',
  '',
  'thread-1',
];

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function createSchema() {
  return new Schema({
    nodes: {
      doc: { content: 'text*' },
      text: { inline: true },
    },
    marks: { comment: commentMarkSpec },
  });
}

/** An editor in which "Hello" is selected. */
function createView(
  schema: Schema,
  content = 'Hello World'
): { view: EditorView; container: HTMLElement } {
  const doc = schema.node('doc', null, [schema.text(content)]);
  const selection = TextSelection.create(doc, 0, 5);
  const state = EditorState.create({ doc, schema, selection });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const view = new EditorView(container, { state });
  return { view, container };
}

describe('CommentService', () => {
  let service: CommentService;
  let httpMock: HttpTestingController;
  let mockSetupService: { getServerUrl: ReturnType<typeof vi.fn> };
  let mockUserService: { currentUser: ReturnType<typeof vi.fn> };
  let mockLogger: {
    warn: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };
  let container: HTMLElement | null = null;
  const snackBar = { open: vi.fn<MatSnackBar['open']>() };

  beforeEach(() => {
    vi.resetAllMocks();
    mockSetupService = { getServerUrl: vi.fn().mockReturnValue('') };
    mockUserService = {
      currentUser: vi
        .fn()
        .mockReturnValue({ name: 'Alice', username: 'alice' }),
    };
    mockLogger = { warn: vi.fn(), error: vi.fn() };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), HttpClientTestingModule],
      providers: [
        CommentService,
        { provide: SetupService, useValue: mockSetupService },
        { provide: UnifiedUserService, useValue: mockUserService },
        { provide: LoggerService, useValue: mockLogger },
        { provide: MatSnackBar, useValue: snackBar },
      ],
    });

    service = TestBed.inject(CommentService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    container?.remove();
    container = null;
  });

  /** Opens an editor in which "Hello" is selected. */
  function open(): { view: EditorView } {
    const result = createView(createSchema());
    container = result.container;
    return result;
  }

  /** The selected words are deleted, which leaves the cursor in their place. */
  function clearSelection(view: EditorView): void {
    view.dispatch(view.state.tr.deleteSelection());
  }

  /** What the person was told, in order. */
  const messages = (): string[] =>
    snackBar.open.mock.calls.map(([message]) => message);

  // ─────────────────────────────────────────────────────────────────────────
  // Basic
  // ─────────────────────────────────────────────────────────────────────────

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should report isServerMode false when basePath is empty', () => {
    expect(service.isServerMode).toBe(false);
  });

  it('should report isServerMode true when basePath is set', () => {
    mockSetupService.getServerUrl.mockReturnValue('http://localhost:8333');
    expect(service.isServerMode).toBe(true);
  });

  // ─────────────────────────────────────────────────────────────────────────
  // addComment — local-only mode
  // ─────────────────────────────────────────────────────────────────────────

  describe('addComment (local-only)', () => {
    it('adds nothing when no words are selected', async () => {
      const { view } = open();
      clearSelection(view);

      await expect(
        service.addComment(view, 'Test', 'user', 'slug')
      ).resolves.toBe('gone');

      expect(service.getCommentMarks(view)).toEqual([]);
    });

    it('should add a local comment mark when basePath is empty', async () => {
      const schema = createSchema();
      const result = createView(schema);
      container = result.container;

      const outcome = await service.addComment(
        result.view,
        'Nice paragraph',
        'user',
        'slug'
      );

      expect(outcome).toBe('added');

      // Verify the mark was applied
      const marks = service.getCommentMarks(result.view);
      expect(marks).toHaveLength(1);
      expect(marks[0].localOnly).toBe(true);
      expect(marks[0].authorName).toBe('Alice');
    });

    it('should store the message text in the mark', async () => {
      const schema = createSchema();
      const result = createView(schema);
      container = result.container;

      await service.addComment(result.view, 'My comment', 'user', 'slug');

      const marks = service.getCommentMarks(result.view);
      expect(marks[0].messages).toBeTruthy();
      const parsed = JSON.parse(marks[0].messages!);
      expect(parsed[0].text).toBe('My comment');
    });

    it('should truncate long preview text', async () => {
      const schema = createSchema();
      const result = createView(schema);
      container = result.container;

      const longText = 'x'.repeat(200);
      await service.addComment(result.view, longText, 'user', 'slug');

      const marks = service.getCommentMarks(result.view);
      expect(marks[0].preview.length).toBeLessThanOrEqual(101);
      expect(marks[0].preview).toContain('…');
    });

    it('fails when the document knows no comments', async () => {
      const noCommentSchema = new Schema({
        nodes: { doc: { content: 'text*' }, text: { inline: true } },
      });
      const doc = noCommentSchema.node('doc', null, [
        noCommentSchema.text('Hello'),
      ]);
      const state = EditorState.create({ doc, schema: noCommentSchema });
      container = document.createElement('div');
      document.body.appendChild(container);
      const view = new EditorView(container, { state });

      const outcome = await service.addComment(view, 'Test', 'u', 's');
      expect(outcome).toBe('failed');
      expect(mockLogger.error).toHaveBeenCalled();
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // addComment — server mode
  // ─────────────────────────────────────────────────────────────────────────

  describe('addComment (server mode)', () => {
    const PROJECT_URL = 'http://localhost:8333/api/v1/comments/alice/my-story';

    beforeEach(() => {
      mockSetupService.getServerUrl.mockReturnValue('http://localhost:8333');
      service.setActiveDocumentId('doc-1');
    });

    /** Comments on the selected "Hello"; the server hasn't answered yet. */
    function comment(view: EditorView, cancelled?: AbortSignal) {
      const outcome = service.addComment(
        view,
        'Server comment',
        'alice',
        'my-story',
        cancelled
      );
      return { outcome, request: httpMock.expectOne(PROJECT_URL) };
    }

    /** The server has made the thread. */
    function answer(request: TestRequest): void {
      request.flush({
        id: request.request.body.id,
        documentId: 'doc-1',
        projectId: 'proj-1',
        authorId: 'alice-id',
        authorName: 'Alice',
        resolved: false,
        resolvedBy: null,
        resolvedAt: null,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        messages: [],
      });
    }

    it('makes a thread on the server and marks the words', async () => {
      const { view } = open();

      const { outcome, request } = comment(view);
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toMatchObject({
        text: 'Server comment',
        documentId: 'doc-1',
      });
      answer(request);

      await expect(outcome).resolves.toBe('added');
      expect(service.getCommentMarks(view)).toEqual([
        {
          commentId: request.request.body.id,
          // Public readers receive marks even when comments are hidden from them
          authorName: '',
          preview: '',
          messageCount: 1,
          resolved: false,
          createdAt: Date.parse('2026-01-01T00:00:00Z'),
          localOnly: false,
          messages: null,
        },
      ]);
    });

    it('marks the same words when somebody else writes meanwhile', async () => {
      const { view } = open();

      const { outcome, request } = comment(view);
      view.dispatch(view.state.tr.insertText('Oh! ', 0, 0));
      answer(request);

      await expect(outcome).resolves.toBe('added');
      expect(service.getCommentMarksWithPositions(view)).toEqual([
        expect.objectContaining({ from: 4 }),
      ]);
      expect(view.dom.querySelector('.comment-highlight')?.textContent).toBe(
        'Hello'
      );
    });

    it.each<[string, (view: EditorView, cancel: AbortController) => void]>([
      ['somebody has deleted the words', view => clearSelection(view)],
      ['the window was closed', (_, cancel) => cancel.abort()],
      ['the chapter was closed', view => view.destroy()],
    ])('leaves no thread behind when %s meanwhile', async (_, act) => {
      const { view } = open();
      const cancel = new AbortController();

      const { outcome, request } = comment(view, cancel.signal);
      act(view, cancel);
      answer(request);

      await expect(outcome).resolves.toBe('gone');
      expect(service.getCommentMarks(view)).toEqual([]);
      const dropped = httpMock.expectOne(
        `${PROJECT_URL}/threads/${request.request.body.id}`
      );
      expect(dropped.request.method).toBe('DELETE');
      // Nobody asked for this, so nobody is told either
      dropped.error(new ProgressEvent('error'));
      await new Promise(resolve => setTimeout(resolve));
      expect(messages()).toEqual([]);
    });

    /** The thread that may have been made in spite of the error is deleted. */
    function expectRemoval({ request }: TestRequest): TestRequest {
      const removal = httpMock.expectOne(
        `${PROJECT_URL}/threads/${request.body.id}`
      );
      expect(removal.request.method).toBe('DELETE');
      return removal;
    }

    it('leaves nothing to delete when the server refuses it', async () => {
      const { view } = open();
      const { outcome, request } = comment(view);
      request.flush('No', { status: 403, statusText: 'Forbidden' });

      await expect(outcome).resolves.toBe('failed');
    });

    it('deletes what a try left on the server with the next one', async () => {
      const { view } = open();
      const first = comment(view);
      first.request.error(new ProgressEvent('error'));
      await expect(first.outcome).resolves.toBe('failed');
      // The line is still broken
      expectRemoval(first.request).error(new ProgressEvent('error'));

      const second = comment(view);
      answer(second.request);
      await expect(second.outcome).resolves.toBe('added');
      // It breaks again just then
      expectRemoval(first.request).error(new ProgressEvent('error'));

      const third = comment(view);
      answer(third.request);
      await expect(third.outcome).resolves.toBe('added');
      expectRemoval(first.request).flush({});

      const fourth = comment(view);
      answer(fourth.request);
      await expect(fourth.outcome).resolves.toBe('added');
    });

    it.each([
      [
        'the server has a fault',
        (request: TestRequest) =>
          request.flush('No', { status: 500, statusText: 'Server Error' }),
      ],
      [
        'the server is out of reach',
        (request: TestRequest) => request.error(new ProgressEvent('error')),
      ],
    ])('fails when %s, which its window says', async (_, act) => {
      const { view } = open();

      const { outcome, request } = comment(view);
      act(request);

      await expect(outcome).resolves.toBe('failed');
      expectRemoval(request).flush({});
      expect(service.getCommentMarks(view)).toEqual([]);
      expect(messages()).toEqual([]);
    });

    it('fails when the server is silent for a while', async () => {
      vi.useFakeTimers();
      try {
        const { view } = open();
        const { outcome, request } = comment(view);

        await vi.advanceTimersByTimeAsync(19_000);
        expect(request.cancelled).toBe(false);
        await vi.advanceTimersByTimeAsync(1000);

        await expect(outcome).resolves.toBe('failed');
        expect(request.cancelled).toBe(true);
        expectRemoval(request).flush({});
      } finally {
        vi.useRealTimers();
      }
    });

    it('fails when no document is open', async () => {
      service.setActiveDocumentId(null);
      const { view } = open();

      await expect(
        service.addComment(view, 'Test', 'alice', 'my-story')
      ).resolves.toBe('failed');
    });

    it('clears an author and preview left by an older version when a mark is updated', () => {
      const schema = createSchema();
      const result = createView(schema);
      container = result.container;
      const mark = schema.marks['comment'].create({
        commentId: 'old',
        authorName: 'Alice',
        preview: 'Private note',
        localOnly: false,
      });
      result.view.dispatch(result.view.state.tr.addMark(0, 5, mark));

      service.updateCommentMarkCache(result.view, 'old', { resolved: true });

      expect(service.getCommentMarks(result.view)[0]).toMatchObject({
        resolved: true,
        authorName: '',
        preview: '',
      });
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // removeCommentMark
  // ─────────────────────────────────────────────────────────────────────────

  describe('removeCommentMark', () => {
    it('should remove the mark with the given commentId', async () => {
      const schema = createSchema();
      const result = createView(schema);
      container = result.container;

      await service.addComment(result.view, 'Will remove', 'u', 's');
      const marks = service.getCommentMarks(result.view);
      expect(marks).toHaveLength(1);

      service.removeCommentMark(result.view, marks[0].commentId);
      expect(service.getCommentMarks(result.view)).toHaveLength(0);
    });

    it('should do nothing if commentId does not exist', async () => {
      const schema = createSchema();
      const result = createView(schema);
      container = result.container;

      await service.addComment(result.view, 'Keep', 'u', 's');

      service.removeCommentMark(result.view, 'nonexistent');
      expect(service.getCommentMarks(result.view)).toHaveLength(1);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // updateCommentMarkCache
  // ─────────────────────────────────────────────────────────────────────────

  describe('updateCommentMarkCache', () => {
    it('should update cached attributes on a mark', async () => {
      const schema = createSchema();
      const result = createView(schema);
      container = result.container;

      await service.addComment(result.view, 'Update me', 'u', 's');
      const marks = service.getCommentMarks(result.view);
      const id = marks[0].commentId;

      service.updateCommentMarkCache(result.view, id, {
        resolved: true,
        messageCount: 5,
      });

      const updated = service.getCommentMarks(result.view);
      expect(updated[0].resolved).toBe(true);
      expect(updated[0].messageCount).toBe(5);
    });

    it('leaves Undo to what the writer has written', async () => {
      const view = OpenChapter.with(paragraph('The ferry left.')).openEditor();
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, 5, 10))
      );
      await service.addComment(view, 'When?', 'u', 's');
      clickAfter(view, 'left');
      type(view, ' late');

      const [{ commentId }] = service.getCommentMarks(view);
      service.updateCommentMarkCache(view, commentId, { messageCount: 5 });
      undo(view);

      expect(linesIn(view)).toEqual(['The ferry left.']);
      expect(service.getCommentMarks(view)[0].messageCount).toBe(5);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // getCommentMarks / getCommentMarksWithPositions
  // ─────────────────────────────────────────────────────────────────────────

  describe('getCommentMarks', () => {
    it('should return empty array when no comment marks exist', () => {
      const schema = createSchema();
      const result = createView(schema);
      container = result.container;
      expect(service.getCommentMarks(result.view)).toEqual([]);
    });

    it('should deduplicate by commentId', () => {
      const schema = createSchema();
      const result = createView(schema, 'AABBCC');
      container = result.container;

      // Apply same commentId to two ranges
      const commentType = schema.marks['comment'];
      const mark = commentType.create({ commentId: 'dup-id', localOnly: true });
      let tr = result.view.state.tr.addMark(0, 2, mark);
      tr = tr.addMark(4, 6, mark);
      result.view.dispatch(tr);

      const marks = service.getCommentMarks(result.view);
      expect(marks).toHaveLength(1);
    });

    it('should return empty array when schema has no comment mark type', () => {
      const noCommentSchema = new Schema({
        nodes: { doc: { content: 'text*' }, text: { inline: true } },
      });
      const doc = noCommentSchema.node('doc', null, [
        noCommentSchema.text('Hi'),
      ]);
      const state = EditorState.create({ doc, schema: noCommentSchema });
      container = document.createElement('div');
      document.body.appendChild(container);
      const view = new EditorView(container, { state });

      expect(service.getCommentMarks(view)).toEqual([]);
    });
  });

  describe('getCommentMarksWithPositions', () => {
    it('should return marks with their starting positions', async () => {
      const schema = createSchema();
      const result = createView(schema, 'Hello World');
      container = result.container;

      await service.addComment(result.view, 'First', 'u', 's');

      const marksWithPos = service.getCommentMarksWithPositions(result.view);
      expect(marksWithPos).toHaveLength(1);
      expect(marksWithPos[0].from).toBe(0);
      expect(marksWithPos[0].attrs.commentId).toBeTruthy();
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // deleteLocalMessage
  // ─────────────────────────────────────────────────────────────────────────

  describe('deleteLocalMessage', () => {
    it('removes one message and refreshes the cached preview and count', async () => {
      const schema = createSchema();
      const result = createView(schema);
      container = result.container;

      await service.addComment(result.view, 'Original', 'u', 's');
      const id = service.getCommentMarks(result.view)[0].commentId;
      service.addLocalReply(result.view, id, 'Duplicate');
      const [, duplicate] = JSON.parse(
        service.getCommentMarks(result.view)[0].messages!
      ) as { id: string }[];

      service.deleteLocalMessage(result.view, id, duplicate.id);

      const [mark] = service.getCommentMarks(result.view);
      const msgs = JSON.parse(mark.messages!) as { text: string }[];
      expect(msgs.map(m => m.text)).toEqual(['Original']);
      expect(mark.messageCount).toBe(1);
      expect(mark.preview).toBe('Original');
    });

    it('removes the comment when its last message is deleted', async () => {
      const schema = createSchema();
      const result = createView(schema);
      container = result.container;

      await service.addComment(result.view, 'Only', 'u', 's');
      const [mark] = service.getCommentMarks(result.view);
      const [only] = JSON.parse(mark.messages!) as { id: string }[];

      service.deleteLocalMessage(result.view, mark.commentId, only.id);

      expect(service.getCommentMarks(result.view)).toHaveLength(0);
    });

    it('ignores an unknown message or comment', async () => {
      const schema = createSchema();
      const result = createView(schema);
      container = result.container;

      await service.addComment(result.view, 'Only', 'u', 's');
      const [before] = service.getCommentMarks(result.view);
      service.deleteLocalMessage(result.view, before.commentId, 'nope');
      service.deleteLocalMessage(result.view, 'nope', 'nope');

      expect(service.getCommentMarks(result.view)).toEqual([before]);
    });
  });

  describe('commentPreview', () => {
    it('keeps short text and cuts long text to 100 characters', () => {
      expect(commentPreview('short')).toBe('short');
      expect(commentPreview('y'.repeat(101))).toBe('y'.repeat(100) + '…');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // addLocalReply
  // ─────────────────────────────────────────────────────────────────────────

  describe('addLocalReply', () => {
    it('should append a reply to a local-only comment', async () => {
      const schema = createSchema();
      const result = createView(schema);
      container = result.container;

      await service.addComment(result.view, 'Original', 'u', 's');
      const marks = service.getCommentMarks(result.view);
      const id = marks[0].commentId;

      service.addLocalReply(result.view, id, 'Reply text');

      const updated = service.getCommentMarks(result.view);
      const msgs = JSON.parse(updated[0].messages!);
      expect(msgs).toHaveLength(2);
      expect(msgs[1].text).toBe('Reply text');
      expect(updated[0].messageCount).toBe(2);
    });

    it('should not add a reply to a non-existent comment', () => {
      const schema = createSchema();
      const result = createView(schema);
      container = result.container;

      service.addLocalReply(result.view, 'nonexistent', 'Reply');
      // Marks should remain unchanged (no comment with that id exists)
      expect(service.getCommentMarks(result.view)).toHaveLength(0);
    });

    it('should handle malformed JSON in messages attribute', () => {
      const schema = createSchema();
      const result = createView(schema);
      container = result.container;

      // Manually create a mark with invalid JSON in messages attribute
      const commentType = schema.marks['comment'];
      const mark = commentType.create({
        commentId: 'bad-json',
        authorName: 'Alice',
        preview: 'Preview',
        messageCount: 1,
        resolved: false,
        createdAt: Date.now(),
        localOnly: true,
        messages: '{invalid json[',
      });
      const tr = result.view.state.tr.addMark(0, 5, mark);
      result.view.dispatch(tr);

      // addLocalReply should recover from bad JSON and start fresh
      service.addLocalReply(result.view, 'bad-json', 'New reply');

      const marks = service.getCommentMarks(result.view);
      const msgs = JSON.parse(marks[0].messages!);
      expect(msgs).toHaveLength(1);
      expect(msgs[0].text).toBe('New reply');
    });

    it('should handle null messages attribute', () => {
      const schema = createSchema();
      const result = createView(schema);
      container = result.container;

      const commentType = schema.marks['comment'];
      const mark = commentType.create({
        commentId: 'no-msgs',
        authorName: 'Alice',
        preview: 'Preview',
        messageCount: 0,
        resolved: false,
        createdAt: Date.now(),
        localOnly: true,
        messages: null,
      });
      const tr = result.view.state.tr.addMark(0, 5, mark);
      result.view.dispatch(tr);

      service.addLocalReply(result.view, 'no-msgs', 'First reply');

      const marks = service.getCommentMarks(result.view);
      const msgs = JSON.parse(marks[0].messages!);
      expect(msgs).toHaveLength(1);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // resolveLocalComment
  // ─────────────────────────────────────────────────────────────────────────

  describe('resolveLocalComment', () => {
    it('should remove the mark (same as removeCommentMark)', async () => {
      const schema = createSchema();
      const result = createView(schema);
      container = result.container;

      await service.addComment(result.view, 'Resolve me', 'u', 's');
      const marks = service.getCommentMarks(result.view);

      service.resolveLocalComment(result.view, marks[0].commentId);
      expect(service.getCommentMarks(result.view)).toHaveLength(0);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // REST API operations
  // ─────────────────────────────────────────────────────────────────────────

  describe('REST API methods', () => {
    beforeEach(() => {
      mockSetupService.getServerUrl.mockReturnValue('http://localhost:8333');
    });

    it('getThread should GET the correct URL', async () => {
      const promise = service.getThread('alice', 'story', THREAD_ID);
      const req = httpMock.expectOne(
        `http://localhost:8333/api/v1/comments/alice/story/threads/${THREAD_ID}`
      );
      expect(req.request.method).toBe('GET');
      req.flush({ id: THREAD_ID, messages: [] });
      await promise;
    });

    it('listDocumentComments should GET the correct URL', async () => {
      const promise = service.listDocumentComments('alice', 'story', 'ch1');
      const req = httpMock.expectOne(
        'http://localhost:8333/api/v1/comments/alice/story/doc/ch1'
      );
      expect(req.request.method).toBe('GET');
      req.flush([]);
      await promise;
    });

    it('listProjectComments should GET the correct URL', async () => {
      const promise = service.listProjectComments('alice', 'story');
      const req = httpMock.expectOne(
        'http://localhost:8333/api/v1/comments/alice/story'
      );
      expect(req.request.method).toBe('GET');
      req.flush([]);
      await promise;
    });

    it('addMessage should POST the text', async () => {
      const promise = service.addMessage('alice', 'story', THREAD_ID, 'Hello');
      const req = httpMock.expectOne(
        `http://localhost:8333/api/v1/comments/alice/story/threads/${THREAD_ID}/messages`
      );
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({ text: 'Hello' });
      req.flush({ id: 'msg-1' });
      await promise;
    });

    it('resolveThread should PATCH the correct URL', async () => {
      const promise = service.resolveThread('alice', 'story', THREAD_ID);
      const req = httpMock.expectOne(
        `http://localhost:8333/api/v1/comments/alice/story/threads/${THREAD_ID}/resolve`
      );
      expect(req.request.method).toBe('PATCH');
      req.flush({});
      await promise;
    });

    it('unresolveThread should PATCH the correct URL', async () => {
      const promise = service.unresolveThread('alice', 'story', THREAD_ID);
      const req = httpMock.expectOne(
        `http://localhost:8333/api/v1/comments/alice/story/threads/${THREAD_ID}/unresolve`
      );
      expect(req.request.method).toBe('PATCH');
      req.flush({});
      await promise;
    });

    it('deleteThread should DELETE the correct URL', async () => {
      const promise = service.deleteThread('alice', 'story', THREAD_ID);
      const req = httpMock.expectOne(
        `http://localhost:8333/api/v1/comments/alice/story/threads/${THREAD_ID}`
      );
      expect(req.request.method).toBe('DELETE');
      req.flush({});
      await promise;
    });

    it('deleteMessage should DELETE the correct URL', async () => {
      const promise = service.deleteMessage(
        'alice',
        'story',
        THREAD_ID,
        MESSAGE_ID
      );
      const req = httpMock.expectOne(
        `http://localhost:8333/api/v1/comments/alice/story/threads/${THREAD_ID}/messages/${MESSAGE_ID}`
      );
      expect(req.request.method).toBe('DELETE');
      req.flush({ message: 'ok', threadDeleted: false });
      const result = await promise;
      expect(result.threadDeleted).toBe(false);
    });

    describe('when it does not work', () => {
      const CHANGE_FAILED =
        'The comment could not be changed. Try again when the server can be reached.';
      const REPLY_FAILED =
        'Your reply could not be sent. It stays in the field, so you can try again later.';
      const REFUSED =
        'The comment was not changed: it belongs to someone else, or it was deleted in the meantime.';

      const anyRequest = () => httpMock.expectOne(() => true);

      it.each<[string, string, () => Promise<unknown>]>([
        [
          'a reply',
          REPLY_FAILED,
          () => service.addMessage('alice', 'story', THREAD_ID, 'Hello'),
        ],
        [
          'resolving',
          CHANGE_FAILED,
          () => service.resolveThread('alice', 'story', THREAD_ID),
        ],
        [
          'reopening',
          CHANGE_FAILED,
          () => service.unresolveThread('alice', 'story', THREAD_ID),
        ],
        [
          'deleting the thread',
          CHANGE_FAILED,
          () => service.deleteThread('alice', 'story', THREAD_ID),
        ],
        [
          'deleting a message',
          CHANGE_FAILED,
          () => service.deleteMessage('alice', 'story', THREAD_ID, MESSAGE_ID),
        ],
      ])('says so for %s', async (_, message, change) => {
        let done = change();
        anyRequest().error(new ProgressEvent('error'));
        await expect(done).rejects.toThrow();
        expect(messages()).toEqual([message]);

        done = change();
        anyRequest().flush('No', { status: 403, statusText: 'Forbidden' });
        await expect(done).rejects.toThrow();
        expect(messages()).toEqual([message, REFUSED]);

        done = change();
        anyRequest().flush('No', { status: 404, statusText: 'Not Found' });
        await expect(done).rejects.toThrow();
        expect(messages()).toEqual([message, REFUSED, REFUSED]);
      });

      it.each<[string, () => Promise<unknown>]>([
        ['a thread', () => service.getThread('alice', 'story', THREAD_ID)],
        [
          'those of a chapter',
          () => service.listDocumentComments('alice', 'story', 'ch1'),
        ],
        [
          'those of a project',
          () => service.listProjectComments('alice', 'story'),
        ],
      ])('leaves it to the page when it only reads %s', async (_, read) => {
        const done = read();
        anyRequest().error(new ProgressEvent('error'));

        await expect(done).rejects.toThrow();
        expect(messages()).toEqual([]);
      });
    });

    it('fetchUnreadCounts should update the unreadCounts signal', async () => {
      const promise = service.fetchUnreadCounts('alice', 'story');
      const req = httpMock.expectOne(
        'http://localhost:8333/api/v1/comments/alice/story/unread'
      );
      req.flush([
        { documentId: 'doc-1', count: 3 },
        { documentId: 'doc-2', count: 1 },
      ]);
      await promise;

      const counts = service.unreadCounts();
      expect(counts.get('doc-1')).toBe(3);
      expect(counts.get('doc-2')).toBe(1);
    });

    it('fetchUnreadCounts should be a no-op in local mode', async () => {
      mockSetupService.getServerUrl.mockReturnValue('');
      await service.fetchUnreadCounts('alice', 'story');
      httpMock.expectNone(() => true);
      expect(service.unreadCounts().size).toBe(0);
    });

    it('markSeen should POST and clear local unread count', async () => {
      // Pre-populate unread counts
      const fetchPromise = service.fetchUnreadCounts('alice', 'story');
      const fetchReq = httpMock.expectOne(
        'http://localhost:8333/api/v1/comments/alice/story/unread'
      );
      fetchReq.flush([{ documentId: 'doc-1', count: 5 }]);
      await fetchPromise;

      const markPromise = service.markSeen('alice', 'story', 'doc-1');
      const req = httpMock.expectOne(
        'http://localhost:8333/api/v1/comments/alice/story/seen'
      );
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({ documentId: 'doc-1' });
      req.flush({});
      await markPromise;

      expect(service.unreadCounts().has('doc-1')).toBe(false);
    });

    it('fetchUnreadCounts should silently handle HTTP errors', async () => {
      const promise = service.fetchUnreadCounts('alice', 'story');
      const req = httpMock.expectOne(
        'http://localhost:8333/api/v1/comments/alice/story/unread'
      );
      req.flush('Server Error', { status: 500, statusText: 'Error' });
      await promise;
      // Should not throw — counts remain empty
      expect(service.unreadCounts().size).toBe(0);
    });

    it('markSeen should silently handle HTTP errors', async () => {
      const promise = service.markSeen('alice', 'story', 'doc-1');
      const req = httpMock.expectOne(
        'http://localhost:8333/api/v1/comments/alice/story/seen'
      );
      req.flush('Server Error', { status: 500, statusText: 'Error' });
      await promise;
      // Should not throw — service remains functional
      expect(service.unreadCounts().size).toBe(0);
    });

    it('markSeen should be a no-op in local mode', async () => {
      mockSetupService.getServerUrl.mockReturnValue('');
      await service.markSeen('alice', 'story', 'doc-1');
      httpMock.expectNone(() => true);
      expect(service.unreadCounts().size).toBe(0);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Thread ids and path segments
  // ─────────────────────────────────────────────────────────────────────────

  describe('isCommentId', () => {
    it('accepts UUIDs in either case', () => {
      expect(isCommentId(THREAD_ID)).toBe(true);
      expect(isCommentId(THREAD_ID.toUpperCase())).toBe(true);
      expect(isCommentId(crypto.randomUUID())).toBe(true);
    });

    it.each(NON_COMMENT_IDS)('rejects %j', id => {
      expect(isCommentId(id)).toBe(false);
    });

    it('rejects values that are not strings', () => {
      expect(isCommentId(null)).toBe(false);
      expect(isCommentId(undefined)).toBe(false);
      expect(isCommentId(42)).toBe(false);
      expect(isCommentId({ toString: () => THREAD_ID })).toBe(false);
    });
  });

  describe('commentThreadPath', () => {
    it.each(NON_COMMENT_IDS.filter(id => id !== '.' && id !== '..'))(
      'keeps %j inside the thread path',
      id => {
        for (const suffix of ['', '/messages', '/resolve', '/unresolve']) {
          const url = new URL(
            `https://inkweld.test${commentThreadPath('alice', 'story', id)}${suffix}`
          );
          expect(
            url.pathname.startsWith('/api/v1/comments/alice/story/threads/')
          ).toBe(true);
          expect(url.pathname.endsWith(suffix)).toBe(true);
          expect(url.search).toBe('');
          expect(url.hash).toBe('');
        }
      }
    );

    it.each(['.', '..'])('refuses the dot segment %j', id => {
      expect(() => commentThreadPath('alice', 'story', id)).toThrow();
    });

    it('encodes the username and slug', () => {
      const url = new URL(
        `https://inkweld.test${commentThreadPath('a/b', 'x?y', THREAD_ID)}`
      );
      expect(url.pathname).toBe(
        `/api/v1/comments/a%2Fb/x%3Fy/threads/${THREAD_ID}`
      );
    });
  });

  describe('REST API methods with ids that are not comment ids', () => {
    beforeEach(() => {
      mockSetupService.getServerUrl.mockReturnValue('http://localhost:8333');
    });

    it.each(NON_COMMENT_IDS)(
      'rejects thread id %j without sending a request',
      async id => {
        await expect(service.getThread('alice', 'story', id)).rejects.toThrow();
        await expect(
          service.addMessage('alice', 'story', id, 'Hello')
        ).rejects.toThrow();
        await expect(
          service.resolveThread('alice', 'story', id)
        ).rejects.toThrow();
        await expect(
          service.unresolveThread('alice', 'story', id)
        ).rejects.toThrow();
        await expect(
          service.deleteThread('alice', 'story', id)
        ).rejects.toThrow();
        await expect(
          service.deleteMessage('alice', 'story', id, MESSAGE_ID)
        ).rejects.toThrow();
        httpMock.expectNone(() => true);
      }
    );

    it.each(NON_COMMENT_IDS)(
      'rejects message id %j without sending a request',
      async id => {
        await expect(
          service.deleteMessage('alice', 'story', THREAD_ID, id)
        ).rejects.toThrow();
        httpMock.expectNone(() => true);
      }
    );

    it('keeps a document name in its own path segment', async () => {
      const promise = service.listDocumentComments('alice', 'story', '../x');
      const req = httpMock.expectOne(() => true);
      expect(new URL(req.request.url).pathname).toBe(
        '/api/v1/comments/alice/story/doc/..%2Fx'
      );
      req.flush([]);
      await promise;
    });

    it('rejects a dot-segment document name without sending a request', async () => {
      await expect(
        service.listDocumentComments('alice', 'story', '..')
      ).rejects.toThrow();
      httpMock.expectNone(() => true);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Signals
  // ─────────────────────────────────────────────────────────────────────────

  describe('signals', () => {
    it('should initialise activeCommentId as null', () => {
      expect(service.activeCommentId()).toBeNull();
    });

    it('should initialise commentClickEvent as null', () => {
      expect(service.commentClickEvent()).toBeNull();
    });

    it('should initialise addCommentTrigger as 0', () => {
      expect(service.addCommentTrigger()).toBe(0);
    });

    it('should initialise unreadCounts as empty map', () => {
      expect(service.unreadCounts().size).toBe(0);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // setActiveDocumentId
  // ─────────────────────────────────────────────────────────────────────────

  describe('setActiveDocumentId', () => {
    it('should accept a string id', () => {
      service.setActiveDocumentId('doc-123');
      expect(service.activeCommentId()).toBeNull(); // side-effect: doc id stored; activeComment unaffected
    });

    it('should accept null', () => {
      service.setActiveDocumentId(null);
      expect(service.activeCommentId()).toBeNull();
    });
  });
});
