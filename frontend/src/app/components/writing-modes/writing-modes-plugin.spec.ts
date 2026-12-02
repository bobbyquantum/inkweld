/**
 * @vitest-environment jsdom
 */
import { Schema } from 'prosemirror-model';
import { EditorState, NodeSelection, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  centerSelection,
  createWritingModesPlugin,
  FOCUS_ACTIVE_CLASS,
  FOCUS_MODE_CLASS,
  focusDecorations,
  getWritingModes,
  setWritingModes,
  TYPEWRITER_MODE_CLASS,
  writingModesPluginKey,
} from './writing-modes-plugin';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: {
      content: 'text*',
      group: 'block',
      toDOM: () => ['p', 0],
    },
    horizontal_rule: {
      group: 'block',
      toDOM: () => ['hr'],
    },
    text: { group: 'inline' },
  },
});

function paragraph(text: string) {
  return schema.node('paragraph', null, text ? [schema.text(text)] : []);
}

/** "One", "Two", a rule, "Three": positions 0, 5, 10, 11. */
function makeDoc() {
  return schema.node('doc', null, [
    paragraph('One'),
    paragraph('Two'),
    schema.node('horizontal_rule'),
    paragraph('Three'),
  ]);
}

describe('writing modes plugin', () => {
  let view: EditorView | null = null;
  let container: HTMLElement | null = null;

  function createView(withPlugin = true): EditorView {
    container = document.createElement('div');
    document.body.appendChild(container);
    view = new EditorView(container, {
      state: EditorState.create({
        doc: makeDoc(),
        plugins: withPlugin ? [createWritingModesPlugin()] : [],
      }),
    });
    return view;
  }

  function placeCaret(v: EditorView, pos: number): void {
    v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, pos)));
  }

  function activeBlocks(v: EditorView): Element[] {
    return Array.from(v.dom.querySelectorAll(`.${FOCUS_ACTIVE_CLASS}`));
  }

  afterEach(() => {
    view?.destroy();
    view = null;
    container?.remove();
    container = null;
    vi.restoreAllMocks();
  });

  it('starts with both modes off', () => {
    const v = createView();
    expect(getWritingModes(v.state)).toEqual({
      focus: false,
      typewriter: false,
    });
    expect(v.dom.classList.contains(FOCUS_MODE_CLASS)).toBe(false);
    expect(v.dom.classList.contains(TYPEWRITER_MODE_CLASS)).toBe(false);
  });

  it('does nothing in an editor without the plugin', () => {
    const v = createView(false);
    const dispatch = vi.spyOn(v, 'dispatch');
    setWritingModes(v, { focus: true, typewriter: true });
    expect(dispatch).not.toHaveBeenCalled();
    expect(getWritingModes(v.state)).toEqual({
      focus: false,
      typewriter: false,
    });
  });

  it('skips the transaction when nothing changes', () => {
    const v = createView();
    const dispatch = vi.spyOn(v, 'dispatch');
    setWritingModes(v, { focus: false, typewriter: false });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('keeps the switch out of the undo history', () => {
    const v = createView();
    const dispatch = vi.spyOn(v, 'dispatch');
    setWritingModes(v, { focus: true, typewriter: false });
    const tr = dispatch.mock.calls[0][0];
    expect(tr.getMeta('addToHistory')).toBe(false);
    expect(tr.getMeta(writingModesPluginKey)).toEqual({
      focus: true,
      typewriter: false,
    });
  });

  describe('focus mode', () => {
    it('marks the view and the block holding the caret', () => {
      const v = createView();
      placeCaret(v, 7); // inside "Two"
      setWritingModes(v, { focus: true, typewriter: false });

      expect(v.dom.classList.contains(FOCUS_MODE_CLASS)).toBe(true);
      const active = activeBlocks(v);
      expect(active).toHaveLength(1);
      expect(active[0].textContent).toBe('Two');
    });

    it('follows the caret to another block', () => {
      const v = createView();
      placeCaret(v, 2);
      setWritingModes(v, { focus: true, typewriter: false });
      expect(activeBlocks(v)[0].textContent).toBe('One');

      placeCaret(v, 13); // inside "Three"
      expect(activeBlocks(v)).toHaveLength(1);
      expect(activeBlocks(v)[0].textContent).toBe('Three');
    });

    it('keeps the active block while typing in it', () => {
      const v = createView();
      placeCaret(v, 4);
      setWritingModes(v, { focus: true, typewriter: false });
      v.dispatch(v.state.tr.insertText('!'));
      expect(activeBlocks(v)[0].textContent).toBe('One!');
    });

    it('keeps its decorations through transactions that change nothing', () => {
      const v = createView();
      placeCaret(v, 4);
      setWritingModes(v, { focus: true, typewriter: false });
      const before = writingModesPluginKey.getState(v.state)?.decorations;
      v.dispatch(v.state.tr.setMeta('unrelated', true));
      expect(writingModesPluginKey.getState(v.state)?.decorations).toBe(before);
    });

    it('marks a selected top-level node', () => {
      const v = createView();
      v.dispatch(
        v.state.tr.setSelection(NodeSelection.create(v.state.doc, 10))
      );
      setWritingModes(v, { focus: true, typewriter: false });
      const active = activeBlocks(v);
      expect(active).toHaveLength(1);
      expect(active[0].tagName).toBe('HR');
    });

    it('clears everything when switched off', () => {
      const v = createView();
      placeCaret(v, 2);
      setWritingModes(v, { focus: true, typewriter: false });
      setWritingModes(v, { focus: false, typewriter: false });
      expect(v.dom.classList.contains(FOCUS_MODE_CLASS)).toBe(false);
      expect(activeBlocks(v)).toHaveLength(0);
    });

    it('returns no decorations while off', () => {
      const v = createView();
      expect(focusDecorations(v.state, false).find()).toHaveLength(0);
      expect(focusDecorations(v.state, true).find()).toHaveLength(1);
    });
  });

  describe('typewriter scrolling', () => {
    /**
     * Make `v.dom` a scroll container 400px tall with its top at y=100, and
     * the caret at `caretTop`..`caretTop + 20`.
     */
    function layOut(v: EditorView, caretTop: number) {
      const dom = v.dom;
      dom.style.overflowY = 'auto';
      Object.defineProperty(dom, 'scrollHeight', {
        configurable: true,
        value: 2000,
      });
      Object.defineProperty(dom, 'clientHeight', {
        configurable: true,
        value: 400,
      });
      dom.scrollTop = 300;
      vi.spyOn(dom, 'getBoundingClientRect').mockReturnValue({
        top: 100,
      } as DOMRect);
      vi.spyOn(v, 'coordsAtPos').mockReturnValue({
        top: caretTop,
        bottom: caretTop + 20,
        left: 0,
        right: 0,
      });
      const scrollTo = vi.fn();
      Object.defineProperty(dom, 'scrollTo', {
        configurable: true,
        value: scrollTo,
      });
      return scrollTo;
    }

    function reduceMotion(reduce: boolean) {
      vi.spyOn(window, 'matchMedia').mockReturnValue({
        matches: reduce,
      } as MediaQueryList);
    }

    it('marks the view while on', () => {
      const v = createView();
      setWritingModes(v, { focus: false, typewriter: true });
      expect(v.dom.classList.contains(TYPEWRITER_MODE_CLASS)).toBe(true);
      expect(getWritingModes(v.state).typewriter).toBe(true);
    });

    it('centres the caret line in the scroll container', () => {
      const v = createView();
      reduceMotion(false);
      // Middle of the container: 100 + 400 / 2 = 300; caret middle 340.
      const scrollTo = layOut(v, 330);
      expect(centerSelection(v)).toBe(true);
      expect(scrollTo).toHaveBeenCalledWith({ top: 340, behavior: 'auto' });
    });

    it('animates a long jump unless motion is reduced', () => {
      const v = createView();
      reduceMotion(false);
      let scrollTo = layOut(v, 890); // 600px below the middle
      centerSelection(v);
      expect(scrollTo).toHaveBeenCalledWith({ top: 900, behavior: 'smooth' });

      vi.restoreAllMocks();
      reduceMotion(true);
      scrollTo = layOut(v, 890);
      centerSelection(v);
      expect(scrollTo).toHaveBeenCalledWith({ top: 900, behavior: 'auto' });
    });

    it('does not scroll when the caret is already centred', () => {
      const v = createView();
      const scrollTo = layOut(v, 290);
      expect(centerSelection(v)).toBe(true);
      expect(scrollTo).not.toHaveBeenCalled();
    });

    it('falls back to scrollTop without scrollTo', () => {
      const v = createView();
      reduceMotion(false);
      layOut(v, 330);
      Object.defineProperty(v.dom, 'scrollTo', {
        configurable: true,
        value: undefined,
      });
      centerSelection(v);
      expect(v.dom.scrollTop).toBe(340);
    });

    it('leaves scrolling to ProseMirror when nothing scrolls', () => {
      const v = createView();
      expect(centerSelection(v)).toBe(false);
    });

    it('leaves scrolling to ProseMirror when the caret has no coordinates', () => {
      const v = createView();
      layOut(v, 0);
      vi.spyOn(v, 'coordsAtPos').mockImplementation(() => {
        throw new Error('no layout');
      });
      expect(centerSelection(v)).toBe(false);
    });

    it('takes over scrolling the selection into view while on', () => {
      const v = createView();
      reduceMotion(false);
      setWritingModes(v, { focus: false, typewriter: true });
      const scrollTo = layOut(v, 330);
      // ProseMirror asks this prop before its own scroll, whenever the
      // focused editor scrolls the selection into view.
      const handled = v.someProp('handleScrollToSelection', f => f(v));
      expect(handled).toBe(true);
      expect(scrollTo).toHaveBeenCalledWith({ top: 340, behavior: 'auto' });
    });

    it('leaves scrolling alone while off', () => {
      const v = createView();
      const scrollTo = layOut(v, 330);
      const handled = v.someProp('handleScrollToSelection', f => f(v));
      expect(handled).toBeFalsy();
      expect(scrollTo).not.toHaveBeenCalled();
    });

    it('centres the caret as soon as it is switched on', () => {
      const v = createView();
      reduceMotion(false);
      const scrollTo = layOut(v, 330);
      setWritingModes(v, { focus: false, typewriter: true });
      expect(scrollTo).toHaveBeenCalledTimes(1);
      // Not again for later transactions that leave it on.
      setWritingModes(v, { focus: true, typewriter: true });
      expect(scrollTo).toHaveBeenCalledTimes(1);
    });
  });
});
