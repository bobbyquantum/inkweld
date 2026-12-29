import { piecesOf } from '@utils/web-addresses';
import {
  Fragment,
  type Mark,
  type Node,
  type ResolvedPos,
  type Schema,
  Slice,
} from 'prosemirror-model';

/** The ends of lines: Windows, Unix, old Macs, page breaks, Unicode's own. */
const LINE_END = /\r\n?|[\n\f\u2028\u2029]/;

/** What slides and some word processors write for Shift+Enter. */
const LINE_BREAK = '\v';

/**
 * Read plain text into paragraphs, one for each line. ProseMirror takes any
 * number of line ends for one, so the empty lines between scenes got lost.
 *
 * Whole web addresses become links, except where a link or code stands at the
 * cursor, and when the writer pastes without formatting (`plain`).
 */
export function parsePastedText(
  text: string,
  $context: ResolvedPos,
  plain: boolean
): Slice {
  const { schema } = $context.doc.type;
  const marks = $context.marks();
  const { link, code } = schema.marks;
  const isLinked = !plain && !link.isInSet(marks) && !code.isInSet(marks);
  const paragraphs = paragraphsOf(text).map(line =>
    schema.nodes['paragraph'].create(
      null,
      inlineNodes(line, schema, marks, isLinked)
    )
  );
  return new Slice(Fragment.from(paragraphs), 1, 1);
}

/**
 * The lines of a text that become paragraphs. An empty one stays empty, unless
 * it only stands for the end of a paragraph; several at the end of the text
 * count as one line end.
 */
export function paragraphsOf(text: string): string[] {
  const lines = text.split(LINE_END).map(line => line.trim() && line);
  while (lines.length > 2 && !lines.at(-1) && !lines.at(-2)) lines.pop();
  return lines.join('\n').split(hasSpacedParagraphs(lines) ? /\n{1,2}/ : '\n');
}

/**
 * Whether the text puts an empty line after (nearly) every paragraph, as a
 * browser does with the text of a web page and this editor with its own.
 */
function hasSpacedParagraphs(lines: readonly string[]): boolean {
  let following = 0;
  let spaced = 0;
  lines.forEach((line, index) => {
    if (!line) return;
    if (lines[index - 1]) following++;
    else spaced++;
  });
  return following * 4 <= spaced;
}

function inlineNodes(
  line: string,
  schema: Schema,
  marks: readonly Mark[],
  isLinked: boolean
): Node[] {
  return line.split(LINE_BREAK).flatMap((part, index) => {
    const nodes = index > 0 ? [schema.nodes['hard_break'].create()] : [];
    if (!part) return nodes;
    for (const { text, href } of isLinked ? piecesOf(part) : [{ text: part }]) {
      const link = href && schema.marks['link'].create({ href });
      nodes.push(schema.text(text, link ? link.addToSet(marks) : marks));
    }
    return nodes;
  });
}
