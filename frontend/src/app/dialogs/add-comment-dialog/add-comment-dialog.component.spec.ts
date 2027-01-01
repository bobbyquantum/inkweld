import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { type CommentOutcome } from '@services/project/comment.service';
import { Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  AddCommentDialogComponent,
  type AddCommentDialogData,
} from './add-comment-dialog.component';

describe('AddCommentDialogComponent', () => {
  let fixture: ComponentFixture<AddCommentDialogComponent>;
  const beforeClosed$ = new Subject<void>();
  const dialogRef = {
    beforeClosed: () => beforeClosed$,
    close: vi.fn<MatDialogRef<AddCommentDialogComponent>['close']>(),
  };
  const add = vi.fn<AddCommentDialogData['add']>();
  /** What becomes of the comment that is on its way. */
  let settle: (outcome: CommentOutcome) => Promise<void>;

  const query = <T extends HTMLElement>(testId: string): T | null =>
    (fixture.nativeElement as HTMLElement).querySelector<T>(
      `[data-testid="${testId}"]`
    );
  const field = () => query<HTMLTextAreaElement>('comment-text-input')!;
  const submit = () => query<HTMLButtonElement>('submit-comment-btn')!;
  const problem = () => query('add-comment-problem')?.textContent?.trim();
  const progress = () =>
    (fixture.nativeElement as HTMLElement).querySelector('mat-progress-bar');

  async function write(text: string): Promise<void> {
    field().value = text;
    field().dispatchEvent(new Event('input'));
    await fixture.whenStable();
  }

  beforeEach(async () => {
    vi.resetAllMocks();
    add.mockImplementation(
      () =>
        new Promise(resolve => {
          settle = async outcome => {
            resolve(outcome);
            // The window gets it a moment later
            await new Promise(done => setTimeout(done));
            await fixture.whenStable();
          };
        })
    );
    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), AddCommentDialogComponent],
      providers: [
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { add } },
      ],
    });
    fixture = TestBed.createComponent(AddCommentDialogComponent);
    await fixture.whenStable();
  });

  it('can be sent once something is written', async () => {
    expect(submit().disabled).toBe(true);

    await write('   ');
    expect(submit().disabled).toBe(true);
    field().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true })
    );
    expect(add).not.toHaveBeenCalled();

    await write('Hello');
    expect(submit().disabled).toBe(false);
  });

  it.each<[string, () => void]>([
    ['the button', () => submit().click()],
    [
      'Ctrl+Enter',
      () =>
        field().dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true })
        ),
    ],
    [
      'Cmd+Enter',
      () =>
        field().dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', metaKey: true })
        ),
    ],
  ])('stays open until the comment is added, with %s', async (_, press) => {
    await write('  Hello world  ');

    press();
    await fixture.whenStable();
    expect(add).toHaveBeenCalledExactlyOnceWith(
      'Hello world',
      expect.any(AbortSignal)
    );
    expect(progress()).not.toBeNull();
    // What is added now would not be sent
    expect(field().readOnly).toBe(true);
    expect(dialogRef.close).not.toHaveBeenCalled();

    await settle('added');
    expect(progress()).toBeNull();
    expect(dialogRef.close).toHaveBeenCalledExactlyOnceWith();
  });

  it('sends a comment once, however often somebody presses', async () => {
    await write('Hello');

    submit().click();
    submit().click();

    expect(add).toHaveBeenCalledTimes(1);
  });

  it('keeps what was written when it could not be sent, for another try', async () => {
    await write('Hello');
    submit().click();
    await settle('failed');

    expect(problem()).toBe(
      'The comment could not be sent. What you wrote stays here, so you can try again when the server can be reached.'
    );
    expect(progress()).toBeNull();
    expect(field().readOnly).toBe(false);
    expect(field().value).toBe('Hello');
    expect(dialogRef.close).not.toHaveBeenCalled();

    submit().click();
    await fixture.whenStable();
    expect(problem()).toBeUndefined();
    expect(add).toHaveBeenCalledTimes(2);

    await settle('added');
    expect(dialogRef.close).toHaveBeenCalledTimes(1);
  });

  it('says that the words are gone, so what was written can be copied', async () => {
    await write('Hello');
    submit().click();
    await settle('gone');

    expect(problem()).toBe(
      'The words you selected were deleted in the meantime. Copy your text if you still need it.'
    );
    expect(field().value).toBe('Hello');
    expect(dialogRef.close).not.toHaveBeenCalled();
  });

  it('takes the comment back when it is closed while it is on its way', async () => {
    await write('Hello');
    submit().click();
    const [, cancelled] = add.mock.calls[0];
    expect(cancelled.aborted).toBe(false);

    query('cancel-comment-btn')!.click();
    expect(dialogRef.close).toHaveBeenCalledExactlyOnceWith();
    // The window is still there while it fades
    beforeClosed$.next();
    expect(cancelled.aborted).toBe(true);
  });

  it('takes the comment back when the window is removed at once', async () => {
    await write('Hello');
    submit().click();
    fixture.destroy();

    expect(add.mock.calls[0][1].aborted).toBe(true);
  });
});
