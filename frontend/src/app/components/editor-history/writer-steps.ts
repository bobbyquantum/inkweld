import { MovedPositions } from '@utils/moved-positions';
import { type Transaction } from 'prosemirror-state';

/** Whoever rests longer than this while writing begins a new step. */
const REST_MS = 500;

/** A stretch of the text, from one position to another. */
type Place = readonly [from: number, to: number];

/**
 * What the writer has done in one editor, divided into the steps that Undo
 * takes back in one go.
 *
 * The rules are those of prosemirror-history: what is typed without a rest in
 * one place is one step, and so is a word while an input method composes it.
 * Everything else begins a step of its own.
 */
export interface WriterSteps {
  /** How many changes the writer has made */
  readonly changes: number;
  /** How many steps these have begun */
  readonly begun: number;
  /** Where the last change was. Only what is typed there goes on with it. */
  readonly places: readonly Place[];
  /** When the last change was made; 0 when there was none */
  readonly time: number;
  /** The word that was composed last */
  readonly composition?: unknown;
}

export const NO_STEPS: WriterSteps = {
  changes: 0,
  begun: 0,
  places: [],
  time: 0,
};

/** The steps after a transaction, whoever has made it. */
export function stepsAfter(steps: WriterSteps, tr: Transaction): WriterSteps {
  if (!tr.docChanged) return steps;
  const moved = { ...steps, places: movedPlaces(steps.places, tr) };
  if (!isByWriter(tr)) return moved;

  const composition = tr.getMeta('composition') as unknown;
  const isAddition = !!causeOf(tr)?.docChanged;
  const isSameWord =
    composition !== undefined && composition === steps.composition;
  const isTypedOn =
    tr.time - steps.time <= REST_MS && isBeside(steps.places, tr);
  const goesOn = isAddition || isSameWord || isTypedOn;
  return {
    changes: steps.changes + 1,
    begun: goesOn ? steps.begun : steps.begun + 1,
    places: isAddition ? moved.places : changedPlaces(tr),
    time: tr.time,
    composition: composition ?? steps.composition,
  };
}

/** What a plugin adds to a change belongs to whoever made that. */
function isByWriter(tr: Transaction): boolean {
  return [tr, causeOf(tr)].every(
    part => part?.getMeta('addToHistory') !== false
  );
}

/** The transaction that a plugin has added this one to. */
function causeOf(tr: Transaction): Transaction | undefined {
  return tr.getMeta('appendedTransaction') as Transaction | undefined;
}

/** Whether a change begins where the last one was. */
function isBeside(places: readonly Place[], tr: Transaction): boolean {
  let isBeside = false;
  tr.mapping.maps[0].forEach((start, end) => {
    isBeside ||= places.some(([from, to]) => start <= to && end >= from);
  });
  return isBeside;
}

/** What a transaction has changed. Formatting text doesn't count. */
function changedPlaces(tr: Transaction): readonly Place[] {
  for (const map of [...tr.mapping.maps].reverse()) {
    const places: Place[] = [];
    map.forEach((_start, _end, from, to) => places.push([from, to]));
    if (places.length > 0) return places;
  }
  return [];
}

function movedPlaces(
  places: readonly Place[],
  tr: Transaction
): readonly Place[] {
  const moves = new MovedPositions(tr);
  return places.map(([from, to]) => [moves.map(from), moves.map(to)]);
}
