import { TextFieldModule } from '@angular/cdk/text-field';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { form, FormField, maxLength, readonly } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoModule } from '@jsverse/transloco';
import { type CommentOutcome } from '@services/project/comment.service';

export interface AddCommentDialogData {
  /**
   * Adds the comment. The window stays open with what was written until that
   * has worked; when it is closed before, `cancelled` says so.
   */
  add: (text: string, cancelled: AbortSignal) => Promise<CommentOutcome>;
}

@Component({
  selector: 'app-add-comment-dialog',
  imports: [
    TextFieldModule,
    FormField,
    MatDialogModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressBarModule,
    TranslocoModule,
  ],
  templateUrl: './add-comment-dialog.component.html',
  styleUrls: ['./add-comment-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AddCommentDialogComponent {
  private readonly dialogRef = inject(MatDialogRef<AddCommentDialogComponent>);
  private readonly data = inject<AddCommentDialogData>(MAT_DIALOG_DATA);
  private readonly closing = new AbortController();

  /** While the comment is on its way, Enter pressed again doesn't add another. */
  protected readonly isSending = signal(false);
  /** Why the comment was not added. */
  protected readonly problem = signal<Exclude<CommentOutcome, 'added'> | null>(
    null
  );

  readonly model = signal<AddCommentFormValue>({ commentText: '' });
  readonly form = form(this.model, schemaPath => {
    maxLength(schemaPath.commentText, 2000);
    // What is added now would be gone with the window
    readonly(schemaPath.commentText, () => this.isSending());
  });

  constructor() {
    // It is destroyed only after its animation
    this.dialogRef
      .beforeClosed()
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.closing.abort());
    inject(DestroyRef).onDestroy(() => this.closing.abort());
  }

  async onSubmit(): Promise<void> {
    const text = this.model().commentText.trim();
    if (!text || this.isSending()) return;

    this.isSending.set(true);
    this.problem.set(null);
    const outcome = await this.data.add(text, this.closing.signal);
    this.isSending.set(false);
    if (outcome === 'added') {
      this.dialogRef.close();
    } else {
      this.problem.set(outcome);
    }
  }

  onCancel(): void {
    this.dialogRef.close();
  }
}

interface AddCommentFormValue {
  commentText: string;
}
