import { HttpErrorResponse } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import {
  type Element,
  ElementType,
  type Project,
  ProjectsService,
} from '@inkweld/index';
import { elementsWithDocuments } from '@models/trash';
import { firstValueFrom } from 'rxjs';
import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';

import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { MediaSyncService } from '../local/media-sync.service';
import { DocumentService } from '../project/document.service';
import { DocumentSyncPlannerService } from './document-sync-planner.service';

/**
 * Sync stage for a project
 */
export enum SyncStage {
  Queued = 'queued',
  Metadata = 'metadata',
  Elements = 'elements',
  Documents = 'documents',
  Media = 'media',
  Worldbuilding = 'worldbuilding',
  Completed = 'completed',
  Failed = 'failed',
}

/**
 * Sync status for a single project
 */
export interface ProjectSyncStatus {
  projectKey: string;
  projectId: string;
  stage: SyncStage;
  progress: number; // 0-100 for current stage
  /** What went wrong, when there is something to say beyond "it failed" */
  error?: string;
  startedAt?: string;
  completedAt?: string;
}

/**
 * Overall sync queue state
 */
export interface SyncQueueState {
  isActive: boolean;
  totalProjects: number;
  completedProjects: number;
  failedProjects: number;
  currentProjectKey: string | null;
}

/** What the server or the failing step said, or undefined if it said nothing. */
function failureReason(err: unknown): string | undefined {
  // Not an Error: as text it would read "[object Object]"
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { error?: unknown; message?: unknown } | null;
    const text = body?.message ?? body?.error;
    return typeof text === 'string' ? text : undefined;
  }
  return err instanceof Error ? err.message : undefined;
}

/**
 * Service for managing project synchronization queue.
 *
 * This service:
 * - Maintains a queue of projects to sync
 * - Syncs each project methodically (metadata, elements, documents, media, worldbuilding)
 * - Provides reactive state for UI progress indicators
 * - Works only in server mode when online
 */
@Injectable({
  providedIn: 'root',
})
export class SyncQueueService {
  private readonly logger = inject(LoggerService);
  private readonly setupService = inject(SetupService);
  private readonly projectsApi = inject(ProjectsService);
  private readonly mediaSyncService = inject(MediaSyncService);
  private readonly documentService = inject(DocumentService);
  private readonly storageContext = inject(StorageContextService);
  private readonly syncPlanner = inject(DocumentSyncPlannerService);

  /** Queue of project keys waiting to be synced */
  private queue: string[] = [];

  /** Map of project key to sync status */
  private readonly projectStatuses = new Map<
    string,
    ReturnType<typeof signal<ProjectSyncStatus>>
  >();

  /**
   * Document ID to prioritize during sync.
   * When set, this document is synced first before other documents in the project.
   * Format: "username:slug:elementId"
   */
  private priorityDocumentId: string | null = null;

  /**
   * Version counter that increments whenever the projectStatuses map changes.
   * Used to trigger reactivity in components that depend on status lookups.
   */
  readonly statusVersion = signal(0);

  /** Overall queue state */
  readonly queueState = signal<SyncQueueState>({
    isActive: false,
    totalProjects: 0,
    completedProjects: 0,
    failedProjects: 0,
    currentProjectKey: null,
  });

  /** Whether a sync operation is in progress */
  readonly isSyncing = computed(() => this.queueState().isActive);

  /** Overall progress across all projects (0-100) */
  readonly overallProgress = computed(() => {
    const state = this.queueState();
    if (state.totalProjects === 0) return 0;
    return Math.round(
      ((state.completedProjects + state.failedProjects) / state.totalProjects) *
        100
    );
  });

  /**
   * Get the sync status signal for a specific project
   */
  getProjectStatus(
    projectKey: string
  ): ReturnType<typeof signal<ProjectSyncStatus>> | undefined {
    return this.projectStatuses.get(projectKey);
  }

  /**
   * Check if a project is currently being synced
   */
  isProjectSyncing(projectKey: string): boolean {
    const status = this.projectStatuses.get(projectKey);
    if (!status) return false;
    const stage = status().stage;
    return (
      stage !== SyncStage.Queued &&
      stage !== SyncStage.Completed &&
      stage !== SyncStage.Failed
    );
  }

  /**
   * Check if a project is in the queue (including currently syncing)
   */
  isProjectInQueue(projectKey: string): boolean {
    return this.projectStatuses.has(projectKey);
  }

  /**
   * Start syncing all provided projects.
   * Clears any existing queue and starts fresh.
   *
   * @param projects - Array of projects to sync
   * @param priorityDocumentId - Optional document ID to sync first (format: "username:slug:elementId")
   */
  async syncAllProjects(
    projects: Project[],
    priorityDocumentId?: string
  ): Promise<void> {
    if (this.queueState().isActive) {
      this.logger.warn('SyncQueueService', 'Sync already in progress');
      return;
    }

    // Check if we're in server mode and online
    if (this.setupService.getMode() !== 'server') {
      this.logger.warn(
        'SyncQueueService',
        'Sync only available in server mode'
      );
      return;
    }

    if (!navigator.onLine) {
      this.logger.warn('SyncQueueService', 'Cannot sync while offline');
      return;
    }

    if (projects.length === 0) {
      this.logger.info('SyncQueueService', 'No projects to sync');
      return;
    }

    this.logger.info(
      'SyncQueueService',
      `Starting sync of ${projects.length} projects` +
        (priorityDocumentId ? ` (priority: ${priorityDocumentId})` : '')
    );

    // Store priority document ID for use during document sync
    this.priorityDocumentId = priorityDocumentId ?? null;

    // Clear previous state
    this.projectStatuses.clear();
    this.queue = [];

    // Initialize queue and statuses
    for (const project of projects) {
      const projectKey = `${project.username}/${project.slug}`;
      this.queue.push(projectKey);

      const statusSignal = signal<ProjectSyncStatus>({
        projectKey,
        projectId: project.id,
        stage: SyncStage.Queued,
        progress: 0,
      });
      this.projectStatuses.set(projectKey, statusSignal);
    }

    // Notify subscribers that statuses have changed
    this.statusVersion.update(v => v + 1);

    // Update queue state
    this.queueState.set({
      isActive: true,
      totalProjects: projects.length,
      completedProjects: 0,
      failedProjects: 0,
      currentProjectKey: null,
    });

    // Process the queue
    await this.processQueue();
  }

  /**
   * Cancel the current sync operation
   */
  cancelSync(): void {
    if (!this.queueState().isActive) return;

    this.logger.info('SyncQueueService', 'Cancelling sync');

    // Mark remaining queued projects as cancelled
    for (const projectKey of this.queue) {
      const status = this.projectStatuses.get(projectKey);
      if (status?.().stage === SyncStage.Queued) {
        status.update(s => ({
          ...s,
          stage: SyncStage.Failed,
          error: 'Cancelled',
        }));
      }
    }

    this.queue = [];
    this.queueState.update(s => ({
      ...s,
      isActive: false,
      currentProjectKey: null,
    }));
  }

  /**
   * Process the sync queue one project at a time
   */
  private async processQueue(): Promise<void> {
    // The queue can grow or be cancelled while a project syncs, so it is
    // re-checked before each project; projects are strictly one at a time.
    const processNext = async (): Promise<void> => {
      if (this.queue.length === 0 || !this.queueState().isActive) return;
      const projectKey = this.queue.shift()!;

      this.queueState.update(s => ({
        ...s,
        currentProjectKey: projectKey,
      }));

      await this.syncProject(projectKey);

      // Small delay between projects to avoid overwhelming the server
      await new Promise(resolve => setTimeout(resolve, 100));
      return processNext();
    };
    await processNext();

    // Queue complete
    this.queueState.update(s => ({
      ...s,
      isActive: false,
      currentProjectKey: null,
    }));

    // Clear priority document ID after sync completes
    this.priorityDocumentId = null;

    const finalState = this.queueState();
    this.logger.info(
      'SyncQueueService',
      `Sync complete: ${finalState.completedProjects} succeeded, ${finalState.failedProjects} failed`
    );
  }

  /**
   * Sync a single project through all stages
   */
  private async syncProject(projectKey: string): Promise<void> {
    const statusSignal = this.projectStatuses.get(projectKey);
    if (!statusSignal) return;

    const updateStatus = (
      stage: SyncStage,
      progress: number,
      error?: string
    ) => {
      statusSignal.update(s => ({
        ...s,
        stage,
        progress,
        error,
        ...(stage !== SyncStage.Queued && !s.startedAt
          ? { startedAt: new Date().toISOString() }
          : {}),
        ...(stage === SyncStage.Completed || stage === SyncStage.Failed
          ? { completedAt: new Date().toISOString() }
          : {}),
      }));
    };

    try {
      // Stage 1: Metadata
      updateStatus(SyncStage.Metadata, 0);
      const project = await this.syncMetadata(projectKey);
      updateStatus(SyncStage.Metadata, 100);

      // Stage 2: Elements (project structure)
      updateStatus(SyncStage.Elements, 0);
      await this.syncElements(projectKey);
      updateStatus(SyncStage.Elements, 100);

      // Stage 3: Documents
      updateStatus(SyncStage.Documents, 0);
      await this.syncDocuments(projectKey, project.id);
      updateStatus(SyncStage.Documents, 100);

      // Stage 4: Media
      updateStatus(SyncStage.Media, 0);
      await this.syncMedia(projectKey);
      updateStatus(SyncStage.Media, 100);

      // Stage 5: Worldbuilding
      updateStatus(SyncStage.Worldbuilding, 0);
      await this.syncWorldbuilding(projectKey);
      updateStatus(SyncStage.Worldbuilding, 100);

      // Complete
      updateStatus(SyncStage.Completed, 100);

      this.queueState.update(s => ({
        ...s,
        completedProjects: s.completedProjects + 1,
      }));

      this.logger.info('SyncQueueService', `Synced project: ${projectKey}`);
    } catch (err: unknown) {
      updateStatus(SyncStage.Failed, 0, failureReason(err));

      this.queueState.update(s => ({
        ...s,
        failedProjects: s.failedProjects + 1,
      }));

      this.logger.error(
        'SyncQueueService',
        `Failed to sync project: ${projectKey}`,
        err
      );
    }
  }

  /**
   * Sync project metadata (title, description, settings)
   */
  private async syncMetadata(projectKey: string): Promise<Project> {
    const [username, slug] = projectKey.split('/');

    // Fetch latest project from server to ensure we have up-to-date data
    const project = await firstValueFrom(
      this.projectsApi.getProject(username, slug)
    );

    this.logger.debug('SyncQueueService', `[${projectKey}] Metadata synced`);
    return project;
  }

  /**
   * Sync project elements (structure/tree)
   * Opens a headless WebSocket connection to push/pull the elements Yjs document.
   */
  private async syncElements(projectKey: string): Promise<void> {
    const [username, slug] = projectKey.split('/');
    await this.documentService.syncElementsToServer(username, slug);
    this.logger.debug('SyncQueueService', `[${projectKey}] Elements synced`);
  }

  /**
   * Sync all documents in the project.
   * Discovers ITEM elements from the local elements Yjs doc, then syncs each prose document.
   * If a priority document ID is set, that document is synced first.
   */
  private async syncDocuments(
    projectKey: string,
    projectId: string
  ): Promise<void> {
    const [username, slug] = projectKey.split('/');
    const elements = await this.loadElementsFromIndexedDB(username, slug);

    const allDocumentIds = elements
      .filter(el => el.type === ElementType.Item)
      .map(el => `${username}:${slug}:${el.id}`);

    if (allDocumentIds.length === 0) {
      this.logger.debug(
        'SyncQueueService',
        `[${projectKey}] No documents to sync`
      );
      return;
    }

    // Prioritize the requested document if it belongs to this project
    let documentIds = allDocumentIds;
    if (this.priorityDocumentId) {
      const priorityId = this.priorityDocumentId;
      const belongsToProject = allDocumentIds.includes(priorityId);
      if (belongsToProject) {
        // Move priority document to the front
        documentIds = [
          priorityId,
          ...allDocumentIds.filter(id => id !== priorityId),
        ];
        this.logger.debug(
          'SyncQueueService',
          `[${projectKey}] Prioritizing document: ${priorityId}`
        );
      }
    }

    // Skip documents whose server revision and local state vector are both
    // unchanged since this device last synced them. The priority document is
    // always synced because its in-memory state may not be checkpointed yet.
    const forceSync = this.priorityDocumentId
      ? new Set([this.priorityDocumentId])
      : new Set<string>();
    const plan = await this.syncPlanner.plan(
      username,
      slug,
      documentIds,
      forceSync
    );

    if (plan.toSync.length === 0) {
      this.logger.info(
        'SyncQueueService',
        `[${projectKey}] All ${documentIds.length} documents already synced, skipping WebSockets`
      );
      return;
    }

    const result = await this.documentService.syncDocumentsToServer(
      plan.toSync
    );

    // Checkpoint successful documents so the next sync can skip them. Only
    // revisions that stayed stable across the run are recorded (see planner).
    await this.syncPlanner.record(
      username,
      slug,
      plan.before,
      result.digests,
      projectId
    );

    this.logger.debug(
      'SyncQueueService',
      `[${projectKey}] Documents synced: ${result.success.length} ok, ` +
        `${result.failed.length} failed, ${plan.skipped.length} skipped`
    );
  }

  /**
   * Sync media files (cover image, media library)
   * Downloads any media that exists on server but not locally
   */
  private async syncMedia(projectKey: string): Promise<void> {
    try {
      // Check what needs to be synced
      const syncState = await this.mediaSyncService.checkSyncStatus(projectKey);

      if (syncState.needsDownload > 0) {
        this.logger.debug(
          'SyncQueueService',
          `[${projectKey}] Downloading ${syncState.needsDownload} media files`
        );

        // Download all missing media from server
        await this.mediaSyncService.downloadAllFromServer(projectKey);

        this.logger.debug(
          'SyncQueueService',
          `[${projectKey}] Media synced (${syncState.needsDownload} downloaded)`
        );
      } else {
        this.logger.debug(
          'SyncQueueService',
          `[${projectKey}] Media already synced`
        );
      }
    } catch (error) {
      // Log the actual error for debugging, but don't fail the sync
      const message = error instanceof Error ? error.message : 'Unknown error';
      this.logger.warn(
        'SyncQueueService',
        `[${projectKey}] Media sync failed: ${message}`
      );
    }
  }

  /**
   * Sync worldbuilding schemas and data.
   * Discovers WORLDBUILDING elements from the local elements Yjs doc, then syncs each.
   */
  private async syncWorldbuilding(projectKey: string): Promise<void> {
    const [username, slug] = projectKey.split('/');
    const elements = await this.loadElementsFromIndexedDB(username, slug);

    const rowNames = new Map(
      elements
        .filter(el => el.type === ElementType.Worldbuilding)
        .map(el => [`worldbuilding:${username}:${slug}:${el.id}`, el.name])
    );

    if (rowNames.size === 0) {
      this.logger.debug(
        'SyncQueueService',
        `[${projectKey}] No worldbuilding elements to sync`
      );
      return;
    }

    const result = await this.documentService.syncWorldbuildingToServerBatch(
      [...rowNames.keys()],
      undefined,
      undefined,
      undefined,
      rowNames
    );
    this.logger.debug(
      'SyncQueueService',
      `[${projectKey}] Worldbuilding synced: ${result.success.length} ok, ${result.failed.length} failed`
    );
  }

  /**
   * Load the elements array from IndexedDB for a project.
   * Creates a temporary Yjs doc, loads the elements document from local storage,
   * reads the elements array, then cleans up.
   */
  private async loadElementsFromIndexedDB(
    username: string,
    slug: string
  ): Promise<Element[]> {
    const serverDocId = `${username}:${slug}:elements`;
    const localDocId = `${this.storageContext.getPrefix()}${serverDocId}`;

    const ydoc = new Y.Doc();
    const idbProvider = new IndexeddbPersistence(localDocId, ydoc);

    try {
      await idbProvider.whenSynced;
      return elementsWithDocuments(ydoc);
    } finally {
      await idbProvider.destroy();
      ydoc.destroy();
    }
  }

  /**
   * Reset sync state (clear all statuses)
   */
  reset(): void {
    this.queue = [];
    this.projectStatuses.clear();
    this.statusVersion.update(v => v + 1);
    this.queueState.set({
      isActive: false,
      totalProjects: 0,
      completedProjects: 0,
      failedProjects: 0,
      currentProjectKey: null,
    });
  }
}
