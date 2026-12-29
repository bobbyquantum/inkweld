import {
  createNovelLook,
  designOf,
  NOVEL_FONT_IDS,
  NOVEL_THEMES,
} from '@inkweld/visual-novel';
import { describe, expect, it } from 'vitest';

import { fontFaceRule, fontStack, needsExtendedLetters } from '../fonts';
import { novel, p } from '../testing';
import { playerStyles } from '.';

describe('playerStyles', () => {
  it.each(NOVEL_THEMES)('is a style sheet of its own for %s', theme => {
    const css = playerStyles(theme);
    expect(css).toContain(`.vn[data-theme="${theme}"] {`);
    // Balanced, so that no rule swallows those after it.
    expect(css.split('{')).toHaveLength(css.split('}').length);
    expect(css).not.toMatch(/url\(|@import|https?:/);
  });

  it('defines every movement and property that it uses', () => {
    const css = NOVEL_THEMES.map(playerStyles).join('\n');
    const names = [
      ...css.matchAll(/animation(?:-name)?: (?!none)(vn-[\w-]+)/g),
    ].map(([, name]) => name);
    expect(names.length).toBeGreaterThan(5);
    for (const name of names) expect(css).toContain(`@keyframes ${name} `);
  });
});

describe('fonts', () => {
  it('has something to fall back on for every typeface', () => {
    for (const font of NOVEL_FONT_IDS) {
      expect(fontStack(font)).toMatch(/^"vn-[\w-]+", .*(serif|mono|cursive)/);
    }
  });

  it('keeps the second file for the letters that only it has', () => {
    const { textFont } = designOf(createNovelLook());
    const rule = (subset: 'latin' | 'latin-ext') =>
      fontFaceRule({ font: textFont, subset, weight: 400 }, 'data:x');
    expect(rule('latin')).not.toContain('unicode-range');
    expect(rule('latin-ext')).toContain('unicode-range:U+0100');
  });

  it('knows when a story needs that file', () => {
    const needs = (text: string) =>
      needsExtendedLetters(novel({ a: [p(text)] }).story);
    expect(needs('Café “œuvre” — naïve…')).toBe(false);
    expect(needs('Łódź')).toBe(true);
    expect(needs('Erdős')).toBe(true);
  });
});
