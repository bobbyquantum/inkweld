import { extendedSchema as schema } from '@components/element-ref/extended-schema';
import { type Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';

import {
  captureSuggestion,
  restoreSuggestion,
  undoResolved,
} from './auto-review-undo';

const mark = schema.marks['auto_review'].create({
  id: 's1',
  message: 'Spelling',
  suggestion: 'the',
  category: 'spelling',
  severity: 'error',
});

const paragraph = (...content: Node[]) =>
  schema.node('paragraph', null, content);
const stateOf = (...blocks: Node[]) =>
  EditorState.create({ doc: schema.node('doc', null, blocks) });

/** "Row *teh* boat home.", with the suggestion on "teh" (in bold). */
const reviewed = stateOf(
  paragraph(schema.text('First.')),
  paragraph(
    schema.text('Row '),
    schema.text('teh', [schema.marks['strong'].create(), mark]),
    schema.text(' boat home.')
  )
);

describe('auto-review undo', () => {
  it('puts the original text and its mark back after an accept', () => {
    const captured = captureSuggestion(reviewed, 's1', 'the')!;
    const accepted = stateOf(
      paragraph(schema.text('First.')),
      paragraph(schema.text('Row the boat home.'))
    );
    const tr = restoreSuggestion(accepted, captured)!;
    expect(tr.doc.toJSON()).toEqual(reviewed.doc.toJSON());
  });

  it('marks the text again after a reject', () => {
    const captured = captureSuggestion(reviewed, 's1')!;
    const rejected = reviewed.apply(
      reviewed.tr.removeMark(0, reviewed.doc.content.size, mark)
    );
    const tr = restoreSuggestion(rejected, captured)!;
    expect(tr.doc.toJSON()).toEqual(reviewed.doc.toJSON());
  });

  it('finds the place after edits elsewhere', () => {
    const captured = captureSuggestion(reviewed, 's1', 'the')!;
    const edited = stateOf(
      paragraph(schema.text('Something new, longer than before.')),
      paragraph(schema.text('Now: Row the boat home. And back.'))
    );
    expect(restoreSuggestion(edited, captured)!.doc.textContent).toContain(
      'Now: Row teh boat home. And back.'
    );
  });

  it('gives up when the text itself has been rewritten', () => {
    const captured = captureSuggestion(reviewed, 's1', 'the')!;
    const rewritten = stateOf(paragraph(schema.text('They rowed home.')));
    expect(restoreSuggestion(rewritten, captured)).toBeNull();
  });

  describe('next to a paragraph that reads the same', () => {
    const twin = paragraph(schema.text('Row the boat home.'));
    const both = stateOf(...reviewed.doc.children, twin);
    const captured = captureSuggestion(both, 's1', 'the')!;
    const restored = (...blocks: Node[]) =>
      restoreSuggestion(stateOf(...blocks), captured)?.doc.children.map(
        block => block.textContent
      );

    it('restores its own paragraph', () => {
      expect(restored(twin, twin)).toEqual([
        'Row teh boat home.',
        'Row the boat home.',
      ]);
    });

    it('restores it after an edit beside the passage', () => {
      const edited = paragraph(schema.text('Now: Row the boat home.'));
      expect(restored(edited, twin)).toEqual([
        'Now: Row teh boat home.',
        'Row the boat home.',
      ]);
    });

    it('leaves the other one alone when its own is gone', () => {
      const rewritten = paragraph(schema.text('They rowed.'));
      expect(restored(rewritten, twin)).toBeUndefined();
    });
  });

  it('brings back the whole text of a paragraph', () => {
    const state = stateOf(
      paragraph(schema.text('First.')),
      paragraph(schema.text('Cut me.', [mark]))
    );
    const captured = captureSuggestion(state, 's1', '')!;
    const accepted = stateOf(paragraph(schema.text('First.')), paragraph());
    const tr = restoreSuggestion(accepted, captured)!;
    expect(tr.doc.toJSON()).toEqual(state.doc.toJSON());
  });

  describe('in an open text', () => {
    let view: EditorView;
    const accepted = reviewed.apply(reviewed.tr.insertText('the', 13, 16));
    const rejected = reviewed.apply(reviewed.tr.removeMark(13, 16, mark));

    const show = (state: EditorState, editable = true) => {
      view = new EditorView(null, { state, editable: () => editable });
    };

    afterEach(() => view.destroy());

    it.each([
      ['an accept', 'the', accepted],
      ['a reject', undefined, rejected],
    ])(
      'waits until %s has arrived there',
      (_action, replacement, afterwards) => {
        const captured = captureSuggestion(reviewed, 's1', replacement)!;
        show(reviewed);

        expect(undoResolved(view, captured)).toBe('early');
        expect(view.state).toBe(reviewed);

        view.updateState(afterwards);
        expect(undoResolved(view, captured)).toBeNull();
        expect(view.state.doc.toJSON()).toEqual(reviewed.doc.toJSON());
      }
    );

    it('changes nothing that can only be read', () => {
      show(accepted, false);
      const captured = captureSuggestion(reviewed, 's1', 'the')!;

      expect(undoResolved(view, captured)).toBe('readOnly');
      expect(view.state).toBe(accepted);
    });

    it('gives up when the place has been rewritten', () => {
      show(stateOf(paragraph(schema.text('They rowed home.'))));
      const captured = captureSuggestion(reviewed, 's1', 'the')!;

      expect(undoResolved(view, captured)).toBe('changed');
    });
  });

  it('captures nothing for a suggestion without a mark', () => {
    expect(captureSuggestion(reviewed, 'other')).toBeNull();
  });
});
