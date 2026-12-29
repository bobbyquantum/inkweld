/**
 * Block and formatting commands shared by the editor toolbar and the keyboard
 * shortcuts, so a button and its shortcut always do the same thing.
 */
import { wrapIn } from 'prosemirror-commands';
import type {
  Attrs,
  Node as ProseMirrorNode,
  NodeType,
  ResolvedPos,
} from 'prosemirror-model';
import { liftListItem, wrapInList } from 'prosemirror-schema-list';
import { type Command, Selection, type Transaction } from 'prosemirror-state';
import { addRowAfter, goToNextCell, isInTable } from 'prosemirror-tables';
import { liftTarget } from 'prosemirror-transform';

/** Marks that annotate the text rather than format it. */
const ANNOTATION_MARKS = new Set(['comment', 'auto_review']);

const LIST_NODES = new Set(['bullet_list', 'ordered_list']);

/**
 * Turn the selected blocks into paragraphs (level 0) or headings, keeping the
 * attributes both kinds of block have, such as the alignment.
 */
export function setTextStyle(level: number): Command {
  return (state, dispatch) => {
    const type = state.schema.nodes[level === 0 ? 'paragraph' : 'heading'];
    if (!type) return false;
    if (dispatch) {
      const { $from, $to } = state.selection;
      const attrs = (node: ProseMirrorNode): Attrs => {
        const kept = Object.fromEntries(
          Object.entries(node.attrs).filter(
            ([name]) => name !== 'level' && name in (type.spec.attrs ?? {})
          )
        );
        return level === 0 ? kept : { ...kept, level };
      };
      dispatch(state.tr.setBlockType($from.pos, $to.pos, type, attrs));
    }
    return true;
  };
}

/** Wrap the selected blocks in a quote, or lift them out of the one they're in. */
export const toggleBlockquote: Command = (state, dispatch) => {
  const type = state.schema.nodes['blockquote'];
  if (!type) return false;
  const { $from, $to } = state.selection;
  const range = $from.blockRange($to, node => node.type === type);
  if (!range) return wrapIn(type)(state, dispatch);
  const target = liftTarget(range);
  if (target === null) return false;
  dispatch?.(state.tr.lift(range, target));
  return true;
};

/** Depth of the innermost list around a position, or null. */
function innermostListDepth($pos: ResolvedPos): number | null {
  for (let depth = $pos.depth; depth > 0; depth--) {
    if (LIST_NODES.has($pos.node(depth).type.name)) return depth;
  }
  return null;
}

/**
 * Put the selected blocks in a list of the given type. In a list of that type
 * already, lift them out; in a list of the other type, convert it in place.
 */
export function toggleList(listType: NodeType, itemType: NodeType): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    const depth = innermostListDepth($from);
    if (depth === null) return wrapInList(listType)(state, dispatch);
    if ($from.node(depth).type === listType) {
      return liftListItem(itemType)(state, dispatch);
    }
    dispatch?.(state.tr.setNodeMarkup($from.before(depth), listType));
    return true;
  };
}

/** Position of a node just inserted into the transaction's document. */
function positionOf(tr: Transaction, target: ProseMirrorNode): number | null {
  let found: number | null = null;
  tr.doc.descendants((node, pos) => {
    if (node === target) found = pos;
    return found === null;
  });
  return found;
}

/**
 * Put a block at the selection. A table cell holds only paragraphs, so from
 * inside a table the block goes below the whole table: ProseMirror would drop
 * a rule put in a cell, along with any selected text, and spread a second
 * table's cells over the row.
 */
export function insertBlock(tr: Transaction, node: ProseMirrorNode): void {
  const { $from } = tr.selection;
  for (let depth = 1; depth <= $from.depth; depth++) {
    if ($from.node(depth).type.spec['tableRole'] === 'table') {
      tr.insert($from.after(depth), node);
      return;
    }
  }
  tr.replaceSelectionWith(node);
}

/**
 * Insert a horizontal rule and put the cursor in the text after it, adding a
 * paragraph when none follows. Left where it was, the selection would hold
 * the rule itself, and the next key typed would replace it.
 */
export const insertHorizontalRule: Command = (state, dispatch) => {
  const { horizontal_rule: ruleType, paragraph } = state.schema.nodes;
  if (!ruleType) return false;
  if (dispatch) {
    const rule = ruleType.create();
    const tr = state.tr;
    insertBlock(tr, rule);
    const pos = positionOf(tr, rule);
    if (pos !== null) {
      const after = pos + rule.nodeSize;
      const $after = tr.doc.resolve(after);
      const index = $after.index();
      if (
        paragraph &&
        !$after.nodeAfter?.isTextblock &&
        $after.parent.canReplaceWith(index, index, paragraph)
      ) {
        tr.insert(after, paragraph.create());
      }
      tr.setSelection(Selection.near(tr.doc.resolve(after), 1));
    }
    dispatch(tr.scrollIntoView());
  }
  return true;
};

/** Put the cursor in the first cell of a table inserted by `tr`. */
export function selectFirstCell(tr: Transaction, table: ProseMirrorNode): void {
  const pos = positionOf(tr, table);
  if (pos === null) return;
  tr.setSelection(Selection.near(tr.doc.resolve(pos + 1), 1));
}

/** Tab in a table: the next cell, or a new row after the last one. */
export const nextCellOrNewRow: Command = (state, dispatch, view) => {
  if (goToNextCell(1)(state, dispatch)) return true;
  if (!isInTable(state)) return false;
  if (dispatch && view) {
    addRowAfter(state, dispatch);
    goToNextCell(1)(view.state, dispatch);
  }
  return true;
};

/**
 * Remove all formatting from the selection. Comments and review suggestions
 * are marks too, but they aren't formatting and stay. Does not apply where
 * there is no formatting.
 */
export const clearFormatting: Command = (state, dispatch) => {
  const { $from, from, to, empty } = state.selection;
  const typed = state.storedMarks ?? $from.marks();
  const formats = Object.values(state.schema.marks).filter(
    type =>
      !ANNOTATION_MARKS.has(type.name) &&
      (empty ? type.isInSet(typed) : state.doc.rangeHasMark(from, to, type))
  );
  if (formats.length === 0) return false;
  if (dispatch) {
    const { tr } = state;
    if (empty) {
      tr.setStoredMarks(
        typed.filter(mark => ANNOTATION_MARKS.has(mark.type.name))
      );
    } else for (const type of formats) tr.removeMark(from, to, type);
    dispatch(tr);
  }
  return true;
};
