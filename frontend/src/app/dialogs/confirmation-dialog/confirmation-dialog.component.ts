import {
  ChangeDetectionStrategy,
  Component,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { form, FormField } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslocoModule } from '@jsverse/transloco';

export interface ConfirmationDialogData {
  title: string;
  message: string;
  cancelText?: string;
  confirmText?: string;
  requireConfirmationText?: string;
  /** Optional list of detail lines displayed below the message */
  details?: string[];
  /**
   * Work that decides what there is to ask, such as sending what would be
   * lost. The question is shown once it is done, with what it resolves to in
   * place of the values above. Until then only cancelling is possible, so it
   * must not reject. `onProgress` gets a line to show for each step.
   */
  check?: (
    onProgress: (step: string) => void
  ) => Promise<Partial<ConfirmationDialogData>>;
}

interface ConfirmationFormValue {
  confirmationInput: string;
}

@Component({
  selector: 'app-confirmation-dialog',
  templateUrl: './confirmation-dialog.component.html',
  styleUrls: ['./confirmation-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { 'data-testid': 'confirmation-dialog' },
  imports: [
    MatDialogModule,
    MatButtonModule,
    FormField,
    MatInputModule,
    MatFormFieldModule,
    MatProgressSpinnerModule,
    TranslocoModule,
  ],
})
export class ConfirmationDialogComponent implements OnInit {
  protected data = inject<ConfirmationDialogData>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(
    MatDialogRef<ConfirmationDialogComponent>
  );
  readonly model = signal<ConfirmationFormValue>({ confirmationInput: '' });
  readonly form = form(this.model);

  /** Reactive detail lines so callers can update them after the dialog opens. */
  protected readonly details = signal<string[]>(this.data.details ?? []);

  /** What the check is doing; null once there is a question to answer. */
  protected readonly checkStep = signal<string | null>(null);

  ngOnInit(): void {
    if (this.data.check) void this.runCheck(this.data.check);
  }

  private async runCheck(
    check: NonNullable<ConfirmationDialogData['check']>
  ): Promise<void> {
    this.checkStep.set('');
    this.details.set([]);
    const changes = await check(step => this.checkStep.set(step));
    this.data = { ...this.data, ...changes };
    this.details.set(this.data.details ?? []);
    this.checkStep.set(null);
  }

  /**
   * Replace the detail lines shown below the message. Useful for async content
   * (e.g. loading a storage size before rendering it).
   */
  setDetails(details: string[]): void {
    this.details.set(details);
  }

  onCancel(): void {
    this.dialogRef.close(false);
  }

  onConfirm(): void {
    this.dialogRef.close(true);
  }
}
