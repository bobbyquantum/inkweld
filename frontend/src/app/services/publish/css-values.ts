/**
 * Checks of the values that a plan or a document brings into a style sheet.
 * Everybody who works on a project can write them, so whatever isn't what it
 * should be is left out: nothing of it may end a rule and begin another one.
 */

/** A finite number. */
export function cssNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

/** A hex colour, the name of one, or one from `rgb()` or `hsl()`. */
export function cssColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const color = value.trim();
  return /^(?:#[0-9a-f]{3,8}|[a-z]{3,30}|(?:rgb|hsl)a?\([-+\d.,%\s/]+\))$/i.test(
    color
  )
    ? color
    : undefined;
}

/** A gradient of colours, without quotation marks, addresses and semicolons. */
export function cssGradient(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const gradient = value.trim();
  return /^(?:repeating-)?(?:linear|radial|conic)-gradient\(/i.test(gradient) &&
    /^[\w\s,.%#()/-]+$/.test(gradient) &&
    !/url\s*\(/i.test(gradient)
    ? gradient
    : undefined;
}
