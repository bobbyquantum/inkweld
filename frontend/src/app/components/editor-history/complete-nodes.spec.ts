import { extendedSchema } from '@components/element-ref/extended-schema';
import { type Node } from 'prosemirror-model';
import {
  type Command,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import {
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  CellSelection,
  deleteColumn,
  deleteRow,
  mergeCells,
  splitCell,
  tableEditing,
  TableMap,
} from 'prosemirror-tables';
import { type EditorView } from 'prosemirror-view';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { yXmlFragmentToProseMirrorRootNode } from 'y-prosemirror';

import {
  clickAfter,
  OpenChapter,
  paragraph,
  type,
} from '../../../testing/open-chapter';
import { redo, undo } from '.';

const { nodes } = extendedSchema;

// prosemirror-schema-list is mocked globally in specs.
let lists: typeof import('prosemirror-schema-list');
beforeAll(async () => {
  lists = await vi.importActual('prosemirror-schema-list');
});

let chapter: OpenChapter;
let view: EditorView;
let mara: EditorView;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

const open = (...blocks: Node[]) => {
  chapter = OpenChapter.with(...blocks);
  view = chapter.openEditor(tableEditing());
  mara = chapter.shareWithCoAuthor().openEditor(tableEditing());
};

/** Run a command after a rest, so it begins a step. */
const run = (editor: EditorView, command: Command) => {
  vi.advanceTimersByTime(501);
  expect(command(editor.state, editor.dispatch)).toBe(true);
};

/** Two commands that are one step. */
const both =
  (first: Command, second: Command): Command =>
  (state, dispatch) => {
    const { tr } = state;
    let now = state;
    const add = (part: Transaction) => {
      part.steps.forEach(step => tr.step(step));
      now = now.apply(part);
    };
    const isDone = first(now, add) && second(now, add);
    dispatch?.(tr);
    return isDone;
  };

const undoAll = () => {
  while (undo(view));
};
const redoAll = () => {
  while (redo(view));
};

/** The text as it is stored. This is what every other device gets. */
const stored = () =>
  yXmlFragmentToProseMirrorRootNode(chapter.text, extendedSchema);

describe('what Undo leaves of a table', () => {
  const cell = (word: string, attrs = {}) =>
    nodes[/^[A-Z]/.test(word) ? 'table_header' : 'table_cell'].create(
      attrs,
      paragraph(word)
    );
  const row = (...cells: Node[]) => nodes['table_row'].create(null, cells);
  /** Each row as its words. Those with a capital are headers. */
  const table = (...rows: string[]) =>
    nodes['table'].create(
      null,
      rows.map(words => row(...words.split(' ').map(word => cell(word))))
    );

  /** A dot is an empty cell, and # an empty header. */
  const rows = () =>
    stored().firstChild!.children.map(({ children }) =>
      children
        .map(
          ({ textContent, type }) =>
            textContent || (type.name === 'table_header' ? '#' : '.')
        )
        .join(' ')
    );

  /** Where a cell of the table begins. */
  const placeOf = ({ state }: EditorView, line: number, column: number) => {
    const all = state.doc.firstChild!;
    return 1 + TableMap.get(all).positionAt(line, column, all);
  };

  /** Put the cursor into a cell. */
  const click = (editor: EditorView, line: number, column: number) => {
    const { doc, tr } = editor.state;
    // Behind the beginnings of the cell and its paragraph.
    const place = placeOf(editor, line, column) + 2;
    editor.dispatch(tr.setSelection(TextSelection.create(doc, place)));
  };

  type Place = [line: number, column: number];
  const selectCells = (editor: EditorView, first: Place, last: Place) => {
    const { doc, tr } = editor.state;
    const [from, to] = [first, last].map(place => placeOf(editor, ...place));
    editor.dispatch(tr.setSelection(CellSelection.create(doc, from, to)));
  };

  /** The co-author writes something into a cell. */
  const writeHers = (line: number, column: number) => {
    click(mara, line, column);
    type(mara, 'hers');
  };

  it.each<[string, Command, string[], string[]]>([
    [
      'the row that they have written in',
      addRowAfter,
      ['a b', 'mine hers', 'c d'],
      ['a b', '. hers', 'c d'],
    ],
    [
      'the column that they have written in',
      addColumnAfter,
      ['a hers b', 'c mine d'],
      ['a hers b', 'c . d'],
    ],
    [
      'the first column, if they have written in it',
      addColumnBefore,
      ['mine a b', 'hers c d'],
      ['. a b', 'hers c d'],
    ],
  ])('is %s, with all of its cells', (_name, command, written, left) => {
    open(table('a b', 'c d'));
    click(view, 0, 0);
    run(view, command);
    for (const [editor, word] of [
      [view, 'mine'],
      [mara, 'hers'],
    ] as const) {
      const line = written.findIndex(words => words.includes(word));
      click(editor, line, written[line].split(' ').indexOf(word));
      type(editor, word);
    }
    expect(rows()).toEqual(written);
    const before = stored();

    undoAll();
    expect(rows()).toEqual(left);
    expect(view.state.doc.toJSON()).toEqual(stored().toJSON());
    expect(mara.state.doc.toJSON()).toEqual(stored().toJSON());
    redoAll();
    expect(stored().toJSON()).toEqual(before.toJSON());
  });

  it('has a header cell again where one was', () => {
    open(table('A B', 'c d'));
    click(view, 0, 0);
    run(view, addColumnAfter);
    writeHers(1, 1);

    undoAll();
    expect(rows()).toEqual(['A # B', 'c hers d']);
  });

  it('has its columns in the same order, whatever was deleted before', () => {
    open(table('a b c', 'd e f'));
    click(view, 0, 0);
    run(view, deleteColumn);
    click(view, 0, 0);
    run(view, addColumnAfter);
    writeHers(1, 1);

    undo(view);
    expect(rows()).toEqual(['b . c', 'e hers f']);
    undo(view);
    expect(rows()).toEqual(['a b . c', 'd e hers f']);
  });

  it('has all columns that they have written in since they came back', () => {
    open(table('I ii iii', 'A b c'));
    selectCells(view, [0, 0], [1, 1]);
    run(view, deleteColumn);
    expect(rows()).toEqual(['iii', 'c']);
    undo(view);
    writeHers(1, 0);
    writeHers(1, 1);

    redo(view);
    expect(rows()).toEqual(['# . iii', 'hers hers c']);
    undo(view);
    expect(rows()).toEqual(['I ii iii', 'hersA hersb c']);
  });

  it.each<[string, string[], string[]]>([
    ['cells', ['a b', 'c d'], ['a b', '. hers', 'c d']],
    ['headers', ['A B', 'C D'], ['A B', '# hers', 'C D']],
  ])('has a new row of %s in the columns that come back', (_n, all, left) => {
    open(table(...all));
    click(view, 0, 0);
    run(view, deleteColumn);
    click(view, 0, 0);
    run(view, addRowAfter);
    writeHers(1, 0);
    const written = rows();

    undoAll();
    expect(rows()).toEqual(left);
    redoAll();
    expect(rows()).toEqual(written);
  });

  it('has a new row in which they have joined the cells', () => {
    open(table('a b c', 'd e f'));
    click(view, 0, 2);
    run(view, deleteColumn);
    click(view, 1, 0);
    run(view, addRowAfter);
    selectCells(mara, [2, 0], [2, 1]);
    run(mara, mergeCells);
    writeHers(2, 0);
    expect(rows()).toEqual(['a b', 'd e', 'hers']);

    undoAll();
    expect(rows()).toEqual(['a b c', 'd e f', 'hers .']);
  });

  it('has a row that comes back in the columns that they have added', () => {
    open(table('a b', 'c d'));
    click(view, 0, 0);
    run(view, deleteColumn);
    click(view, 1, 0);
    run(view, deleteRow);
    click(mara, 0, 0);
    run(mara, addColumnAfter);
    writeHers(0, 1);

    undo(view);
    expect(rows()).toEqual(['b hers', 'd .']);
    undo(view);
    expect(rows()).toEqual(['a b hers', 'c d .']);
    redoAll();
    expect(rows()).toEqual(['b hers']);
  });

  it('has as many cells beside one that reaches below the last row', () => {
    const tall = cell('b', { rowspan: 2 });
    open(
      nodes['table'].create(null, [
        row(cell('a'), cell('i')),
        row(tall, cell('ii')),
        row(cell('iii')),
      ])
    );
    click(view, 1, 0);
    run(view, both(addColumnAfter, splitCell));
    writeHers(0, 1);
    click(mara, 2, 0);
    run(mara, deleteRow);
    expect(rows()).toEqual(['a hers i', 'b . ii']);

    undo(view);
    expect(rows()).toEqual(['a hers i', 'b . ii']);
  });

  it.each<[string, Node, string[]]>([
    [
      'rows',
      nodes['table'].create(null, [
        row(cell('a', { rowspan: 2 }), cell('b')),
        row(cell('d')),
      ]),
      ['a b', 'd'],
    ],
    [
      'columns',
      nodes['table'].create(null, [
        row(cell('a', { colspan: 2 })),
        row(cell('c'), cell('d')),
      ]),
      ['a', 'c d'],
    ],
  ])(
    'has no more cells than before beside joined %s',
    (_name, joined, left) => {
      open(joined);
      click(view, 0, 1);
      run(view, addColumnAfter);
      expect(rows()).not.toEqual(left);

      undoAll();
      expect(rows()).toEqual(left);
    }
  );

  it.each<[string, Node, Command, string, string[], object]>([
    [
      'column',
      nodes['table'].create(null, [
        row(cell('a', { colspan: 2, colwidth: [80, 90] }), cell('b')),
        row(cell('c'), cell('d'), cell('e')),
      ]),
      addColumnAfter,
      'c',
      ['a b', 'c hers d e'],
      { colspan: 3, colwidth: [80, 0, 90] },
    ],
    [
      'row',
      nodes['table'].create(null, [
        row(cell('a', { rowspan: 2 }), cell('b')),
        row(cell('d')),
        row(cell('e'), cell('f')),
      ]),
      addRowAfter,
      'b',
      ['a b', 'hers', 'd', 'e f'],
      { rowspan: 3 },
    ],
  ])(
    'keeps a joined cell beside a new %s that they have written in',
    (_name, joined, command, beside, left, attrs) => {
      open(joined);
      clickAfter(view, beside);
      run(view, command);
      writeHers(1, 1);
      const before = stored();

      undo(view);
      expect(rows()).toEqual(left);
      expect(stored().firstChild!.firstChild!.firstChild!.attrs).toMatchObject(
        attrs
      );
      expect(view.state.doc.toJSON()).toEqual(stored().toJSON());
      expect(mara.state.doc.toJSON()).toEqual(stored().toJSON());
      redoAll();
      expect(stored().toJSON()).toEqual(before.toJSON());
      undo(view);
      expect(rows()).toEqual(left);
    }
  );

  it('has an empty cell in a row that has lost all the others', () => {
    open(table('a', 'c'));
    click(view, 0, 0);
    run(view, addColumnAfter);
    writeHers(0, 1);
    click(mara, 0, 0);
    run(mara, deleteColumn);
    expect(rows()).toEqual(['hers', '.']);

    undoAll();
    expect(rows()).toEqual(['hers', '.']);
  });

  it.each<[string, Command, Command, number[]]>([
    ['row', addRowAfter, deleteRow, [1, 0]],
    ['column', addColumnAfter, deleteColumn, [0, 1]],
  ])('is one empty cell if the %s was all of it', (_name, add, remove, at) => {
    open(table('a'));
    click(view, 0, 0);
    run(view, add);
    click(view, at[0], at[1]);
    type(view, 'mine');
    click(mara, 0, 0);
    run(mara, remove);

    undoAll();
    expect(rows()).toEqual(['.']);
    redoAll();
    expect(rows()).toEqual(['mine']);
  });
});

describe('what Undo leaves of other blocks', () => {
  beforeEach(() => {
    open(paragraph('One'));
    clickAfter(view, 'One');
  });

  it('is a list with the point that a co-author has written in', () => {
    run(view, lists.wrapInList(nodes['bullet_list']));
    run(view, lists.splitListItem(nodes['list_item']));
    run(view, lists.sinkListItem(nodes['list_item']));
    type(view, 'mine');
    clickAfter(mara, 'mine');
    type(mara, 'hers');
    const before = stored();
    expect(before.toString()).toBe(
      'doc(bullet_list(list_item(paragraph("One"), ' +
        'bullet_list(list_item(paragraph("minehers"))))))'
    );

    undoAll();
    expect(stored().toString()).toBe(
      'doc(bullet_list(list_item(paragraph, ' +
        'bullet_list(list_item(paragraph("hers"))))), paragraph("One"))'
    );
    redoAll();
    expect(stored().toJSON()).toEqual(before.toJSON());
  });

  it('is a speech in which a co-author has written how it is said', () => {
    const { speech, parenthetical, dialogue } = nodes;
    const said = dialogue.create(null, extendedSchema.text('Come back!'));
    const how = parenthetical.create(null, extendedSchema.text('shouting'));
    view.dispatch(view.state.tr.insert(5, speech.create(null, said)));
    mara.dispatch(mara.state.tr.insert(6, how));
    const before = stored();
    expect(before.lastChild!.toString()).toBe(
      'speech(parenthetical("shouting"), dialogue("Come back!"))'
    );

    undoAll();
    expect(stored().lastChild!.toString()).toBe(
      'speech(parenthetical("shouting"), dialogue)'
    );
    redoAll();
    expect(stored().toJSON()).toEqual(before.toJSON());
  });
});
