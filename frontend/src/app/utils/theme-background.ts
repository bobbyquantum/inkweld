import { type BackgroundSetting } from '@models/element-appearance';

import {
  adjustHex,
  changeGradientColors,
  contrastRatio,
  mixHex,
} from './color';

/** Printed pages and published web pages look like the light one. */
export type BackgroundTheme = 'light' | 'dark';

/** The letters that stand out least in each theme, those of the labels. */
const LETTERS: Record<BackgroundTheme, string> = {
  light: '#3f484a',
  dark: '#bfc8ca',
};

/** What small letters need to be read (WCAG 2, level AA). */
const LEAST_CONTRAST = 4.5;

/** Where the way from one colour of a gradient to the next is looked at. */
const PLACES = Array.from({ length: 11 }, (_, index) => index / 10);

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
  const fit = (colors: readonly string[]) => fitColors(colors, least, theme);
  return setting.type === 'gradient'
    ? changeGradientColors(value, fit)
    : fit([value])[0];
}

/**
 * Lightens or darkens colours until letters can be read on each of them, and in
 * a gradient also on the way from one to the next. Between a green and a pink
 * lies a grey that is darker than both.
 */
function fitColors(
  colors: readonly string[],
  least: number,
  theme: BackgroundTheme
): string[] {
  const direction = theme === 'light' ? 1 : -1;
  const shares = colors.map(() => least);
  const fitted = (index: number) =>
    adjustHex(colors[index], direction * shares[index]);
  const fit = (...indexes: number[]) => {
    while (
      !isReadable(
        indexes.map(index => fitted(index)),
        LETTERS[theme]
      ) &&
      indexes.some(index => shares[index] < 1)
    ) {
      for (const index of indexes) {
        shares[index] = Math.min(shares[index] + 0.01, 1);
      }
    }
  };
  colors.forEach((_, index) => fit(index));
  colors.slice(1).forEach((_, index) => fit(index, index + 1));
  return colors.map((color, index) => fitted(index) ?? color);
}

/** Whether letters can be read on a colour, or from one to another. */
function isReadable(
  [one, other]: readonly (string | null)[],
  letters: string
): boolean {
  // Of a colour that isn't a hex one nothing is known.
  if (one === null || other === null) return true;
  const colors = other ? PLACES.map(place => mixHex(one, other, place)) : [one];
  return colors.every(color => contrastRatio(color, letters) >= LEAST_CONTRAST);
}
