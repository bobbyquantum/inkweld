/**
 * Element Reference Plugin for ProseMirror
 *
 * This plugin handles:
 * - Detecting @ trigger character
 * - Managing the search popup state
 * - Inserting elementRef nodes
 * - Click handling on existing refs
 */

import {
  type ElementRefClickEvent,
  type ElementRefNodeAttrs,
} from '@models/element-ref.model';
import { type Node } from 'prosemirror-model';
import {
  type EditorState,
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';

import { ElementType } from '../../../api-client';
import { ELEMENT_REF_NODE_NAME } from './element-ref-schema';
import type { ElementRefTooltipData } from './element-ref-tooltip/element-ref-tooltip.component';

/** The place of the cursor, for the popup that opens at its line. */
export interface ElementRefPopupPosition {
  x: number;
  /** The lower edge of the line. */
  y: number;
  /** Its upper edge, for a popup that has to open above the line. */
  lineTop?: number;
}

/**
 * Letters and digits before an `@` make it part of an e-mail address. Only
 * Latin ones do: other scripts, some written without spaces, have a mention
 * right after a word.
 */
const WORD_END = /[\p{Script=Latin}0-9_]\p{M}*$/u;

/** Enough of the text for a last letter with its accents. */
const WORD_END_LENGTH = 12;

// ─────────────────────────────────────────────────────────────────────────────
// Plugin State
// ─────────────────────────────────────────────────────────────────────────────

/**
 * State maintained by the element ref plugin
 */
export interface ElementRefPluginState {
  /** Whether we're currently in @ mention mode */
  active: boolean;
  /** Position where @ was typed (for deletion on cancel) */
  triggerPos: number | null;
  /** Current search query (characters after @) */
  query: string;
  /** Screen coordinates for popup positioning */
  popupPosition: { x: number; y: number } | null;
  /** Decorations for highlighting the @ trigger */
  decorations: DecorationSet;
}

/**
 * Plugin key for accessing element ref plugin state
 */
export const elementRefPluginKey = new PluginKey<ElementRefPluginState>(
  'elementRef'
);

// ─────────────────────────────────────────────────────────────────────────────
// Plugin Actions
// ─────────────────────────────────────────────────────────────────────────────

type PluginAction =
  | {
      type: 'activate';
      triggerPos: number;
      popupPosition: { x: number; y: number };
    }
  | { type: 'updateQuery'; query: string }
  | { type: 'deactivate' }
  | { type: 'insert'; attrs: ElementRefNodeAttrs };

// ─────────────────────────────────────────────────────────────────────────────
// Event Callbacks
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Callbacks for communicating with the Angular component
 */
export interface ElementRefPluginCallbacks {
  /** Called when popup should open */
  onOpen: (position: ElementRefPopupPosition, query: string) => void;
  /** Called when popup should close */
  onClose: () => void;
  /** Called when query changes */
  onQueryChange: (query: string) => void;
  /** Called when a ref is clicked */
  onRefClick: (event: ElementRefClickEvent) => void;
  /** Called when hovering over a ref (for tooltip) */
  onRefHover?: (data: ElementRefTooltipData) => void;
  /** Called when hover ends */
  onRefHoverEnd?: () => void;
}

/**
 * Create an inactive plugin state (used when deactivating or resetting)
 */
function createInactiveState(): ElementRefPluginState {
  return {
    active: false,
    triggerPos: null,
    query: '',
    popupPosition: null,
    decorations: DecorationSet.empty,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Plugin Factory
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Create the element reference plugin
 */
export function createElementRefPlugin(
  callbacks: ElementRefPluginCallbacks
): Plugin<ElementRefPluginState> {
  return new Plugin<ElementRefPluginState>({
    key: elementRefPluginKey,

    // ─────────────────────────────────────────────────────────────────────────
    // State Management
    // ─────────────────────────────────────────────────────────────────────────

    state: {
      init(): ElementRefPluginState {
        return {
          active: false,
          triggerPos: null,
          query: '',
          popupPosition: null,
          decorations: DecorationSet.empty,
        };
      },

      apply(
        tr: Transaction,
        state: ElementRefPluginState,
        oldState: EditorState,
        newState: EditorState
      ): ElementRefPluginState {
        // Check for plugin actions in transaction meta
        const action = tr.getMeta(elementRefPluginKey) as
          PluginAction | undefined;

        if (action) {
          return applyAction(action, state, newState);
        }

        // If not active, nothing to update
        if (!state.active) {
          return state;
        }

        // Map decorations through document changes
        const decorations = state.decorations.map(tr.mapping, tr.doc);

        // Check if cursor moved away from trigger position
        if (tr.docChanged || tr.selectionSet) {
          const triggerPos = trackTrigger(state, tr, oldState, newState);
          if (triggerPos === null) {
            callbacks.onClose();
            return createInactiveState();
          }
          return handleSelectionChange(
            { ...state, triggerPos },
            newState,
            callbacks,
            decorations
          );
        }

        return {
          ...state,
          decorations,
        };
      },
    },

    // ─────────────────────────────────────────────────────────────────────────
    // Props
    // ─────────────────────────────────────────────────────────────────────────

    props: {
      // Provide decorations for highlighting
      decorations(state: EditorState): DecorationSet {
        const pluginState = elementRefPluginKey.getState(state);
        return pluginState?.decorations || DecorationSet.empty;
      },

      // Handle key events
      handleKeyDown(view: EditorView, event: KeyboardEvent): boolean {
        const state = elementRefPluginKey.getState(view.state);

        // Escape closes the popup
        if (event.key === 'Escape' && state?.active) {
          closePopup(view);
          return true;
        }

        return false;
      },

      // Handle text input
      handleTextInput(
        view: EditorView,
        from: number,
        to: number,
        text: string
      ): boolean {
        // Check for @ trigger
        if (text === '@') {
          const state = elementRefPluginKey.getState(view.state);

          // Don't trigger if already active
          if (state?.active) {
            return false;
          }

          // Don't trigger inside a word, such as an email address
          const $from = view.state.doc.resolve(from);
          const before = $from.parent.textBetween(
            Math.max(0, $from.parentOffset - WORD_END_LENGTH),
            $from.parentOffset,
            undefined,
            ' '
          );
          if (WORD_END.test(before)) {
            return false;
          }

          // Get cursor screen coordinates for popup positioning
          const coords = view.coordsAtPos(from);
          const popupPosition = {
            x: coords.left,
            y: coords.bottom,
            lineTop: coords.top,
          };

          // Activate the plugin
          const tr = view.state.tr.setMeta(elementRefPluginKey, {
            type: 'activate',
            triggerPos: from,
            popupPosition,
          });

          view.dispatch(tr);

          // Notify Angular component
          callbacks.onOpen(popupPosition, '');

          return false; // Let the @ be inserted normally
        }

        return false;
      },

      // Handle clicks on element refs (left click for editing). Not
      // `handleClick`: its position is behind the reference for a click on
      // its right half.
      handleClickOn(
        _view: EditorView,
        _pos: number,
        node: Node,
        nodePos: number,
        event: MouseEvent
      ): boolean {
        // Check if we clicked on an elementRef node
        if (node.type.name === ELEMENT_REF_NODE_NAME) {
          const attrs = node.attrs as ElementRefNodeAttrs;
          const elementType1 = attrs.elementType;

          callbacks.onRefClick({
            elementId: attrs.elementId,
            elementType: elementType1,
            displayText: attrs.displayText,
            originalName: attrs.originalName,
            relationshipId: attrs.relationshipId,
            nodePos,
            mouseEvent: event,
            isContextMenu: false,
          });

          return true;
        }

        return false;
      },

      // Handle DOM events for right-click and long-press
      handleDOMEvents: {
        // Right-click context menu
        contextmenu(view: EditorView, event: MouseEvent): boolean {
          // First, try to detect if the click target is an element reference
          // This is more reliable than coordinate-based resolution, especially on CI
          const target = event.target as HTMLElement;
          const refSpan = target.closest('span[data-element-ref]');

          if (refSpan) {
            event.preventDefault();

            // Extract attributes directly from DOM for reliability
            const el = refSpan as HTMLElement;
            const elementId = el.dataset['elementId'] || '';
            const elementTypeStr = el.dataset['elementType'];
            const elementType =
              (elementTypeStr as ElementType) || ElementType.Item;
            const displayText = refSpan.textContent || '';
            const originalName = el.dataset['originalName'] || '';
            const relationshipId = el.dataset['relationshipId'] || undefined;

            // Try to get node position from ProseMirror, fall back to -1 if not found
            let nodePos = -1;
            try {
              nodePos = view.posAtDOM(refSpan, 0);
            } catch {
              // Position resolution failed, but we can still show the menu
              // The nodePos is only needed for edit/delete operations
            }

            callbacks.onRefClick({
              elementId,
              elementType,
              displayText,
              originalName,
              relationshipId,
              nodePos,
              mouseEvent: event,
              isContextMenu: true,
            });

            return true;
          }

          // Fallback to coordinate-based resolution
          const pos = view.posAtCoords({
            left: event.clientX,
            top: event.clientY,
          });
          if (!pos) return false;

          const { doc } = view.state;
          const $pos = doc.resolve(pos.pos);
          const node = $pos.nodeAfter;

          if (node?.type.name === ELEMENT_REF_NODE_NAME) {
            event.preventDefault();
            const attrs = node.attrs as ElementRefNodeAttrs;
            const elementType2 = attrs.elementType;

            callbacks.onRefClick({
              elementId: attrs.elementId,
              elementType: elementType2,
              displayText: attrs.displayText,
              originalName: attrs.originalName,
              relationshipId: attrs.relationshipId,
              nodePos: pos.pos,
              mouseEvent: event,
              isContextMenu: true,
            });

            return true;
          }

          return false;
        },

        // Touch start for long-press detection
        touchstart(view: EditorView, event: TouchEvent): boolean {
          if (event.touches.length !== 1) return false;

          const touch = event.touches[0];
          const pos = view.posAtCoords({
            left: touch.clientX,
            top: touch.clientY,
          });
          if (!pos) return false;

          const { doc } = view.state;
          const $pos = doc.resolve(pos.pos);
          const node = $pos.nodeAfter;

          if (node?.type.name === ELEMENT_REF_NODE_NAME) {
            // Set up long-press timer
            const attrs = node.attrs as ElementRefNodeAttrs;
            const nodePos = pos.pos;

            const longPressTimer = setTimeout(() => {
              event.preventDefault();
              // Create a synthetic mouse event for positioning
              const syntheticEvent = new MouseEvent('contextmenu', {
                clientX: touch.clientX,
                clientY: touch.clientY,
                bubbles: true,
              });

              callbacks.onRefClick({
                elementId: attrs.elementId,
                elementType: attrs.elementType,
                displayText: attrs.displayText,
                originalName: attrs.originalName,
                relationshipId: attrs.relationshipId,
                nodePos,
                mouseEvent: syntheticEvent,
                isContextMenu: true,
              });
            }, 500); // 500ms for long press

            // Clear timer on touch end or move
            const cleanup = () => {
              clearTimeout(longPressTimer);
              view.dom.removeEventListener('touchend', cleanup);
              view.dom.removeEventListener('touchmove', cleanup);
              view.dom.removeEventListener('touchcancel', cleanup);
            };

            view.dom.addEventListener('touchend', cleanup, { once: true });
            view.dom.addEventListener('touchmove', cleanup, { once: true });
            view.dom.addEventListener('touchcancel', cleanup, { once: true });
          }

          return false;
        },

        // Mouse over for tooltip
        mouseover(view: EditorView, event: MouseEvent): boolean {
          if (!callbacks.onRefHover) return false;

          const target = event.target as HTMLElement;
          const refSpan = target.closest('span[data-element-ref]');
          if (!refSpan) return false;

          // Get the node position
          const pos = view.posAtDOM(refSpan, 0);
          if (pos < 0) return false;

          const { doc } = view.state;
          const $pos = doc.resolve(pos);
          const node = $pos.nodeAfter;

          if (node?.type.name === ELEMENT_REF_NODE_NAME) {
            const attrs = node.attrs as ElementRefNodeAttrs;
            const rect = refSpan.getBoundingClientRect();

            callbacks.onRefHover({
              elementId: attrs.elementId,
              displayText: attrs.displayText,
              originalName: attrs.originalName,
              elementType: attrs.elementType,
              position: {
                x: rect.left + rect.width / 2,
                y: rect.bottom,
              },
            });

            return true;
          }

          return false;
        },

        // Mouse out to hide tooltip
        mouseout(view: EditorView, event: MouseEvent): boolean {
          if (!callbacks.onRefHoverEnd) return false;

          const target = event.target as HTMLElement;
          const refSpan = target.closest('span[data-element-ref]');
          if (!refSpan) return false;

          // Check if we're moving to the tooltip itself (don't hide)
          const relatedTarget = event.relatedTarget as HTMLElement | null;
          if (relatedTarget?.closest('.element-ref-tooltip')) return false;

          callbacks.onRefHoverEnd();
          return false;
        },
      },
    },
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Helper Functions
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Apply a plugin action to produce a new state
 */
function applyAction(
  action: PluginAction,
  state: ElementRefPluginState,
  newState: EditorState
): ElementRefPluginState {
  switch (action.type) {
    case 'activate':
      return {
        active: true,
        triggerPos: action.triggerPos,
        query: '',
        popupPosition: action.popupPosition,
        decorations: createTriggerDecoration(newState, action.triggerPos),
      };

    case 'updateQuery':
      return {
        ...state,
        query: action.query,
        decorations: state.triggerPos
          ? createTriggerDecoration(
              newState,
              state.triggerPos,
              action.query.length
            )
          : state.decorations,
      };

    case 'deactivate':
    case 'insert':
      return createInactiveState();
  }
}

/**
 * Where the trigger's `@` is after a transaction; null when it is gone.
 *
 * A collaborator's edit arrives as a replacement of the whole document, which
 * no position maps through. The cursor is put back beside the text it was in,
 * so the trigger is as far before it as it was.
 */
function trackTrigger(
  state: ElementRefPluginState,
  tr: Transaction,
  oldState: EditorState,
  newState: EditorState
): number | null {
  const { triggerPos } = state;
  if (triggerPos === null || !tr.docChanged) return triggerPos;
  // The popup opens just before the `@` goes in, with the cursor still where it
  // will be. Mapping that place through the insertion would end up behind it.
  if (oldState.selection.from <= triggerPos) return triggerPos;
  const { deletedAfter, pos } = tr.mapping.mapResult(triggerPos);
  if (!deletedAfter) return pos;

  const isTrigger = (at: number) =>
    at >= 0 &&
    at < newState.doc.content.size &&
    newState.doc.textBetween(at, at + 1) === '@';
  const byCursor =
    newState.selection.from - (oldState.selection.from - triggerPos);
  return [byCursor, triggerPos].find(isTrigger) ?? null;
}

/**
 * Handle document/selection changes while the plugin is active
 */
function handleSelectionChange(
  state: ElementRefPluginState,
  newState: EditorState,
  callbacks: ElementRefPluginCallbacks,
  decorations: DecorationSet
): ElementRefPluginState {
  const { $from } = newState.selection;

  // If cursor is before trigger position, deactivate
  if (state.triggerPos !== null && $from.pos < state.triggerPos) {
    callbacks.onClose();
    return createInactiveState();
  }

  // Update query based on text between trigger and cursor
  if (state.triggerPos !== null) {
    const query = newState.doc.textBetween(
      state.triggerPos + 1, // +1 to skip the @
      $from.pos
    );

    // Check for space or newline (ends the mention)
    if (query.includes(' ') || query.includes('\n')) {
      callbacks.onClose();
      return createInactiveState();
    }

    if (query !== state.query) {
      callbacks.onQueryChange(query);
      return {
        ...state,
        query,
        decorations: createTriggerDecoration(
          newState,
          state.triggerPos,
          query.length
        ),
      };
    }
  }

  return { ...state, decorations };
}

/**
 * Create a decoration to highlight the trigger text (@query)
 */
function createTriggerDecoration(
  state: EditorState,
  triggerPos: number,
  queryLength = 0
): DecorationSet {
  const from = triggerPos;
  const to = triggerPos + 1 + queryLength; // +1 for @

  // Make sure positions are valid
  if (from < 0 || to > state.doc.content.size) {
    return DecorationSet.empty;
  }

  const decoration = Decoration.inline(from, to, {
    class: 'element-ref-trigger',
  });

  return DecorationSet.create(state.doc, [decoration]);
}

/**
 * Close the popup and deactivate the plugin
 */
function closePopup(view: EditorView): void {
  const tr = view.state.tr.setMeta(elementRefPluginKey, {
    type: 'deactivate',
  });
  view.dispatch(tr);
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API for Angular Component Integration
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Insert an element reference at the current trigger position
 */
export function insertElementRef(
  view: EditorView,
  attrs: ElementRefNodeAttrs
): boolean {
  const state = elementRefPluginKey.getState(view.state);

  if (!state?.active || state.triggerPos === null) {
    console.warn('[ElementRefPlugin] Cannot insert: not in active state');
    return false;
  }

  const schema = view.state.schema;
  const nodeType = schema.nodes[ELEMENT_REF_NODE_NAME];

  if (!nodeType) {
    console.error('[ElementRefPlugin] elementRef node type not in schema');
    return false;
  }

  // Create the elementRef node
  const node = nodeType.create(attrs);

  // Calculate the range to replace (@ + query)
  const from = state.triggerPos;
  const to = from + 1 + state.query.length; // +1 for @

  // Create transaction: replace trigger with node, then deactivate
  const tr = view.state.tr
    .replaceWith(from, to, node)
    .setMeta(elementRefPluginKey, { type: 'deactivate' });

  // Move cursor after the inserted node
  const newPos = from + 1; // Position after the node
  tr.setSelection(TextSelection.create(tr.doc, newPos));

  view.dispatch(tr);
  view.focus();

  return true;
}

/**
 * Cancel the current mention and close the popup
 */
export function cancelElementRef(view: EditorView): void {
  const tr = view.state.tr.setMeta(elementRefPluginKey, {
    type: 'deactivate',
  });
  view.dispatch(tr);
  view.focus();
}

/**
 * Cancel the current mention and delete the `@` that started it
 */
export function removeElementRefTrigger(view: EditorView): void {
  const pos = elementRefPluginKey.getState(view.state)?.triggerPos ?? null;
  const tr = view.state.tr.setMeta(elementRefPluginKey, {
    type: 'deactivate',
  });
  if (
    view.editable &&
    pos !== null &&
    view.state.doc.textBetween(pos, pos + 1) === '@'
  ) {
    tr.delete(pos, pos + 1);
  }
  view.dispatch(tr);
  view.focus();
}

/**
 * Whether the document mentions an element
 */
export function hasElementRef(state: EditorState, elementId: string): boolean {
  let found = false;
  state.doc.descendants(node => {
    if (
      node.type.name === ELEMENT_REF_NODE_NAME &&
      node.attrs['elementId'] === elementId
    ) {
      found = true;
    }
    return !found;
  });
  return found;
}

/**
 * Get the current plugin state
 */
export function getElementRefState(
  state: EditorState
): ElementRefPluginState | undefined {
  return elementRefPluginKey.getState(state);
}

/**
 * Check if the popup is currently active
 */
export function isElementRefActive(state: EditorState): boolean {
  const pluginState = elementRefPluginKey.getState(state);
  return pluginState?.active ?? false;
}

/**
 * Update the display text of an element reference at the given position
 */
export function updateElementRefText(
  view: EditorView,
  nodePos: number,
  newText: string
): boolean {
  const { doc, schema } = view.state;

  // Resolve position and get the node
  const $pos = doc.resolve(nodePos);
  const node = $pos.nodeAfter;

  if (node?.type.name !== ELEMENT_REF_NODE_NAME) {
    console.warn('[ElementRefPlugin] No elementRef node at position', nodePos);
    return false;
  }

  // Create new node with updated displayText
  const newAttrs = {
    ...node.attrs,
    displayText: newText,
  };

  const newNode = schema.nodes[ELEMENT_REF_NODE_NAME].create(newAttrs);

  // Replace the old node with the new one
  const tr = view.state.tr.replaceWith(
    nodePos,
    nodePos + node.nodeSize,
    newNode
  );

  if (selectsElementRef(view.state)) {
    tr.setSelection(
      Selection.near(tr.doc.resolve(nodePos + newNode.nodeSize), -1)
    );
  }

  view.dispatch(tr);
  return true;
}

/** True when a reference is selected as a whole, as a click on it does */
function selectsElementRef({ selection }: EditorState): boolean {
  return (
    selection instanceof NodeSelection &&
    selection.node.type.name === ELEMENT_REF_NODE_NAME
  );
}

/**
 * Go back to writing after the menu of a reference. A click on a reference
 * selects it, and the next letter would replace it, so the cursor goes behind.
 */
export function resumeAfterElementRef(view: EditorView): void {
  const { doc, selection, tr } = view.state;
  if (selectsElementRef(view.state)) {
    view.dispatch(
      tr.setSelection(Selection.near(doc.resolve(selection.to), -1))
    );
  }
  view.focus();
}

/**
 * Delete an element reference at the given position
 */
export function deleteElementRef(view: EditorView, nodePos: number): boolean {
  const { doc } = view.state;

  // Resolve position and get the node
  const $pos = doc.resolve(nodePos);
  const node = $pos.nodeAfter;

  if (node?.type.name !== ELEMENT_REF_NODE_NAME) {
    console.warn('[ElementRefPlugin] No elementRef node at position', nodePos);
    return false;
  }

  // Delete the node
  const tr = view.state.tr.delete(nodePos, nodePos + node.nodeSize);

  view.dispatch(tr);
  view.focus();
  return true;
}
