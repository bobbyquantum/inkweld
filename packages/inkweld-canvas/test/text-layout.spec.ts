import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  canvasTextFont,
  type CanvasTextLayoutInput,
  cssFont,
  estimateTextSize,
  layoutCanvasText,
  type TextMeasurer,
  widestWord,
} from '../src/text-layout';

/** Every character is 10 wide, which makes the expected breaks easy to see. */
const measure: TextMeasurer = (text) => ({
  width: Array.from(text).length * 10,
  ascent: 16,
  descent: 4,
});

const input: CanvasTextLayoutInput = {
  text: 'one two three',
  fontSize: 20,
  fontFamily: 'Lato',
  fontStyle: 'normal',
  width: 0,
};

const lines = (overrides: Partial<CanvasTextLayoutInput>): string[] =>
  layoutCanvasText({ ...input, ...overrides }, measure).lines.map(
    (line) => line.text,
  );

describe('layoutCanvasText', () => {
  it('keeps one line without a width, and is as wide as it', () => {
    const layout = layoutCanvasText(input, measure);
    expect(layout.lines).toEqual([{ text: 'one two three', width: 130 }]);
    expect(layout.width).toBe(130);
    expect(layout.height).toBe(20);
  });

  it('wraps at the last space that fits', () => {
    expect(lines({ width: 80 })).toEqual(['one two', 'three']);
  });

  it('keeps the fixed width, however short the lines', () => {
    expect(layoutCanvasText({ ...input, width: 80 }, measure).width).toBe(80);
  });

  it('does not wrap text that fits', () => {
    expect(lines({ width: 130 })).toEqual(['one two three']);
  });

  it('wraps after a dash', () => {
    expect(lines({ text: 'well-known', width: 60 })).toEqual([
      'well-',
      'known',
    ]);
  });

  it('keeps a dash out of the start of a line', () => {
    expect(lines({ text: 'a half-made', width: 60 })).toEqual([
      'a',
      'half-',
      'made',
    ]);
    expect(lines({ text: 'no -- yes', width: 40 })).toEqual([
      'no',
      '--',
      'yes',
    ]);
    expect(lines({ text: 'no--yes', width: 30 })).toEqual(['no-', '-', 'yes']);
  });

  it('shows a soft hyphen only where a line ends with it', () => {
    expect(lines({ text: 'un\u00ADbe\u00ADliev', width: 60 })).toEqual([
      'un\u00ADbe-',
      'liev',
    ]);
    // The dash has to fit as well
    expect(lines({ text: 'un\u00ADbe\u00ADliev', width: 50 })).toEqual([
      'un-',
      'be-',
      'liev',
    ]);
  });

  it('breaks at a zero-width space', () => {
    expect(lines({ text: 'north\u200Bwest', width: 80 })).toEqual([
      'north\u200B',
      'west',
    ]);
  });

  it('breaks between Chinese characters, but keeps marks with them', () => {
    expect(lines({ text: '第3章 她回来了。', width: 50 })).toEqual([
      '第3章 她',
      '回来了。',
    ]);
    expect(lines({ text: '她说（很久）。', width: 30 })).toEqual([
      '她说',
      '（很',
      '久）。',
    ]);
  });

  it('breaks a word with nowhere to wrap', () => {
    expect(lines({ text: 'abcdefgh', width: 30 })).toEqual([
      'abc',
      'def',
      'gh',
    ]);
  });

  it('drops text when not even one character fits, as the canvas does', () => {
    expect(lines({ text: 'abc', width: 5 })).toEqual([]);
  });

  it('skips the whitespace at a break', () => {
    expect(lines({ text: 'ab    cd', width: 30 })).toEqual(['ab', 'cd']);
  });

  it('respects line breaks, including empty lines', () => {
    expect(lines({ text: 'a\n\nb' })).toEqual(['a', '', 'b']);
    expect(lines({ text: 'a\r\n\r\nb' })).toEqual(['a', '', 'b']);
  });

  it('counts letter spacing towards the width', () => {
    expect(lines({ text: 'abcd', width: 50, letterSpacing: 10 })).toEqual([
      'ab',
      'cd',
    ]);
    const layout = layoutCanvasText(
      { ...input, text: 'abcd', letterSpacing: 2 },
      measure,
    );
    expect(layout.width).toBe(48);
  });

  it('spaces what a reader takes for one letter only once', () => {
    const family = '👩‍👩‍👧‍👦';
    const layout = layoutCanvasText(
      { ...input, text: `${family}e\u0301`, letterSpacing: 2 },
      measure,
    );
    expect(layout.width).toBe(Array.from(family).length * 10 + 20 + 2 * 2);
  });

  it('measures spaced letters without moving some closer together', () => {
    const unkerned: unknown[] = [];
    const seen: TextMeasurer = (text, font) => {
      unkerned.push(font.unkerned);
      return measure(text, font);
    };
    layoutCanvasText({ ...input, letterSpacing: 2 }, seen);
    expect(new Set(unkerned)).toEqual(new Set([true]));
    unkerned.length = 0;
    layoutCanvasText({ ...input, letterSpacing: 0 }, seen);
    expect(new Set(unkerned)).toEqual(new Set([undefined]));
  });

  it('wraps a long paragraph into many lines', () => {
    const text = Array.from({ length: 40 }, () => 'word').join(' ');
    const result = lines({ text, width: 100 });
    expect(result.every((line) => line.length * 10 <= 100)).toBe(true);
    expect(result.join(' ')).toBe(text);
  });

  it('counts a character outside the basic plane as one', () => {
    expect(layoutCanvasText({ ...input, text: '😀' }, measure).width).toBe(10);
  });

  it('places the first baseline as the canvas does', () => {
    const layout = layoutCanvasText(input, measure);
    // (ascent - descent) / 2 + lineHeight / 2
    expect(layout.firstBaseline).toBe(16);
    expect(layout.lineHeightPx).toBe(20);
  });

  it('applies line height to the spacing and the height', () => {
    const layout = layoutCanvasText(
      { ...input, width: 80, lineHeight: 1.5 },
      measure,
    );
    expect(layout.lineHeightPx).toBe(30);
    expect(layout.height).toBe(60);
    expect(layout.firstBaseline).toBe(21);
  });

  it('asks the measure for the right font', () => {
    const fonts: string[] = [];
    layoutCanvasText({ ...input, fontStyle: 'bold italic' }, (text, font) => {
      fonts.push(`${font.family} ${font.size} ${font.bold} ${font.italic}`);
      return measure(text, font);
    });
    expect(new Set(fonts)).toEqual(new Set(['Lato 20 true true']));
  });
});

describe('widestWord', () => {
  const widest = (overrides: Partial<CanvasTextLayoutInput>): number =>
    widestWord({ ...input, ...overrides }, measure);

  it.each([
    ['words', 'one two three', 50],
    ['lines', 'one\ntwo\r\nseventeen', 90],
    ['a dash, which stays with the word before it', 'well-known', 50],
    ['Chinese, which breaks anywhere but before a mark', '她走了很久。', 20],
    ['nothing', '', 0],
  ])('looks at %s', (_, text, width) => {
    expect(widest({ text })).toBe(width);
  });

  it('counts the space between letters', () => {
    expect(widest({ letterSpacing: 2 })).toBe(60);
  });

  it('has room for the dash that a soft hyphen turns into', () => {
    const text = 'coun\u00ADter';
    const unseen: TextMeasurer = (piece, font) =>
      measure(piece.replaceAll('\u00AD', ''), font);
    expect(widestWord({ ...input, text }, unseen)).toBe(50);
    expect(widestWord({ ...input, text: 'counter' }, unseen)).toBe(70);
  });

  it('is the narrowest box in which every word is whole', () => {
    const text =
      'Up-to-date art in half-forgotten towns, coun\u00ADter\u00ADfeits';
    const width = widest({ text });
    expect(lines({ text, width })).toEqual([
      'Up-to-',
      'date art',
      'in half-',
      'forgotten',
      'towns,',
      'coun\u00ADter-',
      'feits',
    ]);
    expect(lines({ text, width: width - 1 })).toContain('forgotte');
  });
});

describe('layoutCanvasText in a browser that cannot tell letters apart', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('keeps flags, accents and joined emoji whole', async () => {
    vi.stubGlobal('Intl', {});
    vi.resetModules();
    const { layoutCanvasText: layout } = await import('../src/text-layout');
    const parts = ['🇬🇧', '🇩🇪', 'e\u0301', '👍🏽', '👩‍👩‍👧‍👦', 'x'];
    const { width } = layout(
      { ...input, text: parts.join(''), letterSpacing: 1 },
      () => ({ width: 0, ascent: 0, descent: 0 }),
    );
    expect(width).toBe(parts.length);
  });
});

describe('cssFont', () => {
  it.each([
    [false, false, "normal normal 20px 'Source Sans 3',serif"],
    [true, false, "normal bold 20px 'Source Sans 3',serif"],
    [false, true, "italic normal 20px 'Source Sans 3',serif"],
    [true, true, "italic bold 20px 'Source Sans 3',serif"],
  ])('writes bold %s and italic %s', (bold, italic, expected) => {
    expect(
      cssFont({ family: 'Source Sans 3, serif', size: 20, bold, italic }),
    ).toBe(expected);
  });
});

describe('canvasTextFont', () => {
  it.each([
    ['normal', false, false],
    ['bold', true, false],
    ['italic', false, true],
    ['bold italic', true, true],
  ] as const)('reads %s', (fontStyle, bold, italic) => {
    expect(canvasTextFont({ fontSize: 9, fontFamily: 'A', fontStyle })).toEqual(
      { family: 'A', size: 9, bold, italic },
    );
  });
});

describe('estimateTextSize', () => {
  it('gives a rough size from the font size alone', () => {
    const font = { family: 'A', size: 20, bold: false, italic: false };
    expect(estimateTextSize('abcd', font)).toEqual({
      width: 40,
      ascent: 16,
      descent: 4,
    });
  });
});
