import { inject, Injectable, signal } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslocoService } from '@jsverse/transloco';
import { LocalStorageService } from '@services/local/local-storage.service';
import { imageToStore } from '@utils/image-metadata';

import { LoggerService } from './logger.service';

/** How long the message about a refused image stays, in ms. */
const MESSAGE_DURATION_MS = 8_000;

/**
 * What the places have in common that add an image: the keyboard shortcut
 * plugin opens the editor's dialog through it, and it stores the image.
 */
@Injectable({
  providedIn: 'root',
})
export class InsertImageService {
  /**
   * Signal that increments each time the insert image action is triggered.
   * Components should watch this signal with an effect to open the dialog.
   */
  readonly triggerCount = signal(0);

  private readonly localStorage = inject(LocalStorageService);
  private readonly logger = inject(LoggerService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);

  /**
   * Trigger the insert image action.
   * Called by keyboard shortcut handler.
   */
  trigger(): void {
    this.triggerCount.update(count => count + 1);
  }

  /**
   * Store an image that somebody adds, without what the camera wrote in it.
   * Resolves with `false`, after saying so, when the browser refuses it: then
   * it must not be added, or there would be an empty frame in its place.
   */
  async store(
    projectKey: string,
    mediaId: string,
    image: Blob,
    filename?: string
  ): Promise<boolean> {
    try {
      await this.localStorage.saveMedia(
        projectKey,
        mediaId,
        await imageToStore(image),
        filename
      );
      return true;
    } catch (error) {
      this.sayNotStored(error);
      return false;
    }
  }

  /** Tell the person that the image they added couldn't be stored. */
  sayNotStored(reason: unknown): void {
    this.logger.error('InsertImage', 'The image could not be stored', reason);
    this.snackBar.open(
      this.transloco.translate('app.notSaved.image'),
      this.transloco.translate('dismiss'),
      { duration: MESSAGE_DURATION_MS }
    );
  }
}
