import { extendedSchema } from '@components/element-ref/extended-schema';
import { RESTORED_TEXT } from '@utils/restored-text';
import { applyXmlToFragment } from '@utils/yjs-xml-serializer';
import { type Node } from 'prosemirror-model';
import {
  AllSelection,
  type Command,
  NodeSelection,
  Plugin,
  TextSelection,
} from 'prosemirror-state';
import { CellSelection, deleteCellSelection } from 'prosemirror-tables';
import { type EditorView } from 'prosemirror-view';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clickAfter,
  linesIn,
  OpenChapter,
  paragraph,
  selectWords,
  type,
} from '../../../testing/open-chapter';
import { canRedo, canUndo, redo, undo } from '.';

// prosemirror-commands is mocked globally in specs.
let splitBlock: Command;
let toggleStrong: Command;
let createParagraphNear: Command;
beforeAll(async () => {
  const commands = await vi.importActual<typeof import('prosemirror-commands')>(
    'prosemirror-commands'
  );
  splitBlock = commands.splitBlock;
  createParagraphNear = commands.createParagraphNear;
  toggleStrong = commands.toggleMark(extendedSchema.marks['strong']);
});

const FERRY = 'The ferry left at six.';
const NOBODY = 'Nobody waved.';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

/** Longer than the pause that divides two steps. */
const rest = () => vi.advanceTimersByTime(501);

describe('Undo and Redo', () => {
  let chapter: OpenChapter;
  let view: EditorView;

  beforeEach(() => {
    chapter = OpenChapter.with(paragraph(FERRY), paragraph(NOBODY));
    view = chapter.openEditor();
  });

  it('has nothing to take back in a chapter that was only opened', () => {
    expect(canUndo(view.state)).toBe(false);
    expect(canRedo(view.state)).toBe(false);
    expect(undo(view)).toBe(false);
    expect(redo(view)).toBe(false);
    expect(linesIn(view)).toEqual([FERRY, NOBODY]);
  });

  it('takes back what was typed in one go, and does it again', () => {
    clickAfter(view, 'six');
    type(view, ' sharp');

    expect(undo(view)).toBe(true);
    expect(linesIn(view)).toEqual([FERRY, NOBODY]);
    expect(canUndo(view.state)).toBe(false);

    expect(redo(view)).toBe(true);
    expect(linesIn(view)).toEqual(['The ferry left at six sharp.', NOBODY]);
    expect(canRedo(view.state)).toBe(false);
  });

  describe('steps', () => {
    it('begins a new one after a rest', () => {
      clickAfter(view, 'six');
      type(view, ' sharp');
      rest();
      type(view, ', as always');

      undo(view);
      expect(linesIn(view)[0]).toBe('The ferry left at six sharp.');
      undo(view);
      expect(linesIn(view)[0]).toBe(FERRY);
    });

    it('begins a new one in another place', () => {
      clickAfter(view, 'six');
      type(view, ' sharp');
      clickAfter(view, 'Nobody');
      type(view, ' else');

      undo(view);
      expect(linesIn(view)).toEqual(['The ferry left at six sharp.', NOBODY]);
    });

    it('begins a new one after something was taken back', () => {
      clickAfter(view, 'six');
      type(view, ' sharp');
      rest();
      type(view, ', as always');
      undo(view);
      type(view, ', at last');
      expect(linesIn(view)[0]).toBe('The ferry left at six sharp, at last.');

      undo(view);
      expect(linesIn(view)[0]).toBe('The ferry left at six sharp.');
    });

    it('goes on at the last place of a change in several', () => {
      const { tr } = view.state;
      const behindNobody = FERRY.length + 'Nobody'.length + 3;
      tr.insertText(' at all', behindNobody).insertText(
        ' old',
        'The'.length + 1
      );
      view.dispatch(tr);
      clickAfter(view, 'The old');
      type(view, 'er');
      expect(linesIn(view)).toEqual([
        'The older ferry left at six.',
        'Nobody at all waved.',
      ]);

      undo(view);
      expect(linesIn(view)).toEqual([FERRY, NOBODY]);
    });

    it('goes on where a co-author has moved the text', () => {
      const mara = chapter.shareWithCoAuthor().openEditor();
      clickAfter(view, 'Nobody');
      type(view, ' el');
      clickAfter(mara, 'The');
      type(mara, ' old');
      type(view, 'se');

      undo(view);
      expect(linesIn(view)).toEqual(['The old ferry left at six.', NOBODY]);
      expect(canUndo(view.state)).toBe(false);
    });

    it('makes formatting one of its own', () => {
      clickAfter(view, 'six');
      type(view, ' sharp');
      selectWords(view, 'sharp');
      toggleStrong(view.state, view.dispatch);
      const isStrong = () =>
        view.state.doc.firstChild!.lastChild!.marks.length > 0 ||
        view.state.doc.firstChild!.childCount > 1;
      expect(isStrong()).toBe(true);

      undo(view);
      expect(isStrong()).toBe(false);
      expect(linesIn(view)[0]).toBe('The ferry left at six sharp.');
      undo(view);
      expect(linesIn(view)[0]).toBe(FERRY);
    });

    it('takes a word that an input method composes as one, however long it takes', () => {
      clickAfter(view, 'six');
      for (const letter of [' ', '六', '時']) {
        view.dispatch(
          view.state.tr.insertText(letter).setMeta('composition', 7)
        );
        rest();
      }

      undo(view);
      expect(linesIn(view)[0]).toBe(FERRY);
    });

    it('takes back what a plugin has made of a change along with it', () => {
      const dashes = new Plugin({
        appendTransaction: (_transactions, _before, { doc, tr }) => {
          const at = doc.textBetween(0, doc.content.size, ' ').indexOf('--');
          return at < 0 ? null : tr.insertText('—', at + 1, at + 3);
        },
      });
      const other = OpenChapter.with(paragraph(FERRY)).openEditor(dashes);
      clickAfter(other, 'ferry');
      type(other, ' --');
      rest();
      type(other, ' late');
      expect(linesIn(other)).toEqual(['The ferry — late left at six.']);

      undo(other);
      expect(linesIn(other)).toEqual(['The ferry — left at six.']);
      undo(other);
      expect(linesIn(other)).toEqual([FERRY]);
      expect(canUndo(other.state)).toBe(false);
    });

    describe('with a plugin that writes somewhere else', () => {
      /** Keeps the number of letters in the last line in the first one. */
      const counter = new Plugin({
        appendTransaction: (_transactions, _before, { doc, tr }) => {
          const [first, last] = [doc.firstChild!, doc.lastChild!];
          const count = String(last.content.size);
          return first.textContent === count
            ? null
            : tr.insertText(count, 1, 1 + first.content.size);
        },
      });

      beforeEach(() => {
        chapter = OpenChapter.with(paragraph('13'), paragraph(NOBODY));
        view = chapter.openEditor(counter);
      });

      it('takes back what was typed in one go, with what that has added', () => {
        clickAfter(view, 'Nobody');
        type(view, ' else');
        expect(linesIn(view)).toEqual(['18', 'Nobody else waved.']);

        undo(view);
        expect(linesIn(view)).toEqual(['13', NOBODY]);
        expect(canUndo(view.state)).toBe(false);
      });

      it('takes a composed word as one', () => {
        clickAfter(view, 'Nobody');
        for (const letter of ['誰', 'も']) {
          view.dispatch(
            view.state.tr.insertText(letter).setMeta('composition', 7)
          );
          rest();
        }
        expect(linesIn(view)).toEqual(['15', 'Nobody誰も waved.']);

        undo(view);
        expect(linesIn(view)).toEqual(['13', NOBODY]);
      });

      it('has nothing to take back when a co-author has written', () => {
        const mara = chapter.shareWithCoAuthor().openEditor();
        clickAfter(mara, 'Nobody');
        type(mara, ' else');

        expect(linesIn(view)).toEqual(['18', 'Nobody else waved.']);
        // The next change here also stores what the plugin has added.
        clickAfter(view, 'Nobody');
        expect(canUndo(view.state)).toBe(false);
      });
    });

    it('leaves out what is no work of the writer', () => {
      clickAfter(view, 'six');
      type(view, ' sharp');
      const mark = extendedSchema.marks['strong'].create();
      view.dispatch(
        view.state.tr.addMark(1, 4, mark).setMeta('addToHistory', false)
      );

      undo(view);
      expect(linesIn(view)[0]).toBe(FERRY);
      expect(view.state.doc.firstChild!.firstChild!.marks).toEqual([mark]);
      expect(canUndo(view.state)).toBe(false);
    });

    it('leaves that alone when something is done again, too', () => {
      clickAfter(view, 'six');
      type(view, ' sharp');
      undo(view);
      view.dispatch(
        view.state.tr.insertText('2. ', 1).setMeta('addToHistory', false)
      );

      redo(view);
      expect(linesIn(view)[0]).toBe('2. The ferry left at six sharp.');
    });

    it('keeps what can be done again until something else is written', () => {
      clickAfter(view, 'six');
      type(view, ' sharp');
      undo(view);
      selectWords(view, 'Nobody');
      expect(canRedo(view.state)).toBe(true);

      type(view, 'S');
      expect(canRedo(view.state)).toBe(false);
      expect(linesIn(view)).toEqual([FERRY, 'S waved.']);
    });
  });

  describe('in a new chapter', () => {
    beforeEach(() => {
      chapter = new OpenChapter();
      view = chapter.openEditor();
    });

    it('stores nothing before something is written', () => {
      clickAtStart();
      expect(chapter.text).toHaveLength(0);
    });

    it('goes back to one empty line, and forward to the same text', () => {
      type(view, 'Low water');
      splitBlock(view.state, view.dispatch);
      type(view, 'The ferry');
      const written = view.state.doc;

      while (undo(view));
      expect(linesIn(view)).toEqual(['']);
      expect(chapter.text).toHaveLength(1);

      while (redo(view));
      expect(view.state.doc.toJSON()).toEqual(written.toJSON());
      expect(chapter.text).toHaveLength(2);
    });

    const clickAtStart = () => view.dispatch(view.state.tr.scrollIntoView());
  });

  describe('beside a co-author', () => {
    let mara: EditorView;

    beforeEach(() => {
      mara = chapter.shareWithCoAuthor().openEditor();
    });

    it('brings a deleted line back after the co-author has written', () => {
      view.dispatch(view.state.tr.delete(0, FERRY.length + 2));
      clickAfter(mara, 'Nobody');
      type(mara, ' else');

      undo(view);
      expect(linesIn(view)).toEqual([FERRY, 'Nobody else waved.']);
      expect(linesIn(mara)).toEqual(linesIn(view));
    });

    it('takes back only what the writer has done', () => {
      clickAfter(view, 'six');
      type(view, ' sharp');
      clickAfter(mara, 'ferry');
      type(mara, ' always');

      undo(view);
      expect(linesIn(view)).toEqual(['The ferry always left at six.', NOBODY]);
      expect(undo(view)).toBe(false);
      expect(undo(mara)).toBe(true);
      expect(linesIn(view)).toEqual([FERRY, NOBODY]);
    });

    it('keeps what the co-author has written into a new line', () => {
      clickAfter(view, 'six.');
      splitBlock(view.state, view.dispatch);
      type(view, 'It was');
      clickAfter(mara, 'It was');
      type(mara, ' raining');

      while (undo(view));
      expect(linesIn(view).join('|')).toContain(' raining');
      expect(linesIn(view).join('|')).not.toContain('It was');
      expect(linesIn(mara)).toEqual(linesIn(view));
    });

    it('leaves alone what others do while a step is taken back', () => {
      const other = chapter.shareWithCoAuthor();
      clickAfter(view, 'six');
      type(view, ' sharp');
      other.doc.once('update', () => other.text.delete(1, 1));

      undo(view);
      expect(linesIn(view)).toEqual([FERRY]);
      redo(view);
      expect(linesIn(view)).toEqual(['The ferry left at six sharp.']);
    });

    it('says when there is nothing left to take back', () => {
      clickAfter(view, 'six.');
      splitBlock(view.state, view.dispatch);
      type(view, 'It was');
      const start = FERRY.length + 2;
      mara.dispatch(mara.state.tr.delete(start, start + 8));
      const update = vi.spyOn(view, 'updateState');

      while (undo(view));
      expect(linesIn(view)).toEqual([FERRY, NOBODY]);
      expect(canUndo(view.state)).toBe(false);
      expect(update).toHaveBeenCalled();
    });
  });

  it('goes on after plugins were added, such as the cursors of others', () => {
    clickAfter(view, 'six');
    type(view, ' sharp');
    view.updateState(
      view.state.reconfigure({
        plugins: [...view.state.plugins, new Plugin({})],
      })
    );

    undo(view);
    expect(linesIn(view)).toEqual([FERRY, NOBODY]);
    rest();
    clickAfter(view, 'Nobody');
    type(view, ' else');
    undo(view);
    expect(linesIn(view)).toEqual([FERRY, NOBODY]);
  });

  describe('when an older version was put back', () => {
    const restore = (...lines: string[]) =>
      chapter.doc.transact(() => {
        const xml = lines.map(line => `<paragraph>${line}</paragraph>`);
        applyXmlToFragment(chapter.doc, chapter.text, xml.join(''));
      }, RESTORED_TEXT);

    it('brings the newer one back in one step', () => {
      clickAfter(view, 'six');
      type(view, ' sharp');
      restore('Low water.', 'No ferry.');
      expect(linesIn(view)).toEqual(['Low water.', 'No ferry.']);

      undo(view);
      expect(linesIn(view)).toEqual(['The ferry left at six sharp.', NOBODY]);
      undo(view);
      expect(linesIn(view)).toEqual([FERRY, NOBODY]);
      while (redo(view));
      expect(linesIn(view)).toEqual(['Low water.', 'No ferry.']);
    });

    it('shows where the newer one differs', () => {
      restore(FERRY, 'Nobody came.');
      clickAfter(view, 'The');

      undo(view);
      const { empty, $from } = view.state.selection;
      expect(empty).toBe(true);
      expect($from.parent.textBetween(0, $from.parentOffset)).toBe('Nobody ');
    });

    it('takes back first what was written after that', () => {
      restore('Low water.');
      clickAfter(view, 'Low');
      type(view, 'er');

      undo(view);
      expect(linesIn(view)).toEqual(['Low water.']);
      undo(view);
      expect(linesIn(view)).toEqual([FERRY, NOBODY]);
    });

    it('is a step of its own, also in the middle of a word', () => {
      const older = [FERRY.replace('six', 'six sh'), 'Nobody came.'];
      clickAfter(view, 'six');
      type(view, ' sh');
      restore(...older);
      clickAfter(view, 'six sh');
      type(view, 'arp');

      undo(view);
      expect(linesIn(view)).toEqual(older);
      undo(view);
      expect(linesIn(view)).toEqual([older[0], NOBODY]);
      undo(view);
      expect(linesIn(view)).toEqual([FERRY, NOBODY]);
    });

    it('takes back nothing of another text in the same document', () => {
      const notes = chapter.doc.getXmlFragment('notes');
      const other = new OpenChapter(notes).openEditor();
      restore('Low water.');
      expect(canUndo(view.state)).toBe(true);
      expect(canUndo(other.state)).toBe(false);
    });
  });

  describe('with two editors, as in zen mode', () => {
    it('takes back in one what was written in the other', () => {
      const zen = chapter.openEditor();
      clickAfter(view, 'six');
      type(view, ' sharp');
      clickAfter(zen, 'Nobody');
      type(zen, ' else');

      undo(zen);
      expect(linesIn(view)).toEqual(['The ferry left at six sharp.', NOBODY]);
      zen.destroy();
      undo(view);
      expect(linesIn(view)).toEqual([FERRY, NOBODY]);
      expect(canRedo(view.state)).toBe(true);
    });
  });

  describe('the cursor', () => {
    it('goes back to where the writer was', () => {
      clickAfter(view, 'six');
      const place = view.state.selection;
      type(view, ' sharp');
      const later = view.state.selection;
      clickAfter(view, 'Nobody');

      undo(view);
      expect(view.state.selection.toJSON()).toEqual(place.toJSON());
      clickAfter(view, 'Nobody');
      redo(view);
      expect(view.state.selection.toJSON()).toEqual(later.toJSON());
    });

    it('goes forward to where the writer was after all of a step', () => {
      clickAfter(view, 'six.');
      splitBlock(view.state, view.dispatch);
      type(view, 'It rained');
      const later = view.state.selection;

      undo(view);
      expect(linesIn(view)).toEqual([FERRY, NOBODY]);
      redo(view);
      expect(linesIn(view)).toEqual([FERRY, 'It rained', NOBODY]);
      expect(view.state.selection.toJSON()).toEqual(later.toJSON());
    });

    it('selects again what was selected and deleted', () => {
      const mara = chapter.shareWithCoAuthor().openEditor();
      selectWords(view, 'Nobody');
      view.dispatch(view.state.tr.deleteSelection());
      clickAfter(mara, 'The');
      type(mara, ' old');

      const selected = () => {
        const { from, to } = view.state.selection;
        return view.state.doc.textBetween(from, to);
      };
      undo(view);
      expect(selected()).toBe('Nobody');
      redo(view);
      expect(selected()).toBe('');
      undo(view);
      expect(selected()).toBe('Nobody');
    });

    it('selects a deleted picture again', () => {
      const picture = extendedSchema.node('image', { src: 'media:map' });
      const other = OpenChapter.with(paragraph('A map: ', picture));
      const editor = other.openEditor();
      const { doc, tr } = editor.state;
      editor.dispatch(tr.setSelection(NodeSelection.create(doc, 8)));
      editor.dispatch(editor.state.tr.deleteSelection());

      undo(editor);
      expect(editor.state.selection).toBeInstanceOf(NodeSelection);
      expect((editor.state.selection as NodeSelection).node.type.name).toBe(
        'image'
      );
    });

    it('selects the cells of a table again', () => {
      const { table, table_row, table_cell } = extendedSchema.nodes;
      const cells = ['Mara', 'Tomas'].map(name =>
        table_cell.create(null, paragraph(name))
      );
      const editor = OpenChapter.with(
        table.create(null, table_row.create(null, cells))
      ).openEditor();
      const { doc, tr } = editor.state;
      editor.dispatch(tr.setSelection(CellSelection.create(doc, 2, 10)));
      deleteCellSelection(editor.state, editor.dispatch);
      expect(linesIn(editor)).toEqual(['', '']);

      undo(editor);
      expect(linesIn(editor)).toEqual(['Mara', 'Tomas']);
      const { selection } = editor.state;
      expect(selection).toBeInstanceOf(CellSelection);
      expect((selection as CellSelection).ranges).toHaveLength(2);
    });

    describe('when a selected block is gone', () => {
      const quote = extendedSchema.node('blockquote', null, paragraph('Two.'));
      const sceneBreak = extendedSchema.node('horizontal_rule');

      it.each<[string, Node[], string, number]>([
        ['behind', [quote, sceneBreak, paragraph('Three.')], 'Three.', 0],
        ['before', [paragraph('One.'), quote, sceneBreak], 'One.', 4],
      ])(
        'stands in the text %s the next one',
        (_name, blocks, line, offset) => {
          const other = OpenChapter.with(...blocks);
          const editor = other.openEditor();
          const mara = other.shareWithCoAuthor().openEditor();
          const { doc, tr } = editor.state;
          editor.dispatch(
            tr.setSelection(NodeSelection.create(doc, quoteIn(doc)))
          );
          createParagraphNear(editor.state, editor.dispatch);
          type(editor, 'Mine.');
          const place = quoteIn(mara.state.doc);
          mara.dispatch(mara.state.tr.delete(place, place + quote.nodeSize));

          undo(editor);
          expect(linesIn(editor)).toEqual([line]);
          const { selection } = editor.state;
          expect(selection).toBeInstanceOf(TextSelection);
          expect(selection.$from.parent.textContent).toBe(line);
          expect(selection.$from.parentOffset).toBe(offset);
        }
      );

      const quoteIn = (doc: Node) => {
        let place = -1;
        doc.forEach((node, offset) => {
          if (node.type === quote.type) place = offset;
        });
        return place;
      };
    });

    it('selects the whole text again', () => {
      const all = new AllSelection(view.state.doc);
      view.dispatch(view.state.tr.setSelection(all));
      view.dispatch(view.state.tr.deleteSelection());
      expect(linesIn(view)).toEqual(['']);

      undo(view);
      expect(view.state.selection).toBeInstanceOf(AllSelection);
      expect(linesIn(view)).toEqual([FERRY, NOBODY]);
    });
  });

  describe('keys', () => {
    /** Press a key together with Ctrl. Says whether the editor took it. */
    const press = (key: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', {
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
        ...key,
      });
      view.dom.dispatchEvent(event);
      return event.defaultPrevented;
    };

    beforeEach(() => {
      clickAfter(view, 'six');
      type(view, ' sharp');
    });

    it.each<[string, KeyboardEventInit]>([
      ['Ctrl+Y', { key: 'y', keyCode: 89 }],
      ['Ctrl+Shift+Z', { key: 'Z', keyCode: 90, shiftKey: true }],
    ])('goes back with Ctrl+Z and forward with %s', (_name, forward) => {
      expect(press({ key: 'z', keyCode: 90 })).toBe(true);
      expect(linesIn(view)[0]).toBe(FERRY);
      expect(press(forward)).toBe(true);
      expect(linesIn(view)[0]).toBe('The ferry left at six sharp.');
    });

    it('does nothing for somebody who may only read', () => {
      view.setProps({ editable: () => false });
      press({ key: 'z', keyCode: 90 });
      expect(linesIn(view)[0]).toBe('The ferry left at six sharp.');
    });
  });

  describe('in the Edit menu of a browser', () => {
    const ask = (inputType: string) => {
      const event = new InputEvent('beforeinput', {
        inputType,
        bubbles: true,
        cancelable: true,
      });
      view.dom.dispatchEvent(event);
      return event.defaultPrevented;
    };

    beforeEach(() => {
      clickAfter(view, 'six');
      type(view, ' sharp');
    });

    it('works on the shared text, never on what the browser remembers', () => {
      expect(ask('historyUndo')).toBe(true);
      expect(linesIn(view)[0]).toBe(FERRY);
      expect(ask('historyUndo')).toBe(true);
      expect(ask('historyRedo')).toBe(true);
      expect(linesIn(view)[0]).toBe('The ferry left at six sharp.');
    });

    it('leaves everything else to the editor', () => {
      expect(ask('insertText')).toBe(false);
      expect(linesIn(view)[0]).toBe('The ferry left at six sharp.');
    });

    it('does nothing for somebody who may only read', () => {
      view.setProps({ editable: () => false });
      ask('historyUndo');
      expect(linesIn(view)[0]).toBe('The ferry left at six sharp.');
    });
  });
});
