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

/** File types the media library takes; the server refuses any other. */
const ACCEPTED_TYPES =
  /^(image|audio|video)\/|^(application\/(pdf|epub\+zip)|text\/(html|markdown))$/;

/** Image types every browser can decode, so a failure means a bad file. */
const DECODED_TYPES = /^image\/(png|jpeg|gif|webp)$/;

/** Types a browser may leave blank, by file extension. */
const TYPE_BY_EXTENSION: Record<string, string> = {
  md: 'text/markdown',
  markdown: 'text/markdown',
  epub: 'application/epub+zip',
};

/** The file with its type filled in, or null when the type is not accepted. */
function acceptedFile(file: File): File | null {
  if (ACCEPTED_TYPES.test(file.type)) return file;
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  const type = file.type ? undefined : TYPE_BY_EXTENSION[extension];
  return type ? new File([file], file.name, { type }) : null;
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
    this.unreadableImage = false;
    this.rejectedName = this.selectedFile ? null : file.name;
    void this.checkImage(this.selectedFile);
  }

  /** Refuse a file that is an image by name only, such as a renamed text file. */
  private async checkImage(file: File | null): Promise<void> {
    if (!file || !DECODED_TYPES.test(file.type)) return;
    if (typeof createImageBitmap !== 'function') return;
    try {
      (await createImageBitmap(file)).close();
    } catch {
      if (this.selectedFile !== file) return;
      this.selectedFile = null;
      this.unreadableImage = true;
      this.rejectedName = file.name;
      this.changeDetector.markForCheck();
    }
  }

  onUpload() {
    if (this.selectedFile) {
      this.dialogRef.close(this.selectedFile);
    }
  }
}
