import { worldbuildingTabType } from '@inkweld/project-library';
import type {
  ElementTypeSchema,
  FieldSchema,
  TabSchema,
} from '@models/schema-types';

/**
 * Merge an element's customised schema copy with the current shared project
 * schema ("update from shared schema", whole-schema apply).
 *
 * Rules:
 * - The shared schema wins for every tab and field present in both, matched
 *   by key. Local label/icon tweaks on shared items are overwritten.
 * - Local-only tabs (key not in shared) are appended after the shared tabs.
 * - Local-only fields inside a shared tab are appended to that tab. When the
 *   shared tab now holds prose or a canvas, which show no fields, they get a
 *   fields tab of their own after it.
 * - Nothing here touches element data; a field that the shared schema
 *   removed simply stops being shown, its value stays in the element doc.
 *
 * The result carries the shared schema's `version` so the element copy
 * records which shared revision it was last aligned to.
 */
export function mergeElementSchema(
  local: ElementTypeSchema,
  shared: ElementTypeSchema
): ElementTypeSchema {
  const merged: ElementTypeSchema = structuredClone(shared);
  const sharedTabsByKey = new Map(merged.tabs.map(tab => [tab.key, tab]));

  for (const localTab of local.tabs) {
    const sharedTab = sharedTabsByKey.get(localTab.key);
    if (!sharedTab) {
      merged.tabs.push(structuredClone(localTab));
      continue;
    }
    const kept = localOnlyFieldsOf(localTab, sharedTab, shared).map(field =>
      structuredClone(field)
    );
    if (kept.length === 0) continue;
    if (worldbuildingTabType(sharedTab) === 'fields') {
      sharedTab.fields = [...(sharedTab.fields ?? []), ...kept];
    } else {
      merged.tabs.splice(merged.tabs.indexOf(sharedTab) + 1, 0, {
        key: unusedTabKey(`${localTab.key}-fields`, [
          ...merged.tabs,
          ...local.tabs,
        ]),
        label: localTab.label,
        ...(localTab.icon && { icon: localTab.icon }),
        ...(sharedTab.order !== undefined && { order: sharedTab.order }),
        fields: kept,
      });
    }
  }

  merged.updatedAt = new Date().toISOString();
  return merged;
}

/**
 * The fields of a tab that only the element's copy has. A field whose tab
 * became prose or a canvas counts as shared wherever the template moved it.
 */
function localOnlyFieldsOf(
  localTab: TabSchema,
  sharedTab: TabSchema,
  shared: ElementTypeSchema
): FieldSchema[] {
  const tabs =
    worldbuildingTabType(sharedTab) === 'fields' ? [sharedTab] : shared.tabs;
  const sharedKeys = new Set(
    tabs.flatMap(tab => (tab.fields ?? []).map(field => field.key))
  );
  return (localTab.fields ?? []).filter(field => !sharedKeys.has(field.key));
}

/** `key`, numbered when a tab has it already. */
function unusedTabKey(key: string, tabs: TabSchema[]): string {
  const used = new Set(tabs.map(tab => tab.key));
  if (!used.has(key)) return key;
  let n = 2;
  while (used.has(`${key}-${n}`)) n++;
  return `${key}-${n}`;
}

/** What only the element's copy of a schema has, for confirmations. */
export interface SchemaMergeSummary {
  localOnlyTabs: string[];
  /** As "Tab · Field" */
  localOnlyFields: string[];
  /** Prose and canvas tabs that hold something else in the shared schema. */
  retypedTabs: string[];
}

/**
 * Describe what the shared schema lacks. {@link mergeElementSchema} keeps it;
 * replacing the copy with the shared schema removes it.
 */
export function summariseLocalAdditions(
  local: ElementTypeSchema,
  shared: ElementTypeSchema
): SchemaMergeSummary {
  const sharedTabsByKey = new Map<string, TabSchema>(
    shared.tabs.map(tab => [tab.key, tab])
  );
  const localOnlyTabs: string[] = [];
  const localOnlyFields: string[] = [];
  const retypedTabs: string[] = [];

  for (const localTab of local.tabs) {
    const sharedTab = sharedTabsByKey.get(localTab.key);
    if (!sharedTab) {
      localOnlyTabs.push(localTab.label);
      continue;
    }
    const type = worldbuildingTabType(localTab);
    if (type !== 'fields' && type !== worldbuildingTabType(sharedTab)) {
      retypedTabs.push(localTab.label);
    }
    for (const field of localOnlyFieldsOf(localTab, sharedTab, shared)) {
      localOnlyFields.push(`${localTab.label} · ${field.label}`);
    }
  }

  return { localOnlyTabs, localOnlyFields, retypedTabs };
}
