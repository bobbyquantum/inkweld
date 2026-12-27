import { type Selection, TextSelection } from 'prosemirror-state';
import { type EditorView } from 'prosemirror-view';

/**
 * Go on in an editor where the cursor was, or what was selected, in another
 * one on the same document. Scrolls there only if that is somewhere else than
 * here: someone who was reading stays where they were.
 */
export function focusAt(
  view: EditorView,
  { anchor, head }: Pick<Selection, 'anchor' | 'head'>
): void {
  // First, because an editor without the focus doesn't scroll to its cursor
  view.focus();
  const { doc, selection, tr } = view.state;
  const at = (pos: number) => doc.resolve(Math.min(pos, doc.content.size));
  const cursor = TextSelection.between(at(anchor), at(head));
  if (!cursor.eq(selection)) {
    view.dispatch(tr.setSelection(cursor).scrollIntoView());
  }
}
