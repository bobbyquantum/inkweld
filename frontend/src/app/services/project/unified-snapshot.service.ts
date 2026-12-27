import { HttpContext, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { forEachSequential } from '@inkweld/async';
import {
  type CreateSnapshotRequest,
  type DocumentSnapshot,
  type Project,
  SnapshotsService,
  type SnapshotWithContent,
} from '@inkweld/index';
import { PROSE_TABS_SNAPSHOT_KEY } from '@inkweld/project-library';
import {
  countProseTabWords,
  readProseTabs,
  restoreProseTabs,
} from '@utils/prose-tabs';
import { stableStringify } from '@utils/schema-hash';
import { countFragmentWords } from '@utils/word-count';
import {
  applyJsonToYjsMap,
  applyXmlToFragment,
  xmlFragmentToXmlString,
  yjsMapToJson,
} from '@utils/yjs-xml-serializer';
import { firstValueFrom } from 'rxjs';
import type * as Y from 'yjs';

import { REQUEST_AUTH_TOKEN } from '../../interceptors/auth.interceptor';
import { withLock } from '../../utils/with-lock';
import { AuthTokenService } from '../auth/auth-token.service';
import { LoggerService } from '../core/logger.service';
import {
  type CreateSnapshotOptions,
  isSnapshotOf,
  LocalSnapshotService,
  snapshotElementId,
  type SnapshotInfo,
  type StoredSnapshot,
} from '../local/local-snapshot.service';
import { ElementSyncProviderFactory } from '../sync/element-sync-provider.factory';
import { enterValue, replaceValues } from '../worldbuilding/entry-values';
import { WorldbuildingService } from '../worldbuilding/worldbuilding.service';
import { DocumentService } from './document.service';
import { ProjectStateService } from './project-state.service';

/**
 * Unified snapshot with combined local and server data
 */
export interface UnifiedSnapshot {
  /** Local composite ID (or server ID if only on server) */
  id: string;
  /** Document element ID */
  documentId: string;
  /** Snapshot name */
  name: string;
  /** Optional description */
  description?: string;
  /** Word count at time of snapshot */
  wordCount?: number;
  /** Creation timestamp (ISO string) */
  createdAt: string;
  /** Whether this exists locally */
  isLocal: boolean;
  /** Whether this is synced to server */
  isSynced: boolean;
  /** Server ID if synced */
  serverId?: string;
}

/**
 * Unified Snapshot Service
 *
 * This service manages document snapshots with full offline support:
 * - Creates snapshots locally in IndexedDB
 * - Syncs snapshots to server when online
 * - Retrieves snapshots from local storage first, then server
 * - Supports restore from both local and server snapshots
 *
 * The snapshot includes:
 * - Yjs document state (prose content)
 * - Worldbuilding state (for WB elements): field values, the element's schema
 *   copy and the text of its prose tabs. Tab canvases are not included.
 * - Word count and metadata
 *
 * @example
 * ```typescript
 * // Create a snapshot
 * const snapshot = await snapshotService.createSnapshot('doc-123', 'Before major edit');
 *
 * // List snapshots for current project
 * const snapshots = await snapshotService.listSnapshots('doc-123');
 *
 * // Restore from snapshot
 * await snapshotService.restoreFromSnapshot('doc-123', snapshotId);
 * ```
 */
/**
 * Reserved key inside captured worldbuilding data that carries the element's
 * own schema copy (`schema` Yjs map) through snapshots and restores.
 */
const ELEMENT_SCHEMA_SNAPSHOT_KEY = '__elementSchema';

/**
 * Reserved key that carries the element's identity (`identity` Yjs map: image,
 * description and appearance) the same way.
 */
const ELEMENT_IDENTITY_SNAPSHOT_KEY = '__elementIdentity';

@Injectable({
  providedIn: 'root',
})
export class UnifiedSnapshotService {
  private readonly logger = inject(LoggerService);
  private readonly projectState = inject(ProjectStateService);
  private readonly authToken = inject(AuthTokenService);
  private readonly syncFactory = inject(ElementSyncProviderFactory);
  private readonly localSnapshots = inject(LocalSnapshotService);
  private readonly snapshotsApi = inject(SnapshotsService);
  private readonly documentService = inject(DocumentService);
  private readonly worldbuildingService = inject(WorldbuildingService);

  /** Whether a sync operation is in progress */
  readonly isSyncing = signal(false);

  /** The last call of {@link sendPendingSnapshots}, which the next waits for */
  private lastPass: Promise<unknown> = Promise.resolve();

  // ─────────────────────────────────────────────────────────────────────────────
  // Create Snapshot
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Create a snapshot of a document's current state.
   *
   * This always saves locally first, then syncs to server if online.
   *
   * @param documentId Document element ID
   * @param name Snapshot name
   * @param description Optional description
   * @returns The created snapshot
   */
  async createSnapshot(
    documentId: string,
    name: string,
    description?: string
  ): Promise<StoredSnapshot> {
    const project = this.projectState.project();
    if (!project) {
      throw new Error('No active project');
    }

    const projectKey = `${project.username}/${project.slug}`;

    const elementId = this.elementIdOf(documentId);

    // Check if this is a worldbuilding element
    const element = this.projectState.elements().find(e => e.id === elementId);
    const isWorldbuilding = element && this.isWorldbuildingType(element.type);

    // Extract content based on element type
    const { xmlContent, wordCount, worldbuildingData } = isWorldbuilding
      ? await this.extractWorldbuildingContent(elementId, documentId)
      : await this.extractDocumentContent(elementId, documentId);

    // Create the snapshot options
    const options: CreateSnapshotOptions = {
      name,
      description,
      xmlContent,
      worldbuildingData,
      wordCount,
      metadata: {
        elementName: element?.name,
        elementType: element?.type,
      },
    };

    // Save locally first
    const localSnapshot = await this.localSnapshots.createSnapshot(
      projectKey,
      documentId,
      options
    );

    this.logger.info(
      'UnifiedSnapshot',
      `Created local snapshot "${name}" for ${documentId}`
    );

    // Not awaited: it is stored here, and its turn may come only when a long
    // pass over other snapshots is through, maybe in another window.
    if (!this.syncFactory.isLocalMode()) {
      // By then the user may have signed out, which is one of the moments when
      // the app makes snapshots.
      const token = this.authToken.getToken();
      this.oneAtATime(() =>
        this.sendSnapshots(projectKey, { onlyId: localSnapshot.id, token })
      ).catch(error =>
        this.logger.warn('UnifiedSnapshot', 'Could not send snapshot', error)
      );
    }

    return localSnapshot;
  }

  /**
   * Create snapshots for multiple documents at once.
   * Useful for auto-backup before import.
   *
   * @param documentIds Array of document element IDs
   * @param namePrefix Prefix for snapshot names
   * @returns Array of created snapshots
   */
  async createBulkSnapshots(
    documentIds: string[],
    namePrefix: string
  ): Promise<StoredSnapshot[]> {
    const snapshots: StoredSnapshot[] = [];
    const timestamp = new Date().toISOString().replaceAll(/[:.]/g, '-');

    // Sequential: each snapshot opens its document; keeps memory bounded and
    // the snapshots in document order.
    await forEachSequential(documentIds, async docId => {
      try {
        const element = this.projectState.elements().find(e => e.id === docId);
        const name = `${namePrefix} - ${element?.name ?? docId} (${timestamp})`;
        const snapshot = await this.createSnapshot(docId, name);
        snapshots.push(snapshot);
      } catch (err) {
        this.logger.warn(
          'UnifiedSnapshot',
          `Failed to create backup snapshot for ${docId}`,
          err
        );
      }
    });

    return snapshots;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // List Snapshots
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * List all snapshots for a document.
   *
   * Returns merged list of local and server snapshots.
   *
   * @param documentId Document element ID
   * @returns Array of unified snapshots
   */
  async listSnapshots(documentId: string): Promise<UnifiedSnapshot[]> {
    const project = this.projectState.project();
    if (!project) {
      throw new Error('No active project');
    }

    const projectKey = `${project.username}/${project.slug}`;

    // Get server snapshots if online
    let serverSnapshots: DocumentSnapshot[] = [];
    if (!this.syncFactory.isLocalMode()) {
      try {
        serverSnapshots = await firstValueFrom(
          this.snapshotsApi.listProjectSnapshots(project.username, project.slug)
        );
        // Filter to just this document
        const elementId = this.elementIdOf(documentId);
        serverSnapshots = serverSnapshots.filter(s =>
          isSnapshotOf(s.documentId, elementId)
        );
      } catch (err) {
        this.logger.warn(
          'UnifiedSnapshot',
          'Failed to fetch server snapshots',
          err
        );
      }
    }

    // Get local snapshots, after the server's: one that has arrived there
    // meanwhile must be known here as sent, or it would be listed twice
    const localSnapshots = await this.localSnapshots.listSnapshotsForDocument(
      projectKey,
      documentId
    );

    // Merge local and server snapshots
    return this.mergeSnapshots(localSnapshots, serverSnapshots);
  }

  /**
   * List all snapshots for the current project.
   *
   * @returns Array of unified snapshots
   */
  async listProjectSnapshots(): Promise<UnifiedSnapshot[]> {
    const project = this.projectState.project();
    if (!project) {
      throw new Error('No active project');
    }

    const projectKey = `${project.username}/${project.slug}`;

    // Get server snapshots if online
    let serverSnapshots: DocumentSnapshot[] = [];
    if (!this.syncFactory.isLocalMode()) {
      try {
        serverSnapshots = await firstValueFrom(
          this.snapshotsApi.listProjectSnapshots(project.username, project.slug)
        );
      } catch (err) {
        this.logger.warn(
          'UnifiedSnapshot',
          'Failed to fetch server snapshots',
          err
        );
      }
    }

    // Get local snapshots, after the server's: one that has arrived there
    // meanwhile must be known here as sent, or it would be listed twice
    const localSnapshots =
      await this.localSnapshots.listSnapshotsForProject(projectKey);

    // Merge local and server snapshots
    return this.mergeSnapshots(localSnapshots, serverSnapshots);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Get Snapshot
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Get full snapshot data for restore.
   *
   * Tries local first, then server. A snapshot of another project is none, even
   * if an element there has the same id: an import keeps the ids.
   *
   * @param snapshotId Snapshot ID (local composite ID or server ID)
   * @returns Full snapshot data or undefined
   */
  async getSnapshotForRestore(
    snapshotId: string
  ): Promise<StoredSnapshot | undefined> {
    // Try local first
    const localSnapshot = await this.localSnapshots.getSnapshotById(snapshotId);
    const project = this.projectState.project();
    if (localSnapshot) {
      const isOwn =
        !project ||
        localSnapshot.projectKey === `${project.username}/${project.slug}`;
      return isOwn ? localSnapshot : undefined;
    }

    // Try to fetch from server
    if (project && !this.syncFactory.isLocalMode()) {
      try {
        const serverSnapshot = await firstValueFrom(
          this.snapshotsApi.previewProjectSnapshot(
            project.username,
            project.slug,
            snapshotId
          )
        );

        // Convert to StoredSnapshot format
        return this.serverSnapshotToLocal(serverSnapshot);
      } catch (err) {
        this.logger.warn(
          'UnifiedSnapshot',
          `Failed to fetch snapshot ${snapshotId} from server`,
          err
        );
      }
    }

    return undefined;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Restore Snapshot
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Restore a document from a snapshot.
   *
   * This applies the snapshot's content to the document using forward
   * CRDT operations - clearing existing content and inserting new content.
   * An element's fields are only stored where they differ, and one that the
   * snapshot lacks is emptied, not removed.
   * This is the CRDT-correct way to "restore" - it maintains the forward
   * operation chain so other collaborators' clients will properly merge.
   *
   * @param documentId Document element ID
   * @param snapshotId Snapshot ID to restore from
   * @returns Whether restore was successful
   */
  async restoreFromSnapshot(
    documentId: string,
    snapshotId: string
  ): Promise<boolean> {
    const snapshot = await this.getSnapshotForRestore(snapshotId);
    if (!snapshot) {
      throw new Error(`Snapshot ${snapshotId} not found`);
    }

    // Get project info for element ID extraction
    const project = this.projectState.project();
    if (!project) {
      throw new Error('No active project');
    }

    const elementId = this.elementIdOf(documentId);
    if (!isSnapshotOf(snapshot.documentId, elementId)) {
      throw new Error(
        `Snapshot ${snapshotId} is for document ${snapshot.documentId}, not ${documentId}`
      );
    }

    const isWorldbuilding = this.isWorldbuildingElement(elementId);
    await this.restoreProseFromSnapshot(
      snapshot,
      documentId,
      elementId,
      snapshotId,
      isWorldbuilding
    );
    this.restoreWorldbuildingFromSnapshot(snapshot, elementId, isWorldbuilding);

    return true;
  }

  /** The element of a document's id, which may carry the project's address. */
  private elementIdOf(documentId: string): string {
    const isElement = this.projectState
      .elements()
      .some(e => e.id === documentId);
    return isElement ? documentId : snapshotElementId(documentId);
  }

  private isWorldbuildingElement(elementId: string): boolean {
    const element = this.projectState.elements().find(e => e.id === elementId);
    return !!element && this.isWorldbuildingType(element.type);
  }

  private async restoreProseFromSnapshot(
    snapshot: StoredSnapshot,
    documentId: string,
    elementId: string,
    snapshotId: string,
    isWorldbuilding: boolean
  ): Promise<void> {
    if (!snapshot.xmlContent) {
      if (!isWorldbuilding) {
        throw new Error(`Snapshot ${snapshotId} has no content to restore`);
      }
      return;
    }

    const ydoc = await this.getDocumentYDoc(documentId);
    if (!ydoc) {
      if (snapshot.xmlContent) {
        throw new Error(
          `Document ${elementId} prose Y.Doc is not available for snapshot restore`
        );
      }
      if (!isWorldbuilding) {
        throw new Error(`Document ${elementId} not found or not loaded`);
      }
      return;
    }

    const prosemirror = ydoc.getXmlFragment('prosemirror');
    applyXmlToFragment(ydoc, prosemirror, snapshot.xmlContent);
    this.logger.info(
      'UnifiedSnapshot',
      `Restored document ${elementId} from snapshot "${snapshot.name}" using XML content`
    );
  }

  private restoreWorldbuildingFromSnapshot(
    snapshot: StoredSnapshot,
    elementId: string,
    isWorldbuilding: boolean
  ): void {
    if (!isWorldbuilding) return;

    if (!snapshot.worldbuildingData) {
      throw new Error(
        `Snapshot is missing worldbuilding data for worldbuilding element ${elementId}`
      );
    }

    this.logger.debug(
      'UnifiedSnapshot',
      `Restoring worldbuilding data for ${elementId}`,
      {
        keysCount: Object.keys(snapshot.worldbuildingData).length,
      }
    );

    const wbYdoc = this.getWorldbuildingYDoc(elementId);
    if (!wbYdoc) {
      throw new Error(
        `Worldbuilding document ${elementId} not found or not loaded`
      );
    }

    const dataMap = wbYdoc.getMap<unknown>('worldbuilding');
    this.logger.debug(
      'UnifiedSnapshot',
      `Before restore - wordbuilding dataMap metadata`,
      {
        keyCount: dataMap.size,
      }
    );
    this.applyWorldbuildingSnapshot(wbYdoc, snapshot.worldbuildingData);
    this.logger.debug(
      'UnifiedSnapshot',
      `After restore - worldbuilding dataMap metadata`,
      {
        keyCount: dataMap.size,
      }
    );
    this.logger.info(
      'UnifiedSnapshot',
      `Restored worldbuilding data for ${elementId}`
    );
  }

  /**
   * Restore document content from XML string directly.
   *
   * Used by import to restore document content using forward CRDT operations.
   * This is the CRDT-correct way to apply imported content.
   *
   * @param documentId Document element ID
   * @param xmlContent Document content as XML string
   * @param worldbuildingData Optional worldbuilding data as JSON
   */
  async restoreFromContent(
    documentId: string,
    xmlContent: string,
    worldbuildingData?: Record<string, unknown>
  ): Promise<void> {
    // Get or create the document's Yjs doc
    const ydoc = await this.getDocumentYDoc(documentId);
    if (!ydoc) {
      throw new Error(`Document ${documentId} not found or not loaded`);
    }

    // Apply the XML content as forward CRDT operations
    const prosemirror = ydoc.getXmlFragment('prosemirror');
    applyXmlToFragment(ydoc, prosemirror, xmlContent);

    this.logger.debug(
      'UnifiedSnapshot',
      `Applied XML content to document ${documentId}`
    );

    // Handle worldbuilding data if present
    if (worldbuildingData) {
      const wbYdoc = this.getWorldbuildingYDoc(documentId);
      if (wbYdoc) {
        this.applyWorldbuildingSnapshot(wbYdoc, worldbuildingData);
        this.logger.debug(
          'UnifiedSnapshot',
          `Applied worldbuilding data to ${documentId}`
        );
      }
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Delete Snapshot
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Delete a snapshot.
   *
   * Deletes from local storage and server (if synced and online).
   *
   * @param snapshotId Snapshot ID
   * @param project Project it belongs to; the open one unless the caller may
   *   still be running after the user left it
   * @param requireServer Keep the local record and throw when the server's
   *   copy can't be deleted, so the caller can try again later
   */
  async deleteSnapshot(
    snapshotId: string,
    project:
      | Pick<Project, 'username' | 'slug'>
      | undefined = this.projectState.project(),
    requireServer = false
  ): Promise<void> {
    if (!project) {
      throw new Error('No active project');
    }

    // Get local snapshot to check if it's synced
    const readLocal = () => this.localSnapshots.getSnapshotById(snapshotId);
    let localSnapshot = await readLocal();
    if (
      localSnapshot &&
      !localSnapshot.synced &&
      !requireServer &&
      !this.syncFactory.isLocalMode()
    ) {
      // It may be on its way to the server, which then has a copy to delete.
      localSnapshot = await this.oneAtATime(readLocal);
    }

    // Delete from local storage
    if (!requireServer) {
      await this.localSnapshots.deleteSnapshotById(snapshotId);
    }

    // Without a local record, the ID is the server's own
    const serverId = localSnapshot
      ? localSnapshot.synced && localSnapshot.serverId
      : snapshotId;
    if (serverId && !this.syncFactory.isLocalMode()) {
      await this.deleteServerSnapshot(project, serverId, requireServer);
    }
    if (requireServer) {
      await this.localSnapshots.deleteSnapshotById(snapshotId);
    }

    this.logger.info('UnifiedSnapshot', `Deleted snapshot ${snapshotId}`);
  }

  /** Delete the server's copy. A failure is only logged, unless `required`. */
  private async deleteServerSnapshot(
    project: Pick<Project, 'username' | 'slug'>,
    serverId: string,
    required: boolean
  ): Promise<void> {
    try {
      await firstValueFrom(
        this.snapshotsApi.deleteProjectSnapshot(
          project.username,
          project.slug,
          serverId
        )
      );
    } catch (err) {
      // One that is gone from the server already is as good as deleted
      const gone = err instanceof HttpErrorResponse && err.status === 404;
      if (required && !gone) throw err;
      this.logger.warn(
        'UnifiedSnapshot',
        `Failed to delete snapshot from server: ${serverId}`,
        err
      );
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Sync Operations
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Sync all pending snapshots to server.
   *
   * Called when coming back online or periodically.
   */
  async syncPendingSnapshots(): Promise<void> {
    if (this.syncFactory.isLocalMode()) {
      return;
    }

    const project = this.projectState.project();
    if (!project) {
      return;
    }

    this.isSyncing.set(true);

    try {
      await this.sendPendingSnapshots(`${project.username}/${project.slug}`);
    } finally {
      this.isSyncing.set(false);
    }
  }

  /**
   * Send a project's snapshots that only this device has, whether or not the
   * project is open. One pass runs at a time, also when the app is open in
   * several windows: the server would store what two of them send twice.
   *
   * @returns The snapshots the server didn't take
   */
  sendPendingSnapshots(
    projectKey: string,
    onProgress?: (done: number, total: number) => void
  ): Promise<StoredSnapshot[]> {
    return this.oneAtATime(() =>
      this.sendSnapshots(projectKey, { onProgress })
    );
  }

  /** The snapshots of a project that only this device has. */
  async findUnsentSnapshots(projectKey: string): Promise<StoredSnapshot[]> {
    const unsynced = await this.localSnapshots.getUnsyncedSnapshots();
    return unsynced.filter(s => s.id.startsWith(`${projectKey}:`));
  }

  private oneAtATime<T>(send: () => Promise<T>): Promise<T> {
    const pass = this.lastPass.then(() =>
      withLock('inkweld-send-snapshots', send)
    );
    this.lastPass = pass.catch(() => undefined);
    return pass;
  }

  /**
   * Send what a project still has to send, or only the snapshot `onlyId`, with
   * the current sign-in, or with the one that `token` stands for.
   */
  private async sendSnapshots(
    projectKey: string,
    {
      onlyId,
      token = null,
      onProgress,
    }: {
      onlyId?: string;
      token?: string | null;
      onProgress?: (done: number, total: number) => void;
    }
  ): Promise<StoredSnapshot[]> {
    const unsynced = (await this.findUnsentSnapshots(projectKey))
      .filter(s => onlyId === undefined || s.id === onlyId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const failed: StoredSnapshot[] = [];

    // Sequential: snapshots are sent to the server one at a time, in order,
    // since it dates them by their arrival.
    await forEachSequential(unsynced, async (snapshot, index) => {
      onProgress?.(index, unsynced.length);
      if (!(await this.syncSnapshotToServer(snapshot, token))) {
        failed.push(snapshot);
      }
    });

    this.logger.info(
      'UnifiedSnapshot',
      `Synced ${unsynced.length - failed.length} of ${unsynced.length} snapshots to server`
    );
    return failed;
  }

  /** Sync a single snapshot to server. Resolves to whether it took it. */
  private async syncSnapshotToServer(
    snapshot: StoredSnapshot,
    token: string | null
  ): Promise<boolean> {
    const [username, slug] = snapshot.projectKey.split('/');

    // Sync to server
    try {
      const request: CreateSnapshotRequest = {
        documentId: snapshot.documentId,
        name: snapshot.name,
        description: snapshot.description,
        xmlContent: snapshot.xmlContent,
        // A backup keeps the null that the server answers with for what isn't
        // there, and the server refuses it.
        worldbuildingData: snapshot.worldbuildingData ?? undefined,
        wordCount: snapshot.wordCount,
        metadata: snapshot.metadata ?? undefined,
      };

      const serverSnapshot = await firstValueFrom(
        this.snapshotsApi.createProjectSnapshot(
          username,
          slug,
          request,
          'body',
          false,
          { context: new HttpContext().set(REQUEST_AUTH_TOKEN, token) }
        )
      );

      // Mark as synced with server ID
      await this.localSnapshots.markSynced(snapshot.id, serverSnapshot.id);

      this.logger.debug(
        'UnifiedSnapshot',
        `Synced snapshot ${snapshot.id} to server as ${serverSnapshot.id}`
      );
      return true;
    } catch (err) {
      this.logger.warn(
        'UnifiedSnapshot',
        `Failed to sync snapshot ${snapshot.id} to server`,
        err
      );
      // Don't throw - we'll try again later
      return false;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Export/Import Support
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Get all snapshots for export.
   *
   * @returns Array of snapshots with full data for archiving
   */
  getSnapshotsForExport(): Promise<StoredSnapshot[]> {
    const project = this.projectState.project();
    if (!project) {
      return Promise.reject(new Error('No active project'));
    }

    const projectKey = `${project.username}/${project.slug}`;
    return this.localSnapshots.getSnapshotsForExport(projectKey);
  }

  /**
   * Import snapshots from archive.
   *
   * @param snapshots Array of snapshot data from archive
   */
  async importSnapshots(
    snapshots: Array<{
      documentId: string;
      name: string;
      description?: string;
      xmlContent?: string;
      worldbuildingData?: Record<string, unknown>;
      wordCount?: number;
      metadata?: Record<string, unknown>;
      createdAt: string;
    }>
  ): Promise<StoredSnapshot[]> {
    const project = this.projectState.project();
    if (!project) {
      throw new Error('No active project');
    }

    const projectKey = `${project.username}/${project.slug}`;
    const imported: StoredSnapshot[] = [];

    // Sequential: imports are ordered and write to the same IndexedDB store.
    await forEachSequential(snapshots, async snapshot => {
      const stored = await this.localSnapshots.importSnapshot(
        projectKey,
        snapshot
      );
      imported.push(stored);
    });

    // Try to sync to server if online
    if (!this.syncFactory.isLocalMode()) {
      await this.syncPendingSnapshots();
    }

    return imported;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Helper Methods
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Get the Yjs document for a prose document.
   * @param documentId - The document ID, can be either:
   *   - Element ID only (e.g., 'char-elara')
   *   - Full document ID (e.g., 'username:slug:char-elara')
   */
  private getDocumentYDoc(documentId: string): Promise<Y.Doc | null> {
    const project = this.projectState.project();
    if (!project) {
      return Promise.resolve(null);
    }

    // Check if documentId already has the full prefix
    const expectedPrefix = `${project.username}:${project.slug}:`;
    const fullDocId = documentId.startsWith(expectedPrefix)
      ? documentId
      : `${expectedPrefix}${documentId}`;

    return this.documentService.getYDoc(fullDocId);
  }

  /**
   * Get the Yjs document for worldbuilding data.
   */
  private getWorldbuildingYDoc(elementId: string): Y.Doc | null {
    const project = this.projectState.project();
    if (!project) {
      return null;
    }
    return this.worldbuildingService.getYDoc(
      elementId,
      project.username,
      project.slug
    );
  }

  /**
   * Check if an element type is a worldbuilding type.
   */
  private isWorldbuildingType(type: string): boolean {
    return type === 'WORLDBUILDING';
  }

  /**
   * Apply captured worldbuilding JSON to an element doc. The element's schema
   * copy, identity and prose tabs travel inside the data under reserved keys,
   * so older snapshots (without them) restore unchanged and leave those alone.
   */
  private applyWorldbuildingSnapshot(
    wbYdoc: Y.Doc,
    worldbuildingData: Record<string, unknown>
  ): void {
    const {
      [ELEMENT_SCHEMA_SNAPSHOT_KEY]: schemaCopy,
      [ELEMENT_IDENTITY_SNAPSHOT_KEY]: identity,
      [PROSE_TABS_SNAPSHOT_KEY]: proseTabs,
      ...data
    } = worldbuildingData;
    if (proseTabs && typeof proseTabs === 'object') {
      restoreProseTabs(wbYdoc, proseTabs as Record<string, unknown>);
    }
    applyJsonToYjsMap(wbYdoc, wbYdoc.getMap<unknown>('worldbuilding'), data);
    const schemaMap = wbYdoc.getMap<unknown>('schema');
    if (
      schemaCopy &&
      typeof schemaCopy === 'object' &&
      stableStringify(schemaCopy) !== stableStringify(schemaMap.toJSON())
    ) {
      wbYdoc.transact(() => {
        // Replace the copy wholesale so keys absent from the snapshot don't linger.
        for (const key of Array.from(schemaMap.keys())) {
          schemaMap.delete(key);
        }
        for (const [key, value] of Object.entries(
          schemaCopy as Record<string, unknown>
        )) {
          enterValue(schemaMap, key, value);
        }
      });
    }
    if (identity && typeof identity === 'object') {
      const identityMap = wbYdoc.getMap<unknown>('identity');
      wbYdoc.transact(() =>
        replaceValues(identityMap, identity as Record<string, unknown>)
      );
    }
  }

  private async extractWorldbuildingContent(
    elementId: string,
    documentId: string
  ): Promise<{
    xmlContent: string;
    wordCount: number;
    worldbuildingData: Record<string, unknown> | undefined;
  }> {
    const wbYdoc = this.getWorldbuildingYDoc(elementId);
    if (!wbYdoc) {
      throw new Error(
        `Worldbuilding document ${elementId} not found or not loaded`
      );
    }
    const dataMap = wbYdoc.getMap<unknown>('worldbuilding');
    const worldbuildingData = yjsMapToJson(dataMap);
    const schemaCopy = yjsMapToJson(wbYdoc.getMap<unknown>('schema'));
    if (Object.keys(schemaCopy).length > 0) {
      worldbuildingData[ELEMENT_SCHEMA_SNAPSHOT_KEY] = schemaCopy;
    }
    // Captured even when empty: restoring then clears what was added since.
    worldbuildingData[ELEMENT_IDENTITY_SNAPSHOT_KEY] = yjsMapToJson(
      wbYdoc.getMap<unknown>('identity')
    );
    // Written even when no tab has text: restoring then empties the ones
    // written since, which a snapshot from before prose tabs must not do.
    worldbuildingData[PROSE_TABS_SNAPSHOT_KEY] = readProseTabs(wbYdoc);

    let xmlContent = '';
    let wordCount = countProseTabWords(wbYdoc);

    const ydoc = await this.getDocumentYDoc(documentId);
    if (ydoc) {
      const prosemirror = ydoc.getXmlFragment('prosemirror');
      if (prosemirror.length > 0) {
        xmlContent = xmlFragmentToXmlString(prosemirror);
        wordCount += this.calculateWordCount(ydoc);
      }
    }

    return { xmlContent, wordCount, worldbuildingData };
  }

  private async extractDocumentContent(
    elementId: string,
    documentId: string
  ): Promise<{
    xmlContent: string;
    wordCount: number;
    worldbuildingData: Record<string, unknown> | undefined;
  }> {
    const ydoc = await this.getDocumentYDoc(documentId);
    if (!ydoc) {
      throw new Error(`Document ${elementId} not found or not loaded`);
    }

    const prosemirror = ydoc.getXmlFragment('prosemirror');
    return {
      xmlContent: xmlFragmentToXmlString(prosemirror),
      wordCount: this.calculateWordCount(ydoc),
      worldbuildingData: undefined,
    };
  }

  /**
   * Calculate word count from a Yjs document, counted as the editor counts.
   */
  private calculateWordCount(ydoc: Y.Doc): number {
    try {
      return countFragmentWords(ydoc.getXmlFragment('prosemirror'));
    } catch {
      return 0;
    }
  }

  /**
   * Merge local and server snapshots into unified list.
   */
  private mergeSnapshots(
    local: SnapshotInfo[],
    server: DocumentSnapshot[]
  ): UnifiedSnapshot[] {
    const merged: UnifiedSnapshot[] = [];
    const serverIdsSeen = new Set<string>();

    // Add local snapshots first
    for (const snap of local) {
      merged.push({
        id: snap.id,
        documentId: snap.documentId,
        name: snap.name,
        description: snap.description,
        wordCount: snap.wordCount,
        createdAt: snap.createdAt,
        isLocal: true,
        isSynced: snap.synced,
        serverId: snap.serverId,
      });

      if (snap.serverId) {
        serverIdsSeen.add(snap.serverId);
      }
    }

    // Add server-only snapshots
    for (const snap of server) {
      if (!serverIdsSeen.has(snap.id)) {
        merged.push({
          id: snap.id,
          documentId: snap.documentId,
          name: snap.name,
          description: snap.description ?? undefined,
          wordCount: snap.wordCount ?? undefined,
          createdAt: snap.createdAt,
          isLocal: false,
          isSynced: true,
          serverId: snap.id,
        });
      }
    }

    // Sort by creation time, newest first
    return merged.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  /** Convert server snapshot to local format. */
  private serverSnapshotToLocal(
    server: SnapshotWithContent
  ): StoredSnapshot | undefined {
    return {
      id: server.id,
      projectKey: '', // Not available from server
      documentId: server.documentId,
      name: server.name,
      description: server.description ?? undefined,
      xmlContent: server.xmlContent ?? '',
      worldbuildingData: server.worldbuildingData as
        Record<string, unknown> | undefined,
      wordCount: server.wordCount ?? undefined,
      metadata: server.metadata as Record<string, unknown> | undefined,
      createdAt: server.createdAt,
      synced: true,
      serverId: server.id,
    };
  }
}
