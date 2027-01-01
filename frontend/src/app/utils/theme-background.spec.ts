import { readFileSync } from 'node:fs';

import { type BackgroundSetting } from '@models/element-appearance';
import { describe, expect, it } from 'vitest';

import { contrastRatio, mixHex } from './color';
import { backgroundIn, type BackgroundTheme } from './theme-background';

/** The letters of the labels on a sheet, as the themes define them. */
const LABELS = (() => {
  const theme = readFileSync('src/themes/theme.scss', 'utf8');
  const tones = theme.slice(theme.indexOf('neutral-variant: ('));
  const tone = (n: number) =>
    new RegExp(String.raw`\b${n}: (#[0-9a-f]{6})`).exec(tones)?.[1] ?? '';
  return { light: tone(30), dark: tone(80) };
})();

const auto = (
  value: string,
  more: Partial<BackgroundSetting> = {}
): BackgroundSetting => ({ type: 'color', mode: 'auto', value, ...more });

describe('backgroundIn', () => {
  it.each([
    ['no setting', undefined],
    ['no colour yet', { type: 'color', mode: 'auto' }],
    [
      'a colour for the other theme',
      { type: 'color', mode: 'manual', dark: '#222222' },
    ],
    ['a colour that was removed', { type: 'color', mode: 'manual', light: '' }],
  ] satisfies [string, BackgroundSetting | undefined][])(
    'shows nothing with %s',
    (_, setting) => {
      expect(backgroundIn('light', setting)).toBeUndefined();
    }
  );

  it('leaves alone what was chosen for a theme', () => {
    const setting: BackgroundSetting = {
      type: 'color',
      mode: 'manual',
      light: '#112233',
      dark: '#ddeeff',
    };

    expect(backgroundIn('light', setting)).toBe('#112233');
    expect(backgroundIn('dark', setting)).toBe('#ddeeff');
  });

  it('lightens or darkens a colour by the square of its intensity', () => {
    // 25 of 100, unless the writer has moved the slider.
    expect(backgroundIn('light', auto('#ffcccc'))).toBe('#ffcfcf');
    expect(backgroundIn('dark', auto('#330000'))).toBe('#300000');

    expect(backgroundIn('light', auto('#ffcccc', { intensity: 50 }))).toBe(
      '#ffd9d9'
    );
    expect(backgroundIn('dark', auto('#330000', { intensity: 50 }))).toBe(
      '#260000'
    );
    expect(backgroundIn('light', auto('#ffcccc', { intensity: 0 }))).toBe(
      '#ffcccc'
    );
    expect(backgroundIn('light', auto('#ffcccc', { intensity: 100 }))).toBe(
      '#ffffff'
    );
  });

  it.each([
    ['light', '#000000'],
    ['light', '#1c0606'],
    ['light', '#764ba2'],
    ['light', '#ff0000'],
    ['light', '#0000ff'],
    ['dark', '#ffffff'],
    ['dark', '#ffe3c0'],
    ['dark', '#ffff00'],
    ['dark', '#808080'],
  ] satisfies [BackgroundTheme, string][])(
    'lets the labels of the %s theme be read on %s, and goes no further',
    (theme, color) => {
      for (const intensity of [undefined, 0, 25]) {
        const shown = backgroundIn(theme, auto(color, { intensity })) ?? '';

        const contrast = contrastRatio(shown, LABELS[theme]);
        expect(contrast).toBeGreaterThanOrEqual(4.5);
        expect(contrast).toBeLessThan(4.75);
      }
    }
  );

  it('goes as far as each colour of a gradient needs', () => {
    const gradient = auto('linear-gradient(160deg, #1c0606 0%, #ffe3c0 100%)', {
      type: 'gradient',
    });

    expect(backgroundIn('light', gradient)).toBe(
      'linear-gradient(160deg, #b9b2b2 0%, #ffe5c4 100%)'
    );
  });

  it('lets the labels be read between two colours of a gradient, too', () => {
    // A green and a pink with a grey between them, which is darker than both
    const shown = backgroundIn(
      'light',
      auto('linear-gradient(90deg, #00cc00, #ff33ff)', { type: 'gradient' })
    );

    const [green = '', pink = ''] = shown?.match(/#[0-9a-f]{6}/g) ?? [];
    const contrastAt = (share: number) =>
      contrastRatio(mixHex(green, pink, share), LABELS.light);
    const contrasts = Array.from({ length: 21 }, (_, n) => contrastAt(n / 20));
    expect(Math.min(...contrasts)).toBeGreaterThanOrEqual(4.49);
    expect(Math.min(...contrasts)).toBeLessThan(4.6);
    expect(Math.min(...contrasts)).toBeLessThan(
      Math.min(contrastAt(0), contrastAt(1))
    );
  });

  it('looks at each part of a gradient on its own', () => {
    const gradient = (...colors: string[]) =>
      backgroundIn(
        'light',
        auto(`linear-gradient(${colors.join(', ')})`, { type: 'gradient' })
      ) ?? '';
    const pair = gradient('#00cc00', '#ff33ff').slice(0, -1);

    // The white needs nothing, and a colour without a number tells nothing.
    expect(gradient('#00cc00', '#ff33ff', '#ffffff')).toBe(`${pair}, #ffffff)`);
    expect(gradient('#ddffee', '#12345', '#ffeedd')).toBe(
      'linear-gradient(#dfffef, #12345, #ffefdf)'
    );
  });

  it('returns a picture, and a colour it does not know, as they are', () => {
    expect(
      backgroundIn('light', auto('media://wood.jpg', { type: 'image' }))
    ).toBe('media://wood.jpg');
    expect(backgroundIn('light', auto('rebeccapurple'))).toBe('rebeccapurple');
  });
});
