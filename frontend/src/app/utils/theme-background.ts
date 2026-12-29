import { type BackgroundSetting } from '@models/element-appearance';

import { adjustHex, contrastRatio, mapGradientColors } from './color';

/** Printed pages and published web pages look like the light one. */
export type BackgroundTheme = 'light' | 'dark';

/** The letters that stand out least in each theme, those of the labels. */
const LETTERS: Record<BackgroundTheme, string> = {
  light: '#3f484a',
  dark: '#bfc8ca',
};

/** What small letters need to be read (WCAG 2, level AA). */
const LEAST_CONTRAST = 4.5;

/**
 * What a background shows in a theme: a colour, a gradient or the address of a
 * picture, or undefined when it has none for this theme.
 *
 * In manual mode the writer has chosen it for the theme. In auto mode a colour
 * is lightened for the light theme or darkened for the dark one: by the square
 * of its intensity, and as much further as the letters on it need. Whatever
 * isn't a hex colour stays: a picture gets a veil from whoever shows it.
 */
export function backgroundIn(
  theme: BackgroundTheme,
  setting: BackgroundSetting | undefined
): string | undefined {
  if (setting?.mode === 'manual') return setting[theme] || undefined;
  const value = setting?.value;
  if (!value) return undefined;

  const least = ((setting.intensity ?? 25) / 100) ** 2;
  const fit = (color: string) => fitColor(color, least, theme) ?? color;
  return setting.type === 'gradient'
    ? mapGradientColors(value, fit)
    : fit(value);
}

function fitColor(
  color: string,
  least: number,
  theme: BackgroundTheme
): string | null {
  const direction = theme === 'light' ? 1 : -1;
  let share = least;
  let fitted = adjustHex(color, direction * share);
  while (
    fitted &&
    share < 1 &&
    contrastRatio(fitted, LETTERS[theme]) < LEAST_CONTRAST
  ) {
    share = Math.min(share + 0.01, 1);
    fitted = adjustHex(color, direction * share);
  }
  return fitted;
}
