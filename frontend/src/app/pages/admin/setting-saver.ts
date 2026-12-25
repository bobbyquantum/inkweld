import { inject, type WritableSignal } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslocoService } from '@jsverse/transloco';

/** Translation keys for the message after a save. */
export interface SaveMessages {
  saved: string;
  failed: string;
}

export interface SettingSaver {
  /** Show a translated message for a while. */
  notify(key: string, duration: number): void;
  /**
   * Run one save and say how it went. `revert` puts the page back when the
   * server refuses. Resolves to whether the save went through.
   */
  save(
    work: () => Promise<void>,
    messages: SaveMessages,
    revert?: () => void
  ): Promise<boolean>;
}

/**
 * Saving with feedback for the admin settings pages. `isSaving` is on while a
 * save runs. Call it where `inject` works, such as a field initializer.
 */
export function injectSettingSaver(
  isSaving: WritableSignal<boolean>
): SettingSaver {
  const snackBar = inject(MatSnackBar);
  const transloco = inject(TranslocoService);

  const notify = (key: string, duration: number): void => {
    snackBar.open(transloco.translate(key), transloco.translate('close'), {
      duration,
    });
  };

  const save: SettingSaver['save'] = async (work, messages, revert) => {
    isSaving.set(true);
    try {
      await work();
      notify(messages.saved, 2000);
      return true;
    } catch (err) {
      console.error('Failed to save setting:', err);
      notify(messages.failed, 3000);
      revert?.();
      return false;
    } finally {
      isSaving.set(false);
    }
  };

  return { notify, save };
}
