/**
 * Reading the prose tabs of a worldbuilding element's document. Each tab's
 * text is a Yjs fragment of its own (`proseTabFragmentName`), beside the
 * element's field values. The app's counterpart is
 * `frontend/src/app/utils/prose-tabs.ts`.
 */
import {
  PROSE_TABS_SNAPSHOT_KEY,
  proseTabFragmentName,
  proseTabKeyOfFragment,
} from '@inkweld/project-library';
import { yjsFragmentToXml } from './xml-utils';

/** What is read of a document: a `Y.Doc`, or the copy a Worker gets of one. */
export interface ProseTabSource {
  share: { keys(): Iterable<string> };
  getXmlFragment(name: string): { length: number; toString(): string } | undefined;
}

/** The names of the fragments that hold a document's prose tabs. */
export function proseTabFragmentNames(doc: Pick<ProseTabSource, 'share'>): string[] {
  return [...doc.share.keys()].filter((name) => proseTabKeyOfFragment(name) !== null);
}

/**
 * The text of every prose tab that has any, as Inkweld XML by tab key. Tabs
 * the element's template no longer has are included, since their text is kept.
 */
export function readProseTabs(doc: ProseTabSource): Record<string, string> {
  const tabs: [string, string][] = [];
  for (const name of doc.share.keys()) {
    const tabKey = proseTabKeyOfFragment(name);
    if (tabKey === null) continue;
    const fragment = doc.getXmlFragment(proseTabFragmentName(tabKey));
    if (fragment && fragment.length > 0) tabs.push([tabKey, yjsFragmentToXml(fragment)]);
  }
  // Defines own properties, so a tab may have any key.
  return Object.fromEntries(tabs);
}

/**
 * An element's field values as a snapshot stores them, with its prose tabs.
 * The tabs are written even when none has text: restoring then empties the
 * ones written since, which a snapshot from before prose tabs must not do.
 */
export function withProseTabs(
  worldbuildingData: Record<string, unknown>,
  doc: ProseTabSource
): Record<string, unknown> {
  return { ...worldbuildingData, [PROSE_TABS_SNAPSHOT_KEY]: readProseTabs(doc) };
}
