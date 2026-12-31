import { extendedSchema } from '@components/element-ref/extended-schema';
import {
  proseTabFragmentName,
  proseTabKeyOfFragment,
} from '@inkweld/project-library';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import * as Y from 'yjs';

import { RESTORED_TEXT } from './restored-text';
import { countFragmentWords } from './word-count';
import {
  applyXmlToFragment,
  xmlFragmentToXmlString,
} from './yjs-xml-serializer';

/**
 * Keys of the prose tabs that have text in a worldbuilding element's document,
 * including those of tabs its template no longer has.
 */
export function writtenProseTabKeys(ydoc: Y.Doc): string[] {
  // The names are copied first: reading a fragment can replace its entry.
  return [...ydoc.share.keys()].flatMap(name => {
    const tabKey = proseTabKeyOfFragment(name);
    if (tabKey === null || ydoc.getXmlFragment(name).length === 0) return [];
    return [tabKey];
  });
}

/** The text of every written prose tab as Inkweld XML, by tab key. */
export function readProseTabs(ydoc: Y.Doc): Record<string, string> {
  return Object.fromEntries(
    writtenProseTabKeys(ydoc).map(tabKey => [
      tabKey,
      xmlFragmentToXmlString(ydoc.getXmlFragment(proseTabFragmentName(tabKey))),
    ])
  );
}

/** Replace the text of the given prose tabs. Other tabs are left alone. */
export function writeProseTabs(
  ydoc: Y.Doc,
  tabs: Readonly<Record<string, unknown>>
): void {
  for (const [tabKey, xml] of Object.entries(tabs)) {
    if (typeof xml !== 'string') continue;
    applyXmlToFragment(
      ydoc,
      ydoc.getXmlFragment(proseTabFragmentName(tabKey)),
      xml
    );
  }
}

/**
 * Set every prose tab to what `tabs` holds, emptying the written ones it does
 * not mention, so the document ends up as it was when `tabs` was read.
 */
export function restoreProseTabs(
  ydoc: Y.Doc,
  tabs: Readonly<Record<string, unknown>>
): void {
  ydoc.transact(() => {
    for (const tabKey of writtenProseTabKeys(ydoc)) {
      if (typeof tabs[tabKey] === 'string') continue;
      const fragment = ydoc.getXmlFragment(proseTabFragmentName(tabKey));
      fragment.delete(0, fragment.length);
    }
    writeProseTabs(ydoc, tabs);
  }, RESTORED_TEXT);
}

/**
 * A prose tab's text as the content of a ProseMirror document, in the form
 * `DocumentService.getDocumentContent` returns.
 */
export function proseTabContent(ydoc: Y.Doc, tabKey: string): unknown[] {
  const json = yXmlFragmentToProsemirrorJSON(
    ydoc.getXmlFragment(proseTabFragmentName(tabKey))
  ) as { content?: unknown[] };
  return json.content ?? [];
}

/**
 * Whether a prose tab has something to read: text, an image, a rule. An editor
 * leaves an empty paragraph behind, which is not.
 */
export function proseTabHasContent(ydoc: Y.Doc, tabKey: string): boolean {
  return hasContent(ydoc.getXmlFragment(proseTabFragmentName(tabKey)));
}

function hasContent(node: Y.XmlFragment): boolean {
  return node.toArray().some(child => {
    if (child instanceof Y.XmlText) {
      return (child.toDelta() as { insert?: unknown }[]).some(
        op => typeof op.insert === 'string' && op.insert.trim() !== ''
      );
    }
    if (!(child instanceof Y.XmlElement)) return false;
    const isLeaf = extendedSchema.nodes[child.nodeName]?.isLeaf ?? false;
    return isLeaf ? child.nodeName !== 'hard_break' : hasContent(child);
  });
}

/** Words in every written prose tab, counted as the editor counts them. */
export function countProseTabWords(ydoc: Y.Doc): number {
  return writtenProseTabKeys(ydoc).reduce(
    (total, tabKey) =>
      total +
      countFragmentWords(ydoc.getXmlFragment(proseTabFragmentName(tabKey))),
    0
  );
}
