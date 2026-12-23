import { extendedSchema as schema } from '@components/element-ref/extended-schema';
import { type Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';

import { captureSuggestion, restoreSuggestion } from './auto-review-undo';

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
    const captured = captureSuggestion(reviewed, 's1')!;
    const accepted = stateOf(
      paragraph(schema.text('First.')),
      paragraph(schema.text('Row the boat home.'))
    );
    const tr = restoreSuggestion(accepted, captured, 'the')!;
    expect(tr.doc.toJSON()).toEqual(reviewed.doc.toJSON());
  });

  it('marks the text again after a reject', () => {
    const captured = captureSuggestion(reviewed, 's1')!;
    const rejected = reviewed.apply(
      reviewed.tr.removeMark(0, reviewed.doc.content.size, mark)
    );
    const tr = restoreSuggestion(rejected, captured, captured.original)!;
    expect(tr.doc.toJSON()).toEqual(reviewed.doc.toJSON());
  });

  it('finds the place after edits elsewhere', () => {
    const captured = captureSuggestion(reviewed, 's1')!;
    const edited = stateOf(
      paragraph(schema.text('Something new, longer than before.')),
      paragraph(schema.text('Now: Row the boat home. And back.'))
    );
    expect(
      restoreSuggestion(edited, captured, 'the')!.doc.textContent
    ).toContain('Now: Row teh boat home. And back.');
  });

  it('gives up when the text itself has been rewritten', () => {
    const captured = captureSuggestion(reviewed, 's1')!;
    const rewritten = stateOf(paragraph(schema.text('They rowed home.')));
    expect(restoreSuggestion(rewritten, captured, 'the')).toBeNull();
  });

  it('captures nothing for a suggestion without a mark', () => {
    expect(captureSuggestion(reviewed, 'other')).toBeNull();
  });
});
