import { inject, Injectable, signal } from '@angular/core';
import {
  MatSnackBar,
  type MatSnackBarRef,
  type TextOnlySnackBar,
} from '@angular/material/snack-bar';
import { type AutoReviewMarkAttrs } from '@inkweld/prosemirror/schema';
import { TranslocoService } from '@jsverse/transloco';
import {
  AutoReviewApiService,
  autoReviewFailureKey,
} from '@services/lint/auto-review.service';
import { type EditorView } from 'prosemirror-view';

import {
  type CapturedSuggestion,
  captureSuggestion,
  undoResolved,
} from './auto-review-undo';

/** How long the Undo of a suggestion resolved in the small box stays up */
export const POPOVER_UNDO_DURATION_MS = 8000;

/** The document that was reviewed, as the server names it. */
export interface ReviewedDocument {
  username: string;
  slug: string;
  docId: string;
}

/**
 * Accept and Reject in the small box that opens on a highlighted passage. The
 * panel keeps what was resolved in its list, with an Undo there; the box goes
 * away, so its Undo is in a snackbar.
 */
@Injectable({ providedIn: 'root' })
export class AutoReviewPopoverService {
  private readonly autoReviewApi = inject(AutoReviewApiService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);

  /** The snackbar with the Undo, and the text it is for. */
  private undoSnackBar: {
    ref: MatSnackBarRef<TextOnlySnackBar>;
    view: EditorView;
  } | null = null;

  /** Whether the server is at it: a second click would find nothing to do. */
  readonly resolving = signal(false);

  /**
   * The suggestion as the box shows it. One of an earlier version doesn't say
   * which words it is for: whatever its mark covers now will be replaced.
   */
  describe(view: EditorView, attrs: AutoReviewMarkAttrs): AutoReviewMarkAttrs {
    const original =
      attrs.original ?? captureSuggestion(view.state, attrs.id)?.original;
    return { ...attrs, original };
  }

  /**
   * Accept or reject a suggestion, and offer an Undo. Says so when the server
   * didn't do it; the answer is then false.
   */
  async resolve(
    action: 'accept' | 'reject',
    { id, suggestion }: AutoReviewMarkAttrs,
    { username, slug, docId }: ReviewedDocument,
    view: EditorView
  ): Promise<boolean> {
    if (this.resolving()) return false;
    const captured = captureSuggestion(
      view.state,
      id,
      action === 'accept' ? suggestion : undefined
    );
    this.resolving.set(true);
    try {
      if (action === 'accept') {
        await this.autoReviewApi.acceptSuggestion(
          username,
          slug,
          docId,
          id,
          suggestion
        );
      } else {
        await this.autoReviewApi.rejectSuggestion(username, slug, docId, id);
      }
    } catch (error) {
      this.showMessage(autoReviewFailureKey(action, error));
      return false;
    } finally {
      this.resolving.set(false);
    }
    if (captured && !view.isDestroyed) {
      this.offerUndo(`editor.autoReview.resolved.${action}`, captured, view);
    }
    return true;
  }

  /** The text goes off the screen, and an Undo that is still offered with it. */
  withdrawUndo(view: EditorView): void {
    if (!this.undoSnackBar || this.undoSnackBar.view !== view) return;
    this.undoSnackBar.ref.dismiss();
    this.undoSnackBar = null;
  }

  private offerUndo(
    messageKey: string,
    captured: CapturedSuggestion,
    view: EditorView
  ): void {
    const ref = this.snackBar.open(
      this.transloco.translate(messageKey),
      this.transloco.translate('editor.autoReview.undo'),
      { duration: POPOVER_UNDO_DURATION_MS }
    );
    this.undoSnackBar = { ref, view };
    ref.onAction().subscribe(() => {
      const failure = undoResolved(view, captured);
      if (!failure) return;
      const failureKey = `editor.autoReview.undoFailed.${failure}`;
      if (failure === 'early') this.offerUndo(failureKey, captured, view);
      else this.showMessage(failureKey);
    });
  }

  private showMessage(key: string): void {
    this.snackBar.open(
      this.transloco.translate(key),
      this.transloco.translate('snackbar.dismiss'),
      { duration: 5000 }
    );
  }
}
