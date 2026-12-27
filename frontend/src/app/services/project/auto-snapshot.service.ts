import { inject, Injectable, type OnDestroy } from '@angular/core';
import { forEachSequential } from '@inkweld/async';
import { type Subscription } from 'rxjs';

import { LoggerService } from '../core/logger.service';
import { SettingsService } from '../core/settings.service';
import {
  LocalSnapshotService,
  type StoredSnapshot,
} from '../local/local-snapshot.service';
import { UserService } from '../user/user.service';
import { WorldbuildingService } from '../worldbuilding/worldbuilding.service';
import { DocumentService } from './document.service';
import { ProjectStateService } from './project-state.service';
import { TabManagerService } from './tab-manager.service';
import { UnifiedSnapshotService } from './unified-snapshot.service';

/**
 * Minimum interval between auto-snapshots for the same document (5 minutes).
 * Prevents excessive snapshots from rapid navigation.
 */
const AUTO_SNAPSHOT_THROTTLE_MS = 5 * 60 * 1000;

/**
 * Maximum number of auto-snapshots to keep per document.
 * Oldest auto-snapshots beyond this limit are pruned automatically.
 */
const MAX_AUTO_SNAPSHOTS_PER_DOC = 10;

/**
 * Prefix used to identify auto-snapshots by name convention.
 */
export const AUTO_SNAPSHOT_NAME_PREFIX = 'Auto-save —';

/** How every auto-snapshot's description starts. */
const AUTO_SNAPSHOT_DESCRIPTION_PREFIX = 'Automatic snapshot';

/**
 * Settings key for enabling/disabling auto-snapshots.
 */
const AUTO_SNAPSHOT_SETTING_KEY = 'autoSnapshotsEnabled';

/**
 * AutoSnapshotService
 *
 * Creates automatic snapshots of edited documents when the user leaves a project.
 * This provides a safety net of restore points without requiring manual action.
 *
 * How it works:
 * 1. When a document receives edits, it's tracked as "dirty" via markDirty()
 * 2. When the user closes a document tab, a snapshot is created for that document
 * 3. When the user navigates away from the project (canDeactivate guard),
 *    createAutoSnapshots() is called for all remaining dirty documents
 * 4. When the user signs out inside a project, that happens before the sign-in
 *    is removed, or the server would refuse the snapshots
 * 5. Auto-snapshots are throttled (max once per 5 minutes per document)
 * 6. Old auto-snapshots are pruned (max 10 per document)
 * 7. Auto-snapshots are visually distinct from manual ones in the UI
 *
 * Auto-snapshots are stored locally in IndexedDB and synced to server
 * when online, just like manual snapshots.
 */
@Injectable({
  providedIn: 'root',
})
export class AutoSnapshotService implements OnDestroy {
  private readonly logger = inject(LoggerService);
  private readonly settings = inject(SettingsService);
  private readonly projectState = inject(ProjectStateService);
  private readonly documentService = inject(DocumentService);
  private readonly worldbuildingService = inject(WorldbuildingService);
  private readonly snapshotService = inject(UnifiedSnapshotService);
  private readonly localSnapshots = inject(LocalSnapshotService);
  private readonly tabManager = inject(TabManagerService);

  /**
   * Set of element IDs that have been modified during this session.
   * Cleared when auto-snapshots are created or when the project changes.
   */
  private readonly dirtyDocuments = new Set<string>();

  /**
   * Timestamps of last auto-snapshot per element ID, for throttling.
   */
  private readonly lastAutoSnapshotTime = new Map<string, number>();

  /**
   * Subscription to DocumentService's local edit events.
   */
  private readonly editSubscription: Subscription;

  /**
   * Subscription to WorldbuildingService's local edit events.
   */
  private readonly wbEditSubscription: Subscription;

  /**
   * Subscription to TabManagerService's tab close events.
   */
  private readonly tabCloseSubscription: Subscription;

  private readonly forgetLogout = inject(UserService).beforeLogout(() =>
    this.createAutoSnapshots()
  );

  constructor() {
    this.editSubscription = this.documentService.localEdit$.subscribe(
      (documentId: string) => {
        // Extract element ID from full document ID (username:slug:elementId)
        const parts = documentId.split(':');
        const elementId =
          parts.length >= 3 ? parts.slice(2).join(':') : documentId;
        this.markDirty(elementId);
      }
    );

    this.wbEditSubscription = this.worldbuildingService.localEdit$.subscribe(
      (connectionKey: string) => {
        // Extract element ID from connection key (username:slug:elementId)
        const parts = connectionKey.split(':');
        const elementId =
          parts.length >= 3 ? parts.slice(2).join(':') : connectionKey;
        this.markDirty(elementId);
      }
    );

    // Auto-snapshot a dirty document when its tab is closed
    this.tabCloseSubscription = this.tabManager.tabClosed$.subscribe(tab => {
      if (
        tab.element &&
        (tab.type === 'document' || tab.type === 'worldbuilding') &&
        this.dirtyDocuments.has(tab.element.id)
      ) {
        void this.createAutoSnapshotForElement(tab.element.id);
      }
    });
  }

  ngOnDestroy(): void {
    this.editSubscription.unsubscribe();
    this.wbEditSubscription.unsubscribe();
    this.tabCloseSubscription.unsubscribe();
    this.forgetLogout();
  }

  /**
   * Whether auto-snapshots are enabled.
   * Defaults to true; users can disable via settings.
   */
  isEnabled(): boolean {
    return this.settings.getSetting<boolean>(AUTO_SNAPSHOT_SETTING_KEY, true);
  }

  /**
   * Enable or disable auto-snapshots.
   */
  setEnabled(enabled: boolean): void {
    this.settings.setSetting(AUTO_SNAPSHOT_SETTING_KEY, enabled);
  }

  /**
   * Mark a document as dirty (edited during this session).
   * Called by DocumentService when a local update is applied.
   *
   * @param elementId The element ID of the document (not the full documentId)
   */
  markDirty(elementId: string): void {
    this.dirtyDocuments.add(elementId);
  }

  /**
   * Clear all dirty tracking (e.g., when switching projects).
   */
  clearDirtyState(): void {
    this.dirtyDocuments.clear();
  }

  /**
   * Get the number of dirty documents tracked this session.
   */
  getDirtyCount(): number {
    return this.dirtyDocuments.size;
  }

  /**
   * Create auto-snapshots for all dirty documents.
   *
   * This is the main entry point, called when the project is left and when the
   * user signs out. It waits until the snapshots are stored on this device,
   * not until the server has them.
   */
  async createAutoSnapshots(): Promise<void> {
    if (!this.isEnabled()) {
      this.logger.debug('AutoSnapshot', 'Auto-snapshots disabled, skipping');
      return;
    }

    const project = this.projectState.project();
    if (!project) {
      return;
    }

    const dirtyIds = Array.from(this.dirtyDocuments);
    if (dirtyIds.length === 0) {
      this.logger.debug('AutoSnapshot', 'No dirty documents, skipping');
      return;
    }

    const now = Date.now();
    const timestamp = new Date().toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });

    let created = 0;
    let skipped = 0;

    // Sequential: snapshots are created one document at a time, since each
    // opens the document.
    await forEachSequential(dirtyIds, async elementId => {
      try {
        // Throttle: skip if we auto-snapshotted this doc recently
        const lastTime = this.lastAutoSnapshotTime.get(elementId);
        if (lastTime && now - lastTime < AUTO_SNAPSHOT_THROTTLE_MS) {
          this.logger.debug(
            'AutoSnapshot',
            `Throttled auto-snapshot for ${elementId} (last: ${Math.round((now - lastTime) / 1000)}s ago)`
          );
          skipped++;
          return;
        }

        // Find the element name for a descriptive snapshot name
        const element = this.projectState
          .elements()
          .find(e => e.id === elementId);
        const elementName = element?.name ?? elementId;

        const name = `${AUTO_SNAPSHOT_NAME_PREFIX} ${elementName} — ${timestamp}`;

        // Use the full formatted document ID (username:slug:elementId) to match
        // the format used by the document editor when creating manual snapshots.
        // This ensures auto-snapshots appear in the snapshots dialog alongside manual ones.
        const fullDocumentId = `${project.username}:${project.slug}:${elementId}`;

        await this.snapshotService.createSnapshot(
          fullDocumentId,
          name,
          'Automatic snapshot created on session end'
        );

        this.lastAutoSnapshotTime.set(elementId, now);
        created++;

        this.logger.debug(
          'AutoSnapshot',
          `Created auto-snapshot for ${elementId}`
        );
      } catch (err) {
        this.logger.warn(
          'AutoSnapshot',
          `Failed to create auto-snapshot for ${elementId}`,
          err
        );
      }
    });

    // Clear dirty state after processing
    this.dirtyDocuments.clear();

    if (created > 0 || skipped > 0) {
      this.logger.info(
        'AutoSnapshot',
        `Session end: created ${created} auto-snapshot(s), skipped ${skipped} (throttled)`
      );
    }

    // Prune old auto-snapshots in the background
    void this.pruneOldAutoSnapshots();
  }

  /**
   * Create an auto-snapshot for a single element.
   *
   * Called when a document tab is closed (the user finished working on that document).
   * The element is removed from the dirty set after snapshotting so it won't be
   * snapshotted again on project exit.
   */
  async createAutoSnapshotForElement(elementId: string): Promise<void> {
    if (!this.isEnabled()) {
      return;
    }

    const project = this.projectState.project();
    if (!project) {
      return;
    }

    if (!this.dirtyDocuments.has(elementId)) {
      return;
    }

    const now = Date.now();

    // Throttle: skip if we auto-snapshotted this doc recently
    const lastTime = this.lastAutoSnapshotTime.get(elementId);
    if (lastTime && now - lastTime < AUTO_SNAPSHOT_THROTTLE_MS) {
      this.logger.debug(
        'AutoSnapshot',
        `Throttled tab-close auto-snapshot for ${elementId}`
      );
      this.dirtyDocuments.delete(elementId);
      return;
    }

    try {
      const timestamp = new Date().toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });

      const element = this.projectState
        .elements()
        .find(e => e.id === elementId);
      const elementName = element?.name ?? elementId;

      const name = `${AUTO_SNAPSHOT_NAME_PREFIX} ${elementName} — ${timestamp}`;
      const fullDocumentId = `${project.username}:${project.slug}:${elementId}`;

      await this.snapshotService.createSnapshot(
        fullDocumentId,
        name,
        'Automatic snapshot created on tab close'
      );

      this.lastAutoSnapshotTime.set(elementId, now);
      this.dirtyDocuments.delete(elementId);

      this.logger.info(
        'AutoSnapshot',
        `Created auto-snapshot for "${elementName}" on tab close`
      );

      // Prune in background
      void this.pruneOldAutoSnapshots();
    } catch (err) {
      this.logger.warn(
        'AutoSnapshot',
        `Failed to create auto-snapshot for ${elementId} on tab close`,
        err
      );
    }
  }

  /**
   * Prune old auto-snapshots to prevent unbounded storage growth.
   *
   * Keeps the most recent MAX_AUTO_SNAPSHOTS_PER_DOC auto-snapshots per document.
   * Manual snapshots are never pruned.
   */
  private async pruneOldAutoSnapshots(): Promise<void> {
    try {
      const project = this.projectState.project();
      if (!project) return;

      const projectKey = `${project.username}/${project.slug}`;
      const allSnapshots =
        await this.localSnapshots.getSnapshotsForExport(projectKey);

      // Filter to auto-snapshots only
      const autoSnapshots = allSnapshots.filter(s =>
        AutoSnapshotService.isMadeByApp(s)
      );

      // Group by documentId
      const byDocument = new Map<string, StoredSnapshot[]>();
      for (const snap of autoSnapshots) {
        const existing = byDocument.get(snap.documentId) ?? [];
        existing.push(snap);
        byDocument.set(snap.documentId, existing);
      }

      let pruned = 0;

      // Sequential: one delete at a time.
      await forEachSequential(byDocument, async ([docId, snapshots]) => {
        // Sort newest first
        snapshots.sort(
          (a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );

        // Delete excess snapshots (beyond the limit)
        if (snapshots.length > MAX_AUTO_SNAPSHOTS_PER_DOC) {
          const toDelete = snapshots.slice(MAX_AUTO_SNAPSHOTS_PER_DOC);
          await forEachSequential(toDelete, async snap => {
            try {
              // Drops the server's copy as well, or they would pile up there.
              // When that fails, the local record stays for the next run.
              await this.snapshotService.deleteSnapshot(snap.id, project, true);
              pruned++;
            } catch (err) {
              this.logger.warn(
                'AutoSnapshot',
                `Failed to prune auto-snapshot ${snap.id} for ${docId}`,
                err
              );
            }
          });
        }
      });

      if (pruned > 0) {
        this.logger.info(
          'AutoSnapshot',
          `Pruned ${pruned} old auto-snapshot(s)`
        );
      }
    } catch (err) {
      this.logger.warn('AutoSnapshot', 'Failed to prune auto-snapshots', err);
    }
  }

  /**
   * Check if a snapshot is an auto-snapshot (by name convention).
   */
  static isAutoSnapshot(snapshot: { name: string }): boolean {
    return snapshot.name.startsWith(AUTO_SNAPSHOT_NAME_PREFIX);
  }

  /**
   * The same for whoever deletes snapshots or lets them go. The name alone,
   * which anyone can type, is not enough for that: only this service writes
   * the description as well.
   */
  static isMadeByApp(snapshot: {
    name: string;
    description?: string | null;
  }): boolean {
    return (
      AutoSnapshotService.isAutoSnapshot(snapshot) &&
      !!snapshot.description?.startsWith(AUTO_SNAPSHOT_DESCRIPTION_PREFIX)
    );
  }
}
