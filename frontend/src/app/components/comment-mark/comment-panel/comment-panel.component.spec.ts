import { provideHttpClient, withXhr } from '@angular/common/http';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { CommentMarkAttrs } from '@components/comment-mark/comment-mark-schema';
import { LoggerService } from '@services/core/logger.service';
import { SetupService } from '@services/core/setup.service';
import {
  CommentService,
  type CommentThreadResponse,
} from '@services/project/comment.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import { CommentPanelComponent } from './comment-panel.component';

function createMockCommentService() {
  return {
    isServerMode: false,
    activeCommentId: { set: vi.fn() },
    listDocumentComments: vi.fn().mockResolvedValue([]),
    listProjectComments: vi.fn().mockResolvedValue([]),
    resolveThread: vi.fn().mockResolvedValue(undefined),
    unresolveThread: vi.fn().mockResolvedValue(undefined),
    deleteThread: vi.fn().mockResolvedValue(undefined),
    addMessage: vi.fn().mockResolvedValue({ id: 'msg-1' }),
    deleteMessage: vi.fn().mockResolvedValue({ threadDeleted: false }),
  };
}

function makeThread(
  overrides: Partial<CommentThreadResponse> = {}
): CommentThreadResponse {
  return {
    id: 'thread-1',
    documentId: 'doc-1',
    projectId: 'proj-1',
    authorId: 'alice-id',
    authorName: 'Alice',
    resolved: false,
    resolvedBy: null,
    resolvedAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    messages: [
      {
        id: 'msg-1',
        threadId: 'thread-1',
        authorId: 'alice-id',
        authorName: 'Alice',
        text: 'First message',
        createdAt: '2026-01-01T00:00:00Z',
        editedAt: null,
      },
    ],
    ...overrides,
  };
}

describe('CommentPanelComponent', () => {
  let component: CommentPanelComponent;
  let fixture: ComponentFixture<CommentPanelComponent>;
  let mockCommentService: ReturnType<typeof createMockCommentService>;

  beforeEach(async () => {
    mockCommentService = createMockCommentService();

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), CommentPanelComponent],
      providers: [
        provideHttpClient(withXhr()),
        { provide: CommentService, useValue: mockCommentService },
        { provide: SetupService, useValue: { getServerUrl: () => '' } },
        {
          provide: UnifiedUserService,
          useValue: {
            currentUser: () => ({ name: 'Alice', username: 'alice' }),
            getMode: () => 'local',
          },
        },
        { provide: LoggerService, useValue: { warn: vi.fn(), error: vi.fn() } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(CommentPanelComponent);
    component = fixture.componentInstance;

    fixture.componentRef.setInput('username', 'alice');
    fixture.componentRef.setInput('slug', 'my-story');
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('empty state', () => {
    const hint = () =>
      fixture.nativeElement.querySelector('[data-testid="comment-panel-hint"]');

    it('tells a writer how to add a comment', () => {
      fixture.componentRef.setInput('canWrite', true);
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="comment-panel-empty"]'
        )
      ).toBeTruthy();
      expect(hint()?.textContent).toContain('Ctrl+Alt+M');
    });

    it("doesn't tell a reader how to add one", () => {
      fixture.componentRef.setInput('canWrite', false);
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="comment-panel-empty"]'
        )
      ).toBeTruthy();
      expect(hint()).toBeNull();
    });
  });

  describe('getPreview', () => {
    it('should return first message text when short', () => {
      const thread = makeThread();
      expect(component.getPreview(thread)).toBe('First message');
    });

    it('should truncate text longer than 80 chars', () => {
      const long = 'x'.repeat(100);
      const thread = makeThread({
        messages: [
          {
            id: 'm1',
            threadId: 't1',
            authorId: '',
            authorName: 'A',
            text: long,
            createdAt: '',
            editedAt: null,
          },
        ],
      });
      const preview = component.getPreview(thread);
      expect(preview.length).toBeLessThanOrEqual(81);
      expect(preview).toContain('…');
    });

    it('should return empty string when no messages', () => {
      const thread = makeThread({ messages: [] });
      expect(component.getPreview(thread)).toBe('');
    });
  });

  describe('formatDate', () => {
    it('should delegate to formatRelativeDate', () => {
      // formatDate wraps formatRelativeDate — just verify it returns a string
      const result = component.formatDate('2026-01-01T00:00:00Z');
      expect(typeof result).toBe('string');
    });
  });

  describe('onThreadClick', () => {
    it('should toggle the expanded thread', () => {
      const thread = makeThread();

      // First click expands
      component.onThreadClick(thread);
      expect(component.expandedThreadId()).toBe('thread-1');
      expect(mockCommentService.activeCommentId.set).toHaveBeenCalledWith(
        'thread-1'
      );

      // Second click collapses
      component.onThreadClick(thread);
      expect(component.expandedThreadId()).toBeNull();
      expect(mockCommentService.activeCommentId.set).toHaveBeenCalledWith(null);
    });
  });

  describe('positionedThreads', () => {
    it('should resolve collisions between overlapping threads', () => {
      // Set threads signal directly
      const t1 = makeThread({ id: 'a' });
      const t2 = makeThread({ id: 'b' });
      component.threads.set([t1, t2]);

      // Both threads at the same vertical position
      fixture.componentRef.setInput('threadPositions', { a: 0, b: 0 });
      fixture.detectChanges();

      const positioned = component.positionedThreads();
      expect(positioned).toHaveLength(2);
      // Second thread should be pushed below the first
      expect(positioned[1].displayTop).toBeGreaterThan(
        positioned[0].displayTop
      );
    });

    it('should sort threads by document position', () => {
      const t1 = makeThread({ id: 'a' });
      const t2 = makeThread({ id: 'b' });
      component.threads.set([t1, t2]);

      fixture.componentRef.setInput('threadPositions', { a: 200, b: 50 });
      fixture.detectChanges();

      const positioned = component.positionedThreads();
      expect(positioned[0].id).toBe('b');
      expect(positioned[1].id).toBe('a');
    });
  });

  describe('buildLocalThreads', () => {
    it('should convert comment marks to thread objects', () => {
      const marks: CommentMarkAttrs[] = [
        {
          commentId: 'local-1',
          authorName: 'Bob',
          preview: 'Preview',
          messageCount: 1,
          resolved: false,
          createdAt: Date.now(),
          localOnly: true,
          messages: JSON.stringify([
            {
              id: 'm1',
              authorName: 'Bob',
              text: 'Hello',
              createdAt: Date.now(),
            },
          ]),
        },
      ];

      fixture.componentRef.setInput('commentMarks', marks);
      fixture.componentRef.setInput('isOpen', true);
      fixture.detectChanges();

      // buildLocalThreads is called via effect when isOpen && !isServerMode
      const threads = component.threads();
      expect(threads).toHaveLength(1);
      expect(threads[0].id).toBe('local-1');
      expect(threads[0].authorName).toBe('Bob');
      expect(threads[0].messages).toHaveLength(1);
    });
  });

  describe('onResolve (local mode)', () => {
    it('should emit commentResolved for local mode', async () => {
      const spy = vi.fn();
      component.commentResolved.subscribe(spy);

      const thread = makeThread();
      const event = new Event('click');
      vi.spyOn(event, 'stopPropagation');

      await component.onResolve(thread, event);

      expect(event.stopPropagation).toHaveBeenCalled();
      expect(spy).toHaveBeenCalledWith('thread-1');
    });
  });

  describe('onDelete (local mode)', () => {
    it('should emit commentDeleted for local mode', async () => {
      const spy = vi.fn();
      component.commentDeleted.subscribe(spy);

      const thread = makeThread();
      const event = new Event('click');
      vi.spyOn(event, 'stopPropagation');

      await component.onDelete(thread, event);

      expect(event.stopPropagation).toHaveBeenCalled();
      expect(spy).toHaveBeenCalledWith('thread-1');
    });
  });

  describe('onUnresolve (local mode)', () => {
    it('should emit commentUpdated with resolved:false', async () => {
      const spy = vi.fn();
      component.commentUpdated.subscribe(spy);

      const thread = makeThread({ resolved: true });
      const event = new Event('click');

      await component.onUnresolve(thread, event);

      expect(spy).toHaveBeenCalledWith({
        commentId: 'thread-1',
        updates: { resolved: false },
      });
    });
  });

  describe('onReply (local mode)', () => {
    it('should emit localReply instead of calling the server', async () => {
      const spy = vi.fn();
      component.localReply.subscribe(spy);

      component.setDraft('thread-1', '  Local reply  ');
      await component.onReply(makeThread());

      expect(spy).toHaveBeenCalledWith({
        commentId: 'thread-1',
        text: 'Local reply',
      });
      expect(mockCommentService.addMessage).not.toHaveBeenCalled();
      expect(component.draftOf('thread-1')).toBe('');
    });

    it('should show the reply input for an expanded local thread', () => {
      const marks: CommentMarkAttrs[] = [
        {
          commentId: 'local-1',
          authorName: 'Bob',
          preview: 'Preview',
          messageCount: 1,
          resolved: false,
          createdAt: Date.now(),
          localOnly: true,
          messages: null,
        },
      ];
      fixture.componentRef.setInput('commentMarks', marks);
      fixture.componentRef.setInput('isOpen', true);
      fixture.componentRef.setInput('canWrite', true);
      component.expandedThreadId.set('local-1');
      fixture.detectChanges();

      expect(
        fixture.nativeElement.querySelector('[data-testid="panel-reply-input"]')
      ).not.toBeNull();
    });
  });

  describe('positionedThreads (edge cases)', () => {
    it('should return empty array when no threads', () => {
      component.threads.set([]);
      fixture.componentRef.setInput('threadPositions', {});
      fixture.detectChanges();

      expect(component.positionedThreads()).toEqual([]);
    });
  });

  describe('buildLocalThreads (edge cases)', () => {
    it('should handle marks with invalid JSON messages gracefully', () => {
      const marks: CommentMarkAttrs[] = [
        {
          commentId: 'bad-json',
          authorName: 'Bob',
          preview: 'Preview',
          messageCount: 1,
          resolved: false,
          createdAt: Date.now(),
          localOnly: true,
          messages: 'not-valid-json',
        },
      ];

      fixture.componentRef.setInput('commentMarks', marks);
      fixture.componentRef.setInput('isOpen', true);
      fixture.detectChanges();

      const threads = component.threads();
      expect(threads).toHaveLength(1);
      expect(threads[0].messages).toEqual([]);
    });

    it('should handle marks with null messages', () => {
      const marks: CommentMarkAttrs[] = [
        {
          commentId: 'null-msgs',
          authorName: 'Bob',
          preview: 'Preview',
          messageCount: 0,
          resolved: false,
          createdAt: Date.now(),
          localOnly: true,
          messages: null,
        },
      ];

      fixture.componentRef.setInput('commentMarks', marks);
      fixture.componentRef.setInput('isOpen', true);
      fixture.detectChanges();

      const threads = component.threads();
      expect(threads).toHaveLength(1);
      expect(threads[0].messages).toEqual([]);
    });
  });

  describe('server mode operations', () => {
    beforeEach(() => {
      mockCommentService.isServerMode = true;
    });

    it('onResolve should call resolveThread for server mode', async () => {
      const resolvedSpy = vi.fn();
      component.commentResolved.subscribe(resolvedSpy);

      const thread = makeThread();
      const event = new Event('click');

      await component.onResolve(thread, event);

      expect(mockCommentService.resolveThread).toHaveBeenCalledWith(
        'alice',
        'my-story',
        'thread-1'
      );
      expect(resolvedSpy).toHaveBeenCalledWith('thread-1');
    });

    it('onDelete should call deleteThread for server mode', async () => {
      const deletedSpy = vi.fn();
      component.commentDeleted.subscribe(deletedSpy);

      const thread = makeThread();
      const event = new Event('click');

      await component.onDelete(thread, event);

      expect(mockCommentService.deleteThread).toHaveBeenCalledWith(
        'alice',
        'my-story',
        'thread-1'
      );
      expect(deletedSpy).toHaveBeenCalledWith('thread-1');
    });

    it('onUnresolve should call unresolveThread for server mode', async () => {
      const thread = makeThread({ resolved: true });
      const event = new Event('click');

      await component.onUnresolve(thread, event);

      expect(mockCommentService.unresolveThread).toHaveBeenCalledWith(
        'alice',
        'my-story',
        'thread-1'
      );
    });

    it('onReply should call addMessage for server mode', async () => {
      component.expandedThreadId.set('thread-1');
      const thread = makeThread();
      component.threads.set([thread]);
      fixture.detectChanges();

      const updatedSpy = vi.fn();
      component.commentUpdated.subscribe(updatedSpy);

      component.setDraft('thread-1', 'Server reply');
      await component.onReply(thread);

      expect(updatedSpy).toHaveBeenCalledWith({
        commentId: 'thread-1',
        updates: { messageCount: thread.messages.length + 1 },
      });
      expect(mockCommentService.addMessage).toHaveBeenCalledWith(
        'alice',
        'my-story',
        'thread-1',
        'Server reply'
      );
      expect(component.draftOf('thread-1')).toBe('');
    });
  });

  describe('writing a reply on a server', () => {
    const query = <T extends HTMLElement>(testId: string) =>
      fixture.nativeElement.querySelector(`[data-testid="${testId}"]`) as T;
    const field = () => query<HTMLInputElement>('panel-reply-input');
    const sendButton = () => query<HTMLButtonElement>('panel-reply-btn');
    const write = (text: string) => {
      field().value = text;
      field().dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };

    beforeEach(async () => {
      mockCommentService.isServerMode = true;
      mockCommentService.listDocumentComments.mockResolvedValue([
        makeThread(),
        makeThread({ id: 'thread-2' }),
      ]);
      fixture.componentRef.setInput('documentId', 'doc-1');
      fixture.componentRef.setInput('canWrite', true);
      fixture.componentRef.setInput('isOpen', true);
      await fixture.whenStable();
      component.expandedThreadId.set('thread-1');
      fixture.detectChanges();
    });

    it('sends it with the button, which waits for a text', async () => {
      expect(sendButton().disabled).toBe(true);
      write('  ');
      expect(sendButton().disabled).toBe(true);

      write('By the button');
      expect(sendButton().disabled).toBe(false);
      sendButton().click();
      await fixture.whenStable();

      expect(mockCommentService.addMessage).toHaveBeenCalledWith(
        'alice',
        'my-story',
        'thread-1',
        'By the button'
      );
      expect(component.expandedThreadId()).toBe('thread-1');
      expect(field().value).toBe('');
    });

    it('sends it once when Enter is pressed twice', async () => {
      write('Only once');
      const enter = () =>
        field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      enter();
      enter();
      await fixture.whenStable();

      expect(mockCommentService.addMessage).toHaveBeenCalledOnce();
    });

    it('gives the text back when it could not be sent', async () => {
      mockCommentService.addMessage.mockRejectedValueOnce(new Error('offline'));
      write('A long answer');
      sendButton().click();
      await fixture.whenStable();

      expect(field().value).toBe('A long answer');
      expect(sendButton().disabled).toBe(false);
    });

    it('keeps it while another thread is open', () => {
      write('Half a sent');
      component.expandedThreadId.set('thread-2');
      fixture.detectChanges();
      expect(field().value).toBe('');

      component.expandedThreadId.set('thread-1');
      fixture.detectChanges();
      expect(field().value).toBe('Half a sent');
    });

    it('leaves the list on the page while it is loaded again', async () => {
      const list = () =>
        fixture.nativeElement.querySelector('.comment-panel__gutter');
      const before = list();
      const reloaded = component['fetchThreads']();
      fixture.detectChanges();
      expect(list()).toBe(before);

      await reloaded;
      fixture.detectChanges();
      expect(list()).toBe(before);
    });
  });

  describe('deleting one message', () => {
    const secondMessage = {
      id: 'msg-2',
      threadId: 'thread-1',
      authorId: 'alice-id',
      authorName: 'Alice',
      text: 'Duplicate',
      createdAt: '2026-01-01T00:01:00Z',
      editedAt: null,
    };

    function twoMessageThread(): CommentThreadResponse {
      const thread = makeThread();
      return { ...thread, messages: [...thread.messages, secondMessage] };
    }

    function showExpanded(thread: CommentThreadResponse, canWrite = true) {
      fixture.componentRef.setInput('canWrite', canWrite);
      component.threads.set([thread]);
      component.expandedThreadId.set(thread.id);
      fixture.detectChanges();
    }

    function query(testId: string): HTMLButtonElement[] {
      return Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll(
          `[data-testid="${testId}"]`
        )
      );
    }

    it('offers delete per message only on threads with several messages', () => {
      showExpanded(makeThread());
      expect(query('panel-message-delete-btn')).toHaveLength(0);
      showExpanded(twoMessageThread());
      expect(query('panel-message-delete-btn')).toHaveLength(2);
    });

    it('offers delete on the only message when you wrote it', () => {
      const thread = makeThread();
      showExpanded({
        ...thread,
        messages: [{ ...thread.messages[0], authorUsername: 'alice' }],
      });
      expect(query('panel-message-delete-btn')).toHaveLength(1);
    });

    it('keeps Enter on a message button from toggling the thread', () => {
      showExpanded(twoMessageThread());
      const click = vi.spyOn(component, 'onThreadClick');
      const button = query('panel-message-delete-btn')[0];
      button.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
      expect(click).not.toHaveBeenCalled();
    });

    it('takes the cache from the reloaded thread', async () => {
      mockCommentService.isServerMode = true;
      fixture.componentRef.setInput('documentId', 'alice:my-story:doc-1');
      // Someone replied while this delete was in flight.
      const reloaded = makeThread();
      mockCommentService.listDocumentComments.mockResolvedValue([
        {
          ...reloaded,
          messages: [
            ...reloaded.messages,
            { ...secondMessage, id: 'msg-3', text: 'New reply' },
          ],
        },
      ]);
      const updatedSpy = vi.fn();
      component.commentUpdated.subscribe(updatedSpy);

      await component.onDeleteMessage(
        twoMessageThread(),
        'msg-2',
        new Event('click')
      );

      expect(updatedSpy).toHaveBeenCalledWith({
        commentId: 'thread-1',
        updates: { messageCount: 2 },
      });
    });

    it('offers no delete to readers', () => {
      showExpanded(twoMessageThread(), false);
      expect(query('panel-message-delete-btn')).toHaveLength(0);
    });

    it('needs a second click, then deletes a local message via the editor', () => {
      const spy = vi.fn();
      component.localDeleteMessage.subscribe(spy);
      showExpanded(twoMessageThread());

      query('panel-message-delete-btn')[1].click();
      fixture.detectChanges();
      expect(spy).not.toHaveBeenCalled();
      query('panel-message-delete-confirm-btn')[0].click();

      expect(spy).toHaveBeenCalledWith({
        commentId: 'thread-1',
        messageId: 'msg-2',
      });
      expect(mockCommentService.deleteMessage).not.toHaveBeenCalled();
    });

    it('deletes a server message and updates the mark cache', async () => {
      mockCommentService.isServerMode = true;
      const updatedSpy = vi.fn();
      component.commentUpdated.subscribe(updatedSpy);

      await component.onDeleteMessage(
        twoMessageThread(),
        'msg-2',
        new Event('click')
      );

      expect(mockCommentService.deleteMessage).toHaveBeenCalledWith(
        'alice',
        'my-story',
        'thread-1',
        'msg-2'
      );
      expect(updatedSpy).toHaveBeenCalledWith({
        commentId: 'thread-1',
        updates: { messageCount: 1 },
      });
    });

    it('reports the thread deleted when the server removed it', async () => {
      mockCommentService.isServerMode = true;
      mockCommentService.deleteMessage.mockResolvedValue({
        threadDeleted: true,
      });
      const deletedSpy = vi.fn();
      component.commentDeleted.subscribe(deletedSpy);

      await component.onDeleteMessage(
        twoMessageThread(),
        'msg-1',
        new Event('click')
      );

      expect(deletedSpy).toHaveBeenCalledWith('thread-1');
      expect(component.expandedThreadId()).toBeNull();
    });

    it('changes nothing when the server refuses', async () => {
      mockCommentService.isServerMode = true;
      mockCommentService.deleteMessage.mockRejectedValue(new Error('403'));
      const updatedSpy = vi.fn();
      component.commentUpdated.subscribe(updatedSpy);

      await component.onDeleteMessage(
        twoMessageThread(),
        'msg-2',
        new Event('click')
      );
      expect(updatedSpy).not.toHaveBeenCalled();
    });
  });

  it('offers to retry when the comments could not be loaded', async () => {
    const byTestId = (id: string): HTMLElement | null =>
      fixture.nativeElement.querySelector(`[data-testid="${id}"]`);
    mockCommentService.isServerMode = true;
    mockCommentService.listDocumentComments.mockRejectedValueOnce(
      new Error('offline')
    );
    fixture.componentRef.setInput('documentId', 'doc-1');
    fixture.componentRef.setInput('isOpen', true);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(byTestId('comment-panel-error')).toBeTruthy();
    expect(byTestId('comment-panel-empty')).toBeNull();

    mockCommentService.listDocumentComments.mockResolvedValue([makeThread()]);
    byTestId('comment-panel-retry')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(byTestId('comment-panel-error')).toBeNull();
    expect(byTestId('comment-panel-thread')).toBeTruthy();
  });

  it('marks a thread whose text is no longer in the document', () => {
    component.threads.set([
      makeThread({ id: 'kept' }),
      makeThread({ id: 'orphan' }),
    ]);
    fixture.componentRef.setInput('threadPositions', { kept: 100 });
    expect(
      component.positionedThreads().map(({ id, detached }) => [id, detached])
    ).toEqual([
      ['kept', false],
      ['orphan', true],
    ]);
  });

  it('makes room for the drawn height of a thread', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(90);
    component.threads.set([makeThread({ id: 'a' }), makeThread({ id: 'b' })]);
    fixture.componentRef.setInput('threadPositions', { a: 10, b: 20 });
    await fixture.whenStable();
    expect(component.positionedThreads().map(t => t.displayTop)).toEqual([
      10, 104,
    ]);
    vi.restoreAllMocks();
  });
});
