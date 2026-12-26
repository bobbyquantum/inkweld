/**
 * The `tabKey` argument of the document, comment and canvas tools: it names a
 * prose or canvas tab of a worldbuilding element, as its template defines it.
 */
import {
  proseFragmentName,
  worldbuildingTabType,
  type WorldbuildingTabType,
} from '@inkweld/project-library';
import * as Y from 'yjs';
import { parseXmlToYjsNodes } from '@inkweld/prosemirror/xml';
import type { Element } from '../../schemas/element.schemas';
import { openEditableDocument } from '../../services/yjs-document-access';
import { yjsFragmentToXml } from '../../utils/xml-utils';
import type { McpContext } from '../mcp.types';
import { countXmlWords } from './document-sections';
import { getElementSchema } from './yjs-runtime';

type ContentTabType = Exclude<WorldbuildingTabType, 'fields'>;

/** A template tab, reduced to what it takes to address its contents. */
export interface ElementTab {
  key: string;
  label: string;
  type: WorldbuildingTabType;
}

export const proseTabKeyProperty = {
  type: 'string',
  description:
    'Key of a prose tab, when elementId is a WORLDBUILDING element (get_element_full lists its tabs). Leave out for a document element.',
} as const;

export const canvasTabKeyProperty = {
  type: 'string',
  description:
    'Key of a canvas tab, when elementId is a WORLDBUILDING element (get_element_full lists its tabs). Leave out for a CANVAS element.',
} as const;

/** The `tabKey` argument, or `null` when it was not given. */
export function readTabKey(
  args: Record<string, unknown>
): { tabKey: string | null } | { error: string } {
  const { tabKey } = args;
  if (tabKey === undefined || tabKey === null) return { tabKey: null };
  if (typeof tabKey !== 'string' || !tabKey.trim()) {
    return { error: 'tabKey must be a non-empty string' };
  }
  return { tabKey };
}

/** The tabs of a stored schema, which can come from any version of the app. */
export function tabsOfSchema(schema: unknown): ElementTab[] {
  const tabs = (schema as { tabs?: unknown } | null | undefined)?.tabs;
  if (!Array.isArray(tabs)) return [];
  return (tabs as unknown[]).flatMap((tab) => {
    if (!tab || typeof tab !== 'object') return [];
    const { key, label, type } = tab as Record<string, unknown>;
    if (typeof key !== 'string') return [];
    return [
      { key, label: typeof label === 'string' ? label : key, type: worldbuildingTabType({ type }) },
    ];
  });
}

/**
 * Why `tabKey` cannot be used as a tab of the given type of `element`, or
 * `null` when it can. The element's own copy of its template decides, or the
 * shared one when it has none.
 */
export async function checkElementTab(
  ctx: McpContext,
  username: string,
  slug: string,
  element: Pick<Element, 'id' | 'type'>,
  tabKey: string,
  type: ContentTabType
): Promise<string | null> {
  if (element.type !== 'WORLDBUILDING') {
    return `element "${element.id}" is type "${element.type}". tabKey is only for tabs of WORLDBUILDING elements, so leave it out.`;
  }
  const tabs = tabsOfSchema(await getElementSchema(ctx, username, slug, element.id));
  const tab = tabs.find((t) => t.key === tabKey);
  if (tab?.type === type) return null;

  const choices = describeTabs(tabs, type);
  return tab
    ? `tab "${tabKey}" of element "${element.id}" is a ${tab.type} tab, not a ${type} tab. ${choices}`
    : `element "${element.id}" has no tab "${tabKey}". ${choices}`;
}

/** The tabs of one type that a caller can choose from. */
function describeTabs(tabs: ElementTab[], type: ContentTabType): string {
  const usable = tabs.filter((t) => t.type === type).map((t) => `"${t.key}"`);
  return usable.length > 0
    ? `Its ${type} tabs: ${usable.join(', ')}.`
    : `It has no ${type} tabs. One added to the shared template reaches an existing element once it takes the template's update in the app.`;
}

/**
 * Why an element's prose cannot be read, or `null` when it can. A worldbuilding
 * element has no text of its own: without `tabKey` it would read as empty, and
 * its prose tabs would seem to be too.
 */
export async function checkReadableProse(
  ctx: McpContext,
  username: string,
  slug: string,
  element: Pick<Element, 'id' | 'type'>,
  tabKey: string | null
): Promise<string | null> {
  if (tabKey !== null) return checkElementTab(ctx, username, slug, element, tabKey, 'prose');
  if (element.type !== 'WORLDBUILDING') return null;
  const tabs = tabsOfSchema(await getElementSchema(ctx, username, slug, element.id));
  return `element "${element.id}" is type "WORLDBUILDING", whose text is in its prose tabs. Pass tabKey to read one. ${describeTabs(tabs, 'prose')}`;
}

/**
 * Why an element's prose cannot be written, or `null` when it can: a document
 * element's own text, or with `tabKey` a worldbuilding element's prose tab.
 */
export async function checkWritableProse(
  ctx: McpContext,
  username: string,
  slug: string,
  element: Pick<Element, 'id' | 'type'>,
  tabKey: string | null
): Promise<string | null> {
  if (tabKey !== null) return checkElementTab(ctx, username, slug, element, tabKey, 'prose');
  if (element.type === 'ITEM') return null;
  const hint =
    element.type === 'WORLDBUILDING' ? ' To write one of its prose tabs, pass its tabKey.' : '';
  return `element "${element.id}" is type "${element.type}", not a document (ITEM). Only document elements have prose content.${hint}`;
}

/** Replace the whole text of a prose tab. Returns the word count it had. */
export async function replaceProseTab(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string,
  tabKey: string,
  xmlContent: string
): Promise<number> {
  const nodes = parseXmlToYjsNodes(Y, xmlContent);
  const documentId = `${username}:${slug}:${elementId}`;
  const editable = await openEditableDocument(`${documentId}/`, {
    env: ctx.env,
    authToken: ctx.authToken,
  });
  const fragment = editable.doc.getXmlFragment(proseFragmentName({ documentId, tabKey }));
  const previousWordCount = countXmlWords(yjsFragmentToXml(fragment));
  editable.doc.transact(() => {
    if (fragment.length > 0) fragment.delete(0, fragment.length);
    if (nodes.length > 0) fragment.insert(0, nodes);
  });
  await editable.commit();
  return previousWordCount;
}
