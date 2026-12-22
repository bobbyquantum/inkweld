import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  type ElementRef,
  inject,
  input,
  output,
  signal,
  untracked,
  ViewChild,
} from '@angular/core';
import { form, FormField } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DismissableDirective } from '@directives/dismissable.directive';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { formatRelativeDate } from '@utils/date-format';

import type {
  CommentThreadResponse,
  LocalCommentMessage,
} from '../../../services/project/comment.service';
import {
  commentPreview,
  CommentService,
  isCommentId,
} from '../../../services/project/comment.service';
import { UnifiedUserService } from '../../../services/user/unified-user.service';
import { UserAvatarComponent } from '../../user-avatar/user-avatar.component';
import type { CommentMarkAttrs } from '../comment-mark-schema';

interface CommentReplyFormValue {
  replyText: string;
}

@Component({
  selector: 'app-comment-popover',
  standalone: true,
  imports: [
    DismissableDirective,
    TooltipAriaLabelDirective,
    FormField,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    TranslocoModule,
    UserAvatarComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './comment-popover.component.html',
  styleUrls: ['./comment-popover.component.scss'],
})
export class CommentPopoverComponent {
  private readonly commentService = inject(CommentService);
  private readonly transloco = inject(TranslocoService);
  private readonly userService = inject(UnifiedUserService);

  /** The mark attributes of the clicked comment */
  attrs = input.required<CommentMarkAttrs>();
  /** Public and viewer sessions may read threads but cannot alter them. */
  readOnly = input(false);

  /** Project coordinates for REST calls */
  username = input.required<string>();
  slug = input.required<string>();

  /** Viewport coordinates where the popover should appear */
  position = input.required<{ x: number; y: number }>();

  /** Emitted when the popover should close */
  closed = output<void>();

  /** Emitted when thread is resolved or deleted (mark should be removed) */
  resolved = output<string>();

  /** Emitted when thread is deleted */
  deleted = output<string>();

  /** Emitted when thread data changes (mark cache should update) */
  updated = output<{ commentId: string; updates: Partial<CommentMarkAttrs> }>();

  /** Emitted for a reply to a local-only thread, which lives in the mark */
  localReply = output<{ commentId: string; text: string }>();

  /** Emitted to delete one message of a local-only thread */
  localDeleteMessage = output<{ commentId: string; messageId: string }>();

  @ViewChild('messagesContainer')
  messagesContainer?: ElementRef<HTMLDivElement>;

  loading = signal(true);
  thread = signal<CommentThreadResponse | null>(null);
  /** The message whose delete button was clicked once and awaits a second click. */
  readonly pendingDeleteId = signal<string | null>(null);
  /** True while a reply is being sent, so Enter pressed twice sends it once. */
  private sending = false;
  readonly model = signal<CommentReplyFormValue>({ replyText: '' });
  readonly form = form(this.model);

  /**
   * The loaded server thread when it is the open mark's, else null. The
   * editor reuses this popover when another highlight is clicked, so a
   * thread loaded for an earlier mark is never shown or acted on.
   */
  private readonly openThread = computed(() => {
    const t = this.thread();
    return t?.id === this.attrs().commentId ? t : null;
  });

  /**
   * A server comment that cannot be shown: its id is not a comment id (it is
   * never sent to the server), or no thread with its id has loaded. The
   * popover then offers no server actions, only a notice and Close.
   */
  readonly unavailable = computed(
    () =>
      !this.loading() && !this.attrs().localOnly && this.openThread() === null
  );

  /** Bumped per thread load, so a late response for another mark is dropped. */
  private loadGeneration = 0;

  /** Unified message list (works for both server and local-only) */
  messages = computed<
    Array<{
      id: string;
      authorName: string;
      authorUsername?: string;
      text: string;
      createdAt: string | number;
    }>
  >(() => {
    const t = this.openThread();
    if (t) return t.messages;

    // Local-only fallback
    const a = this.attrs();
    if (a.localOnly && a.messages) {
      try {
        return JSON.parse(a.messages) as LocalCommentMessage[];
      } catch {
        return [];
      }
    }
    return [];
  });

  /**
   * Whether to offer delete on a message: on any message once the thread
   * has more than one (the server lets only its author or the project
   * owner delete it), and on the only message when you wrote it, since
   * deleting the thread is limited to its author and the project owner.
   */
  canDeleteMessage(msg: { authorUsername?: string }): boolean {
    if (this.readOnly() || this.unavailable()) return false;
    if (this.messages().length > 1) return true;
    const username = this.userService.currentUser()?.username;
    return !!username && msg.authorUsername === username;
  }

  /** Last messageCount seen per comment, to spot a change made elsewhere. */
  private lastMessageCount: { id: string; count: number } | null = null;

  threadAuthor = computed(() => {
    return (
      this.openThread()?.authorName ??
      this.attrs().authorName ??
      this.transloco.translate('editor.comments.unknownAuthor')
    );
  });

  /** Whose picture to show: a display name would give someone else's */
  threadAuthorUsername = computed(
    () => this.openThread()?.authorUsername || this.threadAuthor()
  );

  threadDate = computed(() => {
    const t = this.openThread();
    if (t) return this.formatDate(t.createdAt);
    const a = this.attrs();
    return a.createdAt ? this.formatDate(a.createdAt) : '';
  });

  /** Adjust position to keep popover within viewport */
  adjustedPosition = computed(() => {
    const pos = this.position();
    const popoverWidth = 320;
    const popoverHeight = 300;
    const margin = 8;

    let left = pos.x;
    let top = pos.y + 24; // Below the click point

    // Keep within horizontal bounds
    if (left + popoverWidth > globalThis.innerWidth - margin) {
      left = globalThis.innerWidth - popoverWidth - margin;
    }
    if (left < margin) left = margin;

    // If below would overflow, show above
    if (top + popoverHeight > globalThis.innerHeight - margin) {
      top = pos.y - popoverHeight - 8;
    }
    if (top < margin) top = margin;

    return { top, left };
  });

  private readonly commentId = computed(() => this.attrs().commentId);
  private readonly localOnly = computed(() => this.attrs().localOnly);

  constructor() {
    // A delete or reply made in the side panel only changes the mark's
    // cached count; reload the open thread when that count moves away
    // from what it shows.
    effect(() => {
      const { commentId, messageCount, localOnly } = this.attrs();
      const previous = this.lastMessageCount;
      this.lastMessageCount = { id: commentId, count: messageCount };
      if (previous?.id !== commentId || previous.count === messageCount) {
        return;
      }
      if (localOnly || !isCommentId(commentId)) return;
      untracked(() => {
        const shown = this.openThread();
        if (shown && shown.messages.length !== messageCount) {
          void this.fetchThread(commentId);
        }
      });
    });

    // Fetch thread data when the thread changes. Tracks only the id and
    // storage mode, so refreshed mark attrs (a reply, an unresolve) don't
    // trigger another fetch.
    effect(() => {
      const commentId = this.commentId();
      this.pendingDeleteId.set(null);
      if (!commentId) return;

      // A local-only thread lives in the mark. An id that is not a comment id
      // is never sent to the server; the popover shows it as unavailable.
      if (this.localOnly() || !isCommentId(commentId)) {
        this.loadGeneration++;
        this.thread.set(null);
        this.loading.set(false);
        return;
      }

      void this.fetchThread(commentId).then(thread => {
        if (thread) this.refreshStaleMark(commentId, thread);
      });
    });
  }

  /**
   * The resolved state to show: the loaded thread's when there is one, as
   * the mark's cached flag can be stale (another client or an agent
   * resolved or reopened the thread).
   */
  readonly isResolved = computed(
    () => this.openThread()?.resolved ?? this.attrs().resolved
  );

  /**
   * Bring the mark's cached resolved flag, message count and preview in line
   * with the thread just loaded, so a mark another client or an agent left
   * stale is corrected when it is opened.
   */
  private refreshStaleMark(
    commentId: string,
    thread: CommentThreadResponse
  ): void {
    const a = this.attrs();
    if (this.readOnly() || a.commentId !== commentId) return;
    const updates: Partial<CommentMarkAttrs> = {};
    if (thread.resolved !== a.resolved) updates.resolved = thread.resolved;
    if (thread.messages.length !== a.messageCount) {
      updates.messageCount = thread.messages.length;
    }
    // Two replies stored at once can leave the older one's preview cached.
    const last = thread.messages.at(-1);
    if (last && commentPreview(last.text) !== a.preview) {
      updates.preview = commentPreview(last.text);
    }
    if (Object.keys(updates).length > 0) {
      this.updated.emit({ commentId, updates });
    }
  }

  /**
   * The id to act on for a server thread, or null when there is none to act
   * on: a local-only mark, an id that is not a comment id, or no loaded
   * thread for the open mark.
   */
  private serverThreadId(): string | null {
    const a = this.attrs();
    if (a.localOnly || !isCommentId(a.commentId) || !this.openThread()) {
      return null;
    }
    return a.commentId;
  }

  /**
   * Fetch a server thread and return it (null when it does not load). It is
   * shown only while `commentId` is still the open mark and no later load
   * has started.
   */
  private async fetchThread(
    commentId: string
  ): Promise<CommentThreadResponse | null> {
    const generation = ++this.loadGeneration;
    this.loading.set(true);
    // A thread that does not load (an orphan mark, offline) is shown as
    // unavailable.
    const thread =
      (await this.commentService
        .getThread(this.username(), this.slug(), commentId)
        .catch(() => null)) ?? null;
    // Another mark was opened meanwhile, or a later load started; that load
    // decides what is shown.
    if (generation === this.loadGeneration && this.commentId() === commentId) {
      this.thread.set(thread);
      this.loading.set(false);
    }
    return thread;
  }

  async onReply(): Promise<void> {
    const text = this.model().replyText.trim();
    if (!text) return;

    const a = this.attrs();
    if (a.localOnly) {
      // The messages live in the mark, so the editor applies the reply
      this.localReply.emit({ commentId: a.commentId, text });
      this.form.replyText().value.set('');
      return;
    }

    const threadId = this.serverThreadId();
    if (!threadId || this.sending) return;
    this.sending = true;
    try {
      await this.commentService.addMessage(
        this.username(),
        this.slug(),
        threadId,
        text
      );
      this.form.replyText().value.set('');
      // Refresh the thread while it is still open; another highlight may
      // have been opened during the request.
      const thread =
        this.commentId() === threadId ? await this.fetchThread(threadId) : null;
      this.updated.emit({
        commentId: threadId,
        updates: {
          messageCount: thread?.messages.length ?? a.messageCount + 1,
          preview: commentPreview(text),
        },
      });
    } catch {
      // Error logged by service
    } finally {
      this.sending = false;
    }
  }

  /** Delete one message; the second click of the inline confirm calls this. */
  async onDeleteMessage(messageId: string): Promise<void> {
    this.pendingDeleteId.set(null);
    const a = this.attrs();
    // What remains if nothing else changes: the fallback for the cache when
    // the thread can't be reloaded afterwards.
    const remaining = this.messages().filter(m => m.id !== messageId);
    if (a.localOnly) {
      // The messages live in the mark, so the editor applies the delete
      this.localDeleteMessage.emit({ commentId: a.commentId, messageId });
      return;
    }

    const threadId = this.serverThreadId();
    if (!threadId) return;
    try {
      const { threadDeleted } = await this.commentService.deleteMessage(
        this.username(),
        this.slug(),
        threadId,
        messageId
      );
      if (threadDeleted) {
        this.deleted.emit(threadId);
        // Another highlight may have been opened during the request.
        if (this.commentId() === threadId) this.closed.emit();
        return;
      }
      const thread =
        this.commentId() === threadId ? await this.fetchThread(threadId) : null;
      const survivors = thread?.messages ?? remaining;
      const last = survivors.at(-1);
      this.updated.emit({
        commentId: threadId,
        updates: {
          messageCount: survivors.length,
          ...(last ? { preview: commentPreview(last.text) } : {}),
        },
      });
    } catch {
      // Error logged by service (e.g. not the message's author)
    }
  }

  async onResolve(): Promise<void> {
    const a = this.attrs();
    if (a.localOnly) {
      this.resolved.emit(a.commentId);
      this.closed.emit();
      return;
    }

    const threadId = this.serverThreadId();
    if (!threadId) return;
    try {
      await this.commentService.resolveThread(
        this.username(),
        this.slug(),
        threadId
      );
      this.resolved.emit(threadId);
      this.closed.emit();
    } catch {
      // Error logged by service
    }
  }

  async onUnresolve(): Promise<void> {
    const a = this.attrs();
    if (a.localOnly) {
      this.updated.emit({
        commentId: a.commentId,
        updates: { resolved: false },
      });
      return;
    }

    const threadId = this.serverThreadId();
    if (!threadId) return;
    try {
      await this.commentService.unresolveThread(
        this.username(),
        this.slug(),
        threadId
      );
      this.updated.emit({
        commentId: threadId,
        updates: { resolved: false },
      });
      // Refresh the thread while it is still open.
      if (this.commentId() === threadId) await this.fetchThread(threadId);
    } catch {
      // Error logged by service
    }
  }

  async onDelete(): Promise<void> {
    const a = this.attrs();
    if (a.localOnly) {
      this.deleted.emit(a.commentId);
      this.closed.emit();
      return;
    }

    const threadId = this.serverThreadId();
    if (!threadId) return;
    try {
      await this.commentService.deleteThread(
        this.username(),
        this.slug(),
        threadId
      );
      this.deleted.emit(threadId);
      this.closed.emit();
    } catch {
      // Error logged by service
    }
  }

  formatDate(date: string | number): string {
    return formatRelativeDate(date, this.transloco.getActiveLang());
  }
}
