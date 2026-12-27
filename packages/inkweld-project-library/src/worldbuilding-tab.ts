/**
 * What a tab of a worldbuilding template holds.
 *
 * Most tabs hold fields. A tab can instead hold prose or a canvas, stored per
 * element:
 *
 * - prose in the element's own Yjs document, in the fragment
 *   `proseTabFragmentName` names;
 * - a canvas in the project's elements document, under `tabCanvasId` from
 *   `@inkweld/canvas`.
 *
 * Both are found by the tab's key. Removing a tab leaves its contents stored,
 * as removing a field leaves its value.
 */

export const WORLDBUILDING_TAB_TYPES = ['fields', 'prose', 'canvas'] as const;

export type WorldbuildingTabType = (typeof WORLDBUILDING_TAB_TYPES)[number];

/** Whether `value` is a tab type this version knows. */
export function isWorldbuildingTabType(
  value: unknown,
): value is WorldbuildingTabType {
  return (WORLDBUILDING_TAB_TYPES as readonly unknown[]).includes(value);
}

/**
 * What a tab holds. Tabs of fields are stored without a type, as every tab was
 * before there were others, so that templates that do not use one keep their
 * content hash. A type from a newer version reads as fields.
 */
export function worldbuildingTabType(tab: {
  type?: unknown;
}): WorldbuildingTabType {
  return isWorldbuildingTabType(tab.type) ? tab.type : 'fields';
}

/**
 * Name of the Yjs fragment holding a prose tab's text in its element's
 * document. Stored documents depend on it, so it can never change.
 */
export function proseTabFragmentName(tabKey: string): string {
  return `prose:${tabKey}`;
}

const PROSE_FRAGMENT_PREFIX = proseTabFragmentName('');

/** The tab a Yjs fragment belongs to, or `null` when it is not a prose tab's. */
export function proseTabKeyOfFragment(fragmentName: string): string | null {
  return fragmentName.startsWith(PROSE_FRAGMENT_PREFIX)
    ? fragmentName.slice(PROSE_FRAGMENT_PREFIX.length)
    : null;
}

/** A document, and the prose tab of it that is meant, if any. */
export interface ProseAddress {
  /** The element's Yjs document, `username:slug:elementId`. */
  documentId: string;
  /** Key of the prose tab, or `null` for a document element's own text. */
  tabKey: string | null;
}

/**
 * Id naming one prose tab: `username:slug:elementId#tabKey`, with the key
 * encoded. It is what the editor opens and what comment threads store as
 * their document, but it is not a Yjs document of its own; read it back with
 * `parseProseAddress`.
 */
export function proseTabDocumentId(documentId: string, tabKey: string): string {
  return `${documentId}#${encodeURIComponent(tabKey)}`;
}

/** The document and tab an id names. Any other document id has no tab. */
export function parseProseAddress(id: string): ProseAddress {
  const at = id.indexOf('#');
  if (at === -1) return { documentId: id, tabKey: null };
  const encoded = id.slice(at + 1);
  let tabKey = encoded;
  try {
    tabKey = decodeURIComponent(encoded);
  } catch {
    // Not an id this module made: take the key as it stands.
  }
  return { documentId: id.slice(0, at), tabKey };
}

/** Name of the Yjs fragment holding the text an id names. */
export function proseFragmentName(address: ProseAddress): string {
  return address.tabKey === null
    ? 'prosemirror'
    : proseTabFragmentName(address.tabKey);
}

/**
 * Key under which an element snapshot's worldbuilding data carries the text of
 * its prose tabs, as `{ [tabKey]: xml }`, beside the field values.
 */
export const PROSE_TABS_SNAPSHOT_KEY = '__proseTabs';
