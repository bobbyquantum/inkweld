/**
 * Undo for a resolved auto-review suggestion.
 *
 * Accepting or rejecting happens on the server and reaches the editor as a
 * remote change, which the editor's own undo history leaves alone. What the
 * suggestion covered is captured beforehand, and put back at the same place
 * in the text as it is now. That change replaces the whole document as far as
 * ProseMirror can tell, so the place is found by its text, not by position.
 */

import {
  AUTO_REVIEW_MARK_NAME,
  type AutoReviewMarkAttrs,
} from '@inkweld/prosemirror/schema';
import { type Mark, type Node, type Slice } from 'prosemirror-model';
import { type EditorState, type Transaction } from 'prosemirror-state';
import { type EditorView } from 'prosemirror-view';

/** A suggestion's text and mark as they were before it was resolved. */
export interface CapturedSuggestion {
  /** The text block's content before and after the suggestion. */
  before: string;
  after: string;
  /** The text the suggestion covered. */
  original: string;
  /** What stands in its place once it is resolved. */
  current: string;
  /** The same text with its formatting and the suggestion's mark. */
  slice: Slice;
  mark: Mark;
  /** Which of the whole blocks that read the same is the suggestion's. */
  block: Place;
  /** Which of the places with the same text around them is. */
  passage: Place;
}

/** One place among several that read the same, in document order. */
interface Place {
  index: number;
  total: number;
}

/** How much text on each side has to match when the block was edited. */
const CONTEXT_LENGTH = 24;

/** Stands in for a mention or an image, so offsets stay positions. */
const LEAF = '\ufffc';

/**
 * Record what the suggestion covers, and where: `current` is the text that
 * will stand in its place, its own when it is rejected. Null when the
 * suggestion has no mark in the text.
 */
export function captureSuggestion(
  state: EditorState,
  suggestionId: string,
  current?: string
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
  const original = text.slice(from - start, to - start);
  const texts = {
    before: text.slice(0, from - start),
    after: text.slice(to - start),
    original,
    current: current ?? original,
  };
  const resolved = (
    texts.current
      ? state.tr.insertText(texts.current, from, to)
      : state.tr.delete(from, to)
  ).doc;
  const placeIn = (places: number[]): Place => ({
    index: places.indexOf(from),
    total: places.length,
  });
  return {
    ...texts,
    slice: state.doc.slice(from, to),
    mark,
    block: placeIn(findBlocks(resolved, texts)),
    passage: placeIn(findPassages(resolved, texts)),
  };
}

/**
 * The transaction that brings a resolved suggestion back, with the text it
 * covered. Null when its place can't be told any more, because someone has
 * edited it, or added or removed text that reads the same.
 */
export function restoreSuggestion(
  state: EditorState,
  captured: CapturedSuggestion
): Transaction | null {
  const from =
    pick(findBlocks(state.doc, captured), captured.block) ??
    pick(findPassages(state.doc, captured), captured.passage);
  if (from === null) return null;
  const to = from + captured.current.length;
  return captured.current === captured.original
    ? state.tr.addMark(from, to, captured.mark)
    : state.tr.replace(from, to, captured.slice);
}

/** Why an Undo did nothing. Each has a text in `editor.autoReview.undoFailed`. */
export type UndoFailure = 'changed' | 'early' | 'readOnly';

/**
 * Bring a resolved suggestion back in an open text. The answer is null, or
 * what kept it from being done.
 */
export function undoResolved(
  view: EditorView,
  captured: CapturedSuggestion
): UndoFailure | null {
  if (!view.editable) return 'readOnly';
  const tr = restoreSuggestion(view.state, captured);
  if (tr?.docChanged) {
    view.dispatch(tr);
    return null;
  }
  // As long as it is marked, what the server did hasn't reached this text
  const { id } = captured.mark.attrs as AutoReviewMarkAttrs;
  return tr || captureSuggestion(view.state, id) ? 'early' : 'changed';
}

type Texts = Pick<CapturedSuggestion, 'before' | 'after' | 'current'>;

/** The same place as before, provided there are as many as there were. */
function pick(places: number[], { index, total }: Place): number | null {
  return places.length === total ? (places[index] ?? null) : null;
}

/** Where the resolved text stands in a block that is otherwise unchanged. */
function findBlocks(doc: Node, { before, after, current }: Texts): number[] {
  const places: number[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (blockText(node) === before + current + after) {
      places.push(pos + 1 + before.length);
    }
    return false;
  });
  return places;
}

/** Where the resolved text stands with the same text right around it. */
function findPassages(doc: Node, texts: Texts): number[] {
  const before = texts.before.slice(-CONTEXT_LENGTH);
  const needle = before + texts.current + texts.after.slice(0, CONTEXT_LENGTH);
  const places: number[] = [];
  if (!needle) return places;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const text = blockText(node);
    for (
      let index = text.indexOf(needle);
      index !== -1;
      index = text.indexOf(needle, index + 1)
    ) {
      places.push(pos + 1 + index + before.length);
    }
    return false;
  });
  return places;
}

function blockText(block: Node): string {
  return block.textBetween(0, block.content.size, undefined, LEAF);
}
