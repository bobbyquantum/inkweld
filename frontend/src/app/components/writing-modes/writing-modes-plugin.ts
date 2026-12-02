/**
 * Writing modes: zen mode's typewriter scrolling and focus mode.
 *
 * The plugin is installed in every document (`DocumentService`) and does
 * nothing until {@link setWritingModes} switches a mode on, which the document
 * editor does for its zen-mode instance from the user's settings.
 *
 * - **Focus mode** dims every top-level block except the one holding the
 *   caret: the view gets the `writing-focus-mode` class and the active block a
 *   node decoration (`writing-focus-active`); the dimming itself is CSS.
 * - **Typewriter scrolling** keeps the caret's line in the vertical middle of
 *   the editor's scroll container. It takes over ProseMirror's own "scroll the
 *   selection into view" (`handleScrollToSelection`), so it follows typing and
 *   keyboard movement; the view gets the `writing-typewriter-mode` class, which
 *   pads the content so its first and last lines can reach the middle too.
 */
import {
  type EditorState,
  Plugin,
  PluginKey,
  type Transaction,
} from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';

export interface WritingModes {
  focus: boolean;
  typewriter: boolean;
}

export interface WritingModesPluginState extends WritingModes {
  decorations: DecorationSet;
}

export const writingModesPluginKey = new PluginKey<WritingModesPluginState>(
  'writingModes'
);

export const FOCUS_MODE_CLASS = 'writing-focus-mode';
export const FOCUS_ACTIVE_CLASS = 'writing-focus-active';
export const TYPEWRITER_MODE_CLASS = 'writing-typewriter-mode';

/**
 * Beyond this distance (in px) the typewriter scroll animates, so a jump
 * (Ctrl+End, page down) is easy to follow; closer moves, as while typing, snap.
 */
const SMOOTH_SCROLL_THRESHOLD = 120;

/** The current modes, or both off when the plugin isn't installed. */
export function getWritingModes(state: EditorState): WritingModes {
  const pluginState = writingModesPluginKey.getState(state);
  return {
    focus: pluginState?.focus ?? false,
    typewriter: pluginState?.typewriter ?? false,
  };
}

/** Switch the writing modes for the document in `view`. */
export function setWritingModes(view: EditorView, modes: WritingModes): void {
  if (!writingModesPluginKey.getState(view.state)) return;
  const current = getWritingModes(view.state);
  if (
    current.focus === modes.focus &&
    current.typewriter === modes.typewriter
  ) {
    return;
  }
  view.dispatch(
    view.state.tr
      .setMeta(writingModesPluginKey, modes)
      .setMeta('addToHistory', false)
  );
}

/**
 * The decoration marking the top-level block that holds the selection's
 * head, or an empty set when focus mode is off.
 */
export function focusDecorations(
  state: EditorState,
  focus: boolean
): DecorationSet {
  if (!focus) return DecorationSet.empty;
  const { doc, selection } = state;
  const $head = selection.$head;
  // At depth 0 (a selected top-level node, or a gap cursor) the block is the
  // one that starts at the selection.
  const pos = $head.depth >= 1 ? $head.before(1) : selection.from;
  const node = doc.nodeAt(pos);
  if (!node || node.isInline) return DecorationSet.empty;
  return DecorationSet.create(doc, [
    Decoration.node(pos, pos + node.nodeSize, { class: FOCUS_ACTIVE_CLASS }),
  ]);
}

function prefersReducedMotion(view: EditorView): boolean {
  const win = view.dom.ownerDocument?.defaultView;
  return win?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/** The nearest element that scrolls vertically, starting at the view's own. */
function scrollContainer(view: EditorView): HTMLElement | null {
  let el: HTMLElement | null = view.dom;
  while (el) {
    const overflowY = getComputedStyle(el).overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      el.scrollHeight > el.clientHeight
    ) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

/**
 * Scroll so the caret's line sits in the middle of the scroll container.
 * Returns whether it could; when it can't (no layout, nothing scrolls), the
 * caller lets ProseMirror scroll as usual.
 */
export function centerSelection(view: EditorView): boolean {
  const container = scrollContainer(view);
  if (!container) return false;
  let caret: { top: number; bottom: number };
  try {
    caret = view.coordsAtPos(view.state.selection.head);
  } catch {
    return false;
  }
  const box = container.getBoundingClientRect();
  const caretMiddle = (caret.top + caret.bottom) / 2;
  const offset = caretMiddle - (box.top + container.clientHeight / 2);
  if (Math.abs(offset) < 1) return true;
  const smooth =
    Math.abs(offset) > SMOOTH_SCROLL_THRESHOLD && !prefersReducedMotion(view);
  const top = container.scrollTop + offset;
  if (typeof container.scrollTo === 'function') {
    container.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
  } else {
    container.scrollTop = top;
  }
  return true;
}

function applyMeta(
  tr: Transaction,
  value: WritingModesPluginState,
  newState: EditorState
): WritingModesPluginState {
  const meta = tr.getMeta(writingModesPluginKey) as WritingModes | undefined;
  const focus = meta ? meta.focus : value.focus;
  const typewriter = meta ? meta.typewriter : value.typewriter;
  if (!focus) {
    return { focus, typewriter, decorations: DecorationSet.empty };
  }
  if (!meta && !tr.docChanged && !tr.selectionSet) {
    return { ...value, typewriter };
  }
  return { focus, typewriter, decorations: focusDecorations(newState, focus) };
}

export function createWritingModesPlugin(): Plugin<WritingModesPluginState> {
  return new Plugin<WritingModesPluginState>({
    key: writingModesPluginKey,
    state: {
      init: () => ({
        focus: false,
        typewriter: false,
        decorations: DecorationSet.empty,
      }),
      apply: (tr, value, _oldState, newState) => applyMeta(tr, value, newState),
    },
    props: {
      decorations: state => writingModesPluginKey.getState(state)?.decorations,
      attributes: (state): Record<string, string> => {
        const { focus, typewriter } = getWritingModes(state);
        const classes = [
          focus ? FOCUS_MODE_CLASS : '',
          typewriter ? TYPEWRITER_MODE_CLASS : '',
        ].filter(Boolean);
        return classes.length ? { class: classes.join(' ') } : {};
      },
      handleScrollToSelection: view =>
        getWritingModes(view.state).typewriter && centerSelection(view),
    },
    view: () => ({
      update: (view, prevState) => {
        // Centre the caret as soon as typewriter scrolling is switched on.
        if (
          getWritingModes(view.state).typewriter &&
          !getWritingModes(prevState).typewriter
        ) {
          centerSelection(view);
        }
      },
    }),
  });
}
