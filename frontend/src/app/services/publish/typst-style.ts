import {
  DEFAULT_BASE_TEXT,
  type FontWeight,
  PUBLISH_FONT_TOKENS,
  type TextStyle,
} from '@models/publish-style';
import { cssColorToHex } from '@utils/color';

import { typstFonts } from './typst-fonts';

const DEFAULT_COLOR = '#111111';

/** Typst's names of the weights. `normal` is its `regular`. */
const WEIGHTS = new Set<FontWeight>(['light', 'medium', 'semibold', 'bold']);

/** Capitals look cramped without some space between them. */
const CAPITALS_TRACKING_EM = 0.05;

/**
 * A number of a plan. Everybody who can edit a project can edit its plans, so
 * nothing but a number gets into the markup where one belongs.
 */
export function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * The space between two lines. The preamble makes a line exactly as high as its
 * type is large, so a line height of 1 sets the lines without any.
 */
export function leadingOf(style: TextStyle): string {
  const lineHeight = numberOr(
    style.lineHeight,
    numberOr(DEFAULT_BASE_TEXT.lineHeight, 1)
  );
  return `${Number((lineHeight - 1).toFixed(3))}em`;
}

/** The family of a font token, and those that help it out. */
export function typstFont(token: TextStyle['font']): string {
  const { typst } =
    PUBLISH_FONT_TOKENS[token ?? 'serifClassic'] ??
    PUBLISH_FONT_TOKENS.serifClassic;
  return typstFonts(typst);
}

/** A colour of a plan. One that can't be read becomes the black of the text. */
export function typstColor(color: unknown): string {
  return `rgb("${readColor(color) ?? DEFAULT_COLOR}")`;
}

function readColor(color: unknown): string | null {
  if (typeof color !== 'string' || !color.trim()) return null;
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)
    ? color
    : cssColorToHex(color);
}

/** The letters of a style, as arguments of Typst's `text`. */
export function typstTextArgs(style: TextStyle): string {
  const size = numberOr(style.fontSize, 0);
  const weight = style.weight && WEIGHTS.has(style.weight) && style.weight;
  const slant = style.style === 'italic' ? 'italic' : 'normal';
  const tracking = numberOr(
    style.letterSpacing,
    style.transform === 'uppercase' ? CAPITALS_TRACKING_EM : 0
  );
  return [
    style.font ? `font: ${typstFont(style.font)}` : '',
    size > 0 ? `size: ${size}pt` : '',
    style.weight ? `weight: "${weight || 'regular'}"` : '',
    style.style ? `style: "${slant}"` : '',
    style.color ? `fill: ${typstColor(style.color)}` : '',
    tracking === 0 ? '' : `tracking: ${tracking}em`,
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * The side on which all lines of a style begin or end, if they have one. What
 * a style calls the left one is where a line begins, in every direction.
 */
export function sideOf(style: TextStyle): 'start' | 'center' | 'right' | null {
  switch (style.align) {
    case 'left':
      return 'start';
    case 'center':
    case 'right':
      return style.align;
    default:
      return null;
  }
}

export interface ParagraphRules {
  /** Points between two paragraphs, on top of the space between two lines. */
  gap?: number;
  /** First-line indent of a paragraph that follows another one, in em. */
  indent?: number;
}

/**
 * The rules that set a text in a style. They belong inside its block: an `em`
 * in them counts the size of the block's own type.
 */
export function typstTextRules(
  style: TextStyle,
  { gap = 0, indent = 0 }: ParagraphRules = {}
): string[] {
  const leading = leadingOf(style);
  const side = sideOf(style);
  const paragraph = [
    `leading: ${leading}`,
    `spacing: ${leading} + ${gap}pt`,
    `justify: ${style.align === 'justify'}`,
    `first-line-indent: (amount: ${indent}em, all: false)`,
  ];
  return [
    `set text(${typstTextArgs(style)})`,
    `set par(${paragraph.join(', ')})`,
    ...(side ? [`set align(${side})`] : []),
  ];
}

/**
 * Typst code for a line that has a style of its own, such as a title.
 *
 * @param body Name of the variable that holds the text.
 * @param rules More rules, which count before those of the style.
 */
export function typstLine(
  style: TextStyle,
  body: string,
  rules: readonly string[] = []
): string {
  const indent = numberOr(style.firstLineIndent, 0);
  return [
    ...typstTextRules(style),
    ...rules,
    ...(indent > 0 ? [`h(${indent}em)`] : []),
    withCapitals(style, body),
  ].join('; ');
}

function withCapitals({ transform }: TextStyle, body: string): string {
  if (transform === 'uppercase') return `upper(${body})`;
  return transform === 'lowercase' ? `lower(${body})` : body;
}
