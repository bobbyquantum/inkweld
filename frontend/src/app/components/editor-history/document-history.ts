import { RESTORED_TEXT } from '@utils/restored-text';
import { type Node } from 'prosemirror-model';
import { type EditorState, Selection } from 'prosemirror-state';
import { type EditorView } from 'prosemirror-view';
import { type ProsemirrorBinding, ySyncPluginKey } from 'y-prosemirror';
import type * as Y from 'yjs';

import { completeNodes } from './complete-nodes';
import { LastingSelection } from './lasting-selection';
import { joinTexts } from './renewal';
import { reverseStep } from './reverse-step';
import { UndoStep } from './undo-step';

/** What the writer has changed in an editor and Yjs doesn't have yet. */
interface Change {
  readonly view: EditorView;
  readonly before: LastingSelection;
}

const histories = new WeakMap<Y.XmlFragment, DocumentHistory>();

/** The history of a text, the same for every editor that shows it. */
export function historyOf(text: Y.XmlFragment): DocumentHistory {
  const history = histories.get(text) ?? new DocumentHistory(text);
  histories.set(text, history);
  return history;
}

/**
 * What the writer has done to one text since it was opened, to be taken back
 * step by step.
 *
 * It belongs to the shared text and not to an editor. So the tab can take back
 * what was written in zen mode, and a step is still there after a co-author or
 * another window has changed the text. ProseMirror's own history loses it
 * then, because such a change reaches an editor as a whole new text.
 *
 * It holds the writer's own changes only. What others have written stays when
 * a step is taken back, also in the middle of it.
 */
export class DocumentHistory {
  private readonly steps: UndoStep[] = [];
  private readonly undone: UndoStep[] = [];
  /** Whether the next change goes on with the last step. */
  private goesOn = false;
  private change: Change | null = null;

  constructor(private readonly text: Y.XmlFragment) {
    text.doc!.on('beforeObserverCalls', joinTexts);
    text.doc!.on('afterTransaction', transaction => {
      const origin: unknown = transaction.origin;
      const { change } = this;
      if (origin === ySyncPluginKey) this.change = null;
      const changed: Map<unknown, unknown> = transaction.changedParentTypes;
      if (!changed.has(text)) return;
      if (origin === RESTORED_TEXT) {
        this.goesOn = false;
        this.record(transaction, null);
      } else if (origin === ySyncPluginKey && change) {
        // The sync plugin also stores what the writer hasn't done, for example
        // that a node is gone which the schema refuses.
        this.record(transaction, change);
      }
    });
  }

  canUndo(): boolean {
    return this.steps.length > 0;
  }

  canRedo(): boolean {
    return this.undone.length > 0;
  }

  /**
   * The writer has changed the text in an editor, whose sync plugin stores it
   * next. `before` is the editor's state before that.
   */
  expect(view: EditorView, before: EditorState, beginsStep: boolean): void {
    if (beginsStep) this.goesOn = false;
    const cursor = new LastingSelection(before.selection, bindingOf(view));
    this.change = { view, before: cursor };
  }

  undo(view: EditorView): boolean {
    return this.takeStep(view, this.steps, this.undone, 'before');
  }

  redo(view: EditorView): boolean {
    return this.takeStep(view, this.undone, this.steps, 'after');
  }

  private record(transaction: Y.Transaction, change: Change | null): void {
    let step = this.goesOn ? this.steps.at(-1) : undefined;
    if (!step) {
      step = new UndoStep();
      step.before = change?.before ?? null;
      this.steps.push(step);
    }
    step.add(transaction);
    step.after = change && selectionIn(change.view);
    // An older version that was put back is a step of its own.
    this.goesOn = !!change;
    this.undone.length = 0;
  }

  /** Reverse the last step on one side, and note what leads back again. */
  private takeStep(
    view: EditorView,
    from: UndoStep[],
    to: UndoStep[],
    cursor: 'before' | 'after'
  ): boolean {
    if (!from.length) return false;
    const { doc: shown, schema } = view.state;
    const doc = this.text.doc!;
    const opposite = new UndoStep();
    const add = (transaction: Y.Transaction) => {
      // The binding may put something in order after a step, or store an empty
      // line. The way back has to begin at the result.
      if (transaction.local) opposite.add(transaction);
    };
    doc.on('afterTransaction', add);
    try {
      const step = doc.transact(transaction => {
        const reversed = reverseLast(transaction, this.text, from);
        completeNodes(transaction, schema);
        return reversed;
      }, this);
      if (step) {
        opposite.before = step.before;
        opposite.after = step.after;
        to.push(opposite);
      }
      this.goesOn = false;
      showStep(view, shown, step?.[cursor] ?? null);
    } finally {
      doc.off('afterTransaction', add);
    }
    return true;
  }
}

/**
 * Reverse the last step of which anything is left, because others may have
 * deleted all that is in a step. Returns that step.
 */
function reverseLast(
  transaction: Y.Transaction,
  text: Y.XmlFragment,
  steps: UndoStep[]
): UndoStep | null {
  let step = steps.pop();
  while (step) {
    reverseStep(transaction, text, step);
    if (transaction.changed.size) return step;
    step = steps.pop();
  }
  return null;
}

/** Show what a step has changed, with the cursor where it was at the time. */
function showStep(
  view: EditorView,
  before: Node,
  cursor: LastingSelection | null
): void {
  const { doc, tr } = view.state;
  const selection =
    cursor?.resolve(doc, bindingOf(view)) ?? cursorAtDifference(before, doc);
  if (selection) tr.setSelection(selection).scrollIntoView();
  // Also when nothing has changed, because others have deleted all of it: the
  // toolbar has to learn that there is nothing left to take back.
  view.dispatch(tr);
}

/** Where the later version of a text begins to differ from the earlier one. */
function cursorAtDifference(earlier: Node, later: Node): Selection | null {
  const start = earlier.content.findDiffStart(later.content);
  return start === null ? null : Selection.near(later.resolve(start));
}

function selectionIn(view: EditorView): LastingSelection {
  return new LastingSelection(view.state.selection, bindingOf(view));
}

function bindingOf(view: EditorView): ProsemirrorBinding {
  const sync = ySyncPluginKey.getState(view.state) as {
    binding: ProsemirrorBinding;
  };
  return sync.binding;
}
