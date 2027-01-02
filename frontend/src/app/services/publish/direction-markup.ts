/**
 * The direction of a text in the markup of a book: as an attribute of the
 * element that holds a block, and around a text that stands beside others and
 * keeps its place among them, such as a title in a contents page.
 */
import { type TextDirection, textDirection } from '@utils/text-direction';

/** Signs that show nothing and turn the text between them. */
const ISOLATES: Readonly<Record<TextDirection, string>> = {
  ltr: '\u2066',
  rtl: '\u2067',
};
const END_OF_ISOLATE = '\u2069';

/** The direction of a text, if it isn't the one that it has already. */
export function ownDirection(
  text: string,
  around: TextDirection
): TextDirection | undefined {
  const direction = textDirection(text, around);
  return direction === around ? undefined : direction;
}

/** The attribute for a direction, if there is one to tell. */
export function dirAttribute(direction: unknown): string {
  return direction === 'ltr' || direction === 'rtl'
    ? ` dir="${direction}"`
    : '';
}

/** What stands in a line, turned in its direction, if it has one of its own. */
export function isolatedHtml(html: string, direction: unknown): string {
  const attribute = dirAttribute(direction);
  return attribute ? `<span${attribute}>${html}</span>` : html;
}

/** {@link isolatedHtml} for Typst. */
export function isolatedTypst(
  markup: string,
  direction: TextDirection | undefined
): string {
  return direction ? ISOLATES[direction] + markup + END_OF_ISOLATE : markup;
}
