/**
 * Lays out canvas text the way the canvas draws it, so an SVG or a server
 * render wraps and places lines where the app does. This follows
 * `_setTextData` and `_sceneFunc` in Konva's `Text`; keep them in step when
 * Konva is upgraded. Pure: the caller supplies the measuring, since only it
 * knows which fonts exist.
 */

import { cssFontFamily } from './font-family';
import type { CanvasText } from './model';

/** The font a piece of text is drawn in. */
export interface CanvasFontSpec {
  family: string;
  size: number;
  bold: boolean;
  italic: boolean;
  /**
   * Whether letters keep their distance even where two of them would fit
   * closer together, as the canvas draws text with letter spacing.
   */
  unkerned?: boolean;
}

/** A font as CSS writes it in one value, for a canvas or `document.fonts`. */
export function cssFont({
  family,
  size,
  bold,
  italic,
}: Omit<CanvasFontSpec, 'unkerned'>): string {
  const style = italic ? 'italic' : 'normal';
  const weight = bold ? 'bold' : 'normal';
  return `${style} ${weight} ${size}px ${cssFontFamily(family)}`;
}

/** The size of a run of text, in canvas units. */
export interface MeasuredText {
  width: number;
  /** The font's height above the baseline, positive. */
  ascent: number;
  /** The font's depth below the baseline, positive. */
  descent: number;
}

export type TextMeasurer = (text: string, font: CanvasFontSpec) => MeasuredText;

/** A rough measure for when no fonts are at hand. */
export const estimateTextSize: TextMeasurer = (text, font) => ({
  width: Array.from(text).length * font.size * 0.5,
  ascent: font.size * 0.8,
  descent: font.size * 0.2,
});

/** The parts of a text object that decide its layout. */
export type CanvasTextLayoutInput = Pick<
  CanvasText,
  | 'text'
  | 'fontSize'
  | 'fontFamily'
  | 'fontStyle'
  | 'width'
  | 'lineHeight'
  | 'letterSpacing'
>;

/** The font of a text object. */
export function canvasTextFont(
  obj: Pick<
    CanvasText,
    'fontSize' | 'fontFamily' | 'fontStyle' | 'letterSpacing'
  >,
): CanvasFontSpec {
  return {
    family: obj.fontFamily,
    size: obj.fontSize,
    bold: obj.fontStyle.includes('bold'),
    italic: obj.fontStyle.includes('italic'),
    ...(obj.letterSpacing ? { unkerned: true } : {}),
  };
}

export interface CanvasTextLine {
  text: string;
  width: number;
}

export interface CanvasTextLayout {
  lines: CanvasTextLine[];
  /** The box width: the fixed width, or the widest line without one. */
  width: number;
  height: number;
  lineHeightPx: number;
  /** Where the first line's baseline sits below the top of the box. */
  firstBaseline: number;
}

/** Invisible places for a line to end. Where it does, the first shows a dash. */
const SOFT_HYPHEN = '\u00AD';
const ZERO_WIDTH_SPACE = '\u200B';

/** Chinese and Japanese, which have no spaces between words. Korean does. */
const CJK = /[\p{Script=Han}\u3000-\u30FF\uFF00-\uFF9F]/u;

/** Marks that belong to the text before them, so that no line starts with one. */
const NO_LINE_START =
  /[\p{Pe}\p{Pf}\p{Pd}、。，．！？：；…・,.!?:;々〻ゝゞヽヾ〃｡､･％]/u;

/** Marks that belong to the text after them. */
const NO_LINE_END = /[\p{Ps}\p{Pi}]/u;

const segmenter =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

/** What a reader takes for characters, such as an emoji made of several. */
export function charactersOf(text: string): string[] {
  if (segmenter) return Array.from(segmenter.segment(text), (s) => s.segment);
  return (
    text.match(
      /\p{RI}\p{RI}|\P{M}(?:\p{M}|\p{Emoji_Modifier}|\uFE0F|\u200D\P{M})*|\p{M}+/gu,
    ) ?? []
  );
}

/** Whether a line can end between two characters. */
function canBreak(char: string, next: string): boolean {
  if (char === ' ' || next === ' ') return true;
  if (char === SOFT_HYPHEN || char === ZERO_WIDTH_SPACE) return true;
  // After a dash, but not in front of one.
  if (char === '-') return next !== '-';
  if (!CJK.test(char) && !CJK.test(next)) return false;
  return !NO_LINE_START.test(next) && !NO_LINE_END.test(char);
}

/** The end of the longest run from `start` that fits. `start` when none does. */
function longestFit(
  start: number,
  length: number,
  perLine: number,
  fits: (end: number) => boolean,
): number {
  // Grow from the estimate until it stops fitting, then search inside that
  // window, so every probe measures about one line rather than the whole text.
  let low = start;
  let high = Math.min(length, start + perLine);
  while (fits(high)) {
    low = high;
    if (high === length) return low;
    high = Math.min(length, high + (high - start));
  }
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle;
  }
  return low;
}

/**
 * Where a line ends that has room for the characters before `fit`: at its last
 * place for a break, or inside a word when it has none.
 */
function endLine(
  characters: readonly string[],
  start: number,
  fit: number,
  fits: (text: string) => boolean,
): { end: number; text: string } {
  const upTo = (end: number): string => characters.slice(start, end).join('');
  for (let end = fit; end > start; end--) {
    if (!canBreak(characters[end - 1], characters[end])) continue;
    if (characters[end - 1] !== SOFT_HYPHEN) {
      return { end, text: upTo(end).trimEnd() };
    }
    const hyphenated = `${upTo(end - 1)}-`;
    if (fits(hyphenated)) return { end, text: hyphenated };
  }
  return { end: fit, text: upTo(fit).trimEnd() };
}

/** Break one paragraph into lines that fit `maxWidth`. */
function wrapParagraph(
  paragraph: string,
  maxWidth: number,
  widthOf: (text: string) => number,
): string[] {
  const characters = charactersOf(paragraph);
  const length = characters.length;
  const fits = (text: string): boolean => widthOf(text) <= maxWidth;
  const perLine = Math.max(
    1,
    Math.ceil((length * maxWidth) / widthOf(paragraph)),
  );
  const lines: string[] = [];

  let start = 0;
  while (start < length) {
    const lineStart = start;
    const fit = longestFit(lineStart, length, perLine, (end) =>
      fits(characters.slice(lineStart, end).join('')),
    );
    // Not even one character fits; the canvas drops the rest as well.
    if (fit === start) break;
    if (fit === length) {
      lines.push(characters.slice(start).join(''));
      break;
    }
    const line = endLine(characters, start, fit, fits);
    lines.push(line.text);
    // The next line starts after the whitespace of the break.
    start = line.end;
    while (start < length && !characters[start].trim()) start++;
  }
  return lines;
}

/** Measures a piece of a text as wide as the canvas draws it. */
function pieceMeasurer(
  obj: CanvasTextLayoutInput,
  measure: TextMeasurer,
): (text: string) => number {
  const font = canvasTextFont(obj);
  const spacing = obj.letterSpacing ?? 0;
  return (text) =>
    measure(text, font).width +
    (spacing ? spacing * charactersOf(text).length : 0);
}

/** The pieces of a paragraph inside of which no line should end. */
function wordsOf(paragraph: string): string[] {
  const characters = charactersOf(paragraph);
  const words: string[] = [];
  let word = '';
  characters.forEach((character, index) => {
    // A line that ends at a soft hyphen shows a dash.
    word += character === SOFT_HYPHEN ? '-' : character;
    const next = characters[index + 1];
    if (next !== undefined && !canBreak(character, next)) return;
    words.push(word);
    word = '';
  });
  return words;
}

/** How wide a text's box has to be for all of its words to stay whole. */
export function widestWord(
  obj: CanvasTextLayoutInput,
  measure: TextMeasurer,
): number {
  const widthOf = pieceMeasurer(obj, measure);
  const words = new Set(obj.text.split(/\r?\n/).flatMap(wordsOf));
  return [...words].reduce(
    (widest, word) => Math.max(widest, widthOf(word)),
    0,
  );
}

export function layoutCanvasText(
  obj: CanvasTextLayoutInput,
  measure: TextMeasurer,
): CanvasTextLayout {
  const font = canvasTextFont(obj);
  const widthOf = pieceMeasurer(obj, measure);

  const lines: CanvasTextLine[] = [];
  for (const paragraph of obj.text.split(/\r?\n/)) {
    const fitted =
      obj.width > 0 && widthOf(paragraph) > obj.width
        ? wrapParagraph(paragraph, obj.width, widthOf)
        : [paragraph];
    for (const text of fitted) lines.push({ text, width: widthOf(text) });
  }

  const lineHeightPx = (obj.lineHeight ?? 1) * obj.fontSize;
  const { ascent, descent } = measure('M', font);
  return {
    lines,
    width: obj.width || lines.reduce((w, line) => Math.max(w, line.width), 0),
    height: lines.length * lineHeightPx,
    lineHeightPx,
    firstBaseline: (ascent - descent) / 2 + lineHeightPx / 2,
  };
}
