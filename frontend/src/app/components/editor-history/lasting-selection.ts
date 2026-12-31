import { type Node } from 'prosemirror-model';
import {
  NodeSelection,
  Selection,
  type SelectionBookmark,
  TextSelection,
} from 'prosemirror-state';
import { type Mappable, type MapResult } from 'prosemirror-transform';
import {
  absolutePositionToRelativePosition,
  type ProsemirrorBinding,
  relativePositionToAbsolutePosition,
} from 'y-prosemirror';

/**
 * A selection that is found again after anybody has changed the text, and also
 * once Undo has made a deleted part of it anew.
 *
 * A bookmark of ProseMirror's own is mapped through each change. Those of
 * others reach the editor as a whole new text, which nothing can be mapped
 * through. So this one keeps what its positions are attached to in Yjs.
 */
export class LastingSelection {
  private readonly bookmark: SelectionBookmark;
  private readonly anchors = new Map<number, unknown>();
  private readonly node: Node | null;

  constructor(selection: Selection, { type, mapping }: ProsemirrorBinding) {
    this.node = selection instanceof NodeSelection ? selection.node : null;
    this.bookmark = selection.getBookmark();
    // Every kind of selection asks for the positions that it is made of.
    this.bookmark.map(
      new Positions(position => {
        this.anchors.set(
          position,
          absolutePositionToRelativePosition(position, type, mapping)
        );
        return position;
      })
    );
  }

  /** The selection in the text as it is now, null if its place is lost. */
  resolve(doc: Node, binding: ProsemirrorBinding): Selection | null {
    const found = new Map(
      [...this.anchors].map(([position, anchor]) => [
        position,
        relativePositionToAbsolutePosition(
          binding.doc,
          binding.type,
          anchor,
          binding.mapping
        ),
      ])
    );
    if ([...found.values()].includes(null)) return null;
    const selection = this.bookmark
      .map(new Positions(position => found.get(position) ?? position))
      .resolve(doc);
    return this.isOther(selection) ? cursorNear(selection) : selection;
  }

  /**
   * Whether something else stands where a selected picture, mention or scene
   * break was. Selected, it would go with the next letter.
   */
  private isOther(selection: Selection): boolean {
    return (
      selection instanceof NodeSelection &&
      !(this.node && selection.node.sameMarkup(this.node))
    );
  }
}

/** Hands each position that somebody wants to map to a function. */
class Positions implements Mappable {
  constructor(readonly map: (position: number) => number) {}

  mapResult(position: number): MapResult {
    return { pos: this.map(position), deleted: false } as MapResult;
  }
}

/** A place to write beside a selected node. */
function cursorNear({ $from }: Selection): Selection {
  return (
    TextSelection.findFrom($from, 1, true) ??
    TextSelection.findFrom($from, -1, true) ??
    Selection.near($from)
  );
}
