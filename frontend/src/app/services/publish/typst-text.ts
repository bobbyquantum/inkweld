/**
 * Text for Typst: as markup that prints what was typed, and as a string for a
 * function.
 */

/** Signs that begin a piece of markup, wherever they stand. */
const SIGNS = /[\\#$_*@[\]`/<>~]/g;

/** Typst reads each of these as a line end, and two of them as a new paragraph. */
const BLANKS = /[\t\n\v\f\r \u0085\u2028\u2029]+/g;

/** Typst's own spelling of a dash, a minus sign or a place to divide a word. */
const HYPHEN = /-(?=[-?\p{N}])/gu;

/** Two and more full stops: Typst makes one sign of three. */
const FULL_STOPS = /\.(?=\.)/g;

/** What makes a heading or a list item of the paragraph that it begins. */
const FIRST_SIGN = /^( ?)([=+-])/;
const FIRST_NUMBER = /^( ?\d+)\./;

/**
 * Text as Typst markup that prints it as it was typed. Any text can come first
 * in its paragraph, so it is always written as if it did. Line ends and several
 * blanks count as one blank, as in every other format.
 */
export function escapeTypst(text: string): string {
  return text
    .replaceAll(BLANKS, ' ')
    .replaceAll(SIGNS, String.raw`\$&`)
    .replaceAll(HYPHEN, String.raw`\-`)
    .replaceAll(FULL_STOPS, String.raw`\.`)
    .replace(FIRST_SIGN, String.raw`$1\$2`)
    .replace(FIRST_NUMBER, String.raw`$1\.`);
}

/** Text as a string that a Typst function takes. */
export function typstString(text: string): string {
  const escaped = text.replaceAll(/[\\"]/g, String.raw`\$&`);
  return `"${escaped}"`;
}
