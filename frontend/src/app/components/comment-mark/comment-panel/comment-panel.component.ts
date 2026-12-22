import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChildren,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { formatRelativeDate } from '@utils/date-format';

import type {
  CommentMessageResponse,
  CommentThreadResponse,
  LocalCommentMessage,
} from '../../../services/project/comment.service';
import {
  commentPreview,
  CommentService,
} from '../../../services/project/comment.service';
import { UnifiedUserService } from '../../../services/user/unified-user.service';
import { UserAvatarComponent } from '../../user-avatar/user-avatar.component';
import type { CommentMarkAttrs } from '../comment-mark-schema';

interface PositionedThread extends CommentThreadResponse {
  displayTop: number;
  /** The commented text is no longer in the document. */
  detached: boolean;
}

@Component({
  selector: 'app-comment-panel',
  standalone: true,
  imports: [
    TooltipAriaLabelDirective,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    TranslocoModule,
    UserAvatarComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './comment-panel.component.html',
  styleUrls: ['./comment-panel.component.scss'],
})
export class CommentPanelComponent {
  private readonly commentService = inject(CommentService);
  private readonly transloco = inject(TranslocoService);
  private readonly userService = inject(UnifiedUserService);

  /** Project coordinates */
  username = input.required<string>();
  slug = input.required<string>();

  /** Document ID for filtering */
  documentId = input<string | null>(null);

  /** Whether the panel is open */
  isOpen = input(false);

  /** Currently active comment marks in the editor (for local-only fallback) */
  commentMarks = input<CommentMarkAttrs[]>([]);

  /** Map of commentId → Y offset (px) relative to editor content top */
  threadPositions = input<Record<string, number>>({});

  /** Editor scroll container's scrollTop */
  editorScrollTop = input(0);

  /** Editor scroll container's scrollHeight */
  editorContentHeight = input(0);

  /** Whether the user has write access */
  canWrite = input(false);

  /** Emitted when the panel is closed */
  closed = output<void>();

  /** Emitted when a thread is clicked (to scroll/highlight in editor) */
  threadSelected = output<string>();

  /** Emitted when a thread is resolved */
  commentResolved = output<string>();

  /** Emitted when a thread is deleted */
  commentDeleted = output<string>();

  /** Emitted when a thread is updated (reply, unresolve) */
  commentUpdated = output<{
    commentId: string;
    updates: Partial<CommentMarkAttrs>;
  }>();

  /** Emitted for a reply to a local-only thread, which lives in the mark */
  localReply = output<{ commentId: string; text: string }>();

  /** Emitted to delete one message of a local-only thread */
  localDeleteMessage = output<{ commentId: string; messageId: string }>();

  /** Emitted on thread hover (commentId or null for leave) */
  threadHovered = output<string | null>();

  /** Emitted when the user scrolls (wheel) over the panel gutter.
   *  The editor listens and scrolls its content to match. */
  scrollEditor = output<number>();

  loading = signal(false);
  readonly loadFailed = signal(false);
  threads = signal<CommentThreadResponse[]>([]);
  expandedThreadId = signal<string | null>(null);
  /** The message whose delete button was clicked once and awaits a second click. */
  readonly pendingDeleteId = signal<string | null>(null);

  /** Whether running without a server (local-only mode) */
  isLocalMode = computed(() => !this.commentService.isServerMode);

  private readonly threadElements = viewChildren<
    string,
    ElementRef<HTMLElement>
  >('threadElement', { read: ElementRef });

  /** Drawn height of each thread, by id */
  private readonly threadHeights = signal<Readonly<Record<string, number>>>({});

  /** Threads sorted and positioned for gutter display */
  positionedThreads = computed<PositionedThread[]>(() => {
    const threads = this.threads();
    const positions = this.threadPositions();
    const heights = this.threadHeights();
    const expandedId = this.expandedThreadId();

    // Sort by document position
    const sorted = [...threads].sort((a, b) => {
      const posA = positions[a.id] ?? Number.MAX_VALUE;
      const posB = positions[b.id] ?? Number.MAX_VALUE;
      return posA - posB;
    });

    // Collision resolution: ensure threads don't overlap. The heights are for
    // the first pass, before the threads have been drawn and measured.
    const minGap = 4;
    const collapsedHeight = 52;
    const expandedHeight = 220;
    let lastBottom = 0;

    return sorted.map(thread => {
      const naturalTop = positions[thread.id] ?? lastBottom;
      const displayTop = Math.max(naturalTop, lastBottom);
      const height =
        heights[thread.id] ||
        (expandedId === thread.id ? expandedHeight : collapsedHeight);
      lastBottom = displayTop + height + minGap;
      return { ...thread, displayTop, detached: !(thread.id in positions) };
    });
  });

  constructor() {
    // Refresh when panel opens, documentId changes, or commentMarks change
    effect(() => {
      const open = this.isOpen();
      const _docId = this.documentId();
      const _marks = this.commentMarks();
      if (open) {
        void this.fetchThreads();
      }
    });

    // A long reply or an open conversation takes the room it needs
    afterRenderEffect({
      read: () => {
        this.expandedThreadId();
        this.threads();
        this.threadPositions();
        this.pendingDeleteId();
        const heights: Record<string, number> = {};
        for (const { nativeElement } of this.threadElements()) {
          const id = nativeElement.dataset['threadId'];
          if (id) heights[id] = nativeElement.offsetHeight;
        }
        const known = untracked(this.threadHeights);
        const ids = Object.keys(heights);
        if (
          ids.length !== Object.keys(known).length ||
          ids.some(id => heights[id] !== known[id])
        ) {
          this.threadHeights.set(heights);
        }
      },
    });
  }

  protected async fetchThreads(): Promise<void> {
    if (!this.commentService['isServerMode']) {
      this.buildLocalThreads();
      return;
    }

    this.loading.set(true);
    this.loadFailed.set(false);
    try {
      const docId = this.documentId();
      let result: CommentThreadResponse[];
      if (docId) {
        const documentName = docId.includes(':')
          ? docId.split(':').pop()!
          : docId;
        result = await this.commentService.listDocumentComments(
          this.username(),
          this.slug(),
          documentName
        );
      } else {
        const summaries = await this.commentService.listProjectComments(
          this.username(),
          this.slug()
        );
        result = summaries.map(s => ({
          ...s,
          resolvedBy: null,
          resolvedAt: null,
          messages: [],
        }));
      }
      this.threads.set(result);
    } catch {
      this.threads.set([]);
      this.loadFailed.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  private buildLocalThreads(): void {
    const marks = this.commentMarks();
    const threads: CommentThreadResponse[] = marks.map(m => {
      let messages: CommentMessageResponse[] = [];
      if (m.messages) {
        try {
          const local = JSON.parse(m.messages) as LocalCommentMessage[];
          messages = local.map(lm => ({
            id: lm.id,
            threadId: m.commentId,
            authorId: '',
            authorName: lm.authorName,
            authorUsername: lm.authorUsername,
            text: lm.text,
            createdAt: new Date(lm.createdAt).toISOString(),
            editedAt: null,
          }));
        } catch {
          // Invalid JSON
        }
      }
      return {
        id: m.commentId,
        documentId: '',
        projectId: '',
        authorId: '',
        authorName: m.authorName,
        // The thread's author wrote its first message
        authorUsername: messages[0]?.authorUsername,
        resolved: m.resolved,
        resolvedBy: null,
        resolvedAt: null,
        createdAt: m.createdAt
          ? new Date(m.createdAt).toISOString()
          : new Date().toISOString(),
        updatedAt: m.createdAt
          ? new Date(m.createdAt).toISOString()
          : new Date().toISOString(),
        messages,
      };
    });
    this.threads.set(threads);
    this.loading.set(false);
  }

  onThreadClick(thread: CommentThreadResponse): void {
    if (this.expandedThreadId() === thread.id) {
      // Collapse
      this.expandedThreadId.set(null);
      this.commentService.activeCommentId.set(null);
    } else {
      // Expand & select
      this.expandedThreadId.set(thread.id);
      this.commentService.activeCommentId.set(thread.id);
      this.threadSelected.emit(thread.id);
    }
  }

  async onResolve(thread: CommentThreadResponse, event: Event): Promise<void> {
    event.stopPropagation();
    if (this.isLocalMode()) {
      this.commentResolved.emit(thread.id);
      this.expandedThreadId.set(null);
      return;
    }
    try {
      await this.commentService.resolveThread(
        this.username(),
        this.slug(),
        thread.id
      );
      this.commentResolved.emit(thread.id);
      await this.fetchThreads();
    } catch {
      // Error logged by service
    }
  }

  async onUnresolve(
    thread: CommentThreadResponse,
    event: Event
  ): Promise<void> {
    event.stopPropagation();
    if (this.isLocalMode()) {
      this.commentUpdated.emit({
        commentId: thread.id,
        updates: { resolved: false },
      });
      return;
    }
    try {
      await this.commentService.unresolveThread(
        this.username(),
        this.slug(),
        thread.id
      );
      this.commentUpdated.emit({
        commentId: thread.id,
        updates: { resolved: false },
      });
      await this.fetchThreads();
    } catch {
      // Error logged by service
    }
  }

  async onDelete(thread: CommentThreadResponse, event: Event): Promise<void> {
    event.stopPropagation();
    if (this.isLocalMode()) {
      this.commentDeleted.emit(thread.id);
      this.expandedThreadId.set(null);
      return;
    }
    try {
      await this.commentService.deleteThread(
        this.username(),
        this.slug(),
        thread.id
      );
      this.commentDeleted.emit(thread.id);
      this.expandedThreadId.set(null);
      await this.fetchThreads();
    } catch {
      // Error logged by service
    }
  }

  /**
   * Whether to offer delete on a message: on any message once the thread
   * has more than one (the server lets only its author or the project
   * owner delete it), and on the only message when you wrote it, since
   * deleting the thread is limited to its author and the project owner.
   */
  canDeleteMessage(
    thread: CommentThreadResponse,
    msg: { authorUsername?: string }
  ): boolean {
    if (!this.canWrite()) return false;
    if (thread.messages.length > 1) return true;
    const username = this.userService.currentUser()?.username;
    return !!username && msg.authorUsername === username;
  }

  /** Delete one message of a thread (the second click of the inline confirm). */
  async onDeleteMessage(
    thread: CommentThreadResponse,
    messageId: string,
    event: Event
  ): Promise<void> {
    event.stopPropagation();
    this.pendingDeleteId.set(null);
    if (this.isLocalMode()) {
      // The messages live in the mark; the editor applies the delete and
      // passes the refreshed marks back in, which rebuilds the threads.
      this.localDeleteMessage.emit({ commentId: thread.id, messageId });
      return;
    }
    try {
      const { threadDeleted } = await this.commentService.deleteMessage(
        this.username(),
        this.slug(),
        thread.id,
        messageId
      );
      if (threadDeleted) {
        this.commentDeleted.emit(thread.id);
        this.expandedThreadId.set(null);
        await this.fetchThreads();
        return;
      }
      // Reload first so the cache reflects the thread as stored, including
      // replies others added meanwhile; fall back to this view's copy.
      await this.fetchThreads();
      const survivors =
        this.threads().find(t => t.id === thread.id)?.messages ??
        thread.messages.filter(m => m.id !== messageId);
      const last = survivors.at(-1);
      this.commentUpdated.emit({
        commentId: thread.id,
        updates: {
          messageCount: survivors.length,
          ...(last ? { preview: commentPreview(last.text) } : {}),
        },
      });
    } catch {
      // Error logged by service (e.g. not the message's author)
    }
  }

  /** First click of a message's delete button: ask for a second click. */
  requestDeleteMessage(messageId: string, event: Event): void {
    event.stopPropagation();
    this.pendingDeleteId.set(messageId);
  }

  async onReply(
    thread: CommentThreadResponse,
    inputEl: HTMLInputElement
  ): Promise<void> {
    const text = inputEl.value.trim();
    if (!text) return;

    if (this.isLocalMode()) {
      // The messages live in the mark; the editor applies the reply and
      // passes the refreshed marks back in, which rebuilds the threads.
      this.localReply.emit({ commentId: thread.id, text });
      inputEl.value = '';
      return;
    }

    try {
      await this.commentService.addMessage(
        this.username(),
        this.slug(),
        thread.id,
        text
      );
      inputEl.value = '';
      this.commentUpdated.emit({
        commentId: thread.id,
        updates: {
          messageCount: thread.messages.length + 1,
          preview: commentPreview(text),
        },
      });
      await this.fetchThreads();
    } catch {
      // Error logged by service
    }
  }

  getPreview(thread: CommentThreadResponse): string {
    if (thread.messages.length > 0) {
      const text = thread.messages[0].text;
      return text.length > 80 ? text.substring(0, 80) + '…' : text;
    }
    return '';
  }

  formatDate(date: string): string {
    return formatRelativeDate(date, this.transloco.getActiveLang());
  }

  /**
   * Relay wheel scroll events over the gutter to the editor so the user
   * can scroll the editor content by scrolling over the side panel.
   */
  onWheel(event: WheelEvent): void {
    event.preventDefault();
    this.scrollEditor.emit(event.deltaY);
  }
}
