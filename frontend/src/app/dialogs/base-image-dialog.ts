import {
  computed,
  Directive,
  type ElementRef,
  inject,
  signal,
  ViewChild,
} from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { DomSanitizer, type SafeUrl } from '@angular/platform-browser';
import { TranslocoService } from '@jsverse/transloco';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { base64ToBlob } from '@utils/base64-utils';
import type {
  CropperPosition,
  ImageCroppedEvent,
  LoadedImage,
} from 'ngx-image-cropper';

/**
 * Abstract base class for image selection/cropping dialogs.
 * Provides shared services, cropper state management, file upload,
 * media library, and utility methods.
 */
@Directive()
export abstract class BaseImageDialogComponent {
  protected readonly dialogRef = inject(MatDialogRef);
  protected readonly dialogGateway = inject(DialogGatewayService);
  protected readonly snackBar = inject(MatSnackBar);
  protected readonly sanitizer = inject(DomSanitizer);
  protected readonly systemConfig = inject(SystemConfigService);
  protected readonly projectState = inject(ProjectStateService);
  protected readonly transloco = inject(TranslocoService);

  @ViewChild('fileInput') fileInput!: ElementRef<HTMLInputElement>;

  readonly aiGenerationStatus = computed(() =>
    this.systemConfig.getAiImageGenerationStatus(
      this.projectState.getSyncState()
    )
  );

  // Common dialog data
  username = '';
  slug = '';
  description = '';

  // Image cropper state
  /** The picked image as it is, with the name of its file. */
  readonly pickedFile = signal<File | undefined>(undefined);
  readonly croppedImage = signal<SafeUrl | null>(null);
  readonly croppedBlob = signal<Blob | null>(null);
  readonly isCropperReady = signal(false);
  readonly hasImageLoaded = signal(false);
  readonly hasLoadFailed = signal(false);
  readonly showCropper = signal(false);
  readonly isLoading = signal(false);

  /** The library item being cropped, when the image came from the library. */
  readonly libraryMediaId = signal<string | null>(null);

  /** The image in the cropper, the way up that it is shown. */
  protected readonly loadedImage = signal<LoadedImage['transformed'] | null>(
    null
  );

  /** What the frame is around, in the image's own pixels. */
  protected readonly selection = signal<CropperPosition | null>(null);

  protected readonly isWholeSelected = computed(() => {
    const size = this.loadedImage()?.size;
    const selection = this.selection();
    if (!size || !selection) return false;
    const tolerance = 1;
    return (
      selection.x1 <= tolerance &&
      selection.y1 <= tolerance &&
      selection.x2 >= size.width - tolerance &&
      selection.y2 >= size.height - tolerance
    );
  });

  /**
   * The library item picked, when the crop still covers the whole picture,
   * so the existing media item can be referenced instead of storing a copy.
   */
  protected readonly uncroppedLibraryMediaId = computed(() => {
    const mediaId = this.libraryMediaId();
    // A cover's file goes when the cover does, so what uses it needs its own
    if (!mediaId || mediaId.startsWith('cover')) return null;
    return this.isWholeSelected() ? mediaId : null;
  });

  abstract readonly aspectRatio: number;

  // --- File Upload ---

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      const file = input.files[0];
      if (this.isValidImageFile(file)) {
        this.startCropping(file);
      } else {
        this.showError(
          this.transloco.translate('dialogs.baseImage.invalidImage')
        );
      }
    }
  }

  private isValidImageFile(file: File): boolean {
    const validTypes = ['image/jpeg', 'image/jpg', 'image/png'];
    return validTypes.includes(file.type);
  }

  openFileSelector(): void {
    this.fileInput.nativeElement.click();
  }

  // --- Media Library ---

  async openMediaLibrary(): Promise<void> {
    const result = await this.dialogGateway.openMediaSelectorDialog({
      username: this.username,
      slug: this.slug,
      filterType: 'image',
      title: this.transloco.translate('dialogs.baseImage.selectImage'),
    });

    if (result?.blob) {
      const filename = result.selected?.filename || 'selected-image.png';
      this.startCropping(
        new File([result.blob], filename, { type: result.blob.type }),
        result.selected?.mediaId
      );
    }
  }

  // --- AI Generation ---

  abstract openGenerateDialog(): Promise<void>;

  /**
   * Extract a Blob from AI-generated image data (base64, data URL, or HTTP URL).
   */
  protected async extractImageBlob(imageData: string): Promise<Blob> {
    if (imageData.startsWith('data:') || imageData.startsWith('blob:')) {
      return base64ToBlob(imageData);
    } else if (
      imageData.startsWith('http://') ||
      imageData.startsWith('https://') ||
      imageData.startsWith('media://')
    ) {
      const fetchResponse = await fetch(imageData);
      return fetchResponse.blob();
    } else {
      return base64ToBlob(imageData);
    }
  }

  // --- Image Cropper ---

  /** Show an image in the cropper, which may already be in the library. */
  protected startCropping(file: File, libraryMediaId?: string): void {
    this.resetCropperState();
    this.pickedFile.set(file);
    this.libraryMediaId.set(libraryMediaId ?? null);
    this.showCropper.set(true);
  }

  imageCropped(event: ImageCroppedEvent): void {
    if (event.objectUrl && event.blob) {
      this.croppedImage.set(
        this.sanitizer.bypassSecurityTrustUrl(event.objectUrl) // NOSONAR — URL from ngx-image-cropper output
      );
      this.croppedBlob.set(event.blob);
      this.selection.set(event.imagePosition);
    }
  }

  onImageLoaded(image: LoadedImage): void {
    this.loadedImage.set(image.transformed);
    this.hasImageLoaded.set(true);
  }

  onCropperReady(): void {
    this.isCropperReady.set(true);
  }

  onLoadImageFailed(): void {
    this.hasLoadFailed.set(true);
    this.showCropper.set(false);
    this.showError(this.transloco.translate('dialogs.baseImage.loadFailed'));
  }

  resetCropperState(): void {
    this.pickedFile.set(undefined);
    this.croppedImage.set(null);
    this.croppedBlob.set(null);
    this.hasImageLoaded.set(false);
    this.isCropperReady.set(false);
    this.hasLoadFailed.set(false);
    this.libraryMediaId.set(null);
    this.loadedImage.set(null);
    this.selection.set(null);
  }

  abstract applyCroppedImage(): void | Promise<void>;

  cancelCropping(): void {
    this.showCropper.set(false);
    this.resetCropperState();
    if (this.fileInput) {
      this.fileInput.nativeElement.value = '';
    }
  }

  // --- Cancel ---

  cancel(): void {
    this.dialogRef.close();
  }

  // --- Helpers ---

  protected blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  protected showError(message: string): void {
    this.snackBar.open(message, this.transloco.translate('close'), {
      duration: 5000,
    });
  }
}
