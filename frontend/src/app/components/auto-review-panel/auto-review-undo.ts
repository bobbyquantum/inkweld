/**
 * Undo for a resolved auto-review suggestion.
 *
 * Accepting or rejecting happens on the server and reaches the editor as a
 * remote change, which the editor's own undo history leaves alone. What the
 * suggestion covered is captured beforehand, and put back at the same place
 * in the text as it is now.
 */

import {
  AUTO_REVIEW_MARK_NAME,
  type AutoReviewMarkAttrs,
} from '@inkweld/prosemirror/schema';
import { type Mark, type Node, type Slice } from 'prosemirror-model';
import { type EditorState, type Transaction } from 'prosemirror-state';

/** A suggestion's text and mark as they were before it was resolved. */
export interface CapturedSuggestion {
  /** Document position of the text, to choose between equal places. */
  from: number;
  /** The text block's content before and after the suggestion. */
  before: string;
  after: string;
  /** The text the suggestion covered. */
  original: string;
  /** The same text with its formatting and the suggestion's mark. */
  slice: Slice;
  mark: Mark;
}

/** How much text on each side has to match when the block was edited. */
const CONTEXT_LENGTH = 24;

/** Stands in for a mention or an image, so offsets stay positions. */
const LEAF = '\ufffc';

/** Record what the suggestion covers. Null when it has no mark in the text. */
export function captureSuggestion(
  state: EditorState,
  suggestionId: string
): CapturedSuggestion | null {
  let found: { from: number; to: number; mark: Mark } | null = null as {
    from: number;
    to: number;
    mark: Mark;
  } | null;
  state.doc.descendants((node, pos) => {
    if (!node.isInline) return true;
    const mark = node.marks.find(
      m =>
        m.type.name === AUTO_REVIEW_MARK_NAME &&
        (m.attrs as AutoReviewMarkAttrs).id === suggestionId
    );
    if (mark) {
      found = {
        from: found?.from ?? pos,
        to: pos + node.nodeSize,
        mark: found?.mark ?? mark,
      };
    }
    return false;
  });
  if (!found) return null;

  const { from, to, mark } = found;
  const $from = state.doc.resolve(from);
  const block = $from.parent;
  const start = $from.start();
  if (to > $from.end()) return null;
  const text = blockText(block);
  return {
    from,
    before: text.slice(0, from - start),
    after: text.slice(to - start),
    original: text.slice(from - start, to - start),
    slice: state.doc.slice(from, to),
    mark,
  };
}

/**
 * The transaction that brings a resolved suggestion back, with the text it
 * covered. `current` is what stands in its place now. Null when that text
 * can't be found any more, because someone has edited it since.
 */
export function restoreSuggestion(
  state: EditorState,
  captured: CapturedSuggestion,
  current: string
): Transaction | null {
  const from = locate(state.doc, captured, current);
  if (from === null) return null;
  const to = from + current.length;
  return current === captured.original
    ? state.tr.addMark(from, to, captured.mark)
    : state.tr.replaceRange(from, to, captured.slice);
}

function locate(
  doc: Node,
  captured: CapturedSuggestion,
  current: string
): number | null {
  const before = captured.before.slice(-CONTEXT_LENGTH);
  const after = captured.after.slice(0, CONTEXT_LENGTH);
  const needle = before + current + after;
  if (!needle) return null;

  let exact: number | null = null as number | null;
  let nearest: number | null = null as number | null;
  const closer = (candidate: number, best: number | null) =>
    best === null ||
    Math.abs(candidate - captured.from) < Math.abs(best - captured.from);

  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const text = blockText(node);
    if (text === captured.before + current + captured.after) {
      const at = pos + 1 + captured.before.length;
      if (closer(at, exact)) exact = at;
    }
    for (
      let index = text.indexOf(needle);
      index !== -1;
      index = text.indexOf(needle, index + 1)
    ) {
      const at = pos + 1 + index + before.length;
      if (closer(at, nearest)) nearest = at;
    }
    return false;
  });
  return exact ?? nearest;
}

function blockText(block: Node): string {
  return block.textBetween(0, block.content.size, undefined, LEAF);
}
