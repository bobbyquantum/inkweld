import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoModule } from '@jsverse/transloco';
import {
  drawImagePart,
  type ImagePart,
  type PixelSize,
  sizeWithin,
} from '@utils/draw-image-part';
import { mediaExtension } from '@utils/media-extension';
import {
  type CropperPosition,
  ImageCropperComponent,
  type LoadedImage,
} from 'ngx-image-cropper';

import { BaseImageDialogComponent } from '../base-image-dialog';

/** Wide enough for a printed page, and a long image stays readable. */
const PAGE_IMAGE_SIZE: PixelSize = { width: 2048, height: Infinity };

const isSameSize = (a: PixelSize, b: PixelSize): boolean =>
  a.width === b.width && a.height === b.height;

export interface InsertImageDialogData {
  username: string;
  slug: string;
  description?: string;
  /**
   * An image larger than this is saved smaller, unless the person wants to
   * keep its full size. By default it is what a page of text needs.
   */
  maxSize?: PixelSize;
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
    MatCheckboxModule,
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

  private readonly maxSize = this.dialogData.maxSize ?? PAGE_IMAGE_SIZE;
  readonly keepFullSize = signal(false);

  /** Whether the image has more pixels than it is saved with by default. */
  readonly isLarge = computed(() => {
    const size = this.loadedImage()?.size;
    return !!size && !isSameSize(sizeWithin(size, this.maxSize), size);
  });

  /** An image from the library that isn't cropped is used as it is. */
  readonly isReused = computed(() => this.uncroppedLibraryMediaId() !== null);

  private readonly selectedPart = computed<ImagePart | null>(() => {
    const size = this.loadedImage()?.size;
    const selection = this.selection();
    if (!size || !selection) return null;
    if (this.isWholeSelected()) return { x: 0, y: 0, ...size };
    const { x1, y1, x2, y2 } = selection;
    return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
  });

  /** The size in pixels that the image is going to have. */
  readonly savedSize = computed<PixelSize | null>(() => {
    const part = this.selectedPart();
    if (!part) return null;
    return this.keepFullSize() || this.isReused()
      ? { width: part.width, height: part.height }
      : sizeWithin(part, this.maxSize);
  });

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
      this.startCropping(
        new File([blob], 'ai-generated-image.png', { type: blob.type }),
        // The generator has stored it in the library
        result.mediaId
      );
    } catch (err) {
      console.error('[InsertImageDialog] Failed to process image:', err);
      this.showError(
        this.transloco.translate('dialogs.insertImage.processingFailed')
      );
    }
  }

  override onImageLoaded(image: LoadedImage): void {
    super.onImageLoaded(image);
    // The frame starts around the whole image
    const { width, height } = image.transformed.size;
    this.selection.set({ x1: 0, y1: 0, x2: width, y2: height });
  }

  /** The frame was moved. Its place is given in pixels of the screen. */
  onFrameChange(
    frame: CropperPosition,
    cropper: Pick<ImageCropperComponent, 'sourceImage'>
  ): void {
    const size = this.loadedImage()?.size;
    if (!size) return;
    // The dialog's opening animation doesn't count here, as it would in a rect
    const shown = getComputedStyle(cropper.sourceImage.nativeElement);
    const scale = size.width / Number.parseFloat(shown.width);
    this.selection.set({
      x1: Math.max(0, Math.round(frame.x1 * scale)),
      y1: Math.max(0, Math.round(frame.y1 * scale)),
      x2: Math.min(size.width, Math.round(frame.x2 * scale)),
      y2: Math.min(size.height, Math.round(frame.y2 * scale)),
    });
  }

  async applyCroppedImage(): Promise<void> {
    if (this.isLoading()) return;
    this.isLoading.set(true);
    try {
      this.dialogRef.close(await this.selectedImage());
    } catch (err) {
      console.error('[InsertImageDialog] Failed to make the image:', err);
      this.showError(
        this.transloco.translate('dialogs.insertImage.cropFailed')
      );
    } finally {
      this.isLoading.set(false);
    }
  }

  /** What is inserted: the picked file itself where possible. */
  private async selectedImage(): Promise<InsertImageDialogResult> {
    const file = this.pickedFile();
    const image = this.loadedImage();
    const part = this.selectedPart();
    const size = this.savedSize();
    if (!file || !image || !part || !size) {
      throw new Error('No image is selected');
    }

    const libraryMediaId = this.uncroppedLibraryMediaId();
    if (libraryMediaId) {
      return {
        mediaId: libraryMediaId,
        imageBlob: file,
        filename: file.name,
        reused: true,
      };
    }

    const isWhole = this.isWholeSelected() && isSameSize(size, part);
    const imageBlob = isWhole
      ? file
      : await drawImagePart(image.image, part, size, file.type);
    if (!imageBlob) {
      throw new Error(`No room for ${size.width} x ${size.height} pixels`);
    }
    return {
      mediaId: `img-${crypto.randomUUID()}`,
      imageBlob,
      filename: this.savedFilename(file, imageBlob),
    };
  }

  /** The picked file's name; drawing it anew may have changed the format. */
  private savedFilename(file: File, saved: Blob): string {
    if (saved.type === file.type) return file.name;
    const name = file.name.replace(/\.[^.]+$/, '');
    return `${name}.${mediaExtension(saved.type)}`;
  }
}
