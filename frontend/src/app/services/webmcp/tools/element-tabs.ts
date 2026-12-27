import type { Injector } from '@angular/core';
import type { Element } from '@inkweld/index';
import {
  type WorldbuildingTabType,
  worldbuildingTabType,
} from '@inkweld/project-library';
import { canvasIdsInMetadata, canvasMetadataKey } from '@models/canvas-edit';
import type { ElementTypeSchema, TabSchema } from '@models/schema-types';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import type * as Y from 'yjs';

import { type ToolArgs, ToolError } from './tool';

export const proseTabKeyProperty = {
  type: 'string',
  description:
    'Key of a prose tab, when elementId is a WORLDBUILDING element (get_worldbuilding lists its tabs). Leave out for a document element.',
} as const;

export const canvasTabKeyProperty = {
  type: 'string',
  description:
    'Key of a canvas tab, when elementId is a WORLDBUILDING element (get_worldbuilding lists its tabs). Leave out for a CANVAS element.',
} as const;

/** The `tabKey` argument, or null when it was not given. */
export function readTabKey(args: ToolArgs): string | null {
  const tabKey = args.optionalString('tabKey');
  if (tabKey === undefined) return null;
  if (!tabKey.trim()) throw new ToolError('"tabKey" must not be empty.');
  return tabKey;
}

/** A result's `tabKey`, present only when the call was about a tab. */
export function tabKeyResult(tabKey: string | null): { tabKey?: string } {
  return tabKey === null ? {} : { tabKey };
}

/** The tabs that hold fields: a prose or canvas tab may keep some it hides. */
export function fieldTabs(schema: ElementTypeSchema | null): TabSchema[] {
  return (schema?.tabs ?? []).filter(
    tab => worldbuildingTabType(tab) === 'fields'
  );
}

/** An element's metadata without the canvases of its tabs, which can be huge. */
export function metadataWithoutTabCanvases(
  element: Element
): Record<string, string> {
  const metadata = element.metadata ?? {};
  const canvasKeys = new Set(
    canvasIdsInMetadata(element.id, metadata)
      .filter(id => id !== element.id)
      .map(canvasMetadataKey)
  );
  return Object.fromEntries(
    Object.entries(metadata).filter(([key]) => !canvasKeys.has(key))
  );
}

/**
 * Refuse a tab the element does not have, or one of another type. Its own copy
 * of its template decides, or the shared one when it has none. The errors
 * follow the server's (`backend/src/mcp/tools/element-tabs.ts`).
 */
export function requireElementTab(
  injector: Injector,
  doc: Y.Doc,
  element: Element,
  tabKey: string,
  type: Exclude<WorldbuildingTabType, 'fields'>
): void {
  const copy = doc.getMap<unknown>('schema').get('snapshot') as
    ElementTypeSchema | undefined;
  const tabs =
    copy?.tabs ??
    injector.get(WorldbuildingService).getSchemaById(element.schemaId ?? '')
      ?.tabs ??
    [];
  const tab = tabs.find(t => t.key === tabKey);
  const found = tab && worldbuildingTabType(tab);
  if (found === type) return;

  const usable = tabs
    .filter(t => worldbuildingTabType(t) === type)
    .map(t => `"${t.key}"`);
  const choices =
    usable.length > 0
      ? `Its ${type} tabs: ${usable.join(', ')}.`
      : `It has no ${type} tabs. One added to the shared template reaches an existing element once it takes the template's update in the app.`;
  throw new ToolError(
    found
      ? `Tab "${tabKey}" of "${element.name}" is a ${found} tab, not a ${type} tab. ${choices}`
      : `"${element.name}" has no tab "${tabKey}". ${choices}`
  );
}
