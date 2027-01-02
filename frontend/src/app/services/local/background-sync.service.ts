import { HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable, Injector, type OnDestroy } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { forEachSequential, mapSequential } from '@inkweld/async';
import { type Project, ProjectsService } from '@inkweld/index';
import { filter, firstValueFrom, skip } from 'rxjs';

import { AuthTokenService } from '../auth/auth-token.service';
import { LoggerService } from '../core/logger.service';
import { PublicProjectContextService } from '../core/public-project-context.service';
import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { ProjectService } from '../project/project.service';
import { type ProjectUploadService } from '../sync/project-upload.service';
import { UserService } from '../user/user.service';
import { addressOf } from './copy-plan';
import { LocalProjectService } from './local-project.service';
import { ProjectActivationService } from './project-activation.service';
import { ProjectCopiesService } from './project-copies.service';
import {
  type PendingProjectCreation,
  ProjectSyncService,
  type ProjectSyncState,
} from './project-sync.service';

type IsWanted = (projectKey: string) => boolean;

/** When the server's projects at these addresses were deleted, by its clock */
type ServerDeletions = Map<string, string>;

/**
 * Service for background synchronization of pending changes.
 *
 * This service:
 * - Monitors network connectivity
 * - Syncs pending project creations when coming back online
 * - Syncs pending metadata updates
 * - Syncs pending media uploads
 * - Sends projects whose content never reached the server completely
 * - Goes on with downloads that were cut short
 *
 * The service only activates in 'server' mode and automatically
 * retries sync operations when network connectivity is restored.
 */
@Injectable({
  providedIn: 'root',
})
export class BackgroundSyncService implements OnDestroy {
  private readonly publicContext = inject(PublicProjectContextService);
  private readonly logger = inject(LoggerService);
  private readonly setupService = inject(SetupService);
  private readonly projectSync = inject(ProjectSyncService);
  private readonly projectService = inject(ProjectService);
  private readonly projectCopies = inject(ProjectCopiesService);
  private readonly projectsApi = inject(ProjectsService);
  private readonly localProjectService = inject(LocalProjectService);
  private readonly activationService = inject(ProjectActivationService);
  private readonly authToken = inject(AuthTokenService);
  private readonly userService = inject(UserService);
  private readonly storageContext = inject(StorageContextService);
  private readonly injector = inject(Injector);

  private onlineHandler: (() => void) | null = null;
  private lastSync: Promise<unknown> = Promise.resolve();
  /** The last call of {@link syncEverything}, which the next waits for */
  private lastPass: Promise<void> = Promise.resolve();
  private isPassWaiting = false;
  private initialized = false;

  /**
   * Initialize background sync monitoring.
   * Call this once during app startup.
   */
  initialize(): void {
    if (this.initialized) {
      return;
    }

    const mode = this.setupService.getMode();
    if (mode !== 'server') {
      this.logger.debug(
        'BackgroundSync',
        'Skipping initialization - not in server mode'
      );
      return;
    }

    this.initialized = true;
    this.setupNetworkHandlers();

    // Check for pending items on startup if we're online
    if (navigator.onLine) {
      this.syncEverything();
    }

    // And when somebody signs in later, such as after the session ran out.
    // Not once that led to another profile, which the app then restarts in.
    const profileId = this.storageContext.getActiveConfig()?.id;
    toObservable(this.userService.isAuthenticated, { injector: this.injector })
      .pipe(
        skip(1),
        filter(Boolean),
        filter(() => this.storageContext.getActiveConfig()?.id === profileId)
      )
      .subscribe(() => this.syncEverything());

    this.logger.info('BackgroundSync', 'Background sync service initialized');
  }

  ngOnDestroy(): void {
    if (this.onlineHandler) {
      globalThis.removeEventListener('online', this.onlineHandler);
      this.onlineHandler = null;
    }
  }

  /**
   * Manually trigger sync of all pending items.
   * Returns true if all items synced successfully.
   *
   * One sync runs at a time: a call during one waits and then runs its own,
   * since the first may have started before the caller's items were queued.
   *
   * With a `projectKey` only what waits of that project is sent.
   */
  syncPendingItems(projectKey?: string): Promise<boolean> {
    const isWanted = (key: string) => !projectKey || key === projectKey;
    const sync = this.lastSync.then(() => this.runPendingSync(isWanted));
    this.lastSync = sync.catch(() => false);
    return sync;
  }

  /**
   * Send what is queued, then what is left of unfinished projects, and only
   * then fetch what is missing here. One pass runs at a time, or each would
   * send the same files. No more than one waits: it sees everything that is
   * there when its turn comes.
   */
  private syncEverything(): void {
    if (this.isPassWaiting) return;
    this.isPassWaiting = true;
    this.lastPass = this.lastPass.then(async () => {
      this.isPassWaiting = false;
      try {
        await this.syncPendingItems();
        await this.sendUnfinishedProjects();
        await this.resumeDownloads();
      } catch (error) {
        this.logger.error('BackgroundSync', 'Failed to finish projects', error);
      }
    });
  }

  /** See {@link ProjectUploadService.sendChanges}. Never rejects. */
  async sendChanges(projectKey: string): Promise<void> {
    if (!this.canSend()) return;
    try {
      const upload = await this.loadProjectUpload();
      await upload.sendChanges(projectKey);
    } catch (error) {
      this.logger.warn('BackgroundSync', 'Could not load the upload', error);
    }
  }

  private canSend(): boolean {
    return (
      navigator.onLine &&
      !this.publicContext.active() &&
      this.authToken.hasToken()
    );
  }

  private async sendUnfinishedProjects(): Promise<void> {
    if (!this.canSend()) return;
    const projectKeys = await this.findUnfinishedProjects();
    if (projectKeys.length === 0) return;

    const upload = await this.loadProjectUpload();
    // Sequential: one project at a time, like everything else sent from here.
    await forEachSequential(projectKeys, async projectKey => {
      await upload.send(projectKey);
    });
  }

  /**
   * Go on with downloads that were cut short, such as by a closed window. Only
   * starts them: they can take long, and what is written meanwhile must not
   * wait for them.
   */
  private async resumeDownloads(): Promise<void> {
    if (!this.canSend()) return;
    // Another window may have cancelled or finished some of them
    await this.activationService.reload();
    const projects = this.activationService
      .copies()
      .flatMap(({ projectKey, projectId, aside, incompleteSince }) =>
        incompleteSince && projectId && !aside
          ? [{ id: projectId, ...addressOf(projectKey) }]
          : []
      );
    if (projects.length === 0) return;

    // Loaded only when it's needed, like the upload below
    const { SyncQueueService } = await import('../sync/sync-queue.service');
    void this.injector.get(SyncQueueService).syncAllProjects(projects);
  }

  /** Loaded only when it's needed: it brings the whole editor into the page. */
  private async loadProjectUpload(): Promise<ProjectUploadService> {
    const { ProjectUploadService } =
      await import('../sync/project-upload.service');
    return this.injector.get(ProjectUploadService);
  }

  /**
   * Projects that were created or written in offline, or whose move or import
   * was cut short. Earlier versions called a project moved as soon as the
   * server had its record: those are among them until they have been sent once.
   */
  private async findUnfinishedProjects(): Promise<string[]> {
    const serverUrl = this.storageContext.getServerUrl();
    const moved = this.storageContext
      .getConfigurations()
      .flatMap(({ id }) =>
        this.localProjectService.getMigratedProjectsInConfig(id)
      )
      .filter(project => project.serverUrl === serverUrl)
      .map(project => `${project.migratedUsername}/${project.migratedSlug}`);

    const unfinished = await this.projectSync.getProjectsWithPendingContent();
    const neverSent = await mapSequential(moved, async projectKey => {
      const state = await this.projectSync.getLoadedSyncState(projectKey);
      return state().contentPending === undefined ? [projectKey] : [];
    });
    return [...new Set([...unfinished, ...neverSent.flat()])];
  }

  private async runPendingSync(isWanted: IsWanted): Promise<boolean> {
    if (this.publicContext.active()) {
      this.logger.debug(
        'BackgroundSync',
        'Public browsing does not replay saved profile changes'
      );
      return false;
    }
    if (!navigator.onLine) {
      this.logger.debug('BackgroundSync', 'Offline, skipping sync');
      return false;
    }

    let allSuccess = true;

    // First, check for tombstones and remove projects deleted from other devices
    const deletions = await this.checkAndRemoveTombstonedProjects(isWanted);

    // Sync pending project creations
    allSuccess =
      (await this.syncPendingCreations(isWanted, deletions)) && allSuccess;

    // Titles and covers go to an address, whatever project is there by now
    const queued = await this.findQueuedChanges(isWanted);
    if (!(await this.projectCopies.check(queued))) return false;
    const isInPlace = (key: string) =>
      isWanted(key) && !this.projectCopies.isMisplaced(key);
    allSuccess = queued.every(isInPlace) && allSuccess;

    // Sync pending metadata updates
    allSuccess = (await this.syncPendingMetadata(isInPlace)) && allSuccess;

    // Sync covers saved while the server was unreachable
    allSuccess = (await this.syncPendingCoverUploads(isInPlace)) && allSuccess;

    return allSuccess;
  }

  /** The projects on the server for which a title or a cover waits here. */
  private async findQueuedChanges(isWanted: IsWanted): Promise<string[]> {
    try {
      const queued = await this.projectSync.getProjectsWithPendingChanges();
      return queued.filter(
        key => isWanted(key) && !this.projectSync.hasPendingCreation(key)
      );
    } catch {
      // Whoever sends them says so
      return [];
    }
  }

  /**
   * Check for projects that were deleted from another device and remove them locally.
   * This prevents offline devices from trying to re-upload projects that the user
   * has already deleted elsewhere.
   *
   * Checks both:
   * - Local tombstones (from deletes on this device synced elsewhere)
   * - Server tombstones (from deletes on other devices)
   *
   * Resolves to the server's, or null when they aren't known.
   */
  private async checkAndRemoveTombstonedProjects(
    isWanted: IsWanted
  ): Promise<ServerDeletions | null> {
    try {
      const pendingCreations = (
        await this.projectSync.getProjectsWithPendingCreations()
      ).filter(({ projectKey }) => isWanted(projectKey));

      if (pendingCreations.length === 0) {
        return null;
      }

      const deletions = await this.findServerDeletions(
        pendingCreations.map(({ projectKey }) => projectKey)
      );
      const tombstonedProjectKeys = await this.collectTombstonedKeys(
        pendingCreations,
        deletions
      );

      if (tombstonedProjectKeys.size === 0) {
        this.logger.debug('BackgroundSync', 'No tombstones found');
        return deletions;
      }

      this.logger.info(
        'BackgroundSync',
        `Found ${tombstonedProjectKeys.size} tombstone(s), removing local projects`
      );

      await this.removeTombstonedProjects(tombstonedProjectKeys);
      return deletions;
    } catch (error) {
      this.logger.error('BackgroundSync', 'Failed to check tombstones', error);
      return null;
    }
  }

  private async collectTombstonedKeys(
    pendingCreations: {
      projectKey: string;
      creation: PendingProjectCreation;
    }[],
    serverDeletions: ServerDeletions | null
  ): Promise<Set<string>> {
    // A deletion here from before the project was queued was of an earlier
    // project at the same address, not of the one that waits here.
    const localTombstones = await this.projectSync.getAllTombstones();
    const isDeletedHere = (key: string, { queuedAt }: PendingProjectCreation) =>
      localTombstones.some(
        ({ projectKey, deletedAt }) =>
          projectKey === key && Date.parse(queuedAt) < Date.parse(deletedAt)
      );
    // Not by the time: this device's clock can differ from the server's. When
    // in doubt the project stays, since it may exist nowhere else.
    const isDeletedThere = (key: string, { tried }: PendingProjectCreation) => {
      const deletion = serverDeletions?.get(key);
      return (
        deletion !== undefined &&
        tried?.earlierDeletion !== undefined &&
        deletion !== tried.earlierDeletion
      );
    };
    const deleted = pendingCreations.filter(
      ({ projectKey, creation }) =>
        isDeletedHere(projectKey, creation) ||
        isDeletedThere(projectKey, creation)
    );
    return new Set(deleted.map(({ projectKey }) => projectKey));
  }

  /** What the server knows as deleted at these addresses, or null. */
  private async findServerDeletions(
    projectKeys: string[]
  ): Promise<ServerDeletions | null> {
    const canAsk = navigator.onLine && this.setupService.getMode() === 'server';
    if (!canAsk) return null;

    this.logger.debug(
      'BackgroundSync',
      `Checking ${projectKeys.length} project(s) for server tombstones`
    );
    try {
      const { tombstones } = await firstValueFrom(
        this.projectsApi.checkTombstones({ projectKeys })
      );
      return new Map(
        tombstones.map(t => [`${t.username}/${t.slug}`, t.deletedAt])
      );
    } catch (error) {
      this.logger.error(
        'BackgroundSync',
        'Failed to check server tombstones',
        error
      );
      return null;
    }
  }

  private async removeTombstonedProjects(
    tombstonedProjectKeys: Set<string>
  ): Promise<void> {
    // Sequential: each removal updates local project state and sync state.
    await forEachSequential(tombstonedProjectKeys, async projectKey => {
      try {
        const parts = projectKey.split('/');
        const username = parts[0] ?? '';
        const slug = parts[1] ?? '';

        if (username && slug) {
          this.localProjectService.deleteProject(username, slug, {
            createTombstone: false,
          });
          await this.projectSync.deleteSyncState(projectKey);
          this.logger.info(
            'BackgroundSync',
            `Removed tombstoned project: ${projectKey}`
          );
        }
      } catch (error) {
        this.logger.error(
          'BackgroundSync',
          `Failed to remove tombstoned project: ${projectKey}`,
          error
        );
      }
    });
  }

  /**
   * Sync all pending project creations to the server.
   */
  private async syncPendingCreations(
    isWanted: IsWanted,
    deletions: ServerDeletions | null
  ): Promise<boolean> {
    try {
      const pendingCreations = (
        await this.projectSync.getProjectsWithPendingCreations()
      ).filter(({ projectKey }) => isWanted(projectKey));

      if (pendingCreations.length === 0) {
        return true;
      }

      this.logger.info(
        'BackgroundSync',
        `Syncing ${pendingCreations.length} pending project creation(s)`
      );

      let allSuccess = true;

      // Sequential: projects are created on the server one at a time, and each
      // failure is recorded against its own project.
      await forEachSequential(
        pendingCreations,
        async ({ projectKey, creation }) => {
          try {
            this.logger.debug(
              'BackgroundSync',
              `Syncing pending creation: ${projectKey}`
            );

            // Create on server
            const serverProject = await this.createOnServer(
              projectKey,
              creation,
              deletions ? (deletions.get(projectKey) ?? null) : undefined
            );

            // Update local project with server data
            const parts = projectKey.split('/');
            const username = parts[0] ?? '';
            const slug = parts[1] ?? '';
            if (username && slug) {
              await this.projectService.updateLocalProjectWithServerData(
                username,
                slug,
                serverProject
              );
            }

            // Clear the pending creation flag
            await this.projectSync.clearPendingCreation(
              projectKey,
              serverProject.id
            );

            // Auto-activate newly synced project on this device
            try {
              await this.activationService.activate(
                projectKey,
                serverProject.id
              );
            } catch (activationError) {
              this.logger.warn(
                'BackgroundSync',
                `Project synced but activation failed: ${projectKey}`,
                activationError
              );
            }

            this.logger.info(
              'BackgroundSync',
              `Successfully synced project creation: ${projectKey}`
            );
          } catch (error: unknown) {
            this.logger.error(
              'BackgroundSync',
              `Failed to sync project creation: ${projectKey}`,
              error
            );
            await this.projectSync.markSyncError(
              projectKey,
              error instanceof Error ? error.message : 'Unknown sync error'
            );
            allSuccess = false;
          }
        }
      );

      return allSuccess;
    } catch (error) {
      this.logger.error(
        'BackgroundSync',
        'Failed to get pending creations',
        error
      );
      return false;
    }
  }

  /**
   * Create a project on the server. It refuses an address that is taken, also
   * when an earlier try took it and only the answer to that got lost. Then it
   * goes on with the project of that try, which would stay empty otherwise.
   * Without such a try the one at the address was made somewhere else.
   */
  private async createOnServer(
    projectKey: string,
    { projectData, tried }: PendingProjectCreation,
    earlierDeletion: string | null | undefined
  ): Promise<Project> {
    const { title, slug, description } = projectData;
    if (!tried) {
      await this.projectSync.setCreationTried(projectKey, { earlierDeletion });
    }
    try {
      return await firstValueFrom(
        this.projectsApi.createProject({ title, slug, description })
      );
    } catch (error) {
      const status = error instanceof HttpErrorResponse ? error.status : 0;
      const isRefused = status >= 400 && status < 500;
      if (isRefused && !tried) {
        await this.projectSync.setCreationTried(projectKey, undefined);
      }
      if (status !== 400 || !tried) throw error;
      const upload = await this.loadProjectUpload();
      const created = await upload.findCreated(projectKey, title);
      if (!created) throw error;
      return created;
    }
  }

  /**
   * Sync all pending metadata updates to the server.
   */
  private async syncPendingMetadata(isWanted: IsWanted): Promise<boolean> {
    try {
      const states = await this.loadStatesWithPendingChanges(isWanted);

      // Filter to only those with pending metadata (not just uploads)
      const projectsWithMetadata = states.filter(
        ({ pendingMetadata }) =>
          pendingMetadata?.title !== undefined ||
          pendingMetadata?.description !== undefined ||
          pendingMetadata?.isPublic !== undefined
      );

      if (projectsWithMetadata.length === 0) {
        return true;
      }

      this.logger.info(
        'BackgroundSync',
        `Syncing ${projectsWithMetadata.length} pending metadata update(s)`
      );

      let allSuccess = true;

      // Sequential: metadata updates are sent to the server one at a time.
      await forEachSequential(projectsWithMetadata, async ({ projectKey }) => {
        // Somebody may have changed it while the others were sent
        const state = await this.projectSync.getLoadedSyncState(projectKey);
        const { pendingMetadata } = state();
        if (!pendingMetadata) return;

        try {
          const parts = projectKey.split('/');
          const username = parts[0] ?? '';
          const slug = parts[1] ?? '';
          if (!username || !slug) return;

          // Get current project to get all fields
          const existingProject =
            await this.projectService.getProjectByUsernameAndSlug(
              username,
              slug
            );

          if (existingProject) {
            // Update with pending metadata, which stays in the queue unless the
            // server has it
            await this.projectService.updateProject(
              username,
              slug,
              pendingMetadata,
              { queueIfOffline: false }
            );
          }

          // Clear pending metadata on success
          await this.projectSync.clearPendingMetadata(
            projectKey,
            pendingMetadata
          );

          this.logger.info(
            'BackgroundSync',
            `Successfully synced metadata: ${projectKey}`
          );
        } catch (error) {
          this.logger.error(
            'BackgroundSync',
            `Failed to sync metadata: ${projectKey}`,
            error
          );
          allSuccess = false;
        }
      });

      return allSuccess;
    } catch (error) {
      this.logger.error(
        'BackgroundSync',
        'Failed to sync pending metadata',
        error
      );
      return false;
    }
  }

  /**
   * Upload covers that were saved locally because the server was unreachable
   * (or the user was offline). Without this, a cover set offline only ever
   * existed on the device that made it.
   */
  private async syncPendingCoverUploads(isWanted: IsWanted): Promise<boolean> {
    try {
      const states = await this.loadStatesWithPendingChanges(isWanted);
      const withCovers = states.filter(({ pendingUploads }) =>
        pendingUploads.some(id => id.startsWith('cover'))
      );
      if (withCovers.length === 0) return true;

      this.logger.info(
        'BackgroundSync',
        `Syncing ${withCovers.length} pending cover upload(s)`
      );

      let allSuccess = true;
      // Sequential: covers are uploaded to the server one at a time.
      await forEachSequential(withCovers, async ({ projectKey }) => {
        try {
          const filename =
            await this.projectService.syncPendingCoverUpload(projectKey);
          if (filename) {
            this.logger.info(
              'BackgroundSync',
              `Uploaded pending cover for ${projectKey}: ${filename}`
            );
          }
        } catch (error) {
          this.logger.error(
            'BackgroundSync',
            `Failed to upload pending cover: ${projectKey}`,
            error
          );
          allSuccess = false;
        }
      });
      return allSuccess;
    } catch (error) {
      this.logger.error(
        'BackgroundSync',
        'Failed to sync pending cover uploads',
        error
      );
      return false;
    }
  }

  private async loadStatesWithPendingChanges(
    isWanted: IsWanted
  ): Promise<ProjectSyncState[]> {
    const projectKeys = await this.projectSync.getProjectsWithPendingChanges();
    return mapSequential(projectKeys.filter(isWanted), async projectKey => {
      const state = await this.projectSync.getLoadedSyncState(projectKey);
      return state();
    });
  }

  /**
   * Set up network connectivity handlers.
   */
  private setupNetworkHandlers(): void {
    this.onlineHandler = () => {
      this.logger.info(
        'BackgroundSync',
        'Network connectivity restored, syncing pending items...'
      );
      this.syncEverything();
    };

    globalThis.addEventListener('online', this.onlineHandler);
  }
}
