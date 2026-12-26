/**
 * Which canvas an id names.
 *
 * A canvas element holds one canvas, stored under the element's own id. A
 * worldbuilding element can hold several, one for each canvas tab of its
 * template, so those are stored under the element's id and the tab's key
 * together. Element ids never contain `#`, and the key is encoded, so an id
 * always reads back as what it was built from.
 *
 * Stored documents depend on both formats, so they can never change.
 */

import { CANVAS_CONFIG_META_KEY } from './edit';

const TAB_SEPARATOR = '#';

/** The element a canvas belongs to, and the tab that shows it, if any. */
export interface CanvasOwner {
  elementId: string;
  /** Key of the worldbuilding tab, or `null` for a canvas element. */
  tabKey: string | null;
}

function decodeTabKey(encoded: string): string {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded;
  }
}

/** Id of the canvas in one tab of a worldbuilding element. */
export function tabCanvasId(elementId: string, tabKey: string): string {
  return `${elementId}${TAB_SEPARATOR}${encodeURIComponent(tabKey)}`;
}

/** The element and tab a canvas id names. */
export function parseCanvasId(canvasId: string): CanvasOwner {
  const at = canvasId.indexOf(TAB_SEPARATOR);
  if (at === -1) return { elementId: canvasId, tabKey: null };
  return {
    elementId: canvasId.slice(0, at),
    tabKey: decodeTabKey(canvasId.slice(at + TAB_SEPARATOR.length)),
  };
}

/** The element metadata key holding a canvas's snapshot. */
export function canvasMetadataKey(canvasId: string): string {
  const at = canvasId.indexOf(TAB_SEPARATOR);
  return at === -1
    ? CANVAS_CONFIG_META_KEY
    : `${CANVAS_CONFIG_META_KEY}${canvasId.slice(at)}`;
}

/** Ids of every canvas with a snapshot in an element's metadata. */
export function canvasIdsInMetadata(
  elementId: string,
  metadata: Record<string, string> | undefined,
): string[] {
  const tabPrefix = `${CANVAS_CONFIG_META_KEY}${TAB_SEPARATOR}`;
  return Object.entries(metadata ?? {})
    .filter(
      ([key, value]) =>
        value && (key === CANVAS_CONFIG_META_KEY || key.startsWith(tabPrefix)),
    )
    .map(([key]) => `${elementId}${key.slice(CANVAS_CONFIG_META_KEY.length)}`);
}
