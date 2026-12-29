import { Clipboard } from '@angular/cdk/clipboard';
import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  getFormatDisplayName,
  getFormatIcon,
  type PublishedFile,
  SharePermission,
} from '@models/published-file';
import { SetupService } from '@services/core/setup.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { PublishedFilesService } from '@services/publish/published-files.service';
import { copyText } from '@utils/copy-text';

/**
 * Data passed to the publish complete dialog
 */
export interface PublishCompleteDialogData {
  /** The saved published file record */
  file: PublishedFile;
  /** Project key (username/slug) */
  projectKey: string;
  /** The generated file; read from storage when it isn't at hand. */
  blob?: Blob;
  /** What was left out of the output or could not be loaded for it. */
  warnings?: string[];
  /** Opened from the list of versions rather than after publishing. */
  existing?: boolean;
}

/**
 * Result from the publish complete dialog
 */
export interface PublishCompleteDialogResult {
  action: 'download' | 'share' | 'close';
  file?: PublishedFile;
}

/**
 * Dialog shown after publishing completes.
 *
 * Options:
 * - Download the file
 * - Copy share link (if sharing enabled)
 * - Change share permissions
 * - Navigate to published files view
 */
@Component({
  selector: 'app-publish-complete-dialog',
  imports: [
    TooltipAriaLabelDirective,
    CommonModule,
    MatButtonModule,
    MatDialogModule,
    MatIconModule,
    MatSelectModule,
    MatFormFieldModule,
    MatSnackBarModule,
    MatTooltipModule,
    MatProgressSpinnerModule,
    TranslocoModule,
  ],
  templateUrl: './publish-complete-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './publish-complete-dialog.component.scss',
})
export class PublishCompleteDialogComponent {
  private readonly dialogRef = inject(
    MatDialogRef<PublishCompleteDialogComponent>
  );
  private readonly data = inject<PublishCompleteDialogData>(MAT_DIALOG_DATA);
  private readonly publishedFilesService = inject(PublishedFilesService);
  private readonly setupService = inject(SetupService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly clipboard = inject(Clipboard);
  private readonly transloco = inject(TranslocoService);

  /** The published file */
  file = signal(this.data.file);

  /** Current share permission */
  sharePermission = signal(this.data.file.sharePermission);

  /** Loading state for permission updates */
  updating = signal(false);

  /** Whether we're in online mode */
  isOnline = this.setupService.getMode() === 'server';

  /**
   * The upload result below is about this file: it was just generated, or its
   * upload was retried here. Otherwise it is about some other file.
   */
  private readonly uploadTried = signal(!this.data.existing);

  /** The server refused the upload (sync capacity full): saved locally only. */
  readonly quotaRefused = computed(
    () =>
      this.uploadTried() &&
      this.publishedFilesService.lastUploadRefusedForQuota()
  );

  /** Why the server upload failed (the file is saved on this device only). */
  readonly uploadError = computed(() =>
    this.uploadTried() ? this.publishedFilesService.lastUploadError() : null
  );

  /** Opened for a version published earlier. */
  readonly existing = this.data.existing ?? false;

  /** What was left out of the output or could not be loaded for it. */
  readonly warnings = this.data.warnings ?? [];

  /** Only the owner can store and share published files on the server. */
  readonly isOwner = inject(ProjectStateService).isOwner;

  /**
   * The file is stored on this device, on the server or on both. Otherwise it
   * is gone with this window, unless it is downloaded.
   */
  readonly isKept = computed(() =>
    this.publishedFilesService.isKept(this.data.projectKey, this.file())
  );

  /** The file is on this device but not on the server. */
  readonly deviceOnly = computed(() =>
    this.publishedFilesService.isDeviceOnly(this.data.projectKey, this.file())
  );

  /** A retry of the failed upload is in flight. */
  readonly retrying = signal(false);

  /** Share permission options */
  readonly shareOptions = [
    {
      value: SharePermission.Private,
      labelKey: 'publish.complete.onlyMe',
      icon: 'lock',
    },
    {
      value: SharePermission.Collaborators,
      labelKey: 'publish.complete.collaborators',
      icon: 'group',
      disabled: true,
    },
    {
      value: SharePermission.Link,
      labelKey: 'publish.complete.anyoneWithLink',
      icon: 'link',
    },
    {
      value: SharePermission.Public,
      labelKey: 'publish.complete.anyone',
      icon: 'public',
    },
  ];

  constructor() {
    // A click beside the window would throw the file away.
    effect(() => {
      this.dialogRef.disableClose = !this.isKept();
    });
  }

  /** Format display name */
  get formatName(): string {
    return getFormatDisplayName(this.file().format);
  }

  /** Format icon */
  get formatIcon(): string {
    return getFormatIcon(this.file().format);
  }

  /** File size formatted */
  get fileSizeFormatted(): string {
    const bytes = this.file().size;
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  /** Whether sharing is enabled */
  get canShare(): boolean {
    const permission = this.sharePermission();
    return (
      permission === SharePermission.Link ||
      permission === SharePermission.Public
    );
  }

  /** Get the share URL */
  get shareUrl(): string | null {
    return this.publishedFilesService.getShareUrl(this.file());
  }

  /**
   * Download the file
   */
  async download(): Promise<void> {
    const blob = await this.loadBlob();
    if (!blob) {
      this.reportMissingContent('publish.planEditor.downloadFailed');
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = this.file().filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    this.dialogRef.disableClose = false;

    this.snackBar.open(
      this.transloco.translate('publish.complete.fileDownloaded'),
      this.transloco.translate('dismiss'),
      { duration: 2000 }
    );
  }

  /**
   * The file's content: just generated, or stored for an older version. Null
   * when neither this device nor the server has it.
   */
  private async loadBlob(): Promise<Blob | null> {
    if (this.data.blob) return this.data.blob;
    try {
      return await this.publishedFilesService.getFileBlob(
        this.data.projectKey,
        this.file().id
      );
    } catch {
      return null;
    }
  }

  private reportMissingContent(messageKey: string): void {
    this.snackBar.open(
      this.transloco.translate(messageKey),
      this.transloco.translate('dismiss'),
      { duration: 5000 }
    );
  }

  /**
   * Copy share link to clipboard
   */
  async copyShareLink(): Promise<void> {
    const url = this.shareUrl;
    if (!url) {
      this.snackBar.open(
        this.transloco.translate('publish.complete.enableSharingFirst'),
        this.transloco.translate('dismiss'),
        { duration: 2000 }
      );
      return;
    }

    try {
      await copyText(url, this.clipboard);
      this.snackBar.open(
        this.transloco.translate('publish.complete.linkCopied'),
        this.transloco.translate('dismiss'),
        {
          duration: 2000,
        }
      );
    } catch {
      this.snackBar.open(
        this.transloco.translate('publish.complete.copyFailed'),
        this.transloco.translate('dismiss'),
        { duration: 2000 }
      );
    }
  }

  /**
   * Update share permission
   */
  async onPermissionChange(permission: SharePermission): Promise<void> {
    if (permission === SharePermission.Collaborators) {
      // Not implemented yet
      return;
    }

    const previous = this.sharePermission();
    this.updating.set(true);
    this.sharePermission.set(permission);

    try {
      const updated = await this.publishedFilesService.updateSharePermission(
        this.data.projectKey,
        this.file().id,
        permission
      );

      if (updated) {
        this.file.set(updated);
      }
    } catch {
      // The server kept the old setting, so the old link (if any) still applies.
      this.sharePermission.set(previous);
      this.snackBar.open(
        this.transloco.translate('publish.complete.shareUpdateFailed'),
        this.transloco.translate('dismiss'),
        {
          duration: 3000,
        }
      );
    } finally {
      this.updating.set(false);
    }
  }

  /**
   * Retry uploading a file that was only saved on this device.
   */
  async retryUpload(): Promise<void> {
    this.retrying.set(true);
    try {
      const blob = await this.loadBlob();
      if (!blob) {
        this.reportMissingContent('publish.complete.contentMissing');
        return;
      }
      const updated = await this.publishedFilesService.retryUpload(
        this.data.projectKey,
        this.file(),
        blob
      );
      this.uploadTried.set(true);
      if (updated) {
        this.file.set(updated);
        this.sharePermission.set(updated.sharePermission);
      }
    } finally {
      this.retrying.set(false);
    }
  }

  /**
   * Close dialog
   */
  close(): void {
    this.dialogRef.close({
      action: 'close',
      file: this.file(),
    });
  }
}
