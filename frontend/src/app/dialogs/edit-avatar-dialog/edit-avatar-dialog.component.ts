import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { DomSanitizer, type SafeUrl } from '@angular/platform-browser';
import { TranslocoModule } from '@jsverse/transloco';
import { SetupService } from '@services/core/setup.service';
import { isLocalOrCloudMode } from '@services/core/storage-context.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { UserService } from '@services/user/user.service';
import {
  type ImageCroppedEvent,
  ImageCropperComponent,
} from 'ngx-image-cropper';
import { firstValueFrom } from 'rxjs';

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
export class EditAvatarDialogComponent {
  protected dialogRef = inject(MatDialogRef<EditAvatarDialogComponent>);
  private readonly userService = inject(UserService);
  private readonly unifiedUserService = inject(UnifiedUserService);
  private readonly setupService = inject(SetupService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly imageChangedEvent = signal<Event | null>(null);
  readonly croppedImage = signal<SafeUrl | null>(null);
  readonly croppedBlob = signal<Blob | null>(null);
  readonly fileName = signal('');
  readonly isSubmitting = signal(false);
  readonly isCropperReady = signal(false);
  readonly hasImageLoaded = signal(false);
  readonly hasLoadFailed = signal(false);
  /** Translation key of the error to show, if any. */
  readonly errorKey = signal<string | null>(null);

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
      const mode = this.setupService.getMode();
      const username = this.unifiedUserService.currentUser()?.username;

      if (!username) {
        throw new Error('No user logged in');
      }

      const blob = this.croppedBlob()!;

      if (isLocalOrCloudMode(mode)) {
        await this.localStorage.saveUserAvatar(username, blob);
      } else {
        const file = new File([blob], this.fileName(), {
          type: blob.type || 'image/png',
        });
        await firstValueFrom(this.userService.uploadAvatar(file));
        await this.localStorage.saveUserAvatar(username, blob);
      }

      // Through the unified service, so a Browser or Cloud Sync profile
      // updates its local user instead of planting it in the server
      // UserService, which would then look signed in.
      await this.unifiedUserService.updateUser({ hasAvatar: true });

      this.dialogRef.close(true);
    } catch (error) {
      console.error('Failed to upload avatar:', error);
      this.errorKey.set('settings.avatarDialog.uploadFailed');
    } finally {
      this.isSubmitting.set(false);
    }
  }
}
