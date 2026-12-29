import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { SwUpdate, type VersionDetectedEvent } from '@angular/service-worker';
import {
  ConfirmationDialogComponent,
  type ConfirmationDialogData,
} from '@dialogs/confirmation-dialog/confirmation-dialog.component';
import { TranslocoService } from '@jsverse/transloco';
import {
  classifyUpdate,
  highlightsSince,
  readUpdateAppData,
} from '@utils/release-notes';
import { prefetchUpdate } from '@utils/update-download';

import { environment } from '../../../environments/environment';
import { LoggerService } from './logger.service';
import { markVersionSeen } from './whats-new.service';

/** Time between checks while the app stays open. */
const CHECK_INTERVAL_MS = 60 * 60 * 1000;

/** Coming back to the app checks again when the last check is older. */
const CHECK_ON_RETURN_MS = 15 * 60 * 1000;

/**
 * The browser may stop the service worker in the middle of a download, and
 * then no event says so. Stop claiming a download after this long without
 * progress; the next check picks it up where it stopped.
 */
const DOWNLOAD_STALLED_MS = 5 * 60 * 1000;

/** A new build the service worker is fetching. */
export interface UpdateDownload {
  /** The build's hash in the service worker, which tells downloads apart. */
  hash: string;
  /** Its version, when that is newer than the running one. */
  version: string | null;
  /** Percentage fetched, or null while that isn't known. */
  progress: number | null;
}

@Injectable({
  providedIn: 'root',
})
export class UpdateService {
  // SwUpdate is optional - may not be available in tests or when service worker is disabled
  private readonly swUpdate = inject(SwUpdate, { optional: true });
  private readonly dialog = inject(MatDialog);
  private readonly logger = inject(LoggerService);
  private readonly transloco = inject(TranslocoService, { optional: true });
  private readonly destroyRef = inject(DestroyRef);

  /** Whether an update is available and waiting to be applied */
  readonly updateAvailable = signal(false);

  /** The update being downloaded now, before {@link updateAvailable}. */
  readonly download = signal<UpdateDownload | null>(null);

  /** Whether we're currently checking for updates */
  readonly checking = signal(false);

  /** The running app's version, compared with the update's `appData`. */
  readonly currentVersion: string = environment.version;

  private lastCheck = 0;
  /** A field so that tests can take its place. */
  private readonly prefetchUpdate = prefetchUpdate;
  private prefetch: AbortController | null = null;
  private stallTimer: ReturnType<typeof setTimeout> | undefined;

  /** The build that is ready, so a second event for it changes nothing. */
  private readyHash: string | null = null;

  /**
   * Initialize the update service. Must be called after construction
   * to keep async operations outside the constructor.
   */
  initialize(): void {
    if (this.swUpdate?.isEnabled) {
      this.logger.info(
        'UpdateService',
        'Service Worker Update Service initialized'
      );

      // Track whether a dialog is already open so repeated VERSION_READY
      // events (multiple updates while the app stays open) don't stack dialogs.
      let dialogOpen = false;
      this.swUpdate.versionUpdates.subscribe(evt => {
        if (evt.type === 'VERSION_DETECTED') {
          this.startDownload(evt);
          return;
        }
        if (evt.type === 'VERSION_INSTALLATION_FAILED') {
          this.logger.warn('UpdateService', 'Update failed', evt.error);
          this.endDownload(evt.version.hash);
          return;
        }
        if (evt.type !== 'VERSION_READY') return;
        this.endDownload(evt.latestVersion.hash);
        // The worker checks for updates too, so the same build can be
        // downloaded, and announced, twice.
        if (this.readyHash === evt.latestVersion.hash) return;
        this.readyHash = evt.latestVersion.hash;
        this.logger.info('UpdateService', 'New version available!', evt);
        this.updateAvailable.set(true);
        if (dialogOpen) return;
        dialogOpen = true;
        const update = this.describeUpdate(evt.latestVersion.appData);
        const ref = this.dialog.open(ConfirmationDialogComponent, {
          data: update.data,
          // It opens while people type: with "Later" focused, the next
          // space would dismiss it unread.
          autoFocus: 'dialog',
        });
        ref.afterClosed().subscribe(result => {
          dialogOpen = false;
          if (result) {
            // The dialog listed what's new, so don't announce it again
            // after the reload.
            if (update.version) markVersionSeen(update.version);
            globalThis.location.reload();
          }
        });
      });

      // Subscribe to unrecoverable state — the SW's cache has been
      // invalidated (e.g. by the browser evicting storage). Force reload
      // when back online so the user gets a fresh install.
      this.swUpdate.unrecoverable.subscribe(evt => {
        console.error('Service worker unrecoverable state:', evt.reason);
        if (navigator.onLine) {
          globalThis.location.reload();
        }
      });

      // Check for updates immediately on startup (only if online)
      void this.checkForUpdate();

      // Then check every hour
      setInterval(() => {
        void this.checkForUpdate();
      }, CHECK_INTERVAL_MS);

      // Timers stand still while a device sleeps or a tab is frozen
      const onVisible = () => {
        if (
          document.visibilityState === 'visible' &&
          Date.now() - this.lastCheck > CHECK_ON_RETURN_MS
        ) {
          void this.checkForUpdate();
        }
      };
      document.addEventListener('visibilitychange', onVisible);
      this.destroyRef.onDestroy(() => {
        document.removeEventListener('visibilitychange', onVisible);
        this.endDownload();
      });
    }
  }

  /**
   * Manually check for updates.
   * Returns true if an update is available.
   * Skips the check when the browser is offline to avoid
   * pushing the service worker into a degraded state.
   */
  async checkForUpdate(): Promise<boolean> {
    if (!this.swUpdate?.isEnabled || !navigator.onLine) {
      return false;
    }

    this.checking.set(true);
    this.lastCheck = Date.now();
    try {
      const hasUpdate = await this.swUpdate.checkForUpdate();
      if (hasUpdate) {
        this.updateAvailable.set(true);
      }
      return hasUpdate;
    } catch (error) {
      console.error('Error checking for update:', error);
      return false;
    } finally {
      this.checking.set(false);
    }
  }

  /**
   * Apply the pending update by reloading the page.
   */
  applyUpdate(): void {
    globalThis.location.reload();
  }

  /** Show that the worker is fetching a build, and help it along. */
  private startDownload(evt: VersionDetectedEvent): void {
    const { hash, appData: value } = evt.version;
    if (this.readyHash === hash || this.download()?.hash === hash) return;
    this.endDownload();
    const appData = readUpdateAppData(value);
    const newer =
      appData && classifyUpdate(this.currentVersion, appData.version);
    this.download.set({
      hash,
      version: newer ? appData.version : null,
      progress: null,
    });
    this.watchForStall();

    const prefetch = new AbortController();
    this.prefetch = prefetch;
    this.prefetchUpdate(prefetch.signal, (done, total) => {
      if (prefetch.signal.aborted || total === 0) return;
      const progress = Math.round((done / total) * 100);
      this.download.update(download => download && { ...download, progress });
      this.watchForStall();
    }).catch((error: unknown) => {
      // The worker downloads everything itself, only slower
      if (prefetch.signal.aborted) return;
      this.logger.warn('UpdateService', 'Could not prefetch update', error);
    });
  }

  /** The download is over; with a hash, only if it is that build's. */
  private endDownload(hash?: string): void {
    if (hash && this.download()?.hash !== hash) return;
    clearTimeout(this.stallTimer);
    this.prefetch?.abort();
    this.prefetch = null;
    this.download.set(null);
  }

  private watchForStall(): void {
    clearTimeout(this.stallTimer);
    this.stallTimer = setTimeout(() => this.endDownload(), DOWNLOAD_STALLED_MS);
  }

  /**
   * Build the update dialog from the new build's `appData`: the waiting
   * version, what kind of bump it is (beta, stable, major/minor/patch) and the
   * highlights of every release since the running one. Falls back to the
   * generic prompt when the build carries no version, or the same version
   * (preview builds between releases).
   */
  private describeUpdate(appDataValue: unknown): {
    data: ConfirmationDialogData;
    version: string | null;
  } {
    const buttons = {
      confirmText: this.t('dialogs.update.confirm', 'Update'),
      cancelText: this.t('dialogs.update.cancel', 'Later'),
    };
    const current = this.currentVersion;
    const appData = readUpdateAppData(appDataValue);
    const kind = appData ? classifyUpdate(current, appData.version) : null;
    if (!appData || !kind) {
      return {
        data: {
          ...buttons,
          title: this.t('dialogs.update.title', 'Update Available'),
          message: this.t(
            'dialogs.update.message',
            'A new version of Inkweld is available. Update now?'
          ),
        },
        version: null,
      };
    }

    const { highlights, more } = highlightsSince(appData, current);
    const params = { version: appData.version, current, count: more };
    const details =
      more > 0
        ? [...highlights, this.t('dialogs.update.more', '', params)]
        : highlights;
    return {
      data: {
        ...buttons,
        title: this.t(`dialogs.update.titles.${kind}`, 'Update Available'),
        message: this.t(
          highlights.length > 0
            ? 'dialogs.update.messageHighlights'
            : 'dialogs.update.messageVersion',
          'A new version of Inkweld is available. Update now?',
          params
        ),
        details,
      },
      version: appData.version,
    };
  }

  /**
   * Resolve a translation key, falling back to the provided English string
   * when Transloco is unavailable (e.g. in tests or if the provider is missing).
   */
  private t(
    key: string,
    fallback: string,
    params?: Record<string, unknown>
  ): string {
    return this.transloco?.translate(key, params) ?? fallback;
  }
}
