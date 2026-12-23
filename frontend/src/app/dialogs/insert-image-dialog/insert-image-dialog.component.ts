import {
  ChangeDetectionStrategy,
  Component,
  inject,
  type OnInit,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoModule } from '@jsverse/transloco';
import { base64ToBlob } from '@utils/base64-utils';
import { ImageCropperComponent } from 'ngx-image-cropper';

import { BaseImageDialogComponent } from '../base-image-dialog';

export interface InsertImageDialogData {
  username: string;
  slug: string;
  description?: string;
}

export interface InsertImageDialogResult {
  mediaId: string;
  imageBlob: Blob;
  /** Name of the picked file, with the extension of what `imageBlob` holds */
  filename?: string;
  /**
   * The image is already in the media library under `mediaId`, picked and left
   * uncropped. Saving it again would only replace the library item.
   */
  reused?: boolean;
}

@Component({
  selector: 'app-insert-image-dialog',
  imports: [
    MatDialogModule,
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    MatTooltipModule,
    TranslocoModule,
    ImageCropperComponent,
  ],
  templateUrl: './insert-image-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./insert-image-dialog.component.scss'],
})
export class InsertImageDialogComponent
  extends BaseImageDialogComponent
  implements OnInit
{
  private readonly dialogData = inject<InsertImageDialogData>(MAT_DIALOG_DATA);

  readonly aspectRatio = 0;
  readonly maintainAspectRatio = false;

  ngOnInit(): void {
    this.username = this.dialogData.username;
    this.slug = this.dialogData.slug;
    this.description = this.dialogData.description ?? '';
  }

  async openGenerateDialog(): Promise<void> {
    const result = await this.dialogGateway.openImageGenerationDialog({
      forCover: false,
      prompt: this.description || undefined,
    });

    if (!result?.saved || !result.imageData) {
      return;
    }

    try {
      const blob = await this.extractImageBlob(result.imageData);
      const base64 = await this.blobToBase64(blob);

      this.resetCropperState();
      this.pendingFileName.set('ai-generated-image.png');
      this.imageBase64.set(base64);
      this.showCropper.set(true);
    } catch (err) {
      console.error('[InsertImageDialog] Failed to process image:', err);
      this.showError(
        this.transloco.translate('dialogs.insertImage.processingFailed')
      );
    }
  }

  applyCroppedImage(): void {
    const cropped = this.croppedBlob();
    if (!cropped) return;

    const libraryMediaId = this.uncroppedLibraryMediaId();
    const original = this.imageBase64();
    const result: InsertImageDialogResult =
      libraryMediaId && original
        ? {
            mediaId: libraryMediaId,
            imageBlob: base64ToBlob(original),
            filename: this.pendingFileName() || undefined,
            reused: true,
          }
        : {
            mediaId: `img-${crypto.randomUUID()}`,
            imageBlob: cropped,
            filename: this.croppedFilename(cropped),
          };
    this.dialogRef.close(result);
  }

  /** The picked file's name; the cropper may have changed the format. */
  private croppedFilename(blob: Blob): string | undefined {
    const name = this.pendingFileName().replace(/\.[^.]+$/, '');
    if (!name) return undefined;
    return `${name}.${blob.type === 'image/jpeg' ? 'jpg' : 'png'}`;
  }
}
