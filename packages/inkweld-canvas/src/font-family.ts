/** What every browser has a font for. These are not the names of fonts. */
export const GENERIC_FONT_FAMILIES: ReadonlySet<string> = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'math',
  'emoji',
  'fangsong',
]);

/** The names in a CSS font stack, as written. */
export function fontStackNames(family: string): string[] {
  return family
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

/**
 * The font of a text as CSS wants it. Every name is quoted: without quotes one
 * with a number in it, such as "Source Sans 3", makes the browser drop them
 * all. No space after a comma, which some readers take for a part of the name.
 */
export function cssFontFamily(family: string): string {
  return fontStackNames(family)
    .map((name) =>
      GENERIC_FONT_FAMILIES.has(name.toLowerCase())
        ? name
        : `'${name.replaceAll(/['"\\]/g, '')}'`,
    )
    .join(',');
}
