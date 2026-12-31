import { type Element, ElementType } from '@inkweld/index';

import {
  documentDocId,
  documentPath,
  worldbuildingDocId,
  worldbuildingPath,
} from './cloud-sync-layout';
import {
  type AcquiredDoc,
  type YDocAccessService,
} from './ydoc-access.service';

/** The document of a chapter or an entry, here and in the cloud. */
export interface ElementDocument {
  /** Its file in the cloud */
  path: string;
  /** Whether this device has something of it */
  exists: () => Promise<boolean>;
  acquire: () => Promise<AcquiredDoc>;
}

/** Null for an element without one: a folder, or a canvas, which is in the tree. */
export function elementDocument(
  docs: YDocAccessService,
  username: string,
  slug: string,
  element: Element
): ElementDocument | null {
  const { id, type } = element;
  if (type === ElementType.Item) {
    const docId = documentDocId(username, slug, id);
    return {
      path: documentPath(username, slug, id),
      exists: () => docs.documentExists(docId),
      acquire: () => docs.acquireDocument(docId),
    };
  }
  if (type === ElementType.Worldbuilding) {
    const docId = worldbuildingDocId(username, slug, id);
    return {
      path: worldbuildingPath(username, slug, id),
      exists: () => docs.worldbuildingExists(docId),
      acquire: () => docs.acquireWorldbuilding(username, slug, element, docId),
    };
  }
  return null;
}
