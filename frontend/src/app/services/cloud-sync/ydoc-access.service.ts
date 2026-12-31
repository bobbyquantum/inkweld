import { inject, Injectable } from '@angular/core';
import { type Element } from '@inkweld/index';
import { DocumentStorageService } from '@services/local/document-storage.service';
import { LocalProjectElementsService } from '@services/local/local-project-elements.service';
import { LiveDocumentRegistryService } from '@services/project/live-document-registry.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { createEntryDoc } from '@services/worldbuilding/entry-values';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import * as Y from 'yjs';

import { StorageContextService } from '../core/storage-context.service';
import { CLOUD_SYNC_ORIGIN } from './cloud-sync-origin';

/** A Yjs doc handed out for syncing, with the means to give it back */
export interface AcquiredDoc {
  doc: Y.Doc;
  /** True when this is the doc an open editor is using */
  live: boolean;
  /** Persist pending changes (headless docs) */
  flush(): Promise<void>;
  /** Release resources. Never destroys a live doc. */
  release(): Promise<void>;
}

/**
 * Hands Cloud Sync the right Y.Doc for a local document:
 *
 * - the **live** doc when the project or editor currently has it open, so
 *   remote updates show up on screen immediately and local edits are read
 *   from memory;
 * - otherwise a **headless** doc loaded from IndexedDB, flushed and destroyed
 *   after use.
 *
 * Headless loading of a doc that does not exist yet creates its IndexedDB
 * database, so callers should check {@link exists} first when they only want
 * to read.
 *
 * An editor can open the document while a headless copy is held. It reads
 * IndexedDB before the headless copy is flushed, so it would miss whatever
 * was pulled; releasing a headless copy therefore merges it into the live doc
 * when one has appeared.
 */
@Injectable({
  providedIn: 'root',
})
export class YDocAccessService {
  private readonly storageContext = inject(StorageContextService);
  private readonly documentStorage = inject(DocumentStorageService);
  private readonly localElements = inject(LocalProjectElementsService);
  private readonly liveDocs = inject(LiveDocumentRegistryService);
  private readonly worldbuilding = inject(WorldbuildingService);
  private readonly projectState = inject(ProjectStateService);

  /** Prefixed IndexedDB name of a project's elements doc */
  elementsDocId(username: string, slug: string): string {
    return this.storageContext.prefixDocumentId(`${username}:${slug}:elements`);
  }

  /**
   * Whether this window still has a project open that another window removed or
   * moved. Nothing of it may be synced: another project can be at its address.
   */
  isRemoved(username: string, slug: string): boolean {
    return this.documentStorage.isRemoved(this.elementsDocId(username, slug));
  }

  /**
   * Whether a prose document has any persisted content, without creating its
   * database. Takes the bare `user:slug:elementId` id; the local database
   * name is profile-scoped. Rejects when it can't be read: left out of a sync
   * without a word, it would count as saved.
   */
  documentExists(docId: string): Promise<boolean> {
    return this.liveDocs.hasLocalContent(docId, 'reject');
  }

  /**
   * Whether a worldbuilding doc has any persisted content, without creating
   * its database. Takes the bare `worldbuilding:user:slug:elementId` id; the
   * local database name is profile-scoped. Rejects like {@link documentExists}.
   */
  worldbuildingExists(docId: string): Promise<boolean> {
    return this.liveDocs.databaseHasContent(
      this.storageContext.prefixDocumentId(docId),
      'reject'
    );
  }

  /**
   * The elements doc. Uses the shared connection only for the project that
   * is currently open, because LocalProjectElementsService's signals are
   * single-project and loading another project would hijack them.
   */
  async acquireElements(username: string, slug: string): Promise<AcquiredDoc> {
    const current = this.projectState.project();
    if (current?.username === username && current.slug === slug) {
      const doc = await this.localElements.getYjsDocument(username, slug);
      return this.liveDoc(doc);
    }
    return this.headless(this.elementsDocId(username, slug), () =>
      this.localElements.getOpenYjsDocument(username, slug)
    );
  }

  acquireDocument(docId: string): Promise<AcquiredDoc> {
    const live = this.liveDocs.getConnectedYDoc(docId);
    if (live) return Promise.resolve(this.liveDoc(live));
    return this.headless(this.storageContext.prefixDocumentId(docId), () =>
      this.liveDocs.getConnectedYDoc(docId)
    );
  }

  acquireWorldbuilding(
    username: string,
    slug: string,
    { id, name }: Pick<Element, 'id' | 'name'>,
    docId: string
  ): Promise<AcquiredDoc> {
    const live = this.worldbuilding.getYDoc(id, username, slug);
    if (live) return Promise.resolve(this.liveDoc(live));
    return this.headless(
      this.storageContext.prefixDocumentId(docId),
      () => this.worldbuilding.getYDoc(id, username, slug),
      createEntryDoc(() => name)
    );
  }

  private liveDoc(doc: Y.Doc): AcquiredDoc {
    return {
      doc,
      live: true,
      flush: () => Promise.resolve(),
      release: () => Promise.resolve(),
    };
  }

  private async headless(
    docId: string,
    findLive: () => Y.Doc | null,
    doc = new Y.Doc()
  ): Promise<AcquiredDoc> {
    const stored = await this.documentStorage.openBriefly(docId, doc);
    return {
      doc,
      live: false,
      flush: () => stored.flush(),
      release: async () => {
        const live = findLive();
        if (live) {
          Y.applyUpdate(live, Y.encodeStateAsUpdate(doc), CLOUD_SYNC_ORIGIN);
        }
        await stored.close();
        doc.destroy();
      },
    };
  }
}
