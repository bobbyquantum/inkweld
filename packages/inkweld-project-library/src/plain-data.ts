/** Comparing and copying plain data: what can be stored as one JSON value. */

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  // Not `=== Object.prototype`: structuredClone can return objects of another
  // realm (in tests), whose own Object.prototype still ends the chain.
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}

/**
 * Whether lists and objects are nested in `value` more than `limit` deep. Not
 * recursive, so that any depth can be measured.
 */
export function isDeeperThan(value: unknown, limit: number): boolean {
  const pending = [{ value, depth: 1 }];
  for (let next = pending.pop(); next; next = pending.pop()) {
    if (typeof next.value !== 'object' || next.value === null) continue;
    if (next.depth > limit) return true;
    const depth = next.depth + 1;
    for (const child of Object.values(next.value) as unknown[]) {
      if (typeof child === 'object') pending.push({ value: child, depth });
    }
  }
  return false;
}

/** A deep copy of plain data. Anything else (a nested Y type) is kept as is. */
export function copyPlain<T>(value: T): T {
  if (Array.isArray(value)) return value.map(copyPlain) as T;
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, child]) => [name, copyPlain(child)]),
  ) as T;
}

/** Deep equality of plain data; a property set to undefined counts as absent. */
export function sameContent(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return (
      a.length === b.length &&
      a.every((item, index) => sameContent(item, b[index]))
    );
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...names].every((name) => sameContent(a[name], b[name]));
}
