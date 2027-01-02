import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { DomSanitizer, type SafeUrl } from '@angular/platform-browser';
import { TranslocoModule } from '@jsverse/transloco';
import { ProfilePictureService } from '@services/user/profile-picture.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import {
  type ImageCroppedEvent,
  ImageCropperComponent,
} from 'ngx-image-cropper';

@Component({
  selector: 'app-edit-avatar-dialog',
  imports: [
    MatButtonModule,
    MatDialogModule,
    MatIconModule,
    TranslocoModule,
    ImageCropperComponent,
  ],
  templateUrl: './edit-avatar-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./edit-avatar-dialog.component.scss'],
})
export class EditAvatarDialogComponent implements OnInit {
  protected dialogRef = inject(MatDialogRef<EditAvatarDialogComponent>);
  private readonly pictures = inject(ProfilePictureService);
  private readonly username = inject(UnifiedUserService).currentUser().username;
  private readonly sanitizer = inject(DomSanitizer);

  readonly imageChangedEvent = signal<Event | null>(null);
  readonly croppedImage = signal<SafeUrl | null>(null);
  readonly croppedBlob = signal<Blob | null>(null);
  readonly fileName = signal('');
  readonly isSubmitting = signal(false);
  readonly isRemoving = signal(false);
  /** Whether there is a picture now that could be removed */
  protected readonly hasPicture = computed(
    () => !!this.pictures.addressOf(this.username)()
  );
  readonly isCropperReady = signal(false);
  readonly hasImageLoaded = signal(false);
  readonly hasLoadFailed = signal(false);
  /** Translation key of the error to show, if any. */
  readonly errorKey = signal<string | null>(null);

  ngOnInit(): void {
    void this.pictures.look(this.username);
  }

  fileChangeEvent(event: Event): void {
    this.resetState();
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      this.imageChangedEvent.set(event);
      this.fileName.set(input.files[0].name);
    }
  }

  imageCropped(event: ImageCroppedEvent) {
    if (event.objectUrl && event.blob) {
      this.croppedImage.set(
        this.sanitizer.bypassSecurityTrustUrl(event.objectUrl) // NOSONAR — URL from ngx-image-cropper output
      );
      this.croppedBlob.set(event.blob);
    }
  }

  onImageLoaded(): void {
    this.hasImageLoaded.set(true);
  }

  onCropperReady() {
    this.isCropperReady.set(true);
  }

  onLoadImageFailed() {
    this.hasLoadFailed.set(true);
    this.errorKey.set('dialogs.baseImage.loadFailed');
  }

  resetState() {
    this.imageChangedEvent.set(null);
    this.croppedImage.set(null);
    this.croppedBlob.set(null);
    this.hasImageLoaded.set(false);
    this.isCropperReady.set(false);
    this.hasLoadFailed.set(false);
    this.errorKey.set(null);
  }

  async submit(): Promise<void> {
    if (!this.croppedBlob() || !this.fileName()) {
      return;
    }
    this.isSubmitting.set(true);
    this.errorKey.set(null);
    try {
      const blob = this.croppedBlob()!;
      await this.pictures.change(
        new File([blob], this.fileName(), { type: blob.type || 'image/png' })
      );
      this.dialogRef.close(true);
    } catch (error) {
      console.error('Failed to upload avatar:', error);
      this.errorKey.set('settings.avatarDialog.uploadFailed');
    } finally {
      this.isSubmitting.set(false);
    }
  }

  async remove(): Promise<void> {
    this.isRemoving.set(true);
    this.errorKey.set(null);
    try {
      await this.pictures.change(null);
      this.dialogRef.close(true);
    } catch (error) {
      console.error('Failed to remove avatar:', error);
      this.errorKey.set('settings.avatarDialog.removeFailed');
    } finally {
      this.isRemoving.set(false);
    }
  }
}
