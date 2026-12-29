/** Colours as `#rrggbb`, and whether one can be read on another. */

/** Contrast that WCAG 2 asks for between words and what is behind them. */
export const READABLE_CONTRAST = 4.5;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR.test(value);
}

function channels(color: string): number[] {
  return [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));
}

/** How bright a colour looks, from 0 to 1 (WCAG 2). */
export function luminance(color: string): number {
  const [red, green, blue] = channels(color).map((value) => {
    const part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** From 1, the same, to 21, black on white. */
export function contrast(one: string, other: string): number {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

export function isReadable(color: string, on: string): boolean {
  return contrast(color, on) >= READABLE_CONTRAST;
}

function mix(color: string, into: string, share: number): string {
  const from = channels(color);
  const parts = channels(into).map((value, i) =>
    Math.round(from[i] + (value - from[i]) * share)
      .toString(16)
      .padStart(2, '0'),
  );
  return `#${parts.join('')}`;
}

/** Black or white, whichever is easier to read on `background`. */
export function inkOn(background: string): string {
  return contrast('#000000', background) >= contrast('#ffffff', background) ? '#000000' : '#ffffff';
}

/**
 * White on a strong colour, black on a pale one. For the large, bold words of
 * buttons and name plates, which WCAG asks less contrast of.
 */
export function labelInkOn(background: string): string {
  return contrast('#ffffff', background) >= 3.5 ? '#ffffff' : '#000000';
}

/** `color`, made darker or lighter until it can be read on `background`. */
export function readableOn(color: string, background: string): string {
  const ink = inkOn(background);
  for (let share = 0; share < 1; share += 0.1) {
    const candidate = mix(color, ink, share);
    if (isReadable(candidate, background)) return candidate;
  }
  return ink;
}
