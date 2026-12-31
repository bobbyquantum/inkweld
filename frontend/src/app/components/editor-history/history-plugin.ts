import { keydownHandler } from 'prosemirror-keymap';
import { type EditorState, Plugin, PluginKey } from 'prosemirror-state';
import { type EditorView } from 'prosemirror-view';
import type * as Y from 'yjs';

import { type DocumentHistory, historyOf } from './document-history';
import { NO_STEPS, stepsAfter, type WriterSteps } from './writer-steps';

interface HistoryState {
  readonly history: DocumentHistory;
  readonly steps: WriterSteps;
}

const historyKey = new PluginKey<HistoryState>('documentHistory');

/**
 * On a Mac Redo is known by Cmd+Shift+Z. Cmd+Y does it there, too: ProseMirror
 * keeps that key from the browser in any case.
 */
const takeStepByKey = keydownHandler({
  'Mod-z': (_state, _dispatch, view) => !!view && undo(view),
  'Shift-Mod-z': (_state, _dispatch, view) => !!view && redo(view),
  'Mod-y': (_state, _dispatch, view) => !!view && redo(view),
});

/** What the Edit menu of a browser and the gestures of a phone ask for. */
const REQUESTS = new Map([
  ['historyUndo', undo],
  ['historyRedo', redo],
]);

/**
 * Undo and Redo for a text that several editors, windows and people share.
 *
 * It stands directly before the sync plugin in the list. That way it hears of
 * a change first and can say who has made it, before the sync plugin stores
 * it.
 */
export function createHistoryPlugin(text: Y.XmlFragment): Plugin<HistoryState> {
  const history = historyOf(text);
  return new Plugin<HistoryState>({
    key: historyKey,
    state: {
      init: () => ({ history, steps: NO_STEPS }),
      apply: (tr, { steps }) => ({ history, steps: stepsAfter(steps, tr) }),
    },
    view: () => ({ update: announceChange }),
    props: {
      handleKeyDown: takeStepByKey,
      handleDOMEvents: {
        beforeinput: (view, event) => {
          const takeStep = REQUESTS.get(event.inputType);
          if (!takeStep || !view.editable) return false;
          // The browser's own history knows nothing of the shared text.
          event.preventDefault();
          return takeStep(view);
        },
      },
    },
  });
}

/** Take back what the writer did last. Returns whether there was anything. */
export function undo(view: EditorView): boolean {
  return historyIn(view.state)?.undo(view) ?? false;
}

/** Do again what was taken back last. Returns whether there was anything. */
export function redo(view: EditorView): boolean {
  return historyIn(view.state)?.redo(view) ?? false;
}

export function canUndo(state: EditorState): boolean {
  return historyIn(state)?.canUndo() ?? false;
}

export function canRedo(state: EditorState): boolean {
  return historyIn(state)?.canRedo() ?? false;
}

function historyIn(state: EditorState): DocumentHistory | undefined {
  return historyKey.getState(state)?.history;
}

/** Tell the history what the sync plugin is about to store. */
function announceChange(view: EditorView, before: EditorState): void {
  const now = historyKey.getState(view.state);
  const last = historyKey.getState(before);
  if (!now || !last || now.steps.changes === last.steps.changes) return;
  now.history.expect(view, before, now.steps.begun !== last.steps.begun);
}
