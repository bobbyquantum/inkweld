import { HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { forEachSequential, mapSequential } from '@inkweld/async';
import {
  AuthenticationService,
  type Element,
  ElementType,
  type Project,
  ProjectsService,
} from '@inkweld/index';
import { TranslocoService } from '@jsverse/transloco';
import { type PublishedFile } from '@models/published-file';
import { elementsIncludingTrash } from '@models/trash';
import { firstValueFrom } from 'rxjs';
import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';

import { AuthTokenService } from '../auth/auth-token.service';
import { syncCompletePath } from '../cloud-sync/cloud-sync-layout';
import { CloudSyncStateService } from '../cloud-sync/cloud-sync-state.service';
import { LoggerService } from '../core/logger.service';
import {
  cloneDatabase,
  openExistingDatabase,
  StorageContextService,
} from '../core/storage-context.service';
import { ProjectUploadService } from '../sync/project-upload.service';
import { writersOf } from '../sync/server-copy';
import { UserService } from '../user/user.service';
import { LocalProjectService } from './local-project.service';
import { LocalSnapshotService } from './local-snapshot.service';
import { LocalStorageService } from './local-storage.service';
import { ProjectActivationService } from './project-activation.service';
import { ProjectSyncService } from './project-sync.service';

/**
 * Status of a migration operation
 */
export enum MigrationStatus {
  NotStarted = 'NotStarted',
  InProgress = 'InProgress',
  Completed = 'Completed',
  Failed = 'Failed',
}

/**
 * Stages of project migration
 */
export enum MigrationStage {
  Elements = 'Elements',
  Documents = 'Documents',
  Media = 'Media',
  ProjectEntry = 'ProjectEntry',
}

/**
 * Status of individual project migration
 */
export interface ProjectMigrationStatus {
  /** Address of the project in the profile it comes from */
  sourceSlug: string;
  /** Address of the project in the server profile */
  projectSlug: string;
  projectTitle: string;
  status: MigrationStatus;
  currentStage?: MigrationStage;
  stageProgress?: { completed: number; total: number };
  error?: string;
}

/**
 * Overall migration state
 */
export interface MigrationState {
  status: MigrationStatus;
  totalProjects: number;
  completedProjects: number;
  failedProjects: number;
  currentProject?: string;
  currentStage?: MigrationStage;
  projectStatuses: ProjectMigrationStatus[];
  error?: string;
}

/**
 * Registration worked but the account waits for an administrator, so
 * projects can't move yet. On a passwordless server the account has no
 * credential yet: `enrolmentToken` is the short-lived token that lets the
 * caller enrol a passkey for it before giving up.
 */
export class ServerApprovalRequiredError extends Error {
  constructor(readonly enrolmentToken?: string) {
    super('This server requires admin approval. Migration cannot proceed.');
    this.name = 'ServerApprovalRequiredError';
  }
}

/**
 * Service to handle migration of a Browser (or Cloud Sync) profile's projects
 * to a server profile's storage.
 *
 * A move has two steps. {@link migrateToServer} copies the projects to the
 * server profile on this device, without asking the server for anything.
 * {@link sendCopiedProjects} then sends the copies to the server. A project
 * leaves the source profile's list only when the server has all of it.
 *
 * The source is named by its profile id. By the time projects move, the
 * sign-in has already made the server profile active, so nothing here may
 * read the source through the active profile, and the source need not be
 * the first Browser profile (`local`).
 *
 * What is copied:
 * 1. Elements - Copy elements Yjs doc from the source prefix to srv:configId:
 * 2. Documents - Copy document files for each element (ITEM, WORLDBUILDING types)
 * 3. Media - Copy media files from the source's media database to the target's,
 *    then the snapshots and the list of published files
 * 4. ProjectEntry - Create project entry in server-mode project list
 *
 * Prose documents (<prefix>user:slug:elementId) and worldbuilding data
 * (<prefix>worldbuilding:user:slug:elementId) are stored under the profile
 * prefix, so both are always copied.
 */
@Injectable({
  providedIn: 'root',
})
export class MigrationService {
  private readonly storageContextService = inject(StorageContextService);
  private readonly localProjectService = inject(LocalProjectService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly localSnapshots = inject(LocalSnapshotService);
  private readonly projectUpload = inject(ProjectUploadService);
  private readonly projectSyncService = inject(ProjectSyncService);
  private readonly projectActivation = inject(ProjectActivationService);
  private readonly cloudSyncState = inject(CloudSyncStateService);
  private readonly transloco = inject(TranslocoService);
  private readonly logger = inject(LoggerService);
  private readonly authenticationService = inject(AuthenticationService);
  private readonly authTokenService = inject(AuthTokenService);
  private readonly userService = inject(UserService);
  private readonly projectsApi = inject(ProjectsService);

  readonly migrationState = signal<MigrationState>({
    status: MigrationStatus.NotStarted,
    totalProjects: 0,
    completedProjects: 0,
    failedProjects: 0,
    projectStatuses: [],
  });

  /**
   * Check if a profile has projects to move
   */
  hasLocalProjects(sourceConfigId: string): boolean {
    return this.getLocalProjectsCount(sourceConfigId) > 0;
  }

  /**
   * Get count of a profile's projects
   */
  getLocalProjectsCount(sourceConfigId: string): number {
    return this.getLocalProjects(sourceConfigId).length;
  }

  /**
   * Get list of a profile's projects for display. A project that moved is no
   * longer in the profile, so one that is listed can be moved.
   */
  getLocalProjects(sourceConfigId: string): Project[] {
    return this.localProjectService.getProjectsInConfig(sourceConfigId);
  }

  /**
   * Reset migration state to initial values
   */
  resetMigrationState(): void {
    this.migrationState.set({
      status: MigrationStatus.NotStarted,
      totalProjects: 0,
      completedProjects: 0,
      failedProjects: 0,
      projectStatuses: [],
    });
  }

  /**
   * Copy selected projects of one profile to server-mode storage.
   *
   * Data is copied from the source profile's prefix to srv:configId:. Those
   * that an earlier call copied already (see {@link resetMigrationState})
   * are left out: the server may have them by now, and they must not be
   * queued for creation again.
   *
   * @param sourceConfigId - The profile the projects come from (e.g. "local")
   * @param targetConfigId - The server config ID to migrate to (e.g., "a1b2c3d4")
   * @param targetUsername - The username for the migrated projects
   * @param projectSlugs - Optional array of project slugs to migrate. If not provided, all projects are migrated.
   * @param slugRenames - Optional map of original slug to new slug for renamed projects
   * @returns Promise that resolves when migration is complete
   */
  async migrateToServerMode(
    sourceConfigId: string,
    targetConfigId: string,
    targetUsername: string,
    projectSlugs?: string[],
    slugRenames?: Map<string, string>
  ): Promise<void> {
    // IMPORTANT: Read the source profile explicitly, not the context-dependent signal.
    // By the time this method is called, the storage context has already switched to the
    // server profile, so this.localProjectService.projects() would read the wrong list.
    let localProjects =
      this.localProjectService.getProjectsInConfig(sourceConfigId);

    // Filter to only selected projects if provided (even empty array means "migrate nothing")
    if (projectSlugs !== undefined) {
      localProjects = localProjects.filter(p => projectSlugs.includes(p.slug));
    }

    const copied = this.copiedProjects();
    localProjects = localProjects.filter(
      p => !copied.some(({ sourceSlug }) => sourceSlug === p.slug)
    );

    if (localProjects.length === 0) {
      this.logger.info('MigrationService', 'No local projects to migrate');
      return;
    }

    this.logger.info(
      'MigrationService',
      `Starting local migration of ${localProjects.length} projects to config ${targetConfigId}`
    );

    // Initialize migration state
    const projectStatuses: ProjectMigrationStatus[] = localProjects.map(
      project => ({
        sourceSlug: project.slug,
        projectSlug: slugRenames?.get(project.slug) ?? project.slug,
        projectTitle: project.title,
        status: MigrationStatus.NotStarted,
      })
    );

    this.migrationState.set({
      status: MigrationStatus.InProgress,
      totalProjects: copied.length + localProjects.length,
      completedProjects: copied.length,
      failedProjects: 0,
      projectStatuses: [...copied, ...projectStatuses],
    });

    // Migrate each project (copies data to server-mode storage)
    // Sequential: each project updates the shared migration state and copies
    // IndexedDB databases; one at a time keeps progress reporting accurate.
    await forEachSequential(localProjects, project =>
      this.migrateProject(
        project,
        sourceConfigId,
        targetConfigId,
        targetUsername,
        slugRenames?.get(project.slug)
      )
    );

    // Update final state
    const finalState = this.migrationState();
    const allCompleted =
      finalState.completedProjects === finalState.totalProjects;
    const someFailed = finalState.failedProjects > 0;

    let status: MigrationStatus;
    if (allCompleted) {
      status = MigrationStatus.Completed;
    } else if (someFailed) {
      status = MigrationStatus.Failed;
    } else {
      status = MigrationStatus.InProgress;
    }

    this.migrationState.update(state => ({
      ...state,
      status,
    }));

    this.logger.info(
      'MigrationService',
      `Local migration completed: ${finalState.completedProjects}/${finalState.totalProjects} successful, ${finalState.failedProjects} failed`
    );
  }

  /**
   * Slugs of the active server profile that are on no list, but where another
   * project is still stored: one that was deleted in its settings or on another
   * device. A project that moves there would be joined with it. What an earlier
   * try left there of the projects that are to be moved doesn't count.
   */
  async findUsedSlugs(sourceConfigId: string): Promise<string[]> {
    const target = this.storageContextService.getActiveConfig();
    if (!target?.userProfile?.username) return [];

    const source =
      this.storageContextService.getPrefixForConfig(sourceConfigId);
    const writers = await mapSequential(
      this.getLocalProjects(sourceConfigId),
      ({ username, slug }) =>
        this.readWriters(`${source}${username}:${slug}:elements`)
    );
    const ownWriters = new Set(writers.flat());

    const start = `${this.storageContextService.getPrefixForConfig(target.id)}${target.userProfile.username}:`;
    const end = ':elements';
    const databases = await this.storageContextService.listDatabasesForContext(
      target.id
    );
    const slugs: string[] = [];
    // Sequential: each one is opened and closed again.
    await forEachSequential(
      databases.filter(name => name.startsWith(start) && name.endsWith(end)),
      async name => {
        const others = await this.readWriters(name);
        if (others.length === 0 || others.some(id => ownWriters.has(id))) {
          return;
        }
        slugs.push(name.slice(start.length, -end.length));
      }
    );
    return slugs;
  }

  /**
   * The Yjs clients that wrote in a stored document. Two copies of one document
   * have some in common, two documents of the same name have none.
   */
  private async readWriters(database: string): Promise<number[]> {
    if (!(await this.isStored(database))) return [];
    const doc = new Y.Doc();
    const stored = new IndexeddbPersistence(database, doc);
    await stored.whenSynced;
    await stored.destroy();
    return writersOf(doc);
  }

  /** The projects that have been copied since the move began */
  private copiedProjects(): ProjectMigrationStatus[] {
    return this.migrationState().projectStatuses.filter(
      ({ status }) => status === MigrationStatus.Completed
    );
  }

  /**
   * Send the copied projects to the server, whose profile is active by now.
   * One that is there completely counts as moved and leaves the source
   * profile's list. The others stay in it and can be sent again.
   *
   * @param onProgress - Gets a line to show for each step
   * @returns One line for each project that isn't there completely
   */
  async sendCopiedProjects(
    sourceConfigId: string,
    onProgress: (step: string) => void
  ): Promise<string[]> {
    const username =
      this.storageContextService.getActiveConfig()?.userProfile?.username ?? '';
    const serverUrl = this.storageContextService.getServerUrl() || 'unknown';
    const results = await this.projectUpload.sendAll(
      this.copiedProjects().map(
        ({ sourceSlug, projectSlug, projectTitle }) => ({
          projectKey: `${username}/${projectSlug}`,
          title: projectTitle,
          sourceSlug,
          projectSlug,
        })
      ),
      onProgress
    );

    const unfinished: string[] = [];
    for (const { reached, missing, ...project } of results) {
      if (!reached || missing.length > 0) {
        unfinished.push(this.projectUpload.describe(project.title, missing));
        continue;
      }
      this.localProjectService.markProjectAsMigrated(
        sourceConfigId,
        project.sourceSlug,
        project.projectSlug,
        serverUrl,
        username
      );
      this.cleanupLocalData(sourceConfigId, [project.sourceSlug]);
    }
    return unfinished;
  }

  /**
   * Migrate a single project to server-mode storage.
   *
   * Stages:
   * 1. Elements - Copy elements Yjs doc from the source prefix to srv:configId:
   * 2. Media - Copy all media files from the source media database to the target's
   * 3. ProjectEntry - Add it to the target profile and mark it pending
   *    creation for sync
   *
   * @param project - The project to migrate
   * @param sourceConfigId - The profile the project comes from
   * @param targetConfigId - The server config ID
   * @param targetUsername - The username for the migrated project
   * @param newSlug - Optional new slug if project was renamed
   */
  private async migrateProject(
    project: Project,
    sourceConfigId: string,
    targetConfigId: string,
    targetUsername: string,
    newSlug?: string
  ): Promise<void> {
    const targetSlug = newSlug ?? project.slug;
    const migrationTarget = newSlug ? ` -> ${targetUsername}/${newSlug}` : '';

    this.logger.debug(
      'MigrationService',
      `Migrating project: ${project.username}/${project.slug}${migrationTarget}`
    );

    // Update status to in progress
    this.updateProjectStatus(
      targetSlug,
      MigrationStatus.InProgress,
      undefined,
      MigrationStage.Elements
    );
    this.migrationState.update(state => ({
      ...state,
      currentProject: `${targetUsername}/${targetSlug}`,
      currentStage: MigrationStage.Elements,
    }));

    let isFirstCopy = false;
    try {
      await this.assertDownloadedHere(project, sourceConfigId);
      isFirstCopy = !(await this.storageContextService.hasProjectInContext(
        targetConfigId,
        targetUsername,
        targetSlug
      ));

      // ═══════════════════════════════════════════════════════════════════════
      // STAGE 1: ELEMENTS - Copy elements Yjs document between prefixes
      // ═══════════════════════════════════════════════════════════════════════
      this.logger.info(
        'MigrationService',
        `[${targetSlug}] Stage 1: Copying elements document`
      );

      const elements = await this.copyElementsDocument(
        sourceConfigId,
        project.username,
        project.slug,
        targetConfigId,
        targetUsername,
        targetSlug
      );

      this.updateProjectStatus(
        targetSlug,
        MigrationStatus.InProgress,
        undefined,
        MigrationStage.Elements,
        { completed: 1, total: 1 }
      );

      // ═══════════════════════════════════════════════════════════════════════
      // STAGE 2: DOCUMENTS - Copy document files for ITEM and WORLDBUILDING elements
      // Both kinds are stored under the profile prefix, so both move.
      // ═══════════════════════════════════════════════════════════════════════
      this.updateProjectStatus(
        targetSlug,
        MigrationStatus.InProgress,
        undefined,
        MigrationStage.Documents,
        { completed: 0, total: 1 }
      );
      this.migrationState.update(state => ({
        ...state,
        currentStage: MigrationStage.Documents,
      }));

      this.logger.info(
        'MigrationService',
        `[${targetSlug}] Stage 2: Copying document files`
      );

      await this.copyDocumentFiles(
        sourceConfigId,
        project.username,
        project.slug,
        targetConfigId,
        targetUsername,
        targetSlug,
        elements
      );

      this.updateProjectStatus(
        targetSlug,
        MigrationStatus.InProgress,
        undefined,
        MigrationStage.Documents,
        { completed: 1, total: 1 }
      );

      // ═══════════════════════════════════════════════════════════════════════
      // STAGE 3: MEDIA - Copy media files between prefixed databases
      // ═══════════════════════════════════════════════════════════════════════
      this.updateProjectStatus(
        targetSlug,
        MigrationStatus.InProgress,
        undefined,
        MigrationStage.Media,
        { completed: 0, total: 1 }
      );
      this.migrationState.update(state => ({
        ...state,
        currentStage: MigrationStage.Media,
      }));

      this.logger.info(
        'MigrationService',
        `[${targetSlug}] Stage 3: Copying media files`
      );

      const sourceProjectKey = `${project.username}/${project.slug}`;
      const targetProjectKey = `${targetUsername}/${targetSlug}`;

      await this.localStorage.copyProjectMediaBetweenProfiles(
        sourceConfigId,
        targetConfigId,
        sourceProjectKey,
        targetProjectKey
      );
      await this.localSnapshots.copyFromProfile(
        sourceConfigId,
        sourceProjectKey,
        targetProjectKey
      );
      this.copyPublishedFilesList(
        `${this.storageContextService.getPrefixForConfig(sourceConfigId)}${sourceProjectKey}`,
        `${this.storageContextService.getPrefixForConfig(targetConfigId)}${targetProjectKey}`,
        targetProjectKey
      );

      this.updateProjectStatus(
        targetSlug,
        MigrationStatus.InProgress,
        undefined,
        MigrationStage.Media,
        { completed: 1, total: 1 }
      );

      // ═══════════════════════════════════════════════════════════════════════
      // STAGE 4: PROJECT ENTRY - Add the project to the target profile
      // ═══════════════════════════════════════════════════════════════════════
      this.updateProjectStatus(
        targetSlug,
        MigrationStatus.InProgress,
        undefined,
        MigrationStage.ProjectEntry,
        { completed: 0, total: 1 }
      );
      this.migrationState.update(state => ({
        ...state,
        currentStage: MigrationStage.ProjectEntry,
      }));

      this.logger.info(
        'MigrationService',
        `[${targetSlug}] Stage 4: Creating project entry`
      );

      // Create the project entry in the TARGET config's storage
      // This is crucial: the elements and media have been copied to srv:configId: prefix,
      // but we also need the project metadata to appear in the local projects list
      // for that config, so when the user views the home page in server mode, they see it.
      this.localProjectService.createProjectInConfig(
        project,
        targetConfigId,
        targetUsername,
        targetSlug
      );

      this.updateProjectStatus(
        targetSlug,
        MigrationStatus.InProgress,
        undefined,
        MigrationStage.ProjectEntry,
        { completed: 1, total: 1 }
      );

      // ═══════════════════════════════════════════════════════════════════════
      // STAGE 5: SYNC - Mark project as pending creation for server sync
      // ═══════════════════════════════════════════════════════════════════════
      this.logger.info(
        'MigrationService',
        `[${targetSlug}] Stage 5: Marking for server sync`
      );

      // Mark this project as needing to be created on the server
      // The background sync service (or manual sync) will pick this up and create the project
      const projectKey = `${targetUsername}/${targetSlug}`;
      await this.projectSyncService.markPendingCreation(projectKey, {
        title: project.title,
        slug: targetSlug,
        description: project.description || undefined,
      });
      await this.registerCoverUpload(project, projectKey);
      await this.activateMovedProject(targetConfigId, projectKey);

      // ═══════════════════════════════════════════════════════════════════════
      // SUCCESS
      // ═══════════════════════════════════════════════════════════════════════
      this.updateProjectStatus(targetSlug, MigrationStatus.Completed);
      this.migrationState.update(state => ({
        ...state,
        completedProjects: state.completedProjects + 1,
        currentStage: undefined,
      }));

      this.logger.info(
        'MigrationService',
        `Successfully migrated project: ${project.username}/${project.slug} -> ${targetUsername}/${targetSlug}`
      );
    } catch (error) {
      const errorMessage = this.describeCopyError(error);

      this.logger.error(
        'MigrationService',
        `Failed to migrate project ${targetSlug}`,
        error
      );

      // What was there before stays: an earlier copy in which somebody may have
      // gone on writing, or files and snapshots that a reset left.
      if (isFirstCopy) {
        await this.removeCopy(targetConfigId, targetUsername, targetSlug);
      }

      this.updateProjectStatus(
        targetSlug,
        MigrationStatus.Failed,
        errorMessage
      );

      this.migrationState.update(state => ({
        ...state,
        failedProjects: state.failedProjects + 1,
        currentStage: undefined,
      }));
    }
  }

  /**
   * Remove what a move that failed has copied. No bookshelf shows it, and in a
   * full storage it would take the room that the old profile needs to go on.
   */
  private async removeCopy(
    configId: string,
    username: string,
    slug: string
  ): Promise<void> {
    this.localProjectService.deleteProjectInConfig(configId, username, slug);
    try {
      await this.projectSyncService.deleteSyncState(`${username}/${slug}`);
      await this.storageContextService.removeProjectInContext(
        configId,
        username,
        slug
      );
    } catch (error) {
      this.logger.warn(
        'MigrationService',
        `Could not remove the unfinished copy of ${slug}`,
        error
      );
    }
  }

  /** What went wrong, for the writer */
  private describeCopyError(error: unknown): string {
    const names = [error, (error as Error).cause].map(
      e => (e as Error | undefined)?.name
    );
    if (names.includes('QuotaExceededError')) {
      return this.transloco.translate('dialogs.profileManager.storageFull');
    }
    return error instanceof Error ? error.message : String(error);
  }

  /**
   * Copy the list of published files, kept in localStorage. The files
   * themselves are among the media. A list that is there already stays.
   */
  private copyPublishedFilesList(
    source: string,
    target: string,
    targetProjectKey: string
  ): void {
    const list = localStorage.getItem(`${source}:published-files`);
    if (!list || localStorage.getItem(`${target}:published-files`)) return;
    const files = (JSON.parse(list) as PublishedFile[]).map(file => ({
      ...file,
      // Says that only this device has the file: see PublishedFilesService
      projectId: targetProjectKey,
    }));
    localStorage.setItem(`${target}:published-files`, JSON.stringify(files));
  }

  /**
   * Queue the project's cover for upload. Creating the project on the
   * server doesn't send it, and the generic media copy doesn't either: only
   * the pending-cover upload sets a server project's cover.
   */
  private async registerCoverUpload(
    project: Project,
    projectKey: string
  ): Promise<void> {
    const coverMediaId = project.coverImage?.replace(/\.[^.]+$/, '');
    // The sync uploads only `cover…` media ids as covers
    if (!coverMediaId?.startsWith('cover')) return;
    await this.projectSyncService.markPendingUpload(projectKey, coverMediaId);
  }

  /**
   * Open the moved project on this device straight away, as a project made
   * here is. The sync activates it too once the server has it, but until
   * then (offline, or creation failed) opening it would bounce to home
   * although its documents are already here. Not fatal: that sync still
   * activates it.
   */
  private async activateMovedProject(
    targetConfigId: string,
    projectKey: string
  ): Promise<void> {
    try {
      await this.projectActivation.activateInConfig(targetConfigId, projectKey);
    } catch (error) {
      this.logger.warn(
        'MigrationService',
        `Moved ${projectKey} but could not activate it`,
        error
      );
    }
  }

  /**
   * A Cloud Sync project made on another device shows here as a cover until
   * it is opened (activated), and opening it records the activation before
   * the download runs. Moving it before a download has finished would copy
   * empty or partial databases to the server, so it fails instead and stays
   * in its profile. The last sync pass must have finished: each pass clears
   * its completion marker when it starts and writes it only at the end, and
   * a cover-only adoption never writes it. A project made here and not yet
   * synced is refused too, until it syncs.
   */
  private async assertDownloadedHere(
    project: Project,
    sourceConfigId: string
  ): Promise<void> {
    const source = this.storageContextService.getConfigById(sourceConfigId);
    if (source?.type !== 'cloud') return;
    const projectKey = `${project.username}/${project.slug}`;
    const downloaded =
      (await this.projectActivation.isActivatedInConfig(
        sourceConfigId,
        projectKey
      )) &&
      (await this.cloudSyncState.hasRecordInConfig(
        sourceConfigId,
        syncCompletePath(project.username, project.slug)
      ));
    if (downloaded) return;
    throw new Error(
      this.transloco.translate('dialogs.profileManager.projectNotDownloaded')
    );
  }

  /**
   * Copy a Yjs elements document from the source profile's prefix to srv:configId:.
   *
   * @returns The elements array from the source document, for use in copying document files
   */
  private async copyElementsDocument(
    sourceConfigId: string,
    sourceUsername: string,
    sourceSlug: string,
    targetConfigId: string,
    targetUsername: string,
    targetSlug: string
  ): Promise<Element[]> {
    // Build source and target document IDs
    const sourcePrefix =
      this.storageContextService.getPrefixForConfig(sourceConfigId);
    const targetPrefix =
      this.storageContextService.getPrefixForConfig(targetConfigId);
    const sourceDocId = `${sourcePrefix}${sourceUsername}:${sourceSlug}:elements`;
    const targetDocId = `${targetPrefix}${targetUsername}:${targetSlug}:elements`;

    this.logger.debug(
      'MigrationService',
      `Copying elements: ${sourceDocId} -> ${targetDocId}`
    );

    await this.copySingleDocument(sourceDocId, targetDocId);

    // Those in the Trash count too: their documents must move with the
    // project so they can still be restored.
    const sourceDoc = new Y.Doc();
    const sourceProvider = new IndexeddbPersistence(sourceDocId, sourceDoc);
    await sourceProvider.whenSynced;
    const elements = elementsIncludingTrash(sourceDoc);
    await sourceProvider.destroy();
    sourceDoc.destroy();

    this.logger.debug(
      'MigrationService',
      `Elements copied successfully (${elements.length} elements)`
    );

    return elements;
  }

  /**
   * Copy document files for ITEM elements and worldbuilding data for WORLDBUILDING elements.
   *
   * Prose documents (<profile prefix>user:slug:elementId) and worldbuilding
   * data (<profile prefix>worldbuilding:user:slug:elementId) are both copied
   * from the source profile's prefix to the target profile's.
   */
  private async copyDocumentFiles(
    sourceConfigId: string,
    sourceUsername: string,
    sourceSlug: string,
    targetConfigId: string,
    targetUsername: string,
    targetSlug: string,
    elements: Element[]
  ): Promise<void> {
    // Filter elements that have document content
    const itemElements = elements.filter(e => e.type === ElementType.Item);
    const worldbuildingElements = elements.filter(
      e => e.type === ElementType.Worldbuilding
    );

    this.logger.info(
      'MigrationService',
      `Copying ${itemElements.length} document files and ${worldbuildingElements.length} worldbuilding elements`
    );

    // Copy ITEM documents (ProseMirror content) between profile prefixes
    const sourcePrefix =
      this.storageContextService.getPrefixForConfig(sourceConfigId);
    const targetPrefix =
      this.storageContextService.getPrefixForConfig(targetConfigId);
    // Sequential: each copy opens and closes IndexedDB-backed Yjs documents,
    // and the first failure must stop the migration.
    await forEachSequential(itemElements, element =>
      this.copySingleDocument(
        `${sourcePrefix}${sourceUsername}:${sourceSlug}:${element.id}`,
        `${targetPrefix}${targetUsername}:${targetSlug}:${element.id}`
      )
    );

    // Copy WORLDBUILDING documents between profile prefixes
    await forEachSequential(worldbuildingElements, element =>
      this.copySingleDocument(
        `${sourcePrefix}worldbuilding:${sourceUsername}:${sourceSlug}:${element.id}`,
        `${targetPrefix}worldbuilding:${targetUsername}:${targetSlug}:${element.id}`
      )
    );

    this.logger.debug('MigrationService', `Document files copied successfully`);
  }

  /**
   * Copy a single Yjs document from source key to target key. Throws on
   * failure so the project migration fails (and stays retryable) rather than
   * completing without the document in the target profile. That includes a
   * full storage: the copy counts only once the browser has committed it.
   */
  private async copySingleDocument(
    sourceKey: string,
    targetKey: string
  ): Promise<void> {
    try {
      if (!(await this.isStored(sourceKey))) {
        this.logger.debug(
          'MigrationService',
          `Skipping empty document: ${sourceKey}`
        );
        return;
      }

      await cloneDatabase(sourceKey, targetKey);

      this.logger.debug(
        'MigrationService',
        `Copied document: ${sourceKey} -> ${targetKey}`
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        'MigrationService',
        `Failed to copy document ${sourceKey}: ${message}`
      );
      throw new Error(`Failed to copy document ${sourceKey}: ${message}`, {
        cause: error,
      });
    }
  }

  /**
   * A chapter that was never opened has no database, or one without stores. A
   * copy of that would keep the chapter from being saved.
   */
  private async isStored(database: string): Promise<boolean> {
    const db = await openExistingDatabase(database);
    const isStored = !!db?.objectStoreNames.length;
    db?.close();
    return isStored;
  }

  /**
   * Update the status of a specific project in the migration state
   */
  private updateProjectStatus(
    projectSlug: string,
    status: MigrationStatus,
    error?: string,
    stage?: MigrationStage,
    progress?: { completed: number; total: number }
  ): void {
    this.migrationState.update(state => ({
      ...state,
      projectStatuses: state.projectStatuses.map(ps =>
        ps.projectSlug === projectSlug
          ? {
              ...ps,
              status,
              error,
              currentStage: stage,
              stageProgress: progress,
            }
          : ps
      ),
    }));
  }

  /**
   * Clean up the source profile after a successful migration
   * @param sourceConfigId - The profile the projects moved from
   * @param projectSlugs - Optional array of project slugs to clean up. If not provided, cleans all.
   */
  cleanupLocalData(sourceConfigId: string, projectSlugs?: string[]): void {
    this.logger.warn(
      'MigrationService',
      projectSlugs
        ? `Cleaning up ${projectSlugs.length} migrated project(s)`
        : 'Cleaning up all local data (projects, elements, user)'
    );

    // IMPORTANT: Read the source profile explicitly instead of projects():
    // at cleanup time the server profile is active, so projects() would read
    // the server profile's list.
    const projects =
      this.localProjectService.getProjectsInConfig(sourceConfigId);
    const projectsToDelete = projectSlugs
      ? projects.filter(p => projectSlugs.includes(p.slug))
      : projects;

    for (const project of projectsToDelete) {
      // Not deleteProject: that acts on the active (server) profile
      this.localProjectService.deleteProjectInConfig(
        sourceConfigId,
        project.username,
        project.slug
      );
    }

    // Only clear all elements and user data if cleaning up everything
    if (!projectSlugs) {
      // Clear local user (no longer needed in server mode)
      localStorage.removeItem('inkweld-local-user');
    }

    this.logger.info('MigrationService', 'Local data cleanup completed');
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SERVER ACCOUNT HELPERS (used by the profile manager's migration flow)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Migrate a profile's projects into the active server profile, resolving
   * its config id and signed-in username.
   */
  async migrateToServer(
    sourceConfigId: string,
    projectSlugs?: string[],
    slugRenames?: Map<string, string>
  ): Promise<void> {
    // Get the current server config ID
    const config = this.storageContextService.getActiveConfig();
    if (!config) {
      throw new Error('No server configuration found');
    }

    // Get current user from config's userProfile
    const currentUser = config.userProfile?.username;
    if (!currentUser) {
      throw new Error('No current user found');
    }

    return await this.migrateToServerMode(
      sourceConfigId,
      config.id,
      currentUser,
      projectSlugs,
      slugRenames
    );
  }

  /**
   * Register a new user on the server.
   *
   * @param username - Username to register
   * @param password - Password for the new account. Leave it out on a
   *   passwordless server; the caller then enrols a passkey.
   * @param profile - Optional display name and email for the account
   */
  async registerOnServer(
    username: string,
    password?: string,
    profile: { name?: string; email?: string } = {}
  ): Promise<void> {
    this.logger.info('MigrationService', `Registering user: ${username}`);

    try {
      const response = await firstValueFrom(
        this.authenticationService.registerUser({
          username,
          ...(password ? { password } : {}),
          ...(profile.name ? { name: profile.name } : {}),
          ...(profile.email ? { email: profile.email } : {}),
        })
      );

      // Check if admin approval is required
      if (response.requiresApproval) {
        throw new ServerApprovalRequiredError(response.enrolmentToken);
      }

      // Store authentication token
      if (response.token) {
        this.authTokenService.setToken(response.token);
        this.logger.info('MigrationService', 'Authentication token stored');
      } else {
        throw new Error('Registration succeeded but no token was returned');
      }

      // Set the current user
      if (response.user) {
        await this.userService.setCurrentUser(response.user);
        this.logger.info(
          'MigrationService',
          'Current user set after registration'
        );

        // Update the storage context's config with user profile
        // This is required for migration to work correctly
        const activeConfig = this.storageContextService.getActiveConfig();
        if (activeConfig) {
          this.storageContextService.updateConfigUserProfile(activeConfig.id, {
            name: response.user.name ?? response.user.username,
            username: response.user.username,
          });
          this.logger.info(
            'MigrationService',
            'Updated config with user profile'
          );
        }
      }

      this.logger.info(
        'MigrationService',
        `Successfully registered user: ${username}`
      );
    } catch (err: unknown) {
      const error = this.extractError(err);
      this.logger.error(
        'MigrationService',
        `Failed to register user ${username}`,
        error.message
      );
      throw error;
    }
  }

  /**
   * Log in to the server.
   *
   * @param username - Username
   * @param password - Password
   */
  async loginToServer(username: string, password: string): Promise<void> {
    this.logger.info('MigrationService', `Logging in user: ${username}`);

    try {
      const response = await firstValueFrom(
        this.authenticationService.login({
          username,
          password,
        })
      );

      // Store authentication token
      if (response.token) {
        this.authTokenService.setToken(response.token);
        this.logger.info('MigrationService', 'Authentication token stored');
      } else {
        throw new Error('Login succeeded but no token was returned');
      }

      // Set the current user
      if (response.user) {
        await this.userService.setCurrentUser(response.user);
        this.logger.info('MigrationService', 'Current user set after login');

        // Update the storage context's config with user profile
        // This is required for migration to work correctly
        const activeConfig = this.storageContextService.getActiveConfig();
        if (activeConfig) {
          this.storageContextService.updateConfigUserProfile(activeConfig.id, {
            name: response.user.name ?? response.user.username,
            username: response.user.username,
          });
          this.logger.info(
            'MigrationService',
            'Updated config with user profile'
          );
        }
      }

      this.logger.info(
        'MigrationService',
        `Successfully logged in user: ${username}`
      );
    } catch (err: unknown) {
      const error = this.extractError(err);
      this.logger.error(
        'MigrationService',
        `Failed to login user ${username}`,
        error.message
      );
      throw error;
    }
  }

  /**
   * Extract a meaningful error message from various error types.
   * Handles HttpErrorResponse, Error, and unknown errors.
   */
  private extractError(err: unknown): Error {
    if (err instanceof Error) {
      return err;
    }

    if (err instanceof HttpErrorResponse) {
      const message = this.extractHttpBodyMessage(err.error);
      return new Error((message ?? err.message) || `HTTP error ${err.status}`);
    }

    // Unknown error type
    if (typeof err === 'string') {
      return new Error(err);
    }

    return new Error('An unknown error occurred');
  }

  /** Try to extract a human-readable message from an HTTP response body. */
  private extractHttpBodyMessage(body: unknown): string | null {
    if (typeof body === 'string') return body;
    if (body !== null && typeof body === 'object') {
      const obj = body as Record<string, unknown>;
      if ('message' in obj && typeof obj['message'] === 'string')
        return obj['message'];
      if ('error' in obj && typeof obj['error'] === 'string')
        return obj['error'];
    }
    return null;
  }
}
