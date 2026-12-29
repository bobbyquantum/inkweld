import { describe, expect, it } from 'vitest';

import {
  contrast,
  createNovelLook,
  designOf,
  fontFilesOf,
  inkOn,
  isReadable,
  NOVEL_FONT_IDS,
  NOVEL_THEME_DESIGNS,
  NOVEL_THEMES,
  type NovelLook,
  readableOn,
  readNovelLook,
} from '../src';

const lookOf = (theme: NovelLook['theme'], own: Partial<NovelLook> = {}) => ({
  ...createNovelLook(theme),
  ...own,
});

describe('novel look', () => {
  it.each(NOVEL_THEMES)('gives the design of %s, with words that can be read', (theme) => {
    const { description, ...design } = NOVEL_THEME_DESIGNS[theme];
    expect(description).not.toBe('');
    expect(designOf(createNovelLook(theme))).toEqual({ ...design, theme });
    expect(isReadable(design.textColor, design.boxColor)).toBe(true);
  });

  it('lets the author differ from the theme', () => {
    const own = {
      layout: 'scroll',
      textFont: 'vt323',
      accent: '#123456',
      boxOpacity: 0,
      effects: false,
    } as const;
    expect(designOf(lookOf('horror', own))).toEqual({
      ...designOf(createNovelLook('horror')),
      ...own,
    });
    expect(designOf(lookOf('plain', { effects: true })).effects).toBe(false);
  });

  it('keeps the words readable on another box, unless their colour is chosen', () => {
    const boxColor = '#101010';
    expect(designOf(lookOf('plain', { boxColor })).textColor).toBe('#ffffff');
    expect(designOf(lookOf('plain', { boxColor, textColor: '#222222' })).textColor).toBe('#222222');
    expect(designOf(lookOf('plain', { boxColor: '#fff8e0' })).textColor).toBe(
      NOVEL_THEME_DESIGNS.plain.textColor,
    );
  });

  it('leaves to the theme what it cannot read', () => {
    expect(readNovelLook({})).toEqual(createNovelLook());
    expect(
      readNovelLook({
        theme: 'from the future',
        layout: 'cube',
        titleFont: 'wingdings',
        pageColor: 'red',
        boxOpacity: 300,
        choices: 4,
        effects: 'yes',
      }),
    ).toEqual(createNovelLook());
    const own = lookOf('comic', { boxOpacity: 55, boxPosition: 'side', titleFont: 'anton' });
    expect(readNovelLook({ ...own })).toEqual(own);
  });

  it('names only the font files that a design uses', () => {
    const names = (design: ReturnType<typeof designOf>, extended = false) =>
      fontFilesOf(design, extended).map(({ font, subset, weight }) => `${font}-${subset}-${weight}`);
    expect(names(designOf(createNovelLook('plain')))).toEqual([
      'nunito-latin-400',
      'nunito-latin-700',
    ]);
    expect(names(designOf(createNovelLook('cyberpunk')), true)).toEqual([
      'chakra-petch-latin-400',
      'chakra-petch-latin-700',
      'chakra-petch-latin-ext-400',
      'chakra-petch-latin-ext-700',
      'orbitron-latin-700',
    ]);
    expect(new Set(NOVEL_FONT_IDS).size).toBe(NOVEL_FONT_IDS.length);
  });
});

describe('colours', () => {
  it('measures contrast as WCAG does', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21);
    expect(contrast('#777777', '#777777')).toBe(1);
  });

  it('picks an ink, and moves a colour towards it no further than needed', () => {
    expect(inkOn('#ffe600')).toBe('#000000');
    expect(inkOn('#1c3685')).toBe('#ffffff');
    expect(readableOn('#b8341c', '#ffffff')).toBe('#b8341c');
    for (const background of ['#ffffff', '#000000', '#808080', '#ffd21f']) {
      expect(isReadable(readableOn('#ffd45e', background), background)).toBe(true);
    }
  });
});
