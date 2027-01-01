import { inject, signal, untracked } from '@angular/core';
import { type Project } from '@inkweld/index';
import { TranslocoService } from '@jsverse/transloco';
import { CloudSyncEngineService } from '@services/cloud-sync/cloud-sync-engine.service';
import { projectKeyOf } from '@services/cloud-sync/cloud-sync-layout';
import { LoggerService } from '@services/core/logger.service';
import { SetupService } from '@services/core/setup.service';
import { DocumentService } from '@services/project/document.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { SyncQueueService } from '@services/sync/sync-queue.service';

/**
 * Encapsulates the "sync this document" flow shared between DocumentTabComponent
 * and WorldbuildingTabComponent.
 *
 * Provide at the component level (`providers: [DocumentSyncService]`) so that
 * each component instance gets its own state.
 */
export class DocumentSyncService {
  private readonly projectState = inject(ProjectStateService);
  private readonly documentService = inject(DocumentService);
  private readonly syncQueueService = inject(SyncQueueService);
  private readonly setupService = inject(SetupService);
  private readonly cloudSync = inject(CloudSyncEngineService);
  private readonly transloco = inject(TranslocoService);
  private readonly logger = inject(LoggerService);

  private availabilityCheckToken = 0;

  /** Counts the syncs: only the latest one reports how it went. */
  private latestSync = 0;

  /**
   * Tracks the element ID for which auto-sync has been attempted.
   * Prevents repeated auto-sync attempts for the same document.
   */
  private autoSyncAttemptedFor: string | null = null;

  /** Whether the current document is unavailable (remote, not yet synced). */
  readonly documentUnavailable = signal(false);

  /** The element that `documentUnavailable` was last checked for. */
  readonly checkedFor = signal<string | null>(null);

  /** Whether a sync is currently in progress. */
  readonly syncing = signal(false);

  /** Error message from the last sync attempt, or null. */
  readonly syncError = signal<string | null>(null);

  /**
   * Check whether the given element is unavailable and update `documentUnavailable`.
   * Cancels any in-flight check via a token to avoid stale updates.
   *
   * If the document is unavailable and the user is online in server or cloud
   * mode, automatically triggers a sync (once per document).
   */
  async checkAvailability(
    elementId: string,
    docType: 'document' | 'worldbuilding' = 'document'
  ): Promise<void> {
    const token = ++this.availabilityCheckToken;
    // Checked again, a document stays as it is on screen until it is decided.
    // Untracked, as the document tab calls this in an effect: the answer would
    // start the next check, and that one discards what the sync has brought.
    if (elementId !== untracked(this.checkedFor)) {
      this.documentUnavailable.set(false);
    }

    if (!elementId) return;

    const unavailable = await this.projectState.isDocumentUnavailable(
      elementId,
      docType
    );
    if (token !== this.availabilityCheckToken) return;
    this.documentUnavailable.set(unavailable);
    this.checkedFor.set(elementId);

    if (unavailable) {
      void this.maybeAutoSync(elementId, docType, token);
    }
  }

  /**
   * Auto-trigger sync if online and in server or cloud mode.
   * Only attempts once per document to avoid repeated sync loops.
   *
   * @param availabilityToken - The token from checkAvailability, preserved so
   *   the post-sync re-check doesn't overwrite a newer document's state.
   */
  private async maybeAutoSync(
    elementId: string,
    docType: 'document' | 'worldbuilding',
    availabilityToken: number
  ): Promise<void> {
    if (this.autoSyncAttemptedFor === elementId) return;
    if (!navigator.onLine) return;
    const mode = this.setupService.getMode();
    if (mode !== 'server' && mode !== 'cloud') return;
    // Cloud Sync brings the whole project. From a server only one document is
    // fetched, so the next one can't rely on a sync that is running.
    if (mode === 'cloud' && this.syncing()) return;

    this.autoSyncAttemptedFor = elementId;
    await this.triggerSync(elementId, docType, availabilityToken);
  }

  /**
   * Fetch a document, then re-check its availability. With a server nothing
   * else is waited for: the rest of the project follows in the background.
   *
   * @param availabilityToken - Optional token from checkAvailability. When provided,
   *   the post-sync re-check uses this token instead of creating a new one, preventing
   *   an older document's sync from overwriting a newer document's availability state.
   */
  async triggerSync(
    elementId: string,
    docType: 'document' | 'worldbuilding' = 'document',
    availabilityToken?: number
  ): Promise<void> {
    const project = this.projectState.project();
    if (!project || !elementId) return;

    const sync = ++this.latestSync;
    this.syncing.set(true);
    this.syncError.set(null);

    const isCloud = this.setupService.getMode() === 'cloud';
    const isSynced = isCloud
      ? await this.syncWithCloud(project, availabilityToken === undefined)
      : await this.fetchFromServer(project, elementId, docType);
    if (sync !== this.latestSync) return;
    if (!isSynced) {
      this.syncError.set(
        this.transloco.translate('project.documentTab.syncFailed')
      );
      this.syncing.set(false);
      return;
    }

    // Re-check availability after sync.
    // Use the provided token (from auto-sync) or create a new one (manual sync).
    // This prevents an older document's sync from overwriting newer state.
    const token = availabilityToken ?? ++this.availabilityCheckToken;
    const unavailable = await this.projectState.isDocumentUnavailable(
      elementId,
      docType
    );
    if (sync !== this.latestSync) return;
    if (token === this.availabilityCheckToken) {
      this.documentUnavailable.set(unavailable);
    }

    if (this.documentUnavailable()) {
      this.syncError.set(
        this.transloco.translate('project.documentTab.stillUnavailable')
      );
    }

    this.syncing.set(false);

    // Not awaited: it takes longer the more the project holds, and it begins
    // only after the projects that are being synced already.
    if (!isCloud) void this.syncQueueService.syncAllProjects([project]);
  }

  /** Whether the server gave the document, or has none under this id. */
  private async fetchFromServer(
    { username, slug }: Project,
    elementId: string,
    docType: 'document' | 'worldbuilding'
  ): Promise<boolean> {
    const documentId = `${username}:${slug}:${elementId}`;
    try {
      const digest =
        docType === 'worldbuilding'
          ? await this.documentService.syncWorldbuildingToServer(
              `worldbuilding:${documentId}`
            )
          : await this.documentService.syncDocumentToServer(documentId);
      // Without a server or a sign-in nothing was asked.
      return digest !== null;
    } catch (error) {
      this.logger.warn(
        'DocumentSyncService',
        `Could not fetch ${documentId}`,
        error
      );
      return false;
    }
  }

  private async syncWithCloud(
    { username, slug }: Project,
    isClick: boolean
  ): Promise<boolean> {
    const projectKey = projectKeyOf(username, slug);
    if (isClick) {
      const wasPaused = this.cloudSync.status() === 'paused';
      // Only a click may open the window that renews an expired sign-in. Then
      // this resolves with the window, before anything has been fetched.
      await this.cloudSync.syncNow();
      if (wasPaused) await this.cloudSync.syncProject(projectKey);
    } else {
      await this.cloudSync.syncProject(projectKey);
    }
    const status = this.cloudSync.status();
    // A sync that went on without some files can still have brought this one
    if (status === 'error') return this.cloudSync.failures().size > 0;
    return status === 'synced' || status === 'syncing' || status === 'idle';
  }
}
