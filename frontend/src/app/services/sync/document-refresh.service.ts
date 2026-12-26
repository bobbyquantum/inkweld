import { inject, Injectable } from '@angular/core';
import { chunk, forEachSequential } from '@inkweld/async';

import { DocumentSyncState } from '../../models/document-sync-state';
import { LoggerService } from '../core/logger.service';
import { PublicProjectContextService } from '../core/public-project-context.service';
import { DocumentService } from '../project/document.service';
import { ProjectStateService } from '../project/project-state.service';
import { DocumentSyncPlannerService } from './document-sync-planner.service';

/** Concurrent headless document syncs, matching the bulk "Sync All" path. */
const DOCUMENT_SYNC_CONCURRENCY = 3;

/** What this device has of a chapter after a refresh. */
export interface RefreshedDocument {
  /**
   * - `current`: the same as the server.
   * - `stored`: the copy that was here before. The server may have a newer one.
   * - `missing`: nothing, though the server has a text or may have one.
   */
  state: 'current' | 'stored' | 'missing';
  /** Why the server's copy could not be fetched. */
  error?: string;
}

export interface DocumentRefresh {
  /** Whether the server answered at all. */
  reached: boolean;
  /** By document id. Chapters are left out when the refresh was cancelled. */
  documents: Map<string, RefreshedDocument>;
}

export interface DocumentRefreshOptions {
  /** Asked before each batch of chapters. */
  isCancelled?: () => boolean;
  /** Told how many chapters are done, and the id of the next one, if any. */
  onProgress?: (done: number, next: string | undefined) => void;
}

/**
 * Brings the open project's chapters up to date on this device without opening
 * them, before something is made of the copies stored here: a book, an archive.
 */
@Injectable({
  providedIn: 'root',
})
export class DocumentRefreshService {
  private readonly documents = inject(DocumentService);
  private readonly planner = inject(DocumentSyncPlannerService);
  private readonly projectState = inject(ProjectStateService);
  private readonly publicContext = inject(PublicProjectContextService);
  private readonly logger = inject(LoggerService);

  /**
   * Merge the copy of each chapter with the server's. Not fetched are those
   * that neither side has changed since the last sync, and those that are read
   * from a connection anyway: the open ones, and all of a public project. Never
   * rejects.
   *
   * @param documentIds - Full ids (`username:slug:elementId`)
   */
  async refresh(
    username: string,
    slug: string,
    documentIds: string[],
    { isCancelled, onProgress }: DocumentRefreshOptions = {}
  ): Promise<DocumentRefresh> {
    const refreshed = new Map<string, RefreshedDocument>();
    const connected = new Set(
      this.publicContext.active()
        ? documentIds
        : this.documents.getConnectedDocumentIds()
    );
    const others = documentIds.filter(id => !connected.has(id));
    for (const id of documentIds) {
      if (connected.has(id)) refreshed.set(id, { state: 'current' });
    }

    const plan = await this.planner.plan(username, slug, others);
    for (const id of plan.skipped) refreshed.set(id, { state: 'current' });
    onProgress?.(refreshed.size, plan.toSync[0]);

    const digests = new Map<string, string>();
    let outage =
      plan.before || this.isConnected() ? undefined : 'No connection';
    // Sequential batches: each batch syncs concurrently, the next starts after.
    await forEachSequential(
      chunk(plan.toSync, DOCUMENT_SYNC_CONCURRENCY),
      async (batch, index) => {
        if (isCancelled?.()) return;
        const errors = await Promise.all(
          batch.map(async id => {
            const error = outage ?? (await this.fetch(id, digests));
            refreshed.set(id, await this.describe(id, error));
            return error;
          })
        );
        // Don't go on asking a server that gave none of them: one that is out
        // of reach often takes half a minute each time.
        if (errors.every(error => error !== undefined)) outage = errors[0];
        const next = (index + 1) * DOCUMENT_SYNC_CONCURRENCY;
        onProgress?.(refreshed.size, plan.toSync[next]);
      }
    );

    await this.planner.record(username, slug, plan.before, digests);
    return {
      reached: !outage || plan.before !== null || digests.size > 0,
      documents: refreshed,
    };
  }

  /** Whether the project itself is connected to the server right now. */
  private isConnected(): boolean {
    return this.projectState.getSyncState() === DocumentSyncState.Synced;
  }

  /** Merge a chapter with the server's copy. Resolves to why that failed. */
  private async fetch(
    documentId: string,
    digests: Map<string, string>
  ): Promise<string | undefined> {
    try {
      const digest = await this.documents.syncDocumentToServer(documentId);
      if (digest === null) throw new Error('Server connection unavailable');
      digests.set(documentId, digest);
      return undefined;
    } catch (error) {
      this.logger.warn(
        'DocumentRefresh',
        `Failed to sync document ${documentId}`,
        error
      );
      return error instanceof Error ? error.message : 'Unknown error';
    }
  }

  private async describe(
    documentId: string,
    error: string | undefined
  ): Promise<RefreshedDocument> {
    if (error === undefined) return { state: 'current' };
    return {
      state: (await this.hasCopy(documentId)) ? 'stored' : 'missing',
      error,
    };
  }

  /** A chapter that was just made here has no copy yet, and lacks nothing. */
  private async hasCopy(documentId: string): Promise<boolean> {
    const elementId = documentId.split(':').at(-1)!;
    if (this.projectState.isLocallyCreatedElement(elementId)) return true;
    try {
      return await this.documents.hasLocalContent(documentId);
    } catch {
      return false;
    }
  }
}
