import {
  ChangeDetectionStrategy,
  Component,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RetryNoticeComponent } from '@components/retry-notice/retry-notice.component';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  type UnifiedSnapshot,
  UnifiedSnapshotService,
} from '@services/project/unified-snapshot.service';
import { openFormDialog } from '@utils/form-dialog';
import { firstValueFrom } from 'rxjs';

import {
  ConfirmationDialogComponent,
  type ConfirmationDialogData,
} from '../confirmation-dialog/confirmation-dialog.component';
import {
  CreateSnapshotDialogComponent,
  type CreateSnapshotDialogData,
  type CreateSnapshotDialogResult,
} from '../create-snapshot-dialog/create-snapshot-dialog.component';
import {
  RestoreSnapshotDialogComponent,
  type RestoreSnapshotDialogData,
} from '../restore-snapshot-dialog/restore-snapshot-dialog.component';

/**
 * Data passed to the SnapshotsDialog
 */
export interface SnapshotsDialogData {
  /** Document ID to show snapshots for */
  documentId: string;
  /** Optional current word count for display */
  currentWordCount?: number;
  /** Ask for a new snapshot straight away (the "Take snapshot" command). */
  startWithCreate?: boolean;
}

/**
 * Dialog component for managing document snapshots.
 * Allows users to view, create, restore, and delete snapshots.
 */
@Component({
  selector: 'app-snapshots-dialog',
  imports: [
    TooltipAriaLabelDirective,
    MatDialogModule,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    MatMenuModule,
    MatProgressSpinnerModule,
    RetryNoticeComponent,
    TranslocoModule,
  ],
  templateUrl: './snapshots-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './snapshots-dialog.component.scss',
})
export class SnapshotsDialogComponent implements OnInit {
  private readonly dialogRef = inject(MatDialogRef<SnapshotsDialogComponent>);
  private readonly data = inject<SnapshotsDialogData>(MAT_DIALOG_DATA);
  private readonly snapshotService = inject(UnifiedSnapshotService);
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);

  /** Loading state */
  loading = signal(false);

  /** Snapshots list */
  snapshots = signal<UnifiedSnapshot[]>([]);

  /** False when the server's snapshots may be missing from the list */
  isComplete = signal(true);

  /** Error message */
  error = signal<string | null>(null);

  ngOnInit() {
    void this.loadSnapshots();
    if (this.data.startWithCreate) {
      void this.createSnapshot();
    }
  }

  /**
   * Load snapshots for the current document
   */
  async loadSnapshots(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);

    try {
      const { snapshots, isComplete } =
        await this.snapshotService.listSnapshots(this.data.documentId);
      // Sort by createdAt descending
      snapshots.sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      this.snapshots.set(snapshots);
      this.isComplete.set(isComplete);
    } catch (err) {
      console.error('Failed to load snapshots:', err);
      this.error.set(this.transloco.translate('dialogs.snapshots.loadFailed'));
    } finally {
      this.loading.set(false);
    }
  }

  /**
   * Open dialog to create a new snapshot
   */
  async createSnapshot(): Promise<void> {
    const dialogRef = openFormDialog<
      CreateSnapshotDialogComponent,
      CreateSnapshotDialogData,
      CreateSnapshotDialogResult
    >(this.dialog, CreateSnapshotDialogComponent, {
      width: '500px',
      data: {
        wordCount: this.data.currentWordCount,
      },
    });

    const result = await firstValueFrom(dialogRef.afterClosed());
    if (result) {
      this.loading.set(true);
      try {
        const snapshot = await this.snapshotService.createSnapshot(
          this.data.documentId,
          result.name,
          result.description
        );
        this.snackBar.open(
          this.transloco.translate('dialogs.snapshots.created', {
            name: snapshot.name,
          }),
          this.transloco.translate('ok'),
          { duration: 3000 }
        );
        await this.loadSnapshots();
      } catch (err) {
        console.error('Failed to create snapshot:', err);
        this.snackBar.open(
          this.transloco.translate('dialogs.snapshots.createFailed'),
          this.transloco.translate('ok'),
          {
            duration: 3000,
          }
        );
        this.loading.set(false);
      }
    }
  }

  /**
   * Open dialog to restore a snapshot
   */
  async restoreSnapshot(snapshot: UnifiedSnapshot): Promise<void> {
    const dialogRef = this.dialog.open<
      RestoreSnapshotDialogComponent,
      RestoreSnapshotDialogData,
      boolean
    >(RestoreSnapshotDialogComponent, {
      width: '600px',
      data: {
        snapshot,
        currentWordCount: this.data.currentWordCount,
        canUndo: this.snapshotService.canUndoRestore(this.data.documentId),
      },
    });

    const confirmed = await firstValueFrom(dialogRef.afterClosed());
    if (confirmed) {
      this.loading.set(true);
      try {
        await this.snapshotService.restoreFromSnapshot(
          this.data.documentId,
          snapshot.id
        );
        this.snackBar.open(
          this.transloco.translate('dialogs.snapshots.restored', {
            name: snapshot.name,
          }),
          this.transloco.translate('ok'),
          { duration: 3000 }
        );
        await this.loadSnapshots();
        // Close the snapshots dialog after successful restore
        this.dialogRef.close(true);
      } catch (err) {
        console.error('Failed to restore snapshot:', err);
        this.snackBar.open(
          this.transloco.translate('dialogs.snapshots.restoreFailed'),
          this.transloco.translate('ok'),
          {
            duration: 3000,
          }
        );
        this.loading.set(false);
      }
    }
  }

  /**
   * Delete a snapshot
   */
  async deleteSnapshot(snapshot: UnifiedSnapshot): Promise<void> {
    const dialogRef = this.dialog.open<
      ConfirmationDialogComponent,
      ConfirmationDialogData,
      boolean
    >(ConfirmationDialogComponent, {
      data: {
        title: this.transloco.translate('dialogs.snapshots.deleteTitle'),
        message: this.transloco.translate('dialogs.snapshots.deleteMessage', {
          name: snapshot.name,
        }),
        confirmText: this.transloco.translate('delete'),
        cancelText: this.transloco.translate('cancel'),
      },
    });

    const confirmed = await firstValueFrom(dialogRef.afterClosed());
    if (!confirmed) {
      return;
    }

    this.loading.set(true);
    try {
      await this.snapshotService.deleteSnapshot(snapshot.id);
      this.snackBar.open(
        this.transloco.translate('dialogs.snapshots.deleted'),
        this.transloco.translate('ok'),
        {
          duration: 3000,
        }
      );
      await this.loadSnapshots();
    } catch (err) {
      console.error('Failed to delete snapshot:', err);
      this.snackBar.open(
        this.transloco.translate('dialogs.snapshots.deleteFailed'),
        this.transloco.translate('ok'),
        {
          duration: 3000,
        }
      );
      this.loading.set(false);
    }
  }

  /**
   * Close the dialog
   */
  close(): void {
    this.dialogRef.close();
  }

  /**
   * Format date for display
   */
  formatDate(date: string | Date): string {
    return new Date(date).toLocaleString();
  }

  /**
   * Format word count with commas
   */
  formatWordCount(count: number | null | undefined): string {
    return count?.toLocaleString() ?? '0';
  }
}
