/**
 * @vitest-environment jsdom
 */
import { extendedSchema } from '@components/element-ref/extended-schema';
import { Schema } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createFindPlugin,
  dispatchClose,
  dispatchNextMatch,
  dispatchPreviousMatch,
  dispatchReplace,
  dispatchReplaceAll,
  dispatchSearch,
  dispatchToggleCaseSensitive,
  getFindState,
} from './find-plugin';

// Basic schema for tests
const testSchema = new Schema({
  nodes: {
    doc: {
      content: 'paragraph+',
    },
    paragraph: {
      content: 'text*',
      group: 'block',
      parseDOM: [{ tag: 'p' }],
      toDOM() {
        return ['p', 0];
      },
    },
    text: {
      group: 'inline',
    },
  },
  marks: { strong: { toDOM: () => ['strong', 0] } },
});

describe('FindPlugin', () => {
  let editorView: EditorView;
  let container: HTMLDivElement;

  const createTestDoc = (text: string) => {
    return testSchema.nodeFromJSON({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: text
            ? [
                {
                  type: 'text',
                  text,
                },
              ]
            : [],
        },
      ],
    });
  };

  /** "The ferry", with only "ry" in bold. */
  const createFormattedEditor = () => {
    const view = createEditorWithText('The ferry');
    view.dispatch(
      view.state.tr.addMark(8, 10, testSchema.marks['strong'].create())
    );
    return view;
  };

  const createEditorWithText = (text: string) => {
    const doc = createTestDoc(text);
    const plugin = createFindPlugin();
    const editorState = EditorState.create({
      doc,
      schema: testSchema,
      plugins: [plugin],
    });

    container = document.createElement('div');
    document.body.appendChild(container);

    editorView = new EditorView(container, {
      state: editorState,
    });

    return editorView;
  };

  afterEach(() => {
    if (editorView) {
      editorView.destroy();
    }
    if (container && container.parentNode) {
      container.parentNode.removeChild(container);
    }
  });

  describe('dispatchSearch', () => {
    it('should find matches in the document', () => {
      const view = createEditorWithText('Hello world, hello everyone');
      dispatchSearch(view, 'hello');

      const state = getFindState(view);
      expect(state?.query).toBe('hello');
      expect(state?.matches.length).toBe(2);
      expect(state?.currentMatchIndex).toBe(0);
    });

    it.each<{
      description: string;
      text: string;
      query: string;
      expectedMatches: number;
      expectedCurrentIndex?: number;
    }>([
      {
        description: 'should be case-insensitive by default',
        text: 'Hello HELLO hello',
        query: 'hello',
        expectedMatches: 3,
      },
      {
        description: 'should find no matches for non-existent text',
        text: 'Hello world',
        query: 'xyz',
        expectedMatches: 0,
        expectedCurrentIndex: -1,
      },
      {
        description: 'should handle empty query',
        text: 'Hello world',
        query: '',
        expectedMatches: 0,
      },
    ])(
      '$description',
      ({ text, query, expectedMatches, expectedCurrentIndex }) => {
        const view = createEditorWithText(text);
        dispatchSearch(view, query);

        const state = getFindState(view);
        expect(state?.matches.length).toBe(expectedMatches);
        if (expectedCurrentIndex !== undefined) {
          expect(state?.currentMatchIndex).toBe(expectedCurrentIndex);
        }
      }
    );

    it('finds matches one after the other, not overlapping', () => {
      const view = createEditorWithText('aaa');
      dispatchSearch(view, 'aa');
      expect(getFindState(view)?.matches.length).toBe(1);
    });

    it('finds a word that is partly formatted', () => {
      const view = createFormattedEditor();
      dispatchSearch(view, 'ferry');
      expect(getFindState(view)?.matches).toMatchObject([{ from: 5, to: 10 }]);
    });

    it('starts from the cursor', () => {
      const view = createEditorWithText('ada and ada');
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, 5))
      );
      dispatchSearch(view, 'ada');
      expect(getFindState(view)?.currentMatchIndex).toBe(1);
    });
  });

  describe('replacing', () => {
    it('keeps the formatting of the replaced text', () => {
      const view = createFormattedEditor();
      dispatchSearch(view, 'ry');
      dispatchReplace(view, 'net');
      expect(view.state.doc.toString()).toBe(
        'doc(paragraph("The fer", strong("net")))'
      );
    });

    it('moves past a replacement that contains the query', () => {
      const view = createEditorWithText('Ada, Ada');
      dispatchSearch(view, 'Ada');
      dispatchReplace(view, 'Adam');
      dispatchReplace(view, 'Adam');
      expect(view.state.doc.textContent).toBe('Adam, Adam');
    });

    it('replaces repeats inside a word once each', () => {
      const view = createEditorWithText('hahaha');
      dispatchSearch(view, 'haha');
      dispatchReplaceAll(view, 'ho');
      expect(view.state.doc.textContent).toBe('hoha');
    });

    it('changes nothing in a read-only document', () => {
      const view = createEditorWithText('one two');
      view.setProps({ editable: () => false });
      dispatchSearch(view, 'one');
      dispatchReplace(view, 'x');
      dispatchReplaceAll(view, 'x');
      expect(view.state.doc.textContent).toBe('one two');
    });
  });

  it('folds letters outside the basic plane beside one that grows', () => {
    const [capital, small] = [0x10400, 0x10428].map(c =>
      String.fromCodePoint(c)
    );
    editorView = createEditorWithText(`İ${capital}`);
    dispatchSearch(editorView, small);
    expect(getFindState(editorView)!.matches).toEqual([{ from: 2, to: 4 }]);
  });

  describe('element mentions', () => {
    beforeEach(() => {
      const schema = extendedSchema;
      const mention = schema.node('elementRef', {
        elementId: 'e1',
        elementType: 'WORLDBUILDING',
        displayText: 'Saltmere',
      });
      container = document.createElement('div');
      editorView = new EditorView(container, {
        state: EditorState.create({
          doc: schema.node('doc', null, [
            schema.node('paragraph', null, [
              mention,
              schema.text(' is Saltmere.'),
            ]),
          ]),
          plugins: [createFindPlugin()],
        }),
      });
      dispatchSearch(editorView, 'saltmere');
    });

    it('finds them by the name they show', () => {
      expect(getFindState(editorView)!.matches).toEqual([
        { from: 1, to: 2, mention: true },
        { from: 6, to: 14 },
      ]);
    });

    it('steps over them when replacing', () => {
      expect(dispatchReplace(editorView, 'Oxford')).toBe(false);
      expect(getFindState(editorView)!.currentMatchIndex).toBe(1);
      expect(dispatchReplace(editorView, 'Oxford')).toBe(true);
      expect(editorView.state.doc.textContent).toContain('is Oxford.');
      expect(getFindState(editorView)!.matches).toHaveLength(1);
    });

    it('never takes one for a character in the text', () => {
      dispatchSearch(editorView, '\uFFFC');
      expect(getFindState(editorView)!.matches).toEqual([]);
    });

    it('leaves them out of Replace All', () => {
      expect(dispatchReplaceAll(editorView, 'Oxford')).toBe(1);
      expect(dispatchReplaceAll(editorView, 'Oxford')).toBe(0);
    });
  });

  describe('dispatchNextMatch', () => {
    it('should move to next match', () => {
      const view = createEditorWithText('test test test');
      dispatchSearch(view, 'test');

      let state = getFindState(view);
      expect(state?.currentMatchIndex).toBe(0);

      dispatchNextMatch(view);
      state = getFindState(view);
      expect(state?.currentMatchIndex).toBe(1);

      dispatchNextMatch(view);
      state = getFindState(view);
      expect(state?.currentMatchIndex).toBe(2);
    });

    it('should wrap around to first match', () => {
      const view = createEditorWithText('test test');
      dispatchSearch(view, 'test');

      dispatchNextMatch(view); // Go to index 1
      dispatchNextMatch(view); // Should wrap to 0

      const state = getFindState(view);
      expect(state?.currentMatchIndex).toBe(0);
    });

    it('should do nothing when no matches', () => {
      const view = createEditorWithText('Hello world');
      dispatchSearch(view, 'xyz');
      dispatchNextMatch(view);

      const state = getFindState(view);
      expect(state?.currentMatchIndex).toBe(-1);
    });
  });

  describe('dispatchPreviousMatch', () => {
    it('should move to previous match', () => {
      const view = createEditorWithText('test test test');
      dispatchSearch(view, 'test');
      dispatchNextMatch(view); // Go to index 1
      dispatchNextMatch(view); // Go to index 2

      dispatchPreviousMatch(view);
      const state = getFindState(view);
      expect(state?.currentMatchIndex).toBe(1);
    });

    it('should wrap around to last match', () => {
      const view = createEditorWithText('test test test');
      dispatchSearch(view, 'test');

      dispatchPreviousMatch(view); // Should wrap to last

      const state = getFindState(view);
      expect(state?.currentMatchIndex).toBe(2);
    });
  });

  describe('dispatchToggleCaseSensitive', () => {
    it('should enable case sensitivity', () => {
      const view = createEditorWithText('Hello HELLO hello');
      dispatchSearch(view, 'Hello');

      let state = getFindState(view);
      expect(state?.matches.length).toBe(3); // Case insensitive

      dispatchToggleCaseSensitive(view, true);
      state = getFindState(view);
      expect(state?.caseSensitive).toBe(true);
      expect(state?.matches.length).toBe(1); // Only exact match
    });

    it('should disable case sensitivity', () => {
      const view = createEditorWithText('Hello HELLO hello');
      dispatchToggleCaseSensitive(view, true);
      dispatchSearch(view, 'Hello');

      let state = getFindState(view);
      expect(state?.matches.length).toBe(1);

      dispatchToggleCaseSensitive(view, false);
      state = getFindState(view);
      expect(state?.matches.length).toBe(3);
    });
  });

  describe('dispatchClose', () => {
    it('should clear search state', () => {
      const view = createEditorWithText('Hello world');
      dispatchSearch(view, 'Hello');

      let state = getFindState(view);
      expect(state?.matches.length).toBe(1);

      dispatchClose(view);
      state = getFindState(view);
      expect(state?.query).toBe('');
      expect(state?.matches.length).toBe(0);
      expect(state?.currentMatchIndex).toBe(-1);
    });
  });

  describe('decorations', () => {
    it('should have different class for current match', () => {
      const view = createEditorWithText('test test');
      dispatchSearch(view, 'test');

      const state = getFindState(view);
      const decos = state?.decorations.find();

      // Should have two decorations
      expect(decos).toBeDefined();
      expect(decos?.length).toBe(2);

      // First match at currentMatchIndex (0) should be current, second should not
      // Verify by checking that currentMatchIndex is 0
      expect(state?.currentMatchIndex).toBe(0);

      expect(
        [...view.dom.querySelectorAll('.find-match')].map(el =>
          el.classList.contains('find-match-current')
        )
      ).toEqual([true, false]);

      // The decoration positions should match the matches array
      const firstDeco = decos?.[0];
      const secondDeco = decos?.[1];

      // Check positions - first match should be at start of first "test"
      expect(firstDeco?.from).toBe(1);
      expect(firstDeco?.to).toBe(5);

      // Second match should be at start of second "test"
      expect(secondDeco?.from).toBe(6);
      expect(secondDeco?.to).toBe(10);
    });
  });

  describe('document changes', () => {
    it('should update matches when document changes', () => {
      const view = createEditorWithText('test');
      dispatchSearch(view, 'test');

      let state = getFindState(view);
      expect(state?.matches.length).toBe(1);

      // Simulate adding more text with 'test'
      const tr = view.state.tr.insertText(' test', view.state.doc.content.size);
      view.dispatch(tr);

      state = getFindState(view);
      expect(state?.matches.length).toBe(2);
    });
  });

  describe('dispatchReplace', () => {
    it('should replace the current match', () => {
      const view = createEditorWithText('cat and cat');
      dispatchSearch(view, 'cat');

      let state = getFindState(view);
      expect(state?.matches.length).toBe(2);

      const result = dispatchReplace(view, 'dog');
      expect(result).toBe(true);

      state = getFindState(view);
      expect(state?.matches.length).toBe(1);

      // Verify the document text was changed
      const docText = view.state.doc.textContent;
      expect(docText).toBe('dog and cat');
    });

    it('should return false when no matches exist', () => {
      const view = createEditorWithText('Hello world');
      dispatchSearch(view, 'xyz');

      const result = dispatchReplace(view, 'replacement');
      expect(result).toBe(false);
    });

    it('should handle empty replacement text', () => {
      const view = createEditorWithText('cat and cat');
      dispatchSearch(view, 'cat');

      const result = dispatchReplace(view, '');
      expect(result).toBe(true);

      const docText = view.state.doc.textContent;
      expect(docText).toBe(' and cat');
    });

    it('should update match index after replacement', () => {
      const view = createEditorWithText('a a a');
      dispatchSearch(view, 'a');

      let state = getFindState(view);
      expect(state?.matches.length).toBe(3);
      expect(state?.currentMatchIndex).toBe(0);

      dispatchReplace(view, 'b');

      state = getFindState(view);
      expect(state?.matches.length).toBe(2);
      // Should stay at index 0 (now pointing to next match)
      expect(state?.currentMatchIndex).toBe(0);
    });
  });

  describe('dispatchReplaceAll', () => {
    it('should replace all matches', () => {
      const view = createEditorWithText('foo bar foo baz foo');
      dispatchSearch(view, 'foo');

      let state = getFindState(view);
      expect(state?.matches.length).toBe(3);

      const count = dispatchReplaceAll(view, 'qux');
      expect(count).toBe(3);

      state = getFindState(view);
      expect(state?.matches.length).toBe(0);

      const docText = view.state.doc.textContent;
      expect(docText).toBe('qux bar qux baz qux');
    });

    it('should return 0 when no matches exist', () => {
      const view = createEditorWithText('Hello world');
      dispatchSearch(view, 'xyz');

      const count = dispatchReplaceAll(view, 'replacement');
      expect(count).toBe(0);
    });

    it('should handle empty replacement text', () => {
      const view = createEditorWithText('a b a c a');
      dispatchSearch(view, 'a');

      const count = dispatchReplaceAll(view, '');
      expect(count).toBe(3);

      const docText = view.state.doc.textContent;
      expect(docText).toBe(' b  c ');
    });
  });
});
