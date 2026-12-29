/** The typefaces of the player, as style sheets name them. */
import {
  NOVEL_FONTS,
  type NovelFont,
  type NovelFontFile,
  type Story,
} from '@inkweld/visual-novel';

/** Letters that are in a typeface's second file, such as ő and ł. */
const EXTENDED = /[\u0100-\u0151\u0154-\u02ba\u1e00-\u1eff]/;

/** What the second file has, so that it leaves the rest to the first. */
export const EXTENDED_RANGE =
  'U+0100-0151,U+0154-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,' +
  'U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+20A0-20AB,U+20AD-20C0,U+2C60-2C7F';

/** Not the typeface's own name: the reader may have another version of it. */
export function fontFamily(font: NovelFont): string {
  return `vn-${font}`;
}

/** Value of `font-family`, with something close for letters it lacks. */
export function fontStack(font: NovelFont): string {
  const { fallback } = NOVEL_FONTS[font];
  const system =
    fallback === 'monospace'
      ? 'ui-monospace, monospace'
      : `${fallback}, system-ui`;
  return `"${fontFamily(font)}", ${system}`;
}

export function needsExtendedLetters(story: Story): boolean {
  return EXTENDED.test(JSON.stringify(story));
}

/** Style that loads one file of a typeface from `url`. */
export function fontFaceRule(
  { font, subset, weight }: NovelFontFile,
  url: string
): string {
  const range =
    subset === 'latin-ext' ? `unicode-range:${EXTENDED_RANGE};` : '';
  return `@font-face{font-family:"${fontFamily(font)}";font-weight:${weight};font-display:swap;${range}src:url(${url}) format("woff2")}`;
}
