import { extendedSchema } from '@components/element-ref/extended-schema';
import { type Node } from 'prosemirror-model';
import { type Command, TextSelection } from 'prosemirror-state';
import {
  addColumnBefore,
  addRowAfter,
  deleteColumn,
  deleteRow,
  tableEditing,
} from 'prosemirror-tables';
import { Transform } from 'prosemirror-transform';
import { type EditorView } from 'prosemirror-view';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import * as Y from 'yjs';

import {
  clickAfter,
  linesIn,
  OpenChapter,
  paragraph,
  selectWords,
  type,
} from '../../../testing/open-chapter';
import { redo, undo } from '.';

const { nodes, marks } = extendedSchema;

// Both are mocked globally in specs.
let commands: typeof import('prosemirror-commands');
let lists: typeof import('prosemirror-schema-list');
beforeAll(async () => {
  commands = await vi.importActual('prosemirror-commands');
  lists = await vi.importActual('prosemirror-schema-list');
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

/** Longer than the pause that divides two steps. */
const rest = () => vi.advanceTimersByTime(501);

const run = (view: EditorView, command: Command) =>
  command(view.state, view.dispatch);

/** Select from behind some words to behind some others. */
function selectBetween(view: EditorView, start: string, end: string): void {
  clickAfter(view, start);
  const { from } = view.state.selection;
  clickAfter(view, end);
  const { doc, selection, tr } = view.state;
  view.dispatch(
    tr.setSelection(TextSelection.create(doc, from, selection.from))
  );
}

/** Put a node where the cursor is, or in place of what is selected. */
const insert = (view: EditorView, node: Node) =>
  view.dispatch(view.state.tr.replaceSelectionWith(node));

describe('something that was brought back and changed since', () => {
  const LINES = ['The ferry left at six.', 'Nobody waved.'];
  let view: EditorView;

  beforeEach(() => {
    const chapter = OpenChapter.with(...LINES.map(line => paragraph(line)));
    view = chapter.openEditor();
  });

  it('is taken back as a whole', () => {
    clickAfter(view, 'six');
    type(view, ' sharp');
    rest();
    selectWords(view, ' sharp');
    run(view, commands.deleteSelection);
    undo(view);
    clickAfter(view, 'sh');
    type(view, '-');

    undo(view);
    expect(linesIn(view)[0]).toBe('The ferry left at six sharp.');
    undo(view);
    expect(linesIn(view)).toEqual(LINES);
  });

  it('is taken back with the step before if nothing is left of it', () => {
    clickAfter(view, 'six');
    type(view, ' sharp');
    rest();
    type(view, '!');
    const { from } = view.state.selection;
    view.dispatch(view.state.tr.delete(from - 1, from));
    expect(linesIn(view)[0]).toBe('The ferry left at six sharp.');

    undo(view);
    expect(linesIn(view)).toEqual(LINES);
    redo(view);
    expect(linesIn(view)[0]).toBe('The ferry left at six sharp.');
  });

  it('gets the words back that it had lost earlier, in their place', () => {
    selectWords(view, ' at six');
    run(view, commands.deleteSelection);
    rest();
    view.dispatch(view.state.tr.delete(0, 'The ferry left.'.length + 2));
    undo(view);
    clickAfter(view, 'ferry');
    type(view, '-');

    undo(view);
    undo(view);
    expect(linesIn(view)).toEqual(LINES);
  });
});

describe('a step that a co-author has changed meanwhile', () => {
  let view: EditorView;
  let mara: EditorView;

  beforeEach(() => {
    const chapter = OpenChapter.with(
      nodes['heading'].create({ level: 1 }, extendedSchema.text('Low Water')),
      paragraph('The ferry left.'),
      paragraph('Nobody waved.'),
      nodes['horizontal_rule'].create()
    );
    view = chapter.openEditor();
    mara = chapter.shareWithCoAuthor().openEditor();
  });

  it('keeps a line that was made a list and divided there', () => {
    clickAfter(view, 'The ferry');
    run(view, lists.wrapInList(nodes['bullet_list']));
    clickAfter(mara, 'The ferry');
    insert(mara, nodes['horizontal_rule'].create());
    const written = view.state.doc;

    undo(view);
    redo(view);
    expect(view.state.doc.toJSON()).toEqual(written.toJSON());
    expect(linesIn(mara)).toEqual(linesIn(view));
  });

  it('puts a restored line together the same way on both devices', () => {
    selectBetween(view, 'The f', 'left.');
    run(view, commands.deleteSelection);
    undo(view);
    clickAfter(mara, 'ferry ');
    type(mara, 'always ');
    rest();
    // The line goes above the title, so all of it is stored anew.
    const { doc, tr } = view.state;
    const [title, line] = doc.children;
    tr.delete(title.nodeSize, title.nodeSize + line.nodeSize);
    view.dispatch(tr.insert(0, line));

    undo(view);
    expect(linesIn(view)).toEqual([
      'Low Water',
      'The ferry always left.',
      'Nobody waved.',
    ]);
    expect(linesIn(mara)).toEqual(linesIn(view));
  });

  it('brings back one line where two were joined, not two', () => {
    clickAfter(view, 'The ferry left');
    insert(view, nodes['image'].create({ src: 'media:map' }));
    // From behind the picture into the next line.
    clickAfter(mara, 'The ferry left');
    const { from } = mara.state.selection;
    mara.dispatch(mara.state.tr.delete(from + 1, from + 10));
    rest();
    undo(view);

    clickAfter(view, 'The ferry');
    run(view, commands.wrapIn(nodes['blockquote']));
    const written = view.state.doc;
    undo(view);
    redo(view);
    expect(view.state.doc.toJSON()).toEqual(written.toJSON());
    expect(linesIn(mara)).toEqual(linesIn(view));
  });
});

describe('what a co-author has written at the same moment', () => {
  let view: EditorView;
  let mara: EditorView;
  let exchange: () => void;

  const open = (line: Node) => {
    const chapter = OpenChapter.with(line);
    const { hers, lines } = onTwoDevices(chapter);
    // Whoever has the higher number stands behind the other one.
    hers.doc.clientID = 1;
    chapter.doc.clientID = 2;
    view = chapter.openEditor();
    mara = hers.openEditor();
    exchange = () => {
      bringAll(lines);
      expect(mara.state.doc.toJSON()).toEqual(view.state.doc.toJSON());
    };
  };

  it('stays in the empty line in which both have begun', () => {
    open(paragraph());
    type(mara, 'Nobody waved. ');
    type(view, 'The ferry left.');
    exchange();
    expect(linesIn(view)).toEqual(['Nobody waved. The ferry left.']);

    undo(view);
    exchange();
    expect(linesIn(view)).toEqual(['Nobody waved. ']);
    redo(view);
    exchange();
    expect(linesIn(view)).toEqual(['Nobody waved. The ferry left.']);
  });

  it('stays beside a picture that has moved to a line of its own', () => {
    open(paragraph(nodes['image'].create({ src: 'media:map' })));
    type(view, 'The map: ');
    rest();
    run(view, commands.splitBlock);
    exchange();
    const { doc, tr } = mara.state;
    mara.dispatch(tr.setSelection(TextSelection.atEnd(doc)));
    type(mara, ' (old)');
    exchange();
    const written = view.state.doc;
    expect(linesIn(view)).toEqual(['The map: ', ' (old)']);

    undo(view);
    undo(view);
    exchange();
    expect(lettersIn(view)).toBe(' (old)');
    redo(view);
    redo(view);
    exchange();
    expect(view.state.doc.toJSON()).toEqual(written.toJSON());
  });
});

describe('whatever is written, in any order', () => {
  /** What the writer types, and what the co-author does. */
  const MINE = '①';
  const HERS = '②';

  const start = () => {
    const cells = ['a', 'b'].map(text =>
      nodes['table_cell'].create(null, paragraph(text))
    );
    const items = ['One', 'Two'].map(text =>
      nodes['list_item'].create(null, paragraph(text))
    );
    return OpenChapter.with(
      nodes['heading'].create({ level: 1 }, extendedSchema.text('Low Water')),
      paragraph(
        'The ferry left at ',
        extendedSchema.text('six', [marks['strong'].create()]),
        ' and nobody waved.'
      ),
      nodes['bullet_list'].create(null, items),
      nodes['blockquote'].create(null, paragraph('A line of a letter.')),
      nodes['table'].create(null, [
        nodes['table_row'].create(null, cells),
        nodes['table_row'].create(null, cells),
      ]),
      nodes['horizontal_rule'].create(),
      paragraph('The last line.')
    );
  };

  /** Its tables stay whole, as in the app. */
  const editorOf = (chapter: OpenChapter) => chapter.openEditor(tableEditing());

  it('goes through every text that there was, back and forward', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const chance = new Chance(seed);
      const chapter = start();
      const editors = [editorOf(chapter), editorOf(chapter)];
      const texts = [stored(chapter)];
      let now = 0;
      const step = (take: typeof undo, by: 1 | -1) => {
        const target = texts[now + by] ?? texts[now];
        now += target === texts[now] ? 0 : by;
        takeUntilOther(chapter, () => take(chance.pick(editors)));
        expect({ seed, text: stored(chapter) }).toEqual({ seed, text: target });
      };

      for (let i = 0; i < 30; i++) {
        rest();
        const choice = chance.below(10);
        if (choice < 2) step(undo, -1);
        else if (choice < 4) step(redo, 1);
        else {
          change(chance.pick(editors), chance, MINE);
          if (stored(chapter) === texts[now]) continue;
          texts.splice(now + 1, Infinity, stored(chapter));
          now++;
        }
      }
      while (now > 0) step(undo, -1);
      while (now < texts.length - 1) step(redo, 1);
    }
  });

  it('takes back all that the writer has typed, and nothing else', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const chance = new Chance(seed);
      const chapter = start();
      const view = editorOf(chapter);
      const mara = editorOf(chapter.shareWithCoAuthor());
      let letters = lettersIn(view);
      for (let i = 0; i < 24; i++) {
        rest();
        if (chance.below(3) > 0) {
          change(view, chance, MINE);
        } else {
          const before = lettersIn(view).length;
          write(mara, chance, HERS);
          letters += HERS.repeat(lettersIn(view).length - before);
        }
      }

      while (undo(view));
      expect({ seed, letters: sorted(lettersIn(view)) }).toEqual({
        seed,
        letters: sorted(letters),
      });
    }
  });

  it('brings all of it back, also beside the changes of a co-author', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const chance = new Chance(seed);
      const chapter = start();
      const view = editorOf(chapter);
      const mara = editorOf(chapter.shareWithCoAuthor());
      for (let i = 0; i < 24; i++) {
        rest();
        if (chance.below(3) > 0) change(view, chance, MINE);
        else change(mara, chance, HERS);
      }
      const written = withoutFormats(view);

      while (undo(view));
      while (redo(view));
      expect({ seed, text: withoutFormats(view) }).toEqual({
        seed,
        text: written,
      });
      expect(withoutFormats(mara)).toEqual(withoutFormats(view));
    }
  });

  it('leaves two devices with the same text, however late they hear', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const chance = new Chance(seed);
      const mine = start();
      const { hers, lines } = onTwoDevices(mine);
      const view = editorOf(mine);
      const mara = editorOf(hers);
      for (let i = 0; i < 30; i++) {
        for (const line of lines) line.bring(chance.below(4));
        rest();
        const choice = chance.below(10);
        if (choice < 2) undo(view);
        else if (choice < 3) redo(view);
        else if (choice < 7) change(view, chance, MINE);
        else change(mara, chance, HERS);
      }
      bringAll(lines);
      expect({ seed, text: stored(mine) }).toEqual({
        seed,
        text: stored(hers),
      });
    }
  });
});

/** Numbers that look random and are the same in every run. */
class Chance {
  constructor(private last: number) {}

  /** One of the whole numbers below this one, 0 included. */
  below(limit: number): number {
    this.last = (this.last * 48271) % 2147483647;
    return Math.floor((this.last / 2147483647) * limit);
  }

  pick<T>(choices: readonly T[]): T {
    return choices[this.below(choices.length)];
  }
}

/** Hands on the changes of one device to another one when it is told to. */
class SlowLine {
  private readonly waiting: Uint8Array[] = [];

  constructor(
    from: OpenChapter,
    private readonly to: OpenChapter
  ) {
    from.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (!(origin instanceof SlowLine)) this.waiting.push(update);
    });
  }

  /** Bring the next few changes. Says whether there were any. */
  bring(count: number): boolean {
    const updates = this.waiting.splice(0, count);
    for (const update of updates) Y.applyUpdate(this.to.doc, update, this);
    return updates.length > 0;
  }
}

/** The same chapter on a second device. Each hears of the other one later. */
function onTwoDevices(mine: OpenChapter) {
  const hers = new OpenChapter();
  Y.applyUpdate(hers.doc, Y.encodeStateAsUpdate(mine.doc));
  return {
    hers,
    lines: [new SlowLine(mine, hers), new SlowLine(hers, mine)],
  };
}

/** Until neither device has anything to tell the other one any more. */
function bringAll(lines: SlowLine[]): void {
  while (lines.some(line => line.bring(1)));
}

/** Add something to a text without changing what is there. */
function write(view: EditorView, chance: Chance, sign: string): void {
  selectSome(view, chance, 8);
  if (chance.below(3) > 0) {
    clickAtEnd(view);
    type(view, sign.repeat(1 + chance.below(4)));
  } else {
    const mark = marks[chance.pick(['strong', 'em', 'u'])];
    run(view, commands.toggleMark(mark));
  }
}

/** Do one of the many things that change a text. */
function change(view: EditorView, chance: Chance, sign: string): void {
  const choice = chance.below(10);
  if (choice < 5) return write(view, chance, sign);
  if (choice < 7) {
    selectSome(view, chance, chance.pick([8, Infinity]));
    return void run(view, commands.deleteSelection);
  }
  selectSome(view, chance, 0);
  run(view, chance.pick(blockChanges(chance)));
}

const blockChanges = (chance: Chance): Command[] => [
  commands.splitBlock,
  commands.joinTextblockBackward,
  commands.joinTextblockForward,
  commands.setBlockType(nodes['heading'], { level: 1 + chance.below(6) }),
  commands.setBlockType(nodes['paragraph']),
  commands.wrapIn(nodes['blockquote']),
  commands.lift,
  lists.wrapInList(nodes['bullet_list']),
  lists.sinkListItem(nodes['list_item']),
  addRowAfter,
  addColumnBefore,
  deleteRow,
  deleteColumn,
  insertNode(nodes['horizontal_rule'].create()),
  insertNode(nodes['image'].create({ src: `media:${chance.below(99)}` })),
  moveBlock(chance),
];

const insertNode =
  (node: Node): Command =>
  (state, dispatch) => {
    dispatch?.(state.tr.replaceSelectionWith(node, false));
    return true;
  };

/** Put one of the blocks of a text in another place. */
const moveBlock =
  (chance: Chance): Command =>
  ({ doc, tr }, dispatch) => {
    const from = chance.below(doc.childCount);
    const start = startOfBlock(doc, from);
    tr.delete(start, start + doc.child(from).nodeSize);
    const to = startOfBlock(tr.doc, chance.below(tr.doc.childCount + 1));
    dispatch?.(tr.insert(to, doc.child(from)));
    return true;
  };

const startOfBlock = (doc: Node, index: number) =>
  doc.children.slice(0, index).reduce((sum, node) => sum + node.nodeSize, 0);

/** Select some letters, or everything up to a second place. */
function selectSome(view: EditorView, chance: Chance, length: number): void {
  const { doc, tr } = view.state;
  const { size } = doc.content;
  const from = chance.below(size);
  const to = length === Infinity ? chance.below(size) : from + length;
  const places = [from, Math.min(to, size)].sort((a, b) => a - b);
  const [$from, $to] = places.map(place => doc.resolve(place));
  view.dispatch(tr.setSelection(TextSelection.between($from, $to)));
}

function clickAtEnd(view: EditorView): void {
  const { doc, selection, tr } = view.state;
  view.dispatch(tr.setSelection(TextSelection.create(doc, selection.to)));
}

const stored = ({ text }: OpenChapter) =>
  JSON.stringify(yXmlFragmentToProsemirrorJSON(text));

/** Some steps change nothing that can be seen, so take another one. */
function takeUntilOther(chapter: OpenChapter, take: () => boolean): void {
  const before = stored(chapter);
  while (take() && stored(chapter) === before);
}

const lettersIn = (view: EditorView) => view.state.doc.textContent;

const sorted = (letters: string) =>
  [...letters].sort((a, b) => (a < b ? -1 : 1)).join('');

/** The blocks and letters of a text without bold, italics and the like. */
function withoutFormats(view: EditorView): unknown {
  const { doc } = view.state;
  return new Transform(doc).removeMark(0, doc.content.size).doc.toJSON();
}
