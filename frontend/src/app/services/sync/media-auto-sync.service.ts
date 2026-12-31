import {
  computed,
  inject,
  Injectable,
  type OnDestroy,
  signal,
} from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { isLocalOrCloudMode } from '@services/core/storage-context.service';
import { filter, firstValueFrom, of, timeout } from 'rxjs';

import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { MediaSyncService } from '../local/media-sync.service';
import { ProjectSyncService } from '../local/project-sync.service';
import { ProjectStateService } from '../project/project-state.service';

/** How long the first sync waits to learn whether the person can write. */
const ACCESS_TIMEOUT_MS = 15_000;

/**
 * Service that automates media library synchronization.
 *
 * Features:
 * 1. **Sync on project open** — runs a full sync when connecting to a project
 * 2. **Sync after upload** — triggers sync after a local media upload completes
 * 3. **Periodic background sync** — polls every 60 seconds while a project is open
 *
 * Usage:
 * ```typescript
 * // Start auto-sync when opening a project
 * mediaAutoSync.startAutoSync('alice/my-novel');
 *
 * // Stop when leaving the project
 * mediaAutoSync.stopAutoSync();
 *
 * // Trigger sync after a local upload
 * mediaAutoSync.triggerSyncAfterUpload('alice/my-novel');
 * ```
 */
@Injectable({
  providedIn: 'root',
})
export class MediaAutoSyncService implements OnDestroy {
  private readonly logger = inject(LoggerService);
  private readonly setupService = inject(SetupService);
  private readonly mediaSyncService = inject(MediaSyncService);
  private readonly projectSync = inject(ProjectSyncService);
  private readonly projectState = inject(ProjectStateService);

  /**
   * The project whose access is known, by its key. The project that was open
   * before stays there until the next one's details have come.
   */
  private readonly knownProjectKey = computed(() => {
    const project = this.projectState.project();
    if (!project || !this.projectState.accessLoaded()) return null;
    return `${project.username}/${project.slug}`.toLowerCase();
  });
  private readonly knownProjectKey$ = toObservable(this.knownProjectKey);

  /** Currently active project key */
  private activeProjectKey: string | null = null;

  /** Periodic sync interval handle */
  private periodicSyncInterval: ReturnType<typeof setInterval> | null = null;

  /** Whether a sync is currently in progress (prevents overlapping syncs) */
  private isSyncing = false;

  /** Periodic sync interval in ms (60 seconds) */
  private readonly PERIODIC_SYNC_INTERVAL = 60_000;

  /** Whether auto-sync is currently active */
  readonly isActive = signal(false);

  /** Last time a sync was triggered */
  readonly lastSyncTime = signal<string | null>(null);

  ngOnDestroy(): void {
    this.stopAutoSync();
  }

  /**
   * Start auto-syncing for a project.
   * Call this when a user opens a project.
   *
   * @param projectKey - Project key in "username/slug" format
   */
  async startAutoSync(projectKey: string): Promise<void> {
    // No server sync in local mode
    if (isLocalOrCloudMode(this.setupService.getMode())) {
      this.logger.debug('MediaAutoSync', 'Skipping auto-sync — local mode');
      return;
    }

    // Skip if already syncing this project
    if (this.activeProjectKey === projectKey && this.isActive()) {
      this.logger.debug('MediaAutoSync', `Already syncing ${projectKey}`);
      return;
    }

    // Stop any existing sync first
    this.stopAutoSync();

    this.activeProjectKey = projectKey;
    this.isActive.set(true);

    this.logger.info('MediaAutoSync', `Starting auto-sync for ${projectKey}`);

    // 1. Initial sync on project open
    await this.accessKnown(projectKey);
    // The project was left in the meantime
    if (this.activeProjectKey !== projectKey) return;
    await this.runSync('initial');

    // 2. Start periodic background sync
    this.startPeriodicSync();
  }

  /**
   * Resolves once it is known whether the person can write to a project, or
   * after a while without an answer. The project is still loading when the sync
   * starts, and its author would be taken for a reader until then.
   */
  private async accessKnown(projectKey: string): Promise<void> {
    const key = projectKey.toLowerCase();
    if (this.knownProjectKey() === key) return;
    await firstValueFrom(
      this.knownProjectKey$.pipe(
        filter(known => known === key),
        timeout({ first: ACCESS_TIMEOUT_MS, with: () => of(null) })
      )
    );
  }

  /**
   * Stop all auto-sync activities.
   * Call this when a user leaves a project.
   */
  stopAutoSync(): void {
    if (!this.activeProjectKey) return;

    this.logger.info(
      'MediaAutoSync',
      `Stopping auto-sync for ${this.activeProjectKey}`
    );

    this.stopPeriodicSync();

    this.activeProjectKey = null;
    this.isActive.set(false);
  }

  /**
   * Trigger a sync after a file was stored on this device, in the project
   * `projectKey`. If another project is open by now, or none, the file is only
   * noted, and sent with the rest of its own.
   */
  async triggerSyncAfterUpload(projectKey: string): Promise<void> {
    if (isLocalOrCloudMode(this.setupService.getMode())) return;
    if (projectKey !== this.activeProjectKey) {
      await this.noteUnsentFile(projectKey);
      return;
    }

    this.logger.debug(
      'MediaAutoSync',
      `Triggering sync after upload for ${this.activeProjectKey}`
    );

    await this.runSync('after-upload');
  }

  /**
   * Run a media sync, preventing overlapping executions
   */
  private async runSync(
    trigger: 'initial' | 'periodic' | 'after-upload'
  ): Promise<void> {
    if (!this.activeProjectKey) return;

    if (this.isSyncing) {
      this.logger.debug(
        'MediaAutoSync',
        `Skipping ${trigger} sync — already syncing`
      );
      if (trigger === 'after-upload') {
        await this.noteUnsentFile(this.activeProjectKey);
      }
      return;
    }

    this.isSyncing = true;
    const projectKey = this.activeProjectKey;

    try {
      this.logger.debug(
        'MediaAutoSync',
        `Running ${trigger} sync for ${projectKey}`
      );

      await this.mediaSyncService.fullSync(projectKey, {
        background: true,
        // The server refuses files of somebody who can only read. Those that
        // are missing there have been deleted by somebody else.
        downloadOnly: !this.projectState.canWrite(),
      });

      this.lastSyncTime.set(new Date().toISOString());

      this.logger.debug(
        'MediaAutoSync',
        `${trigger} sync completed for ${projectKey}`
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      this.logger.warn(
        'MediaAutoSync',
        `${trigger} sync failed for ${projectKey}: ${message}`
      );
      // Don't rethrow — sync failures shouldn't break the app
      if (trigger === 'after-upload') {
        await this.noteUnsentFile(projectKey);
      }
    } finally {
      this.isSyncing = false;
    }
  }

  /** The file is sent with the rest, also if the project isn't opened again. */
  private noteUnsentFile(projectKey: string): Promise<void> {
    return this.projectSync.setContentPending(projectKey, true);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Periodic Background Sync
  // ─────────────────────────────────────────────────────────────────────────────

  private startPeriodicSync(): void {
    this.stopPeriodicSync();

    this.periodicSyncInterval = setInterval(() => {
      void this.runSync('periodic');
    }, this.PERIODIC_SYNC_INTERVAL);

    this.logger.debug(
      'MediaAutoSync',
      `Periodic sync started (every ${this.PERIODIC_SYNC_INTERVAL / 1000}s)`
    );
  }

  private stopPeriodicSync(): void {
    if (this.periodicSyncInterval) {
      clearInterval(this.periodicSyncInterval);
      this.periodicSyncInterval = null;
    }
  }
}
