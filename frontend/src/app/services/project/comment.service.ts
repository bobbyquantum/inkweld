/**
 * Comment Service
 *
 * Manages comment threads and messages via REST API (server-authoritative)
 * and via ProseMirror marks (for positioning in the document).
 *
 * In server mode: thread data lives in SQLite, fetched on demand.
 * In local-only mode: thread data lives in the ProseMirror mark attributes.
 */

import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable, signal, type WritableSignal } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslocoService } from '@jsverse/transloco';
import { encodePathSegment } from '@utils/url-path';
import { type Mark } from 'prosemirror-model';
import { type EditorView } from 'prosemirror-view';
import {
  catchError,
  firstValueFrom,
  type Observable,
  throwError,
  timeout,
  TimeoutError,
} from 'rxjs';

import { type CommentMarkAttrs } from '../../components/comment-mark/comment-mark-schema';
import { LoggerService } from '../core/logger.service';
import { PublicProjectContextService } from '../core/public-project-context.service';
import { SetupService } from '../core/setup.service';
import { UnifiedUserService } from '../user/unified-user.service';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface CommentMessageResponse {
  id: string;
  threadId: string;
  authorId: string;
  authorName: string;
  /** Loads the author's avatar; absent on threads built from local marks */
  authorUsername?: string;
  text: string;
  createdAt: string;
  editedAt: string | null;
}

export interface CommentThreadResponse {
  id: string;
  documentId: string;
  projectId: string;
  authorId: string;
  authorName: string;
  /** Loads the author's avatar; absent on threads built from local marks */
  authorUsername?: string;
  resolved: boolean;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  messages: CommentMessageResponse[];
}

export interface CommentThreadSummary {
  id: string;
  documentId: string;
  projectId: string;
  authorId: string;
  authorName: string;
  /** Loads the author's avatar; absent on threads built from local marks */
  authorUsername?: string;
  resolved: boolean;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export interface UnreadCount {
  documentId: string;
  count: number;
}

/** Local-only message stored in the mark's messages attribute */
export interface LocalCommentMessage {
  id: string;
  authorName: string;
  /** Absent on messages written before it was recorded */
  authorUsername?: string;
  text: string;
  createdAt: number;
}

/** What became of a comment that somebody wrote. */
export type CommentOutcome =
  | 'added'
  /** It could not be sent. */
  | 'failed'
  /** Someone else has deleted the words it was about. */
  | 'gone';

const COMMENT_ID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** How long a new comment waits for a server that doesn't answer. */
const SEND_LIMIT_MS = 20_000;

/** How long the message stays that something could not be changed. */
const MESSAGE_DURATION_MS = 8000;

/** Whether the server may have done what it was asked, in spite of the error. */
function mayHaveArrived(error: unknown): boolean {
  return (
    error instanceof TimeoutError ||
    (error instanceof HttpErrorResponse &&
      (error.status === 0 || error.status >= 500))
  );
}

/** Length of the message preview cached on a comment mark. */
const PREVIEW_LENGTH = 100;

/**
 * The preview cached on a local-only comment's mark: the first 100
 * characters of its latest message.
 */
export function commentPreview(text: string): string {
  return text.length > PREVIEW_LENGTH
    ? text.substring(0, PREVIEW_LENGTH) + '…'
    : text;
}

/**
 * Whether `id` can be the id of a server comment thread or message. Both
 * are UUIDs: this client creates thread ids with `crypto.randomUUID()` (the
 * server accepts nothing else) and the server creates message ids the same
 * way. A mark with any other id is never sent to the server.
 */
export function isCommentId(id: unknown): id is string {
  return typeof id === 'string' && COMMENT_ID.test(id);
}

/** Return `id`, or throw when it is not a comment id ({@link isCommentId}). */
function requireCommentId(id: string): string {
  if (!isCommentId(id)) {
    throw new Error('Not a comment id');
  }
  return id;
}

/** Path of a project's comments, each segment encoded. */
export function commentsPath(username: string, slug: string): string {
  return `/api/v1/comments/${encodePathSegment(username)}/${encodePathSegment(slug)}`;
}

/**
 * Path of one comment thread, each segment encoded. The service also
 * requires `threadId` to be a comment id before it builds one.
 */
export function commentThreadPath(
  username: string,
  slug: string,
  threadId: string
): string {
  return `${commentsPath(username, slug)}/threads/${encodePathSegment(threadId)}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Service
// ─────────────────────────────────────────────────────────────────────────────

@Injectable({ providedIn: 'root' })
export class CommentService {
  private readonly http = inject(HttpClient);
  private readonly setupService = inject(SetupService);
  private readonly publicContext = inject(PublicProjectContextService);
  private readonly userService = inject(UnifiedUserService);
  private readonly logger = inject(LoggerService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);

  /** Addresses of threads without a mark that may still be on the server. */
  private readonly strayThreads = new Set<string>();

  /** Currently active (clicked) comment thread ID */
  readonly activeCommentId: WritableSignal<string | null> = signal(null);

  /** Comment click event data (set by plugin, consumed by editor component to show popover) */
  readonly commentClickEvent: WritableSignal<{
    attrs: CommentMarkAttrs;
    coords: { x: number; y: number };
  } | null> = signal(null);

  /** Trigger signal for add-comment shortcut (incremented by keyboard shortcut) */
  readonly addCommentTrigger: WritableSignal<number> = signal(0);

  /** Unread counts per document, keyed by documentId */
  readonly unreadCounts: WritableSignal<Map<string, number>> = signal(
    new Map<string, number>()
  );

  private get basePath(): string {
    return this.setupService.getServerUrl() ?? '';
  }

  get isServerMode(): boolean {
    return !!this.basePath;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Mark Operations (ProseMirror)
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Comment on the selected words, which stay selected while others write.
   * With a server the thread is made there first, and without one it is kept in
   * the mark. Once it is `cancelled`, an answer that is still on its way changes
   * nothing any more.
   */
  async addComment(
    view: EditorView,
    text: string,
    username: string,
    slug: string,
    cancelled?: AbortSignal
  ): Promise<CommentOutcome> {
    const commentType = view.state.schema.marks['comment'];
    if (!commentType) {
      this.logger.error('CommentService', 'Comment mark type not in schema');
      return 'failed';
    }
    if (view.state.selection.empty) return 'gone';

    const attrs = this.isServerMode
      ? await this.startThread(username, slug, text)
      : this.localThread(text);
    if (!attrs) return 'failed';

    const { selection, tr } = view.state;
    if (cancelled?.aborted || view.isDestroyed || selection.empty) {
      if (!attrs.localOnly) this.dropThread(username, slug, attrs.commentId);
      return 'gone';
    }
    const { from, to } = selection;
    view.dispatch(tr.addMark(from, to, commentType.create(attrs)));
    return 'added';
  }

  /** Makes a thread on the server; null when that didn't work. */
  private async startThread(
    username: string,
    slug: string,
    text: string
  ): Promise<CommentMarkAttrs | null> {
    const threadId = crypto.randomUUID();
    try {
      const documentId = this.activeDocumentId;
      if (!documentId) throw new Error('No document is open');
      const { id, createdAt } = await this.createThread(username, slug, {
        id: threadId,
        documentId,
        text,
      });
      // The server answers again, so what an earlier try left there can go
      // The server answers again
      for (const url of this.strayThreads) this.deleteStray(url);
      // The mark holds no author or text (see updateCommentMarkCache)
      return {
        commentId: id,
        authorName: '',
        preview: '',
        messageCount: 1,
        resolved: false,
        createdAt: new Date(createdAt).getTime(),
        localOnly: false,
        messages: null,
      };
    } catch (error) {
      this.logger.error(
        'CommentService',
        'Failed to create comment thread',
        error
      );
      // Another try makes another thread, and this one may be there already
      if (mayHaveArrived(error)) this.dropThread(username, slug, threadId);
      return null;
    }
  }

  /** A thread that is kept in the mark. */
  private localThread(text: string): CommentMarkAttrs {
    const user = this.userService.currentUser();
    const authorName = user?.name || user?.username || 'Unknown';
    const createdAt = Date.now();
    const message: LocalCommentMessage = {
      id: crypto.randomUUID(),
      authorName,
      authorUsername: user?.username,
      text,
      createdAt,
    };
    return {
      commentId: crypto.randomUUID(),
      authorName,
      preview: commentPreview(text),
      messageCount: 1,
      resolved: false,
      createdAt,
      localOnly: true,
      messages: JSON.stringify([message]),
    };
  }

  /** Deletes a thread that no mark leads to, now or with the next comment. */
  private dropThread(username: string, slug: string, threadId: string): void {
    const url = this.threadUrl(username, slug, threadId);
    this.strayThreads.add(url);
    this.deleteStray(url);
  }

  /** Forgets a stray thread once the server has deleted it. */
  private deleteStray(url: string): void {
    void this.deleteQuietly(url).then(isDeleted => {
      if (isDeleted) this.strayThreads.delete(url);
    });
  }

  private async deleteQuietly(url: string): Promise<boolean> {
    try {
      await this.send(this.http.delete(url, { withCredentials: true }));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Remove the comment mark from the document (used when resolving/deleting).
   */
  removeCommentMark(view: EditorView, commentId: string): void {
    const { state } = view;
    const commentType = state.schema.marks['comment'];
    if (!commentType) return;

    let tr = state.tr;
    state.doc.descendants((node, pos) => {
      const mark = node.marks.find(
        m => m.type === commentType && m.attrs['commentId'] === commentId
      );
      if (mark) {
        tr = tr.removeMark(pos, pos + node.nodeSize, mark);
      }
    });

    if (tr.docChanged) {
      view.dispatch(tr);
    }
  }

  /**
   * Update cached attributes on a comment mark (after fetching fresh data).
   *
   * Everyone who can open a document receives its marks, including readers
   * of a public project whose owner hides comments. So a server comment's
   * mark holds no author name or message text: any an older version left
   * there are cleared here. A local-only comment has no other store.
   */
  updateCommentMarkCache(
    view: EditorView,
    commentId: string,
    updates: Partial<CommentMarkAttrs>
  ): void {
    const { state } = view;
    const commentType = state.schema.marks['comment'];
    if (!commentType) return;

    let tr = state.tr;
    state.doc.descendants((node, pos) => {
      const oldMark = node.marks.find(
        (m: Mark) =>
          m.type === commentType && m.attrs['commentId'] === commentId
      );
      if (oldMark) {
        const attrs = { ...oldMark.attrs, ...updates };
        if (!attrs['localOnly']) {
          attrs['authorName'] = '';
          attrs['preview'] = '';
        }
        const newMark = commentType.create(attrs);
        tr = tr.removeMark(pos, pos + node.nodeSize, oldMark);
        tr = tr.addMark(pos, pos + node.nodeSize, newMark);
      }
    });

    if (tr.docChanged) {
      // The counts are renewed whenever comments are looked at, and a reply is
      // no change of the text. Ctrl+Z takes back what was written, not these.
      view.dispatch(tr.setMeta('addToHistory', false));
    }
  }

  /**
   * Find all comment marks in the current document.
   */
  getCommentMarks(view: EditorView): CommentMarkAttrs[] {
    const { state } = view;
    const commentType = state.schema.marks['comment'];
    if (!commentType) return [];

    const seen = new Set<string>();
    const result: CommentMarkAttrs[] = [];

    state.doc.descendants(node => {
      for (const mark of node.marks) {
        if (mark.type === commentType) {
          const id = mark.attrs['commentId'] as string;
          if (id && !seen.has(id)) {
            seen.add(id);
            result.push(mark.attrs as CommentMarkAttrs);
          }
        }
      }
    });

    return result;
  }

  /**
   * Find all comment marks with their document positions (for gutter positioning).
   * Returns the first occurrence position for each unique commentId.
   */
  getCommentMarksWithPositions(
    view: EditorView
  ): Array<{ attrs: CommentMarkAttrs; from: number }> {
    const { state } = view;
    const commentType = state.schema.marks['comment'];
    if (!commentType) return [];

    const seen = new Set<string>();
    const result: Array<{ attrs: CommentMarkAttrs; from: number }> = [];

    state.doc.descendants((node, pos) => {
      for (const mark of node.marks) {
        if (mark.type === commentType) {
          const id = mark.attrs['commentId'] as string;
          if (id && !seen.has(id)) {
            seen.add(id);
            result.push({ attrs: mark.attrs as CommentMarkAttrs, from: pos });
          }
        }
      }
    });

    return result;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // REST API Operations (Server Mode)
  //
  // Every path segment is encoded (encodePathSegment), and thread and message
  // ids must be comment ids (isCommentId): a method given anything else
  // rejects without sending a request.
  // ─────────────────────────────────────────────────────────────────────────

  async createThread(
    username: string,
    slug: string,
    data: { id: string; documentId: string; text: string }
  ): Promise<CommentThreadResponse> {
    const url = this.projectUrl(username, slug);
    return await this.send(
      this.http
        .post<CommentThreadResponse>(url, data, { withCredentials: true })
        .pipe(timeout(SEND_LIMIT_MS))
    );
  }

  async getThread(
    username: string,
    slug: string,
    threadId: string
  ): Promise<CommentThreadResponse> {
    const url = this.threadUrl(username, slug, threadId);
    return await this.send(
      this.http.get<CommentThreadResponse>(url, { withCredentials: true })
    );
  }

  async listDocumentComments(
    username: string,
    slug: string,
    documentName: string
  ): Promise<CommentThreadResponse[]> {
    const url = `${this.projectUrl(username, slug)}/doc/${encodePathSegment(documentName)}`;
    return await this.send(
      this.http.get<CommentThreadResponse[]>(url, { withCredentials: true })
    );
  }

  async listProjectComments(
    username: string,
    slug: string
  ): Promise<CommentThreadSummary[]> {
    const url = this.projectUrl(username, slug);
    return await this.send(
      this.http.get<CommentThreadSummary[]>(url, { withCredentials: true })
    );
  }

  async addMessage(
    username: string,
    slug: string,
    threadId: string,
    text: string
  ): Promise<CommentMessageResponse> {
    const url = `${this.threadUrl(username, slug, threadId)}/messages`;
    return await this.change(
      this.http.post<CommentMessageResponse>(
        url,
        { text },
        { withCredentials: true }
      ),
      'editor.comments.replyFailed'
    );
  }

  async resolveThread(
    username: string,
    slug: string,
    threadId: string
  ): Promise<void> {
    const url = `${this.threadUrl(username, slug, threadId)}/resolve`;
    await this.change(this.http.patch(url, {}, { withCredentials: true }));
  }

  async unresolveThread(
    username: string,
    slug: string,
    threadId: string
  ): Promise<void> {
    const url = `${this.threadUrl(username, slug, threadId)}/unresolve`;
    await this.change(this.http.patch(url, {}, { withCredentials: true }));
  }

  async deleteThread(
    username: string,
    slug: string,
    threadId: string
  ): Promise<void> {
    const url = this.threadUrl(username, slug, threadId);
    await this.change(this.http.delete(url, { withCredentials: true }));
  }

  async deleteMessage(
    username: string,
    slug: string,
    threadId: string,
    messageId: string
  ): Promise<{ threadDeleted: boolean }> {
    const url = `${this.threadUrl(username, slug, threadId)}/messages/${encodePathSegment(requireCommentId(messageId))}`;
    return await this.change(
      this.http.delete<{
        message: string;
        threadDeleted: boolean;
      }>(url, { withCredentials: true })
    );
  }

  async fetchUnreadCounts(username: string, slug: string): Promise<void> {
    if (this.publicContext.active()) return;
    if (!this.isServerMode) return;
    try {
      const url = `${this.projectUrl(username, slug)}/unread`;
      const counts = await this.send(
        this.http.get<UnreadCount[]>(url, { withCredentials: true })
      );
      const map = new Map<string, number>();
      for (const c of counts) {
        map.set(c.documentId, c.count);
      }
      this.unreadCounts.set(map);
    } catch {
      // Silently fail — unread counts are non-critical
    }
  }

  async markSeen(
    username: string,
    slug: string,
    documentId: string
  ): Promise<void> {
    if (this.publicContext.active()) return;
    if (!this.isServerMode) return;
    try {
      const url = `${this.projectUrl(username, slug)}/seen`;
      await this.send(
        this.http.post(url, { documentId }, { withCredentials: true })
      );
      // Clear unread count for this document locally
      const counts = new Map(this.unreadCounts());
      counts.delete(documentId);
      this.unreadCounts.set(counts);
    } catch {
      // Silently fail
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Local-Only Operations
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Add a reply in local-only mode by updating the mark's messages attribute.
   */
  addLocalReply(view: EditorView, commentId: string, text: string): void {
    const user = this.userService.currentUser();
    const authorName = user?.name || user?.username || 'You';

    const attrs = this.getCommentMarks(view).find(
      a => a.commentId === commentId
    );
    if (!attrs?.localOnly) return;

    let messages: LocalCommentMessage[];
    try {
      messages = attrs.messages
        ? (JSON.parse(attrs.messages) as LocalCommentMessage[])
        : [];
    } catch {
      messages = [];
    }

    messages.push({
      id: crypto.randomUUID(),
      authorName,
      authorUsername: user?.username,
      text,
      createdAt: Date.now(),
    });

    this.updateCommentMarkCache(view, commentId, {
      messages: JSON.stringify(messages),
      messageCount: messages.length,
      preview: commentPreview(text),
    });
  }

  /**
   * Delete one message of a local-only thread. Deleting the last message
   * removes the comment, as the server does for its threads.
   */
  deleteLocalMessage(
    view: EditorView,
    commentId: string,
    messageId: string
  ): void {
    const attrs = this.getCommentMarks(view).find(
      a => a.commentId === commentId
    );
    if (!attrs?.localOnly) return;

    let messages: LocalCommentMessage[];
    try {
      messages = attrs.messages
        ? (JSON.parse(attrs.messages) as LocalCommentMessage[])
        : [];
    } catch {
      messages = [];
    }

    const remaining = messages.filter(m => m.id !== messageId);
    if (remaining.length === messages.length) return;
    const last = remaining.at(-1);
    if (!last) {
      this.removeCommentMark(view, commentId);
      return;
    }
    this.updateCommentMarkCache(view, commentId, {
      messages: JSON.stringify(remaining),
      messageCount: remaining.length,
      preview: commentPreview(last.text),
    });
  }

  /**
   * Resolve a local-only comment (removes the mark).
   */
  resolveLocalComment(view: EditorView, commentId: string): void {
    this.removeCommentMark(view, commentId);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Helpers
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Get the active document ID from the current project context.
   * This must be set by the document editor component.
   */
  private activeDocumentId: string | null = null;

  setActiveDocumentId(documentId: string | null): void {
    this.activeDocumentId = documentId;
  }

  private projectUrl(username: string, slug: string): string {
    return `${this.basePath}${commentsPath(username, slug)}`;
  }

  /** URL of one thread. Throws when `threadId` is not a comment id. */
  private threadUrl(username: string, slug: string, threadId: string): string {
    return `${this.basePath}${commentThreadPath(username, slug, requireCommentId(threadId))}`;
  }

  /** Sends a request. An error is logged, and left to the caller. */
  private send<T>(request: Observable<T>): Promise<T> {
    return firstValueFrom(
      request.pipe(
        catchError((error: unknown) => {
          this.logger.error('CommentService', 'HTTP error', error);
          return throwError(() => error);
        })
      )
    );
  }

  /**
   * Sends a change that somebody asked for, and tells them when it doesn't
   * work: what they pressed stays as it was, which would look like nothing.
   */
  private async change<T>(
    request: Observable<T>,
    failed = 'editor.comments.changeFailed'
  ): Promise<T> {
    try {
      return await this.send(request);
    } catch (error) {
      const isRefused =
        error instanceof HttpErrorResponse && [403, 404].includes(error.status);
      this.snackBar.open(
        this.transloco.translate(
          isRefused ? 'editor.comments.changeRefused' : failed
        ),
        this.transloco.translate('dismiss'),
        { duration: MESSAGE_DURATION_MS }
      );
      throw error;
    }
  }
}
