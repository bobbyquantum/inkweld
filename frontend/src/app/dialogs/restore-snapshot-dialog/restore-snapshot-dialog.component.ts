import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoModule } from '@jsverse/transloco';
import { type UnifiedSnapshot } from '@services/project/unified-snapshot.service';

/**
 * Data passed to the RestoreSnapshotDialog
 */
export interface RestoreSnapshotDialogData {
  snapshot: UnifiedSnapshot;
  currentWordCount?: number;
  /** Whether Undo in the open document brings the replaced text back. */
  canUndo: boolean;
}

/**
 * Confirmation dialog for restoring a document snapshot
 * Warns the user that the current content will be overwritten
 */
@Component({
  selector: 'app-restore-snapshot-dialog',
  imports: [MatDialogModule, MatButtonModule, MatIconModule, TranslocoModule],
  templateUrl: './restore-snapshot-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './restore-snapshot-dialog.component.scss',
})
export class RestoreSnapshotDialogComponent {
  dialogRef = inject(MatDialogRef<RestoreSnapshotDialogComponent>);
  data = inject<RestoreSnapshotDialogData>(MAT_DIALOG_DATA);

  /**
   * Confirm and close the dialog
   */
  onConfirm() {
    this.dialogRef.close(true);
  }

  /**
   * Cancel and close the dialog
   */
  onCancel() {
    this.dialogRef.close(false);
  }

  /**
   * Format date for display
   */
  formatDate(date: string | Date): string {
    return new Date(date).toLocaleString();
  }
}
