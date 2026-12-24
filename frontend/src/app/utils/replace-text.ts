import { type Mark, type Node as ProseMirrorNode } from 'prosemirror-model';
import { type Transaction } from 'prosemirror-state';

/** Marks that carry more than looks: losing one loses a link or a thread. */
const KEPT_MARKS = new Set(['link', 'comment']);

/** Stands in for an inline leaf node, so an offset stays a position. */
const LEAF = '\uFFFC';

const isHighSurrogate = (char: string) => /^[\uD800-\uDBFF]$/.test(char);
const isLowSurrogate = (char: string) => /^[\uDC00-\uDFFF]$/.test(char);

/** How many characters both texts start with, never half of a pair. */
function commonStart(a: string, b: string): number {
  let length = 0;
  while (length < a.length && length < b.length && a[length] === b[length]) {
    length++;
  }
  return length > 0 && isHighSurrogate(a[length - 1]) ? length - 1 : length;
}

/** How many of the last `max` characters both texts end with. */
function commonEnd(a: string, b: string, max: number): number {
  let length = 0;
  while (length < max && a.at(-1 - length) === b.at(-1 - length)) length++;
  return length > 0 && isLowSurrogate(a.at(-length) ?? '')
    ? length - 1
    : length;
}

/**
 * The marks for text that takes the place of `from`..`to`: those of the text
 * it starts at, and any link or comment that begins further on.
 */
function marksFor(
  doc: ProseMirrorNode,
  from: number,
  to: number
): readonly Mark[] {
  let marks: readonly Mark[] = doc.nodeAt(from)?.marks ?? [];
  doc.nodesBetween(from, to, node => {
    for (const mark of node.marks) {
      // Text can carry several comments, but only one link: the first stays
      if (
        KEPT_MARKS.has(mark.type.name) &&
        !marks.some(m => m.eq(mark) || m.type.excludes(mark.type))
      ) {
        marks = mark.addToSet(marks);
      }
    }
  });
  return marks;
}

/**
 * Replace the text between two positions in one text block. Only the part
 * that differs is touched, so the rest keeps its own formatting, links and
 * comments.
 */
export function replaceText(
  tr: Transaction,
  from: number,
  to: number,
  text: string
): Transaction {
  const old = tr.doc.textBetween(from, to, undefined, LEAF);
  const start = commonStart(old, text);
  const end = commonEnd(old, text, Math.min(old.length, text.length) - start);
  const changedFrom = from + start;
  const changedTo = to - end;
  const inserted = text.slice(start, text.length - end);
  if (!inserted) {
    return changedFrom === changedTo ? tr : tr.delete(changedFrom, changedTo);
  }
  // Added text looks like the text it follows
  const marks =
    changedFrom === changedTo && start > 0
      ? marksFor(tr.doc, changedFrom - 1, changedFrom)
      : marksFor(tr.doc, changedFrom, changedTo);
  return tr.replaceWith(
    changedFrom,
    changedTo,
    tr.doc.type.schema.text(inserted, marks)
  );
}

/**
 * Replace text by the version of it that a dialog trimmed: nothing changes
 * when only the spaces at the ends differ, and those stay where they are.
 */
export function replaceTrimmedText(
  tr: Transaction,
  from: number,
  to: number,
  text: string
): Transaction {
  if (text === tr.doc.textBetween(from, to).trim()) return tr;
  const old = tr.doc.textBetween(from, to, undefined, LEAF);
  if (!old.trim()) return replaceText(tr, from, to, text);
  const start = from + old.length - old.trimStart().length;
  const end = to - (old.length - old.trimEnd().length);
  return replaceText(tr, start, end, text);
}
