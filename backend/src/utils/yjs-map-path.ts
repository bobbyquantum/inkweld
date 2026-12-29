/**
 * Dotted-path writes into a Y.Map, shared by the Bun MCP runtime and the
 * project Durable Object's `POST /api/document` path updates.
 *
 * Worldbuilding templates key nested fields with a dot (`description.terrain`)
 * and the frontend stores them as a nested Y.Map (`description` → `terrain`).
 * Writing a dotted path therefore has to create any missing parent as a Y.Map;
 * elements created outside the UI may not have the parent yet.
 */
import type * as Y from 'yjs';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && value.constructor === Object;
}

// Build parents with the root's own Y.Map class: the document may come from a
// different yjs copy than this module (y-durableobjects bundles its own), and
// Yjs rejects types from another copy as "Unexpected content type".
function yMapClass(root: Y.Map<unknown>): new () => Y.Map<unknown> {
  return root.constructor as new () => Y.Map<unknown>;
}

/**
 * Why `value` can't be written at `parts` below `root`, or null when it can:
 *
 * - a parent holds a value other than a map or plain object (e.g. a legacy text
 *   field `description` when writing `description.terrain`);
 * - nested values are stored there, and `value` isn't an object: it would take
 *   the place of all of them (e.g. text for `personality`, which holds
 *   `personality.traits` and others).
 *
 * `yMapUpdatesConflict` checks a whole batch.
 */
export function yMapPathConflict(
  root: Y.Map<unknown>,
  parts: string[],
  value: unknown
): string | null {
  if (parts.length === 0) return 'Empty path';
  const YMap = yMapClass(root);
  let existing: unknown = root;
  for (const [i, part] of parts.entries()) {
    if (existing === undefined || existing === null) return null;
    if (!(existing instanceof YMap) && !isPlainObject(existing)) {
      return `Cannot write "${parts.join('.')}": "${parts.slice(0, i).join('.')}" holds a ${typeof existing} value, not a nested object`;
    }
    existing = existing instanceof YMap ? existing.get(part) : existing[part];
  }

  if (isPlainObject(value)) return null;
  let nested: string[] = [];
  if (existing instanceof YMap) nested = [...existing.keys()];
  else if (isPlainObject(existing)) nested = Object.keys(existing);
  if (nested.length === 0) return null;
  return `Cannot write "${parts.join('.')}": it holds nested values that would be lost (${nested.join(', ')}). Write those instead`;
}

/** Values to write below one root map, by dotted path. */
export type YMapUpdate = { path: string; value: unknown };

/**
 * Why `updates` can't all be written below `root`, or null when they can. Check
 * before the transaction, so that a batch is never half applied: next to what
 * is stored, one update can stand in the way of another (`group` as text and
 * `group.child` in the same batch).
 */
export function yMapUpdatesConflict(root: Y.Map<unknown>, updates: YMapUpdate[]): string | null {
  for (const { path, value } of updates) {
    const conflict = yMapPathConflict(root, path.split('.'), value);
    if (conflict) return conflict;
    const nested = updates.find((other) => other.path.startsWith(`${path}.`));
    if (nested && !isPlainObject(value)) {
      return `Cannot write both "${path}" and "${nested.path}": only an object can hold nested values`;
    }
  }
  return null;
}

/**
 * Set `value` at `parts` below `root`, creating intermediate Y.Maps as needed.
 *
 * A parent stored as a plain object (an older MCP write of a whole nested
 * object) is upgraded to a Y.Map holding the same entries. A parent holding
 * any other value is never overwritten, nor are nested values by one that
 * isn't an object, since that would lose data: this throws instead (see
 * `yMapPathConflict`).
 */
export function setYMapPath(root: Y.Map<unknown>, parts: string[], value: unknown): void {
  const conflict = yMapPathConflict(root, parts, value);
  if (conflict) throw new Error(conflict);
  const YMap = yMapClass(root);

  let container = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    const existing = container.get(key);
    if (existing instanceof YMap) {
      container = existing;
      continue;
    }
    const child = new YMap();
    container.set(key, child);
    if (isPlainObject(existing)) {
      for (const [k, v] of Object.entries(existing)) child.set(k, v);
    }
    container = child;
  }
  container.set(parts.at(-1) as string, value);
}

/**
 * Delete the value at `parts` below `root`. A parent stored as a plain object
 * (an older MCP write) is rewritten without the key. Returns whether anything
 * was deleted; a path that isn't there is left alone.
 */
export function deleteYMapPath(root: Y.Map<unknown>, parts: string[]): boolean {
  if (parts.length === 0) return false;
  const YMap = yMapClass(root);
  let container: Y.Map<unknown> = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const existing = container.get(parts[i]);
    if (existing instanceof YMap) {
      container = existing;
      continue;
    }
    if (!isPlainObject(existing)) return false;
    const rest = parts.slice(i + 1);
    const copy = withoutPlainPath(existing, rest);
    if (copy === null) return false;
    container.set(parts[i], copy);
    return true;
  }
  const key = parts.at(-1) as string;
  if (!container.has(key)) return false;
  container.delete(key);
  return true;
}

/** A copy of `value` without the entry at `parts`, or null when it has none. */
function withoutPlainPath(
  value: Record<string, unknown>,
  parts: string[]
): Record<string, unknown> | null {
  const [head, ...rest] = parts;
  if (!(head in value)) return null;
  if (rest.length === 0) {
    const { [head]: _removed, ...kept } = value;
    return kept;
  }
  const child = value[head];
  if (!isPlainObject(child)) return null;
  const childCopy = withoutPlainPath(child, rest);
  return childCopy === null ? null : { ...value, [head]: childCopy };
}

/**
 * Expand worldbuilding-map updates into dotted paths, the way the frontend
 * saves them: a dotted key addresses a nested field, and a plain-object value
 * merges into the nested map one level deep instead of replacing it.
 */
export function expandWorldbuildingPaths(
  updates: Record<string, unknown>
): Array<{ path: string; value: unknown }> {
  const paths: Array<{ path: string; value: unknown }> = [];
  for (const [key, value] of Object.entries(updates)) {
    if (isPlainObject(value)) {
      for (const [childKey, childValue] of Object.entries(value)) {
        paths.push({ path: `${key}.${childKey}`, value: childValue });
      }
    } else {
      paths.push({ path: key, value });
    }
  }
  return paths;
}

/** Flatten a nested plain object into dotted leaf paths (for identity `appearance`). */
export function flattenToPaths(
  value: Record<string, unknown>,
  prefix = ''
): Array<{ path: string; value: unknown }> {
  const paths: Array<{ path: string; value: unknown }> = [];
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(child)) paths.push(...flattenToPaths(child, path));
    else paths.push({ path, value: child });
  }
  return paths;
}
