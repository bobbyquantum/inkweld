import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnDestroy,
  type OnInit,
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
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { StorageContextService } from '@services/core/storage-context.service';
import {
  LocalStorageService,
  type MediaInfo,
} from '@services/local/local-storage.service';
import {
  MediaSyncService,
  type MediaSyncStatus,
} from '@services/local/media-sync.service';
import { MediaAutoSyncService } from '@services/sync/media-auto-sync.service';
import { imageToStore } from '@utils/image-metadata';

export interface MediaSelectorDialogData {
  /** Project username */
  username: string;
  /** Project slug */
  slug: string;
  /** Filter to only show certain types (e.g., 'image') */
  filterType?: 'image' | 'all';
  /** Dialog title */
  title?: string;
  /** Allow selecting multiple items */
  multiSelect?: boolean;
  /** Offer to add images from the device, for places that need many. */
  allowUpload?: boolean;
}

export interface MediaSelectorDialogResult {
  /** The selected media item (single-select mode) */
  selected?: MediaInfo;
  /** The blob data for the selected item (single-select mode) */
  blob?: Blob;
  /** All selected media items (multi-select mode) */
  selectedItems?: MediaInfo[];
}

interface MediaItem extends MediaInfo {
  url?: string;
  /** Sync status - undefined means local-only or synced */
  syncStatus?: MediaSyncStatus;
}

/** A name no other file has: the server keeps one file per name. */
function uploadName(name: string, timestamp: number): string {
  const dot = name.lastIndexOf('.');
  const [base, extension] =
    dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  return `${base}-${timestamp}${extension}`;
}

@Component({
  selector: 'app-media-selector-dialog',
  templateUrl: './media-selector-dialog.component.html',
  styleUrls: ['./media-selector-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    MatDialogModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    TranslocoModule,
  ],
  host: { 'data-testid': 'media-selector-dialog' },
})
export class MediaSelectorDialogComponent implements OnInit, OnDestroy {
  private readonly dialogRef = inject(
    MatDialogRef<MediaSelectorDialogComponent>
  );
  private readonly data = inject<MediaSelectorDialogData>(MAT_DIALOG_DATA);
  private readonly localStorage = inject(LocalStorageService);
  private readonly mediaSync = inject(MediaSyncService);
  private readonly mediaAutoSync = inject(MediaAutoSyncService);
  private readonly transloco = inject(TranslocoService);
  private readonly storageContext = inject(StorageContextService);

  readonly title =
    this.data.title ||
    this.transloco.translate('dialogs.baseImage.selectImage');
  readonly multiSelect = this.data.multiSelect ?? false;
  readonly allowUpload = this.data.allowUpload ?? false;
  readonly isUploading = signal(false);
  readonly isLoading = signal(true);
  readonly isSyncing = signal(false);
  readonly syncProgress = signal(0);
  readonly serverItemsCount = signal(0);
  readonly error = signal<string | null>(null);
  readonly mediaItems = signal<MediaItem[]>([]);
  readonly selectedItem = signal<MediaItem | null>(null);
  readonly selectedItems = signal<Map<string, MediaItem>>(new Map());
  readonly searchQuery = signal('');

  readonly selectedCount = computed(() => this.selectedItems().size);

  /** Media IDs that are currently being downloaded from the server. */
  readonly downloadingItemIds = signal<Set<string>>(new Set());

  private readonly objectUrls: string[] = [];
  private projectKey = '';

  ngOnInit(): void {
    this.projectKey = `${this.data.username}/${this.data.slug}`;
    void this.loadMedia();
  }

  ngOnDestroy(): void {
    // Cleanup object URLs
    this.objectUrls.forEach(url => URL.revokeObjectURL(url));
  }

  private async loadMedia(): Promise<void> {
    this.isLoading.set(true);
    this.error.set(null);

    try {
      // First load local media
      const items = await this.localStorage.listMedia(this.projectKey);

      // Filter to images if requested
      let filtered = items;
      if (this.data.filterType === 'image') {
        filtered = items.filter(
          item =>
            item.mimeType?.startsWith('image/') ||
            item.filename?.match(/\.(jpg|jpeg|png|gif|webp)$/i)
        );
      }

      // Load thumbnails for images
      // Independent reads; Promise.all keeps the original item order.
      const mediaItems: MediaItem[] = await Promise.all(
        filtered.map(async item => {
          const mediaItem: MediaItem = { ...item };
          try {
            const blob = await this.localStorage.getMedia(
              this.projectKey,
              item.mediaId
            );
            if (blob) {
              const url = URL.createObjectURL(blob);
              this.objectUrls.push(url);
              mediaItem.url = url;
            }
          } catch {
            // Skip items we can't load
          }
          return mediaItem;
        })
      );

      this.mediaItems.set(mediaItems);

      // Check for server-side items in background
      void this.checkServerMedia(mediaItems);
    } catch (err) {
      console.error('Failed to load media:', err);
      this.setError('media.mediaSelector.loadFailed');
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Check server for additional media items not in local storage
   */
  private async checkServerMedia(localItems: MediaItem[]): Promise<void> {
    // Browser and Cloud Sync profiles have no server to ask.
    if (!this.storageContext.isServerMode()) return;

    try {
      const syncState = await this.mediaSync.checkSyncStatus(this.projectKey);

      // Count items that are only on the server
      const serverOnlyCount = syncState.items.filter(
        item => item.status === 'server-only'
      ).length;

      this.serverItemsCount.set(serverOnlyCount);

      // If there are server-only items that are images, add them as placeholders
      if (serverOnlyCount > 0) {
        const serverOnlyItems = syncState.items.filter(item => {
          if (item.status !== 'server-only') return false;
          // Filter to images if requested
          if (this.data.filterType === 'image') {
            return (
              item.mimeType?.startsWith('image/') ||
              item.filename?.match(/\.(jpg|jpeg|png|gif|webp)$/i)
            );
          }
          return true;
        });

        // Add server-only items as placeholders
        const newItems = [...localItems];
        for (const serverItem of serverOnlyItems) {
          // Skip if we already have this item locally
          if (localItems.some(i => i.mediaId === serverItem.mediaId)) continue;

          newItems.push({
            mediaId: serverItem.mediaId,
            mimeType: serverItem.mimeType || 'image/jpeg',
            size: serverItem.size,
            createdAt:
              serverItem.server?.uploadedAt || new Date().toISOString(),
            filename: serverItem.filename,
            syncStatus: 'server-only',
            // No URL - will show placeholder
          });
        }
        this.mediaItems.set(newItems);

        // If there are no local items yet and we only have server-only items,
        // kick off downloads automatically so the user isn't stuck staring at
        // placeholders when they open the dialog.
        const localOnlyItems = newItems.filter(i => !this.needsDownload(i));
        if (localOnlyItems.length === 0) {
          void this.downloadAllServerOnlyItems();
        }
      }
    } catch (err) {
      // Non-critical - just log and continue
      console.warn('Failed to check server media:', err);
    }
  }

  /**
   * Download every server-only item currently shown in the dialog.
   * Used for auto-download when the dialog opens with only server items.
   */
  private async downloadAllServerOnlyItems(): Promise<void> {
    const serverOnlyItems = this.mediaItems().filter(
      i => this.needsDownload(i) && Boolean(i.filename)
    );
    if (serverOnlyItems.length === 0) return;

    // Track all of them as downloading
    this.downloadingItemIds.update(ids => {
      const next = new Set(ids);
      for (const item of serverOnlyItems) next.add(item.mediaId);
      return next;
    });

    try {
      await this.mediaSync.downloadAllFromServer(this.projectKey);
      await this.loadMedia();
      this.serverItemsCount.set(0);
    } catch (err) {
      console.error('Failed to auto-download server items:', err);
      this.setError('media.mediaSelector.syncFailed');
      // Reconcile state: some items may have downloaded before the error.
      // Reload to reflect partially downloaded items without re-entering the
      // auto-download loop (loadMedia calls checkServerMedia, but since some
      // items are now local, the auto-download trigger won't fire).
      await this.loadMedia();
    } finally {
      this.downloadingItemIds.set(new Set());
    }
  }

  /**
   * Sync all media from the server
   */
  async syncFromServer(): Promise<void> {
    this.isSyncing.set(true);
    this.syncProgress.set(0);

    try {
      // Download all from server
      await this.mediaSync.downloadAllFromServer(this.projectKey);

      // Reload media to show newly downloaded items
      await this.loadMedia();

      this.serverItemsCount.set(0);
    } catch (err) {
      console.error('Failed to sync from server:', err);
      this.setError('media.mediaSelector.syncFailed');
    } finally {
      this.isSyncing.set(false);
      this.syncProgress.set(0);
    }
  }

  /**
   * Download a single item from server
   */
  async downloadItem(item: MediaItem): Promise<void> {
    if (!item.filename) return;
    if (this.downloadingItemIds().has(item.mediaId)) return;

    this.downloadingItemIds.update(ids => {
      const next = new Set(ids);
      next.add(item.mediaId);
      return next;
    });

    try {
      await this.mediaSync.downloadFromServer(this.projectKey, item.filename);

      // Reload to update the item
      await this.loadMedia();

      this.serverItemsCount.update(c => Math.max(0, c - 1));
    } catch (err) {
      console.error('Failed to download item:', err);
      this.setError('media.mediaSelector.downloadFailed', {
        name: item.filename,
      });
    } finally {
      this.downloadingItemIds.update(ids => {
        const next = new Set(ids);
        next.delete(item.mediaId);
        return next;
      });
    }
  }

  /**
   * Check if an item is currently downloading
   */
  isDownloading(item: MediaItem): boolean {
    return this.downloadingItemIds().has(item.mediaId);
  }

  /**
   * Check if an item needs downloading
   */
  needsDownload(item: MediaItem): boolean {
    return item.syncStatus === 'server-only';
  }

  /**
   * Media items filtered by the current search query.
   * Uses computed() for automatic reactivity and memoization.
   */
  readonly filteredItems = computed(() => {
    const query = this.searchQuery().trim().toLowerCase();
    if (!query) return this.mediaItems();
    return this.mediaItems().filter(item => {
      const filename = (item.filename || '').toLowerCase();
      const mediaId = item.mediaId.toLowerCase();
      return filename.includes(query) || mediaId.includes(query);
    });
  });

  /** Add images from the device to the library, and select the last one. */
  async upload(input: HTMLInputElement): Promise<void> {
    const files = Array.from(input.files ?? []).filter(file =>
      file.type.startsWith('image/')
    );
    // Picking the same file again has to count as a change.
    input.value = '';
    if (files.length === 0) return;

    this.isUploading.set(true);
    this.error.set(null);
    const timestamp = Date.now();
    const ids = files.map((_, i) => `upload-${timestamp + i}`);
    try {
      await Promise.all(
        files.map(async (file, i) =>
          this.localStorage.saveMedia(
            this.projectKey,
            ids[i],
            await imageToStore(file),
            uploadName(file.name, timestamp + i)
          )
        )
      );
      void this.mediaAutoSync.triggerSyncAfterUpload();
      this.clearSearch();
      await this.loadMedia();
      const last = this.mediaItems().find(i => i.mediaId === ids.at(-1));
      if (last) this.selectItem(last);
    } catch (err) {
      console.error('Failed to upload media:', err);
      this.error.set('Failed to upload media');
    } finally {
      this.isUploading.set(false);
    }
  }

  clearSearch(): void {
    this.searchQuery.set('');
  }

  selectItem(item: MediaItem): void {
    // If the item isn't downloaded yet, auto-download it instead of selecting
    if (this.needsDownload(item)) {
      void this.downloadItem(item);
      return;
    }

    // Don't allow selecting items that are currently downloading
    if (this.isDownloading(item)) return;

    if (this.multiSelect) {
      this.selectedItems.update(map => {
        const next = new Map(map);
        if (next.has(item.mediaId)) {
          next.delete(item.mediaId);
        } else {
          next.set(item.mediaId, item);
        }
        return next;
      });
    } else {
      this.selectedItem.set(item);
    }
  }

  isSelected(item: MediaItem): boolean {
    if (this.multiSelect) {
      return this.selectedItems().has(item.mediaId);
    }
    return this.selectedItem()?.mediaId === item.mediaId;
  }

  hasSelection(): boolean {
    if (this.multiSelect) {
      return this.selectedItems().size > 0;
    }
    return this.selectedItem() !== null;
  }

  async confirm(): Promise<void> {
    if (this.multiSelect) {
      const items = Array.from(this.selectedItems().values());
      if (items.length === 0) return;
      this.dialogRef.close({
        selectedItems: items,
      });
    } else {
      const selected = this.selectedItem();
      if (!selected) return;

      // Get the blob for the selected item. Server-listed items may not be
      // downloaded yet — fetch on demand rather than silently doing nothing
      // (the old `if (!blob) return;` made Select a dead button for them).
      let blob = await this.localStorage.getMedia(
        this.projectKey,
        selected.mediaId
      );

      if (!blob && selected.filename) {
        try {
          await this.mediaSync.downloadFromServer(
            this.projectKey,
            selected.filename
          );
          blob = await this.localStorage.getMedia(
            this.projectKey,
            selected.mediaId
          );
        } catch (err) {
          console.error('Failed to download selected media:', err);
        }
      }

      if (!blob) {
        this.setError('media.mediaSelector.selectedLoadFailed');
        return;
      }

      this.dialogRef.close({
        selected,
        blob,
      });
    }
  }

  private setError(key: string, params?: Record<string, unknown>): void {
    this.error.set(this.transloco.translate(key, params));
  }

  cancel(): void {
    this.dialogRef.close();
  }
}
