import { extendedSchema as schema } from '@components/element-ref/extended-schema';
import { type Node } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { focusAt } from './focus-at';

describe('focusAt', () => {
  let view: EditorView;

  function open(...blocks: Node[]): void {
    const mount = document.body.appendChild(document.createElement('div'));
    view = new EditorView(mount, {
      state: EditorState.create({ doc: schema.node('doc', null, blocks) }),
    });
    // jsdom lays nothing out
    vi.spyOn(view, 'coordsAtPos').mockReturnValue(new DOMRect());
  }

  const paragraph = (text: string) =>
    schema.node('paragraph', null, [schema.text(text)]);

  const selected = () => [
    view.state.selection.anchor,
    view.state.selection.head,
  ];

  afterEach(() => {
    const mount = view.dom.parentElement;
    view.destroy();
    mount?.remove();
  });

  it('puts the cursor there and scrolls to it', () => {
    open(paragraph('The night ferry'));
    const dispatch = vi.spyOn(view, 'dispatch');

    focusAt(view, { anchor: 5, head: 5 });

    expect(view.hasFocus()).toBe(true);
    expect(selected()).toEqual([5, 5]);
    expect(dispatch.mock.calls[0][0].scrolledIntoView).toBe(true);
  });

  it('keeps what is selected, in the direction it was selected in', () => {
    open(paragraph('The night ferry'));
    focusAt(view, { anchor: 10, head: 5 });
    expect(selected()).toEqual([10, 5]);
  });

  it('does not scroll when the cursor is there already', () => {
    open(paragraph('The night ferry'));
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, 5))
    );
    const dispatch = vi.spyOn(view, 'dispatch');

    focusAt(view, { anchor: 5, head: 5 });

    expect(view.hasFocus()).toBe(true);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('stays inside a text that is shorter here', () => {
    open(paragraph('Ferry'));
    focusAt(view, { anchor: 40, head: 40 });
    expect(selected()).toEqual([6, 6]);
  });

  it('finds the text of a line of talk from the start of its block', () => {
    open(
      schema.node('speech', { speakerName: 'Ada' }, [
        schema.node('dialogue', null, [schema.text('Hello there.')]),
      ])
    );
    focusAt(view, { anchor: 1, head: 1 });
    expect(view.state.selection.$from.parent.type.name).toBe('dialogue');
  });
});
