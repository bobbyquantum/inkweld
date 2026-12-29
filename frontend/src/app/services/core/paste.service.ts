import { inject, Injectable } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { generateMediaId, type ImagePasteHost } from '@editor';
import { TranslocoService } from '@jsverse/transloco';
import { LocalStorageService } from '@services/local/local-storage.service';

import { InsertImageService } from './insert-image.service';

/** How long a message about what couldn't be pasted stays, in ms. */
const MESSAGE_DURATION_MS = 8_000;

const BYTES_PER_KB = 1024;

/** Adds the images of a pasted text to the project, and says what it can't. */
@Injectable({ providedIn: 'root' })
export class PasteService implements ImagePasteHost {
  private readonly insertImage = inject(InsertImageService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);

  async saveImage(
    projectKey: string,
    image: Blob,
    filename?: string
  ): Promise<string | null> {
    const mediaId = generateMediaId();
    const isStored = await this.insertImage.store(
      projectKey,
      mediaId,
      image,
      filename
    );
    return isStored ? mediaId : null;
  }

  async copyImage(
    projectKey: string,
    fromProject: string,
    mediaId: string
  ): Promise<string | null> {
    const image = await this.localStorage.getMedia(fromProject, mediaId);
    if (!image) throw new Error(`${mediaId} isn't on this device`);
    const [{ filename }] = await this.localStorage.listMedia(
      fromProject,
      mediaId
    );
    return this.saveImage(projectKey, image, filename);
  }

  sayImagesLeftOut(count: number): void {
    this.say(
      count === 1
        ? this.transloco.translate('editor.paste.imageLeftOutOne')
        : this.transloco.translate('editor.paste.imagesLeftOut', { count })
    );
  }

  sayTooLarge(byteLength: number, limit: number): void {
    this.say(
      this.transloco.translate('editor.paste.tooLarge', {
        size: Math.round(byteLength / BYTES_PER_KB),
        limit: Math.round(limit / BYTES_PER_KB),
      })
    );
  }

  private say(message: string): void {
    this.snackBar.open(message, this.transloco.translate('dismiss'), {
      duration: MESSAGE_DURATION_MS,
    });
  }
}
