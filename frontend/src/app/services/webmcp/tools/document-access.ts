import type { Injector } from '@angular/core';
import type { Element } from '@inkweld/index';
import {
  parseProseAddress,
  proseFragmentName,
  type WorldbuildingTabType,
} from '@inkweld/project-library';
import type { ProseMirrorJson } from '@inkweld/prosemirror/xml';
import {
  type AcquiredDoc,
  YDocAccessService,
} from '@services/cloud-sync/ydoc-access.service';
import { SetupService } from '@services/core/setup.service';
import { DocumentService } from '@services/project/document.service';
import { LiveDocumentRegistryService } from '@services/project/live-document-registry.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import {
  applyXmlToFragment,
  xmlFragmentToXmlString,
} from '@utils/yjs-xml-serializer';
import * as Y from 'yjs';

import { requireElementTab } from './element-tabs';
import { ToolError } from './tool';

const SYNC_TIMEOUT_MS = 20000;

/** Where one kind of document is open, stored and synced. */
interface DocStore {
  /** The document an open editor uses. */
  live(): Y.Doc | null;
  exists(): Promise<boolean>;
  acquire(): Promise<AcquiredDoc>;
  sync(): Promise<unknown>;
  reportEdit(): void;
}

/**
 * Reads and writes prose as Inkweld XML, the same way an editor would see it,
 * in every storage mode:
 *
 * - When an editor has the document open, its live Y.Doc is used, so the
 *   change shows up on screen and syncs through the open connection.
 * - Otherwise a headless copy is loaded from IndexedDB. On a server profile
 *   it is first brought up to date from the server (a replace on a stale
 *   copy would leave the server's newer paragraphs in place) and pushed back
 *   after a write.
 *
 * A headless write emits `localEdit$` itself, as the editor would, so Cloud
 * Sync and auto-snapshots pick it up.
 *
 * An id is a prose document's, or a prose tab's (`proseTabDocumentId`): those
 * live in the worldbuilding element's own document, and the element must have
 * the tab.
 */
export class DocumentAccess {
  constructor(private readonly injector: Injector) {}

  private documentStore(documentId: string): DocStore {
    const liveDocs = this.injector.get(LiveDocumentRegistryService);
    const access = () => this.injector.get(YDocAccessService);
    return {
      live: () => liveDocs.getConnectedYDoc(documentId),
      exists: () => access().documentExists(documentId),
      acquire: () => access().acquireDocument(documentId),
      sync: () =>
        this.injector
          .get(DocumentService)
          .syncDocumentToServer(documentId, SYNC_TIMEOUT_MS),
      reportEdit: () => liveDocs.localEdit$.next(documentId),
    };
  }

  /** The document of a worldbuilding element, by its `user:slug:element` id. */
  private worldbuildingStore(documentId: string): DocStore {
    const [username, slug, elementId] = documentId.split(':');
    const storedId = `worldbuilding:${documentId}`;
    const worldbuilding = this.injector.get(WorldbuildingService);
    const access = () => this.injector.get(YDocAccessService);
    const element = () => this.requireElement(elementId);
    return {
      live: () => worldbuilding.getYDoc(elementId, username, slug),
      exists: () => access().worldbuildingExists(storedId),
      acquire: async () =>
        access().acquireWorldbuilding(username, slug, element(), storedId),
      sync: async () =>
        this.injector
          .get(DocumentService)
          .syncWorldbuildingToServer(
            storedId,
            SYNC_TIMEOUT_MS,
            undefined,
            undefined,
            element().name
          ),
      reportEdit: () => worldbuilding.localEdit$.next(documentId),
    };
  }

  /** The store of the document an id is in, and how to find its prose there. */
  private locate(id: string): {
    store: DocStore;
    fragmentOf: (doc: Y.Doc) => Y.XmlFragment;
  } {
    const address = parseProseAddress(id);
    const { documentId, tabKey } = address;
    const name = proseFragmentName(address);
    if (tabKey === null) {
      return {
        store: this.documentStore(documentId),
        fragmentOf: doc => doc.getXmlFragment(name),
      };
    }
    const elementId = documentId.split(':')[2];
    return {
      store: this.worldbuildingStore(documentId),
      fragmentOf: doc => {
        this.requireTab(doc, elementId, tabKey, 'prose');
        return doc.getXmlFragment(name);
      },
    };
  }

  private requireElement(elementId: string): Element {
    const element = this.injector
      .get(ProjectStateService)
      .elements()
      .find(e => e.id === elementId);
    if (!element) throw new ToolError(`No element with id "${elementId}".`);
    return element;
  }

  private requireTab(
    doc: Y.Doc,
    elementId: string,
    tabKey: string,
    type: Exclude<WorldbuildingTabType, 'fields'>
  ): void {
    const element = this.requireElement(elementId);
    requireElementTab(this.injector, doc, element, tabKey, type);
  }

  /** Pull (and push) a document that has no open editor. */
  private async syncWithServer(id: string, store: DocStore): Promise<void> {
    if (this.injector.get(SetupService).getMode() !== 'server') return;
    try {
      await store.sync();
    } catch (error) {
      // Offline or the server refused: fall back to the local copy, which is
      // what the editor would show too.
      console.warn(`[WebMCP] Could not sync ${id}`, error);
    }
  }

  /**
   * Run `read` on a document, brought up to date first when no editor has it
   * open. One that was never stored reads as an empty document, without being
   * created.
   */
  private async readDoc<T>(
    id: string,
    store: DocStore,
    read: (doc: Y.Doc, isLive: boolean) => T
  ): Promise<T> {
    const live = store.live();
    if (live) return read(live, true);

    await this.syncWithServer(id, store);
    if (!(await store.exists())) return read(new Y.Doc(), false);
    const acquired = await store.acquire();
    try {
      return read(acquired.doc, false);
    } finally {
      await acquired.release();
    }
  }

  /** Refuse a canvas tab that `element` does not have. */
  async requireCanvasTab(
    documentId: string,
    element: Element,
    tabKey: string
  ): Promise<void> {
    await this.readDoc(documentId, this.worldbuildingStore(documentId), doc =>
      requireElementTab(this.injector, doc, element, tabKey, 'canvas')
    );
  }

  /** The document as Inkweld XML; empty string for an empty document. */
  readXml(documentId: string): Promise<string> {
    return this.readFragment(documentId, xmlFragmentToXmlString);
  }

  /**
   * Run `read` on the document's prose fragment. A document that was never
   * stored reads as an empty fragment, without being created.
   */
  readFragment<T>(
    documentId: string,
    read: (fragment: Y.XmlFragment) => T
  ): Promise<T> {
    const { store, fragmentOf } = this.locate(documentId);
    return this.readDoc(documentId, store, (doc, isLive) => {
      const fragment = fragmentOf(doc);
      if (!isLive) this.refusePendingImport(doc, fragment);
      return read(fragment);
    });
  }

  /**
   * The document's top-level blocks as ProseMirror JSON, as publishing sees
   * them: content still waiting to be imported counts too. A document that
   * was never written reads as no blocks.
   */
  async readBlocks(documentId: string): Promise<ProseMirrorJson[]> {
    const store = this.documentStore(documentId);
    if (!store.live()) await this.syncWithServer(documentId, store);
    const content = await this.injector
      .get(DocumentService)
      .getDocumentContent(documentId);
    // An import may hold the whole document node instead of its blocks.
    const blocks = Array.isArray(content)
      ? content
      : (content as { content?: unknown } | null)?.content;
    return Array.isArray(blocks) ? (blocks as ProseMirrorJson[]) : [];
  }

  /** Refuse a stored copy whose import is still pending. */
  private refusePendingImport(doc: Y.Doc, fragment: Y.XmlFragment): void {
    if (
      fragment.length === 0 &&
      doc.getMap<unknown>('importedContent').get('content')
    ) {
      throw new ToolError(
        'This document was imported and has not been opened yet. Call open_element on it once, then try again.'
      );
    }
  }

  /**
   * Replace the whole document with `xml`. `check` is given the text that it
   * replaces first, and throws to keep it.
   */
  async writeXml(
    documentId: string,
    xml: string,
    check?: (current: string) => void
  ): Promise<void> {
    await this.change(documentId, (doc, fragment, isLive) => {
      check?.(xmlFragmentToXmlString(fragment));
      applyXmlToFragment(doc, fragment, xml);
      if (isLive) return;
      // Pending import content would otherwise be applied over this text
      // the first time the editor opens an empty document.
      const imported = doc.getMap<unknown>('importedContent');
      imported.delete('content');
      imported.delete('importedAt');
    });
  }

  /**
   * Change part of the document: `edit` runs in one transaction and deletes
   * or inserts only the blocks it changes, so the rest of the text keeps its
   * Yjs items (comments, concurrent edits). When `edit` throws before
   * changing anything, a headless copy is neither saved nor pushed.
   */
  editFragment<T>(
    documentId: string,
    edit: (fragment: Y.XmlFragment) => T
  ): Promise<T> {
    return this.change(documentId, (doc, fragment, isLive) => {
      if (!isLive) this.refusePendingImport(doc, fragment);
      return edit(fragment);
    });
  }

  private async change<T>(
    id: string,
    run: (doc: Y.Doc, fragment: Y.XmlFragment, isLive: boolean) => T
  ): Promise<T> {
    const { store, fragmentOf } = this.locate(id);
    const apply = (doc: Y.Doc, isLive: boolean): T => {
      const fragment = fragmentOf(doc);
      return transactWithResult(doc, () => run(doc, fragment, isLive));
    };
    const live = store.live();
    // The live doc's update listener reports this as a local edit.
    if (live) return apply(live, true);

    await this.syncWithServer(id, store);
    const acquired = await store.acquire();
    let result: T;
    try {
      result = apply(acquired.doc, false);
      await acquired.flush();
    } finally {
      await acquired.release();
    }
    // An editor that opened the document meanwhile reports its own edits and
    // syncs through its own connection.
    if (!acquired.live) {
      store.reportEdit();
      await this.syncWithServer(id, store);
    }
    return result;
  }
}

function transactWithResult<T>(doc: Y.Doc, run: () => T): T {
  let result: T | undefined;
  doc.transact(() => {
    result = run();
  });
  return result as T;
}
