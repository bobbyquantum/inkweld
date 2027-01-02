/**
 * The generators' names for the styles of a text. The editor saves them under
 * shorter ones.
 */
const NAMES = new Map([
  ['strong', 'bold'],
  ['em', 'italic'],
  ['u', 'underline'],
  ['s', 'strike'],
  ['sub', 'subscript'],
  ['sup', 'superscript'],
]);

/** An element that stands around a text in a line. */
export interface InlineElement {
  name: string;
  /** As they stand in its tag, with the space before each. */
  attributes: string;
}

/** The element of each style, on a web page and in an e-book. */
const ELEMENTS = new Map([
  ['bold', 'strong'],
  ['italic', 'em'],
  ['underline', 'u'],
  ['strike', 's'],
  ['code', 'code'],
  ['subscript', 'sub'],
  ['superscript', 'sup'],
]);

/** The function of each style, in Typst. */
const TYPST_FUNCTIONS = new Map([
  ['bold', 'strong'],
  ['italic', 'emph'],
  ['underline', 'underline'],
  ['strike', 'strike'],
  ['subscript', 'sub'],
  ['superscript', 'super'],
]);

/**
 * The name under which the generators and the book's style know a mark of the
 * editor. Every generator asks here, or a style is left out of its books.
 */
export function canonicalMarkName(name: string): string {
  return NAMES.get(name) ?? name;
}

/**
 * The element that shows the style of a mark, on a web page and in an e-book. A
 * mark that has no style of its own, such as a comment, has none.
 */
export function htmlElementOf(mark: string): InlineElement | undefined {
  const name = canonicalMarkName(mark);
  const element = ELEMENTS.get(name);
  return element
    ? { name: element, attributes: ` class="ink-mark-${name}"` }
    : undefined;
}

/**
 * Typst markup in the style of a mark. The short forms `*bold*` and `_italic_`
 * only count as marks beside a space or a punctuation mark: inside a word
 * ("*re*write") the closing sign is an ordinary letter, the mark stays open,
 * and the whole book fails to compile. The `;` ends the call, or Typst would
 * read a `(`, `[` or `.word` that follows as part of it.
 */
export function styledTypst(markup: string, mark: string): string {
  const name = TYPST_FUNCTIONS.get(canonicalMarkName(mark));
  return name ? `#${name}[${markup}];` : markup;
}
