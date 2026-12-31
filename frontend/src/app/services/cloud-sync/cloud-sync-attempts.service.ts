import { inject, Injectable } from '@angular/core';
import { LoggerService } from '@services/core/logger.service';

import { type SyncFailure, type SyncPart } from './cloud-sync-failures';
import { OtherProjectError } from './project-origin';
import {
  RemoteAuthError,
  RemoteConflictError,
  RemoteFileError,
  type RemoteFileInfo,
  RemoteFileNotFoundError,
  RemoteRateLimitError,
  RemoteReauthRequiredError,
  type RemoteStore,
} from './remote-store.interface';

const FIRST_PAUSE_MS = 60_000;
const LONGEST_PAUSE_MS = 30 * 60_000;

interface FailedUpload {
  size: number;
  error: unknown;
  pauseMs: number;
  retryAt: number;
}

/**
 * Keeps a sync going when a single file fails. One picture that is too large
 * for the storage must not hold back everything that comes after it.
 */
@Injectable({ providedIn: 'root' })
export class CloudSyncAttemptsService {
  private readonly logger = inject(LoggerService);
  private readonly failedUploads = new Map<string, FailedUpload>();

  /**
   * Run one part of a sync. Returns what failed if the rest can go on without
   * it. Throws if it can't: the storage doesn't answer, wants a pause or a new
   * sign-in, or the project is gone or another one.
   */
  async attempt(
    store: RemoteStore,
    part: SyncPart,
    step: () => Promise<unknown>
  ): Promise<SyncFailure | undefined> {
    try {
      await step();
      return undefined;
    } catch (error) {
      const isUpload = this.failedUploads.get(part.path)?.error === error;
      if (!isUpload)
        await this.assertOnlyOneFileFailed(store, part.path, error);
      return { ...part, error, isUpload };
    }
  }

  /**
   * Upload a file, unless the same one failed a short while ago. A sync runs
   * every minute and after each edit, and would send a large picture that the
   * storage doesn't take again each time.
   */
  async upload(
    store: RemoteStore,
    path: string,
    content: Uint8Array | string,
    options?: { ifVersion?: string }
  ): Promise<RemoteFileInfo> {
    const last = this.failedUploads.get(path);
    const isSame = last?.size === content.length;
    if (isSame && Date.now() < last.retryAt) throw last.error;
    try {
      const info = await store.put(path, content, options);
      this.failedUploads.delete(path);
      return info;
    } catch (error) {
      if (error instanceof RemoteConflictError) throw error;
      await this.assertOnlyOneFileFailed(store, path, error);
      const pauseMs = isSame
        ? Math.min(last.pauseMs * 2, LONGEST_PAUSE_MS)
        : FIRST_PAUSE_MS;
      this.failedUploads.set(path, {
        size: content.length,
        error,
        pauseMs,
        retryAt: Date.now() + pauseMs,
      });
      throw error;
    }
  }

  /** Somebody asked for a sync: the next one tries every file again */
  retryAll(): void {
    this.failedUploads.clear();
  }

  private async assertOnlyOneFileFailed(
    store: RemoteStore,
    path: string,
    error: unknown
  ): Promise<void> {
    if (
      error instanceof RemoteRateLimitError ||
      error instanceof RemoteAuthError ||
      error instanceof RemoteReauthRequiredError ||
      error instanceof OtherProjectError
    ) {
      throw error;
    }
    if (error instanceof RemoteFileNotFoundError) {
      // Deleted since the files were listed, perhaps with its whole project
      if (!(await store.stat(error.path))) throw error;
    } else if (!(error instanceof RemoteFileError)) {
      // Without a connection every file fails, and this does too
      await store.list('/');
    }
    this.logger.warn('CloudSync', `Going on without ${path}`, error);
  }
}
