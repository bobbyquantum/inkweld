import { type TextStyle } from '@models/publish-style';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  leadingOf,
  numberOr,
  sideOf,
  typstColor,
  typstFont,
  typstLine,
  typstTextArgs,
  typstTextRules,
} from './typst-style';

describe('the styles of a plan in Typst', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    [2, 2],
    [0, 0],
    [-1.5, -1.5],
    [Number.NaN, 7],
    [Number.POSITIVE_INFINITY, 7],
    ['1); #panic(', 7],
    [undefined, 7],
  ])('takes %s for the number %s', (value, expected) => {
    expect(numberOr(value, 7)).toBe(expected);
  });

  it.each([
    [1, '0em'],
    [1.35, '0.35em'],
    [2, '1em'],
    [0.8, '-0.2em'],
    // The line height of a new plan.
    [undefined, '0.4em'],
    [Number.NaN, '0.4em'],
  ])('sets the lines of line height %s %s apart', (lineHeight, expected) => {
    expect(leadingOf({ lineHeight })).toBe(expected);
  });

  it.each([
    ['serifBook', 'fonts("EB Garamond")'],
    ['mono', 'fonts("Source Code Pro")'],
    [undefined, 'fonts("Source Serif 4")'],
    ['no such font', 'fonts("Source Serif 4")'],
  ])('sets the font %s in %s', (token, expected) => {
    expect(typstFont(token as TextStyle['font'])).toBe(expected);
  });

  it.each([
    ['#abc', '#abc'],
    ['#A1b2C3', '#A1b2C3'],
    ['#a1b2c380', '#a1b2c380'],
    ['', '#111111'],
    [42, '#111111'],
    [undefined, '#111111'],
    ['#12', '#111111'],
    ['#"); danger //', '#111111'],
  ])('reads the colour %s as %s', (color, expected) => {
    expect(typstColor(color)).toBe(`rgb("${expected}")`);
  });

  it('reads a colour that is given by its name, as a browser does', () => {
    let fill = '#000000';
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      get fillStyle() {
        return fill;
      },
      set fillStyle(value: string) {
        fill = value === 'crimson' ? '#dc143c' : value;
      },
    } as never);

    expect(typstColor('crimson')).toBe('rgb("#dc143c")');
  });

  it.each<[string, TextStyle, string]>([
    ['nothing', {}, ''],
    [
      'everything',
      {
        font: 'sansClean',
        fontSize: 11,
        weight: 'semibold',
        style: 'italic',
        color: '#123456',
        letterSpacing: 0.1,
      },
      'font: fonts("Source Sans 3"), size: 11pt, weight: "semibold", style: "italic", fill: rgb("#123456"), tracking: 0.1em',
    ],
    // What a style doesn't say, its text takes from the text around it. What it
    // does say, counts also within a bold or an italic one.
    [
      'the usual letters',
      { weight: 'normal', style: 'normal' },
      'weight: "regular", style: "normal"',
    ],
    ['capitals', { transform: 'uppercase' }, 'tracking: 0.05em'],
    ['dense capitals', { transform: 'uppercase', letterSpacing: 0 }, ''],
    ['a size of nothing', { fontSize: 0 }, ''],
    [
      'an unknown weight',
      { weight: '"900' as TextStyle['weight'] },
      'weight: "regular"',
    ],
  ])('gives the letters of %s', (_what, style, expected) => {
    expect(typstTextArgs(style)).toBe(expected);
  });

  it.each([
    // Where a line begins, also in a book from right to left.
    ['left', 'start'],
    ['center', 'center'],
    ['right', 'right'],
    ['justify', null],
    [undefined, null],
  ] as const)('puts text with the alignment %s to %s', (align, expected) => {
    expect(sideOf({ align })).toBe(expected);
  });

  describe('the rules of a text', () => {
    it('sets paragraphs apart by the space between two lines and a gap', () => {
      const [letters, paragraph, ...others] = typstTextRules(
        { fontSize: 11, lineHeight: 1.4, align: 'justify' },
        { gap: 6, indent: 1.5 }
      );

      expect(letters).toBe('set text(size: 11pt)');
      expect(paragraph).toBe(
        'set par(leading: 0.4em, spacing: 0.4em + 6pt, justify: true, first-line-indent: (amount: 1.5em, all: false))'
      );
      expect(others).toEqual([]);
    });

    it('has neither gap nor indent unless it is asked for them', () => {
      expect(typstTextRules({ lineHeight: 1, firstLineIndent: 2 })[1]).toBe(
        'set par(leading: 0em, spacing: 0em + 0pt, justify: false, first-line-indent: (amount: 0em, all: false))'
      );
    });

    it('puts all lines to the side of the style', () => {
      expect(typstTextRules({ align: 'right' })).toContain('set align(right)');
    });
  });

  describe('a line with a style of its own', () => {
    it.each<[string, TextStyle, string]>([
      ['as it is', {}, 'body'],
      ['in capitals', { transform: 'uppercase' }, 'upper(body)'],
      ['in small letters', { transform: 'lowercase' }, 'lower(body)'],
      ['indented', { firstLineIndent: 2 }, 'h(2em); body'],
    ])('is printed %s', (_how, style, expected) => {
      const rules = typstTextRules(style).join('; ');

      expect(typstLine(style, 'body')).toBe(`${rules}; ${expected}`);
    });

    it('lets the rules of its place count before those of its style', () => {
      const line = typstLine({ align: 'center' }, 'body', ['set align(side)']);

      expect(line).toMatch(/set align\(center\); set align\(side\); body$/);
    });
  });
});
