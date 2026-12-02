import { effect, inject, Injectable, untracked } from '@angular/core';
import {
  MatSnackBar,
  type MatSnackBarRef,
  type TextOnlySnackBar,
} from '@angular/material/snack-bar';
import { TranslocoService } from '@jsverse/transloco';

import { ProjectStateService } from './project-state.service';

/** How long the "moved to Trash" snackbar (and its Undo) stays up */
export const TRASH_UNDO_DURATION_MS = 8000;

/**
 * Moving to the Trash from the tree, with the "moved to Trash" snackbar and
 * its Undo.
 *
 * Root-provided rather than part of the tree component: the snackbar must be
 * dismissed when the project is left or closed (`openProjectKey` goes null)
 * or another one opens, which the tree can't see once it is destroyed. A
 * move or Undo only acts in the connection session it started in
 * (`connectionSession`), so closing and reopening the same project ends it
 * too. It is
 * not tied to the tree's own lifetime either, since on mobile the tree can
 * be torn down while the project stays open and the Undo is still valid.
 */
@Injectable({ providedIn: 'root' })
export class TrashUndoService {
  private readonly projectState = inject(ProjectStateService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);

  /** The open "moved to Trash" snackbar and the session its Undo is for. */
  private undoSnackBar: {
    ref: MatSnackBarRef<TextOnlySnackBar>;
    session: string;
  } | null = null;

  private readonly dismissUndoWhenProjectGoes = effect(() => {
    const session = this.currentSession();
    untracked(() => {
      if (this.undoSnackBar && this.undoSnackBar.session !== session) {
        this.undoSnackBar.ref.dismiss();
        this.undoSnackBar = null;
      }
    });
  });

  /** The open project and its connection session, as one comparable key. */
  private currentSession(): string {
    return `${this.projectState.connectionSession()}:${this.projectState.openProjectKey() ?? ''}`;
  }

  /**
   * Move an element and its subtree to the Trash, then offer Undo. No
   * confirmation, since nothing is lost; deleting for good is done from the
   * Trash page. Says nothing if the project changed or closed meanwhile.
   */
  async moveToTrash(elementId: string, name: string): Promise<void> {
    const session = this.currentSession();
    const outcome = await this.projectState.moveToTrash(elementId);
    if (this.currentSession() !== session) return;
    if (outcome.status === 'failed') {
      this.snackBar.open(
        this.transloco.translate('project.trash.moveFailed', { name }),
        this.transloco.translate('close'),
        { duration: TRASH_UNDO_DURATION_MS }
      );
      return;
    }
    if (outcome.status !== 'moved') return;
    const entryId = outcome.entry.id;

    const ref = this.snackBar.open(
      this.transloco.translate('project.trash.movedToTrash', { name }),
      this.transloco.translate('project.trash.undo'),
      { duration: TRASH_UNDO_DURATION_MS }
    );
    const undo = { ref, session };
    this.undoSnackBar = undo;
    ref.afterDismissed().subscribe(() => {
      if (this.undoSnackBar === undo) this.undoSnackBar = null;
    });
    ref.onAction().subscribe(() => {
      void this.undo(entryId, session);
    });
  }

  /**
   * Undo a move to the Trash, in the project and session it was made in
   * only (ids can repeat across projects); says so when it could not be
   * stored.
   */
  private async undo(entryId: string, session: string): Promise<void> {
    if (this.currentSession() !== session) return;
    const outcome = await this.projectState.restoreFromTrash(entryId);
    if (this.currentSession() !== session) return;
    if (outcome.status !== 'failed') return;
    this.snackBar.open(
      this.transloco.translate('project.trash.restoreFailed'),
      this.transloco.translate('close'),
      { duration: TRASH_UNDO_DURATION_MS }
    );
  }
}
