import {
  type BoxStyle,
  type FontStyle,
  PUBLISH_FONT_TOKENS,
  type TextAlign,
  type TextDecoration,
  type TextStyle,
  type TextTransform,
} from '@models/publish-style';
import { normalizeHex } from '@utils/color';
import { type TextDirection } from '@utils/text-direction';

import { cssColor, cssNumber } from './css-values';
import { type ResolvedNodeStyle } from './publish-style-resolver.service';

/** What a style sheet is written for. */
export interface CssTarget {
  kind: 'web' | 'ebook';
  /** The style of the book's text, which every element has from the page. */
  base: TextStyle;
  /** Names of the sides on which a line begins and ends, as in `margin-…`. */
  start: string;
  end: string;
  /** Sets lines on the side where they begin. */
  alignStart: string;
  /** The direction of blocks for which `start` and `end` are the wrong way. */
  exchanged?: TextDirection;
}

/** Browsers know where the lines of a text begin and end. */
export function webPage(text: TextStyle): CssTarget {
  return {
    kind: 'web',
    base: withoutIndent(text),
    start: 'inline-start',
    end: 'inline-end',
    alignStart: 'text-align: start;',
  };
}

export function ebook(text: TextStyle, direction: TextDirection): CssTarget {
  const rtl = direction === 'rtl';
  return {
    kind: 'ebook',
    base: withoutIndent(text),
    start: rtl ? 'right' : 'left',
    end: rtl ? 'left' : 'right',
    alignStart: startOf(direction),
    exchanged: rtl ? 'ltr' : 'rtl',
  };
}

/** Older e-readers only know left and right, and leave out what comes second. */
function startOf(direction: TextDirection): string {
  const side = direction === 'rtl' ? 'right' : 'left';
  return `text-align: ${side}; text-align: start;`;
}

/** Only paragraphs are indented, so the page gives nothing of it to others. */
function withoutIndent(text: TextStyle): TextStyle {
  return { ...text, firstLineIndent: 0 };
}

/** A rule, or nothing if it has nothing to say. */
export function cssRule(
  selectors: string | readonly string[],
  ...declarations: (string | readonly string[])[]
): string {
  const all = declarations.flat().filter(Boolean);
  if (all.length === 0) return '';
  return `${[selectors].flat().join(', ')} { ${all.join(' ')} }`;
}

// ── Lengths ──────────────────────────────────────────────────────────────

/** The size of a text whose plan doesn't say one, in points. */
const DEFAULT_SIZE = 11;

export function sizeOf({ fontSize }: TextStyle): number {
  const size = cssNumber(fontSize) ?? 0;
  return size > 0 ? size : DEFAULT_SIZE;
}

/** So that a third isn't written with sixteen digits. */
export function rounded(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** A length as a part of the size of the text `at` its place. */
export function relativeLength(points: number, at: TextStyle): string {
  return points === 0 ? '0' : `${rounded(points / sizeOf(at))}em`;
}

/**
 * A length that a plan gives in points. The readers of an e-book choose the
 * size of its text, and everything else has to grow and shrink with it.
 */
export function cssLength(
  points: number,
  { kind, base }: CssTarget,
  at: TextStyle = base
): string {
  if (kind === 'ebook') return relativeLength(points, at);
  return points === 0 ? '0' : `${points}pt`;
}

// ── Texts ────────────────────────────────────────────────────────────────

/**
 * What a style says about a text, as far as it differs from the text of the
 * book. What is left out comes from the page, where a reading app can put the
 * font, the size and the colour that its reader wants.
 */
export function textDeclarations(
  style: TextStyle,
  target: CssTarget
): string[] {
  return declare(besides(style, target.base), target);
}

/**
 * The same for an element that a browser shows as a heading: without these
 * three, it would be large and bold.
 */
export function titleDeclarations(
  style: TextStyle,
  target: CssTarget
): string[] {
  const { fontSize, weight, style: slant } = style;
  const own = besides(style, target.base);
  return declare({ ...own, fontSize, weight, style: slant }, target);
}

/** What the page says about the text of the whole book. */
export function bookDeclarations(target: CssTarget): string[] {
  const { base, kind } = target;
  const { firstLineIndent: _indent, fontSize: _size, ...text } = base;
  const size = sizeOf(base);
  if (kind === 'web') return declare({ ...text, fontSize: size }, target);
  // Only a book in large print asks for more than the reader has chosen.
  const larger =
    size > USUAL_SIZE
      ? [`font-size: ${Math.round((size / USUAL_SIZE) * 100)}%;`]
      : [];
  return [...larger, ...declare(text, target)];
}

/** The size, in points, that stands for the one that a reader has chosen. */
const USUAL_SIZE = 12;

/** What a style says about a part of a line, in a text of any size. */
export function markDeclarations(
  { fontSize, ...style }: TextStyle,
  target: CssTarget
): string[] {
  const size = cssNumber(fontSize);
  return [
    ...declare(style, target),
    ...(size ? [`font-size: ${relativeLength(size, target.base)};`] : []),
  ];
}

function besides(style: TextStyle, base: TextStyle): TextStyle {
  const inherited = new Map<string, unknown>(Object.entries(base));
  return Object.fromEntries(
    Object.entries(style).filter(
      ([name, value]) => inherited.get(name) !== value
    )
  );
}

function declare(style: TextStyle, target: CssTarget): string[] {
  const { base, alignStart } = target;
  const fontSize = cssNumber(style.fontSize) ?? 0;
  const lineHeight = cssNumber(style.lineHeight);
  const letterSpacing = cssNumber(style.letterSpacing);
  const indent = cssNumber(style.firstLineIndent);
  const fontStyle = oneOf(style.style, FONT_STYLES);
  const align = oneOf(style.align, TEXT_ALIGNS);
  const transform = oneOf(style.transform, TEXT_TRANSFORMS);
  const decoration = oneOf(style.decoration, TEXT_DECORATIONS);
  const color = textColor(style.color, target);
  return [
    style.font && `font-family: ${fontFamily(style.font)};`,
    fontSize > 0 && `font-size: ${cssLength(fontSize, target, base)};`,
    style.weight && `font-weight: ${WEIGHTS.get(style.weight) ?? 400};`,
    fontStyle && `font-style: ${fontStyle};`,
    lineHeight !== undefined && `line-height: ${lineHeight};`,
    letterSpacing !== undefined && `letter-spacing: ${letterSpacing}em;`,
    align === 'left' ? alignStart : align && `text-align: ${align};`,
    transform && `text-transform: ${transform};`,
    decoration && `text-decoration: ${decoration};`,
    color && `color: ${color};`,
    indent !== undefined && `text-indent: ${indent}em;`,
  ].filter(isFilled);
}

function isFilled(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

export function fontFamily(token: TextStyle['font']): string {
  const { css } =
    (token && PUBLISH_FONT_TOKENS[token]) ?? PUBLISH_FONT_TOKENS.serifClassic;
  return css;
}

// Publish plans are collaborator-editable project data, so every value that
// reaches the stylesheet is checked against its type here.
const FONT_STYLES: readonly FontStyle[] = ['normal', 'italic'];
const TEXT_ALIGNS: readonly TextAlign[] = [
  'left',
  'right',
  'center',
  'justify',
];
const TEXT_TRANSFORMS: readonly TextTransform[] = [
  'none',
  'uppercase',
  'lowercase',
  'capitalize',
];
const TEXT_DECORATIONS: readonly TextDecoration[] = [
  'none',
  'underline',
  'line-through',
];

const WEIGHTS = new Map<unknown, number>([
  ['light', 300],
  ['normal', 400],
  ['medium', 500],
  ['semibold', 600],
  ['bold', 700],
]);

/** The value if it is one of `allowed`, otherwise undefined. */
function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[]
): T | undefined {
  return allowed.includes(value as T) ? (value as T) : undefined;
}

// ── Colours ──────────────────────────────────────────────────────────────

/** The ink of a text on a light ground that the book itself puts under it. */
const INK = '#111111';

/**
 * The colour of a text. In an e-book, black and dark grey are left to the
 * reading app, which writes light on dark at night. That is only possible in a
 * book whose text has no colour of its own, which the element would get.
 */
export function textColor(
  value: unknown,
  { kind, base }: CssTarget
): string | undefined {
  const color = cssColor(value);
  const isLeft =
    kind === 'ebook' && isInk(color) && isInk(cssColor(base.color));
  return isLeft ? undefined : color;
}

/** Black, or a grey that is nearly as dark. */
function isInk(color: string | undefined): boolean {
  if (color === undefined || color.toLowerCase() === 'black') return true;
  const hex = normalizeHex(color);
  if (!hex) return false;
  const channels = [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16));
  const lightest = Math.max(...channels);
  return lightest <= 0x50 && lightest - Math.min(...channels) <= 0x10;
}

// ── Boxes ────────────────────────────────────────────────────────────────

/** What a style says about the box around a text that has the style `at`. */
export function boxDeclarations(
  box: BoxStyle | undefined,
  target: CssTarget,
  at?: TextStyle
): string[] {
  return [
    ...marginDeclarations(box, target, at),
    ...frameDeclarations(box, target, at),
  ];
}

export function marginDeclarations(
  box: BoxStyle | undefined,
  target: CssTarget,
  at?: TextStyle
): string[] {
  const { start, end } = target;
  return lengths(target, at, [
    ['margin-top', box?.marginTop],
    ['margin-bottom', box?.marginBottom],
    [`margin-${start}`, box?.marginLeft],
    [`margin-${end}`, box?.marginRight],
  ]);
}

/** What is within the margins of a box. */
export function frameDeclarations(
  box: BoxStyle | undefined,
  target: CssTarget,
  at?: TextStyle
): string[] {
  if (!box) return [];
  const { kind, start, end } = target;
  const isWeb = kind === 'web';
  const background = cssColor(box.background);
  return [
    ...lengths(target, at, [
      ['padding-top', box.paddingTop],
      ['padding-bottom', box.paddingBottom],
      [`padding-${start}`, box.paddingLeft],
      [`padding-${end}`, box.paddingRight],
    ]),
    ...(background ? [`background: ${background};`] : []),
    // At night the letters are light, and would vanish on a light ground.
    ...(background && !isWeb
      ? [`color: ${textColor(at?.color, target) ?? INK};`]
      : []),
    ...borderDeclarations('border', box.borderWidth, box.borderColor, target),
    // E-readers draw rounded corners in their own way, or not at all.
    ...(isWeb
      ? lengths(target, at, [['border-radius', box.borderRadius]])
      : []),
  ];
}

/** A line of a width in points. Without a colour, it has that of the text. */
export function borderDeclarations(
  property: string,
  width: unknown,
  color: unknown,
  target: CssTarget
): string[] {
  const points = cssNumber(width) ?? 0;
  if (points <= 0) return [];
  const named = cssColor(color) ?? '#888888';
  const line = [`${points}pt`, 'solid', textColor(named, target)];
  return [`${property}: ${line.filter(Boolean).join(' ')};`];
}

/**
 * The rule for a block whose text is `declared`, and in an e-book a second one:
 * where the block runs the other way than the book, as a list whose marks stand
 * on the right, what it has on the one side stands on the other. Every such
 * block says so itself, and not only what it stands in: there it may be the one
 * that turns back.
 */
export function blockRules(
  selector: string,
  declared: readonly string[],
  { text, box }: ResolvedNodeStyle,
  target: CssTarget,
  more = ''
): string[] {
  const { alignStart, exchanged } = target;
  const rule = cssRule(
    selector,
    declared,
    boxDeclarations(box, target, text),
    more
  );
  if (!exchanged) return [rule];
  return [
    rule,
    cssRule(
      `${selector}[dir="${exchanged}"]`,
      declared.includes(alignStart) ? startOf(exchanged) : '',
      exchangedSides(box, target, text)
    ),
  ];
}

/** The same for blocks that have no style in a plan: only where a line begins. */
export function turnedStart(
  selectors: readonly string[],
  { exchanged }: CssTarget
): string {
  return exchanged
    ? cssRule(
        selectors.map(selector => `${selector}[dir="${exchanged}"]`),
        startOf(exchanged)
      )
    : '';
}

/** The margins and the padding of a box whose sides have changed places. */
function exchangedSides(
  box: BoxStyle | undefined,
  target: CssTarget,
  at: TextStyle
): string[] {
  const sides = [
    ['margin', box?.marginLeft, box?.marginRight],
    ['padding', box?.paddingLeft, box?.paddingRight],
  ] as const;
  return sides.flatMap(([name, ...given]) => {
    const [left, right] = given.map(side => cssNumber(side) ?? 0);
    if (left === right) return [];
    return lengths(target, at, [
      [`${name}-${target.start}`, right],
      [`${name}-${target.end}`, left],
    ]);
  });
}

function lengths(
  target: CssTarget,
  at: TextStyle | undefined,
  values: [property: string, points: unknown][]
): string[] {
  return values.flatMap(([property, value]) => {
    const points = cssNumber(value);
    return points === undefined
      ? []
      : [`${property}: ${cssLength(points, target, at)};`];
  });
}
