import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  inject,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoModule } from '@jsverse/transloco';

import { FileSizePipe } from '../../pipes/file-size.pipe';
import { mediaTypeFromFilename } from '../../utils/media-reference';

/** File types the media library takes; the server refuses any other. */
const ACCEPTED_TYPES =
  /^(image|audio|video)\/|^(application\/(pdf|epub\+zip)|text\/(html|markdown))$/;

/** Image types every browser can decode, so a failure means a bad file. */
const DECODED_TYPES = /^image\/(png|jpeg|gif|webp)$/;

/**
 * The file, or null when its type is not accepted. A browser leaves the type
 * blank when the system doesn't know it; the extension then stands in.
 */
function acceptedFile(file: File): File | null {
  if (ACCEPTED_TYPES.test(file.type)) return file;
  const type = file.type ? null : mediaTypeFromFilename(file.name);
  return type && ACCEPTED_TYPES.test(type)
    ? new File([file], file.name, { type })
    : null;
}

@Component({
  selector: 'app-file-upload-dialog',
  imports: [
    MatDialogModule,
    MatButtonModule,
    MatProgressBarModule,
    TranslocoModule,
    FileSizePipe,
  ],
  templateUrl: './file-upload.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./file-upload.component.scss'],
})
export class FileUploadComponent {
  dialogRef = inject(MatDialogRef<FileUploadComponent>);
  private readonly changeDetector = inject(ChangeDetectorRef);

  readonly accept =
    'image/*,audio/*,video/*,.pdf,.epub,.html,.htm,.md,.markdown';

  selectedFile: File | null = null;

  /** The image still being checked; it can't be uploaded until that is done. */
  checkingImage: File | null = null;

  /** Name of the last file refused. */
  rejectedName: string | null = null;

  /** Whether it was refused for not holding a picture, not for its type. */
  unreadableImage = false;

  onDragOver(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
  }

  onDrop(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();

    const files = event.dataTransfer?.files;
    if (files?.length) {
      this.selectFile(files[0]);
    }
  }

  onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    if (input.files?.length) {
      this.selectFile(input.files[0]);
    }
  }

  private selectFile(file: File): void {
    this.selectedFile = acceptedFile(file);
    this.checkingImage = null;
    this.unreadableImage = false;
    this.rejectedName = this.selectedFile ? null : file.name;
    void this.checkImage(this.selectedFile);
  }

  /** Refuse a file that is an image by name only, such as a renamed text file. */
  private async checkImage(file: File | null): Promise<void> {
    if (!file || !DECODED_TYPES.test(file.type)) return;
    if (typeof createImageBitmap !== 'function') return;
    this.checkingImage = file;
    try {
      (await createImageBitmap(file)).close();
    } catch {
      if (this.selectedFile !== file) return;
      this.selectedFile = null;
      this.unreadableImage = true;
      this.rejectedName = file.name;
    } finally {
      if (this.checkingImage === file) this.checkingImage = null;
      this.changeDetector.markForCheck();
    }
  }

  onUpload() {
    if (this.selectedFile && !this.checkingImage) {
      this.dialogRef.close(this.selectedFile);
    }
  }
}
