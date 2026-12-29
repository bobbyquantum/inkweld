/**
 * Color helpers for the worldbuilding appearance pickers.
 */

/** Normalise a hex color (with or without leading #) to `#rrggbb`. */
export function normalizeHex(input: string): string | null {
  let hex = input.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    hex = hex
      .split('')
      .map(c => c + c)
      .join('');
  }
  if (!/^[0-9a-f]{6}$/i.test(hex)) return null;
  return `#${hex.toLowerCase()}`;
}

/**
 * Lighten or darken a hex colour by a fixed amount.
 *
 * `amount` is a signed fraction of the way toward white (positive) or black
 * (negative). Returns `null` for invalid input.
 */
export function adjustHex(input: string, amount: number): string | null {
  const hex = normalizeHex(input);
  if (!hex) return null;
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const channel = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16);
  const mix = (c: number) =>
    amount >= 0 ? clamp(c + (255 - c) * amount) : clamp(c + c * amount);
  const toHex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${toHex(mix(channel(1)))}${toHex(mix(channel(3)))}${toHex(
    mix(channel(5))
  )}`;
}

/**
 * Change every hex colour stop in a CSS `linear-gradient(...)` string. Non-hex
 * colours (rgb/hsl/named) are left untouched. Returns the original string when
 * it is not a linear gradient or contains no hex stops.
 */
export function mapGradientColors(
  input: string,
  change: (color: string) => string
): string {
  const trimmed = input.trim();
  if (!/^linear-gradient\(/i.test(trimmed) || !trimmed.endsWith(')')) {
    return input;
  }
  return trimmed.replaceAll(/#[0-9a-f]{3,8}\b/gi, change);
}

/** How bright a `#rrggbb` colour is to the eye: 0 for black, 1 for white. */
function luminance(hex: string): number {
  const linear = (i: number) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
}

/** The WCAG contrast ratio of two `#rrggbb` colours, from 1 to 21. */
export function contrastRatio(one: string, other: string): number {
  const [a, b] = [luminance(one) + 0.05, luminance(other) + 0.05];
  return Math.max(a, b) / Math.min(a, b);
}

/**
 * Any CSS colour (`black`, `rgb(…)`, `hsl(…)`) as `#rrggbb`, leaving out its
 * transparency. Null when the browser doesn't know it.
 */
export function cssColorToHex(input: string): string | null {
  const hex = normalizeHex(input);
  if (hex) return hex;
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return null;
  // A value it can't read leaves the fill as it was, so try from two others
  const read = (from: string) => {
    context.fillStyle = from;
    context.fillStyle = input;
    return String(context.fillStyle);
  };
  const parsed = read('#000000');
  if (parsed !== read('#ffffff')) return null;
  const rgb = /^rgba?\((\d+), (\d+), (\d+)/.exec(parsed);
  if (!rgb) return normalizeHex(parsed);
  return `#${rgb
    .slice(1)
    .map(channel => Number(channel).toString(16).padStart(2, '0'))
    .join('')}`;
}

/**
 * Black or white text for the given CSS colour: whichever has the higher
 * WCAG contrast ratio, so it is at least 4.5 to 1 on any background.
 */
export function contrastText(background: string): '#000000' | '#ffffff' {
  const hex = cssColorToHex(background ?? '');
  if (!hex) return '#000000';
  // Where (1 + 0.05) / (L + 0.05) equals (L + 0.05) / (0 + 0.05)
  return luminance(hex) > 0.179 ? '#000000' : '#ffffff';
}
