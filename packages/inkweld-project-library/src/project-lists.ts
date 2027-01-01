/**
 * The pinned elements and the home page of a project, which people put
 * together piece by piece.
 *
 * Each is one JSON text in the `projectMeta` Y.Map. Of two texts that two
 * devices store before they have synced, the map keeps one, and nothing is
 * left of the other. So each is also a row of the `projectLists` array, where
 * what both devices did counts (`rows.ts`).
 *
 * The text is still written, for builds from before this module. It ends with
 * a space, and theirs doesn't. So a text without one was stored by such a
 * build after the row was, and is what counts.
 *
 * No dependencies: the map is described structurally, and a `Y.Map` fits.
 */

import { sameContent } from './plain-data';
import { readRows, type RowArray, writeRow } from './rows';

/** Name of the top-level `Y.Array` of the elements document with these rows. */
export const PROJECT_LISTS_KEY = 'projectLists';

/** The keys of `projectMeta` that are stored this way. */
export const PROJECT_LIST_NAMES = ['pinnedElementIds', 'homePage'] as const;

export type ProjectListName = (typeof PROJECT_LIST_NAMES)[number];

/** One row of the array: what the JSON text of the same name holds. */
export interface ProjectListRow {
  id: string;
  value: unknown;
}

/** The parts of a `Y.Map` used here. */
export interface ProjectMetaMap {
  get(key: string): unknown;
  set(key: string, text: string): unknown;
}

/** At the end of a text that was stored together with its row. */
const WITH_ROW = ' ';

/** What is stored under `name`, or undefined if nothing (valid) is. */
export function readProjectList(
  meta: Pick<ProjectMetaMap, 'get'>,
  rows: Pick<RowArray<ProjectListRow>, 'toArray'>,
  name: ProjectListName,
): unknown {
  const text = meta.get(name);
  if (typeof text !== 'string') return undefined;
  const row = text.endsWith(WITH_ROW)
    ? readRows(rows).find(({ id }) => id === name)
    : undefined;
  return (row ? row.value : parse(text)) ?? undefined;
}

/**
 * Store `value` under `name`; undefined for nothing. Notes only what differs
 * from what is there, or from `initial`: what people see while nothing is
 * stored. Call inside a transaction.
 */
export function writeProjectList(
  meta: ProjectMetaMap,
  rows: RowArray<ProjectListRow>,
  name: ProjectListName,
  value: unknown,
  initial: unknown = null,
): void {
  // First what is there, if only the text has it. Then the row can say what
  // was changed.
  const stored = readProjectList(meta, rows, name);
  if (stored === undefined && sameContent(value ?? null, initial)) return;
  const before = stored ?? initial;
  writeRow(rows, { id: name, value: before });
  writeRow(rows, { id: name, value: value ?? null });
  const text = JSON.stringify(value ?? null) + WITH_ROW;
  if (meta.get(name) !== text) meta.set(name, text);
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
