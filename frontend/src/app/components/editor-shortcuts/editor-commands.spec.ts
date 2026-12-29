import { extendedSchema as schema } from '@components/element-ref/extended-schema';
import { Fragment, type Node, Slice } from 'prosemirror-model';
import {
  AllSelection,
  type Command,
  EditorState,
  TextSelection,
} from 'prosemirror-state';
import { type EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';

import {
  clearFormatting,
  insertHorizontalRule,
  nextCellOrNewRow,
  setTextStyle,
  toggleBlockquote,
  toggleList,
} from './editor-commands';
import { createPasteColorPlugin } from './paste-color-plugin';

const p = (text = '', attrs: object | null = null): Node =>
  schema.node('paragraph', attrs, text ? schema.text(text) : undefined);

/** Run commands on a document, with the cursor at `at`; everything if absent. */
function run(doc: Node, at: number | null, ...commands: Command[]) {
  const view = {
    state: EditorState.create({
      doc,
      selection:
        at === null ? new AllSelection(doc) : TextSelection.create(doc, at),
    }),
  };
  for (const command of commands) {
    command(
      view.state,
      tr => (view.state = view.state.apply(tr)),
      view as unknown as EditorView
    );
  }
  return view.state;
}

describe('editor commands', () => {
  it('keeps the alignment when a paragraph becomes a heading and back', () => {
    const doc = schema.node('doc', null, p('Title', { align: 'center' }));
    const heading = run(doc, 1, setTextStyle(2)).doc.firstChild!;
    expect(heading.type.name).toBe('heading');
    expect(heading.attrs).toMatchObject({ level: 2, align: 'center' });

    const back = run(doc, 1, setTextStyle(2), setTextStyle(0)).doc.firstChild!;
    expect(back.type.name).toBe('paragraph');
    expect(back.attrs['align']).toBe('center');
  });

  it('puts a paragraph in a quote and takes it out again', () => {
    const doc = schema.node('doc', null, p('said'));
    expect(run(doc, 1, toggleBlockquote).doc.toString()).toBe(
      'doc(blockquote(paragraph("said")))'
    );
    expect(run(doc, 1, toggleBlockquote, toggleBlockquote).doc.toString()).toBe(
      'doc(paragraph("said"))'
    );
  });

  it('turns a bullet list into a numbered one in place', () => {
    const item = schema.node('list_item', null, p('item'));
    const doc = schema.node(
      'doc',
      null,
      schema.node('bullet_list', null, item)
    );
    const numbers = toggleList(
      schema.nodes['ordered_list'],
      schema.nodes['list_item']
    );
    expect(run(doc, 4, numbers).doc.toString()).toBe(
      'doc(ordered_list(list_item(paragraph("item"))))'
    );
  });

  it('puts the cursor after a rule, in the paragraph that follows', () => {
    const doc = schema.node('doc', null, [p('one'), p('two')]);
    const state = run(doc, 4, insertHorizontalRule);
    expect(state.doc.toString()).toBe(
      'doc(paragraph("one"), horizontal_rule, paragraph("two"))'
    );
    expect(state.selection.$from.parent.textContent).toBe('two');
  });

  it('puts a rule below the table when text in a cell is selected', () => {
    const row = schema.node('table_row', null, [
      schema.node('table_cell', null, p('Alice')),
      schema.node('table_cell', null, p('30')),
    ]);
    const table = schema.node('table', null, row);
    const doc = schema.node('doc', null, [table, p('after')]);
    const view = {
      state: EditorState.create({
        doc,
        selection: TextSelection.create(doc, 4, 9),
      }),
    };
    insertHorizontalRule(view.state, tr => (view.state = view.state.apply(tr)));
    expect(view.state.doc.firstChild!.eq(table)).toBe(true);
    expect(view.state.doc.child(1).type.name).toBe('horizontal_rule');
    expect(view.state.doc.childCount).toBe(3);
    expect(view.state.selection.$from.parent.textContent).toBe('after');
  });

  it('adds a row when Tab is pressed in the last cell', () => {
    const cell = schema.node('table_cell', null, p('x'));
    const table = schema.node(
      'table',
      null,
      schema.node('table_row', null, cell)
    );
    const doc = schema.node('doc', null, table);
    const state = run(doc, 4, nextCellOrNewRow);
    expect(state.doc.firstChild!.childCount).toBe(2);
    expect(state.selection.$from.index(1)).toBe(1);
    expect(
      run(schema.node('doc', null, p('x')), 1, nextCellOrNewRow).doc.childCount
    ).toBe(1);
  });

  it('clears formatting but keeps comments', () => {
    const text = schema.text('noted', [
      schema.marks['strong'].create(),
      schema.marks['comment'].create({ commentId: 'c1' }),
    ]);
    const doc = schema.node('doc', null, schema.node('paragraph', null, text));
    const marks = run(doc, null, clearFormatting).doc.firstChild!.firstChild!
      .marks;
    expect(marks.map(m => m.type.name)).toEqual(['comment']);
  });

  it('has no formatting to clear in plain text', () => {
    const doc = schema.node('doc', null, p('plain'));
    const state = EditorState.create({ doc, selection: new AllSelection(doc) });
    expect(clearFormatting(state)).toBe(false);
  });

  it('types plain text after clearing the formatting at the cursor', () => {
    const doc = schema.node('doc', null, [
      schema.node('paragraph', null, [
        schema.text('bold', [schema.marks['strong'].create()]),
      ]),
    ]);
    expect(run(doc, 3, clearFormatting).storedMarks).toEqual([]);
  });

  it('keeps typing inside a comment after clearing at the cursor', () => {
    const comment = schema.marks['comment'].create({ commentId: 'c1' });
    const doc = schema.node('doc', null, [
      schema.node('paragraph', null, [
        schema.text('bold', [schema.marks['strong'].create(), comment]),
      ]),
    ]);
    expect(run(doc, 3, clearFormatting).storedMarks).toEqual([comment]);
  });
});

describe('createPasteColorPlugin', () => {
  it('drops pasted colours and keeps other formatting', () => {
    const text = schema.text('black', [
      schema.marks['strong'].create(),
      schema.marks['text_color'].create({ color: '#000000' }),
      schema.marks['text_background_color'].create({
        backgroundColor: '#ffffff',
      }),
    ]);
    const slice = new Slice(
      Fragment.from(schema.node('paragraph', null, text)),
      1,
      1
    );
    const plugin = createPasteColorPlugin();
    const pasted = plugin.props.transformPasted!.call(
      plugin,
      slice,
      {} as EditorView,
      false
    );
    expect(
      pasted.content.firstChild!.firstChild!.marks.map(m => m.type.name)
    ).toEqual(['strong']);
    expect(pasted.openStart).toBe(1);
  });
});
