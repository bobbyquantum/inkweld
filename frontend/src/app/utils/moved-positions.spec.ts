import { type Node } from 'prosemirror-model';
import { EditorState, type Transaction } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';

import { paragraph } from '../../testing/open-chapter';
import { extendedSchema } from '../components/element-ref/extended-schema';
import { MovedPositions } from './moved-positions';

/** A text with these lines, divided by "|". */
const text = (lines: string): Node =>
  extendedSchema.node(
    'doc',
    null,
    lines.split('|').map(line => paragraph(line))
  );

const typeAt = (doc: Node, position: number, words: string): Transaction =>
  EditorState.create({ doc }).tr.insertText(words, position);

/** What Undo, or somebody else's change, does: a new text for the old one. */
const replaceAll = (before: Node, after: Node): Transaction =>
  EditorState.create({ doc: before }).tr.replaceWith(
    0,
    before.content.size,
    after.content
  );

/**
 * Which letters stand now where those of the old text have moved to, with "_"
 * for each that is said to be gone.
 */
function movedLetters(before: string, after: string): string {
  const { doc } = replaceAll(text(before), text(after));
  const places = new MovedPositions(replaceAll(text(before), text(after)));
  let letters = '';
  text(before).descendants((node, position) => {
    for (let i = 0; i < (node.text?.length ?? 0); i++) {
      const { pos, deleted } = places.mapResult(position + i);
      letters += deleted ? '_' : doc.textBetween(pos, pos + 1);
    }
  });
  return letters;
}

describe('MovedPositions', () => {
  const ferry = text('The ferry left.');
  const typed = typeAt(ferry, 5, 'old ');

  it.each([
    ['is typed there', typed],
    ['stands there in a whole new text', replaceAll(ferry, typed.doc)],
  ])('goes in front of or behind what %s', (_name, tr) => {
    expect(new MovedPositions(tr).map(5)).toBe(9);
    expect(new MovedPositions(tr, -1).map(5)).toBe(5);
    expect(new MovedPositions(tr, -1).map(5, 1)).toBe(9);
  });

  it('moves by each change of a transaction in front of it', () => {
    const tr = typeAt(ferry, 1, 'Low water. ').insertText(' at six', 26);
    expect(tr.doc.textContent).toBe('Low water. The ferry left at six.');

    expect([1, 5, 15].map(place => new MovedPositions(tr).map(place))).toEqual([
      12, 16, 33,
    ]);
  });

  it.each([
    ['a word more', 'The ferry left.', 'The old ferry left.'],
    ['a line more', 'The ferry left.', 'At six.|The ferry left.'],
    ['a letter doubled', 'Baa', 'Baaa'],
    ['nothing new', 'The ferry left.', 'The ferry left.'],
  ])('keeps its place in a whole new text with %s', (_name, before, after) => {
    expect(movedLetters(before, after)).toBe(before);
  });

  it.each([
    ['The old ferry left.', 'The ferry left.', 'The ____ferry left.'],
    ['The old ferry left.', 'The new ferry left.', 'The ___ ferry left.'],
    ['Baaa', 'Baa', 'Baa_'],
  ])('says what is gone from "%s" in "%s"', (before, after, letters) => {
    expect(movedLetters(before, after)).toBe(letters);
  });

  it('puts what is gone where that was', () => {
    const tr = replaceAll(typed.doc, ferry);

    expect([5, 7, 9].map(place => new MovedPositions(tr).map(place))).toEqual([
      5, 5, 5,
    ]);
  });
});
