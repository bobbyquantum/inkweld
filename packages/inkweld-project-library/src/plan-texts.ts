/**
 * What people type into the front and back matter of a publish plan (a
 * dedication, the acknowledgments, ...), stored apart from the plan.
 *
 * A plan is one row of the `publishPlans` array (`rows.ts`), written as a
 * whole. Of two changes made to it at the same moment, or while one device was
 * offline, only one survives. That is bearable for a setting, but a page that
 * somebody wrote must not disappear because another device switched the cover
 * off. So each of these texts is an entry of its own in the `planTexts` Y.Map
 * of the elements document, and its row is stored without it: changing a
 * setting leaves the texts alone, and typing leaves the settings alone.
 *
 * Callers don't see the difference. `readPlanRows` hands out whole plans and
 * `writePlanRows` takes whole plans.
 *
 * A text that only the row has was typed before they were stored apart. It
 * counts, and stays there, until somebody changes it.
 *
 * No dependencies: the map is described structurally, and a `Y.Map` fits.
 */

import { readRows, type RowArray, rowId, sameContent, writeRows } from './rows';

/** Name of the top-level `Y.Map` of the elements document with these texts. */
export const PLAN_TEXTS_MAP_KEY = 'planTexts';

/** The parts of a `Y.Map` used here. */
export interface PlanTextMap {
  get(key: string): unknown;
  set(key: string, text: string): unknown;
  delete(key: string): void;
}

/** One entry of a plan: a page of front or back matter, a chapter, ... */
type PlanItem = Record<string, unknown>;

/** What a page of front or back matter holds in words. */
const TEXT_FIELDS = ['customTitle', 'customContent'] as const;

function itemsOf(plan: unknown): PlanItem[] {
  const items = (plan as { items?: unknown } | null | undefined)?.items;
  return Array.isArray(items) ? (items as PlanItem[]) : [];
}

/** The texts an item can have, and the key of each in the map. */
function textFields(
  plan: unknown,
  item: PlanItem,
): { field: (typeof TEXT_FIELDS)[number]; key: string }[] {
  const planId = rowId(plan);
  const itemId = rowId(item);
  // Nothing to find the text by again: it stays in the row.
  if (!planId || !itemId) return [];
  return TEXT_FIELDS.map((field) => ({
    field,
    key: `${planId}/${itemId}/${field}`,
  }));
}

/** A stored plan with the texts of its pages. */
export function withPlanTexts<P>(plan: P, texts: Pick<PlanTextMap, 'get'>): P {
  if (itemsOf(plan).length === 0) return plan;
  const items = itemsOf(plan).map((item) => {
    const whole = { ...item };
    for (const { field, key } of textFields(plan, item)) {
      const text = texts.get(key);
      if (typeof text === 'string') whole[field] = text;
    }
    return whole;
  });
  return { ...plan, items };
}

/** Like `readRows`, for `publishPlans`. */
export function readPlanRows<P>(
  rows: Pick<RowArray<P>, 'toArray'>,
  texts: Pick<PlanTextMap, 'get'>,
): P[] {
  return readRows(rows).map((plan) => withPlanTexts(plan, texts));
}

/**
 * Like `writeRows`, for `publishPlans`. Writes only the texts that changed,
 * and a row only when something else changed too. When the plan was changed
 * doesn't count as something else. Call inside a transaction.
 */
export function writePlanRows<P>(
  rows: RowArray<P>,
  texts: PlanTextMap,
  plans: readonly P[],
): void {
  const stored = readRows(rows);
  const storedById = new Map(stored.map((plan) => [rowId(plan), plan]));
  const next = plans.map((plan) => {
    const before = storedById.get(rowId(plan));
    const row = moveTexts(plan, before, texts);
    return before && sameSettings(before, row) ? before : row;
  });

  const kept = textKeys(plans);
  for (const key of textKeys(stored)) {
    if (!kept.has(key) && texts.get(key) !== undefined) texts.delete(key);
  }
  writeRows(rows, next);
}

/** `plan` as its row is stored. Its texts go into the map if they changed. */
function moveTexts<P>(plan: P, before: P | undefined, texts: PlanTextMap): P {
  if (itemsOf(plan).length === 0) return plan;
  const itemsBefore = new Map(
    itemsOf(before).map((item) => [rowId(item), item]),
  );
  const items = itemsOf(plan).map((item) => {
    const bare = { ...item };
    for (const { field, key } of textFields(plan, item)) {
      const text = item[field];
      if (typeof text !== 'string') continue;
      const held = texts.get(key);
      const onlyInRow =
        held === undefined && itemsBefore.get(rowId(item))?.[field] === text;
      if (onlyInRow) continue;
      if (held !== text) texts.set(key, text);
      delete bare[field];
    }
    return bare;
  });
  return { ...plan, items };
}

/** The keys of every text that `plans` can have. */
function textKeys(plans: readonly unknown[]): Set<string> {
  return new Set(
    plans.flatMap((plan) =>
      itemsOf(plan).flatMap((item) =>
        textFields(plan, item).map(({ key }) => key),
      ),
    ),
  );
}

function sameSettings(a: unknown, b: unknown): boolean {
  return sameContent(
    { ...(a as object), updatedAt: null },
    { ...(b as object), updatedAt: null },
  );
}
