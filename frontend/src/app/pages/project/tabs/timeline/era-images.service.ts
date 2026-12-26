import { inject, Injectable, signal } from '@angular/core';
import { extractMediaId } from '@components/image-paste';
import type { TimelineEra } from '@models/timeline.model';
import { LoggerService } from '@services/core/logger.service';
import { SetupService } from '@services/core/setup.service';
import { isLocalOrCloudMode } from '@services/core/storage-context.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { MediaSyncService } from '@services/local/media-sync.service';

/**
 * Background images of eras. Eras store `media:` URLs; the blobs live in
 * IndexedDB and are resolved asynchronously. Provided by each timeline tab.
 */
@Injectable()
export class EraImagesService {
  private readonly logger = inject(LoggerService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly mediaSync = inject(MediaSyncService);
  private readonly setup = inject(SetupService);

  private readonly urlsSignal = signal<ReadonlyMap<string, string>>(new Map());
  /** Blob URLs keyed by era id. */
  readonly urls = this.urlsSignal.asReadonly();

  /** Guards against a slow run overwriting the result of a newer one. */
  private run = 0;
  /** The project's media is pulled from the server at most once. */
  private syncAttempted = false;

  async resolve(
    projectKey: string,
    eras: readonly TimelineEra[]
  ): Promise<void> {
    const run = ++this.run;
    const needed = new Map<string, string>();
    for (const era of eras) {
      const mediaId = era.imageUrl ? extractMediaId(era.imageUrl) : null;
      if (mediaId) needed.set(era.id, mediaId);
    }
    if (needed.size === 0) {
      this.urlsSignal.set(new Map());
      return;
    }
    const resolved = await this.lookUp(projectKey, needed);
    if (
      resolved.size < needed.size &&
      !this.syncAttempted &&
      !isLocalOrCloudMode(this.setup.getMode())
    ) {
      this.syncAttempted = true;
      await this.pullMissing(projectKey, needed, resolved);
    }
    if (run === this.run) this.urlsSignal.set(resolved);
  }

  private async lookUp(
    projectKey: string,
    needed: ReadonlyMap<string, string>
  ): Promise<Map<string, string>> {
    const resolved = new Map<string, string>();
    // Independent cache lookups.
    await Promise.all(
      Array.from(needed, async ([eraId, mediaId]) => {
        try {
          const url = await this.localStorage.getMediaUrl(projectKey, mediaId);
          if (url) resolved.set(eraId, url);
        } catch {
          // Not available; the era is shown without its image.
        }
      })
    );
    return resolved;
  }

  private async pullMissing(
    projectKey: string,
    needed: ReadonlyMap<string, string>,
    resolved: Map<string, string>
  ): Promise<void> {
    try {
      await this.mediaSync.downloadAllFromServer(projectKey);
      const missing = new Map(
        [...needed].filter(([eraId]) => !resolved.has(eraId))
      );
      for (const [eraId, url] of await this.lookUp(projectKey, missing)) {
        resolved.set(eraId, url);
      }
    } catch (err) {
      this.logger.warn(
        'Timeline',
        'Media sync for era background images failed',
        err
      );
    }
  }
}
