/**
 * Find in Document ProseMirror Plugin
 *
 * Provides search functionality with highlighting decorations for matches.
 * Designed for future extension to support replace functionality.
 */
import { type Node as ProseMirrorNode } from 'prosemirror-model';
import {
  Plugin,
  PluginKey,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';

import { replaceText } from '../../utils/replace-text';
import { ELEMENT_REF_NODE_NAME } from '../element-ref/element-ref-schema';

/** A place in the document that matches the search. */
export interface FindMatch {
  from: number;
  to: number;
  /** An element mention whose name matches: found, but never replaced. */
  mention?: boolean;
}

/**
 * State managed by the find plugin
 */
export interface FindPluginState {
  /** Current search query (empty string when closed) */
  query: string;
  /** Whether search is case sensitive */
  caseSensitive: boolean;
  /** All match positions in the document */
  matches: FindMatch[];
  /** Index of the currently highlighted match (-1 if no matches) */
  currentMatchIndex: number;
  /** Decorations for highlighting matches */
  decorations: DecorationSet;
}

/**
 * Meta actions for updating the plugin state via transactions
 */
export interface FindPluginMeta {
  /** Action type */
  action:
    | 'search'
    | 'nextMatch'
    | 'previousMatch'
    | 'close'
    | 'toggleCaseSensitive'
    | 'replace'
    | 'replaceAll';
  /** Search query (for 'search' action) */
  query?: string;
  /** Case sensitivity (for 'toggleCaseSensitive' action) */
  caseSensitive?: boolean;
  /** Replacement text (for 'replace' and 'replaceAll' actions) */
  replacement?: string;
  /** Position to pick the current match from (for 'search' and 'replace') */
  startFrom?: number;
}

/** Plugin key for accessing find state from editor state */
export const findPluginKey = new PluginKey<FindPluginState>('find');

/**
 * Stands in for an inline leaf node (image, break, reference) in the text.
 * Half a surrogate pair, which no query can hold, so it is never matched.
 */
const LEAF_PLACEHOLDER = '\uDFFF';

/** Lower-case `text` without changing its length, so offsets still line up. */
function foldCase(text: string): string {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  // A few characters (e.g. İ) lower-case to more than one: leave those alone.
  return Array.from(text, char => {
    const folded = char.toLowerCase();
    return folded.length === char.length ? folded : char;
  }).join('');
}

/**
 * The text of a textblock with one character per document position, so an
 * offset into it is an offset into the node's content.
 */
function textblockText(node: ProseMirrorNode): string {
  let text = '';
  node.forEach(child => {
    text += child.isText
      ? (child.text ?? '')
      : LEAF_PLACEHOLDER.repeat(child.nodeSize);
  });
  return text;
}

/**
 * Find all matches of the query in the document. Each textblock is searched
 * as a whole, so a word is found even when part of it is formatted. Matches
 * don't overlap: Replace All has to be able to replace every one of them.
 * A mention matches as a whole, as it does in the project search.
 */
function findMatches(
  doc: ProseMirrorNode,
  query: string,
  caseSensitive: boolean
): FindMatch[] {
  const matches: FindMatch[] = [];
  if (!query) return matches;

  const fold = (text: string) => (caseSensitive ? text : foldCase(text));
  const searchQuery = fold(query);

  doc.descendants((node: ProseMirrorNode, pos: number) => {
    if (!node.isTextblock) return true;
    const text = fold(textblockText(node));
    const contentStart = pos + 1;
    const inBlock: FindMatch[] = [];
    node.forEach((child, offset) => {
      if (child.type.name !== ELEMENT_REF_NODE_NAME) return;
      const label = child.attrs['displayText'] as unknown;
      if (typeof label !== 'string' || !fold(label).includes(searchQuery)) {
        return;
      }
      const from = contentStart + offset;
      inBlock.push({ from, to: from + child.nodeSize, mention: true });
    });
    let index = text.indexOf(searchQuery);
    while (index !== -1) {
      const from = contentStart + index;
      inBlock.push({ from, to: from + query.length });
      index = text.indexOf(searchQuery, index + query.length);
    }
    inBlock.sort((a, b) => a.from - b.from);
    matches.push(...inBlock);
    return false;
  });

  return matches;
}

/**
 * Index of the first match at or after `pos`, wrapping to the first match in
 * the document; -1 when there are none.
 */
function firstMatchFrom(matches: FindMatch[], pos: number): number {
  if (matches.length === 0) return -1;
  return Math.max(
    matches.findIndex(match => match.from >= pos),
    0
  );
}

/**
 * Create decorations for all matches
 */
function createDecorations(
  doc: ProseMirrorNode,
  matches: FindMatch[],
  currentMatchIndex: number
): DecorationSet {
  if (matches.length === 0) {
    return DecorationSet.empty;
  }

  const decorations = matches.map((match, index) => {
    const isCurrentMatch = index === currentMatchIndex;
    return Decoration.inline(match.from, match.to, {
      class: isCurrentMatch ? 'find-match find-match-current' : 'find-match',
    });
  });

  return DecorationSet.create(doc, decorations);
}

/**
 * Create initial empty state
 */
function createInitialState(): FindPluginState {
  return {
    query: '',
    caseSensitive: false,
    matches: [],
    currentMatchIndex: -1,
    decorations: DecorationSet.empty,
  };
}

/**
 * Apply a find action to the state
 */
function applyFindAction(
  state: FindPluginState,
  meta: FindPluginMeta,
  doc: ProseMirrorNode
): FindPluginState {
  switch (meta.action) {
    case 'search': {
      const query = meta.query ?? '';
      const matches = findMatches(doc, query, state.caseSensitive);
      const currentMatchIndex = firstMatchFrom(matches, meta.startFrom ?? 0);
      const decorations = createDecorations(doc, matches, currentMatchIndex);

      return {
        ...state,
        query,
        matches,
        currentMatchIndex,
        decorations,
      };
    }

    case 'nextMatch': {
      if (state.matches.length === 0) {
        return state;
      }
      const nextIndex = (state.currentMatchIndex + 1) % state.matches.length;
      const decorations = createDecorations(doc, state.matches, nextIndex);

      return {
        ...state,
        currentMatchIndex: nextIndex,
        decorations,
      };
    }

    case 'previousMatch': {
      if (state.matches.length === 0) {
        return state;
      }
      const prevIndex =
        (state.currentMatchIndex - 1 + state.matches.length) %
        state.matches.length;
      const decorations = createDecorations(doc, state.matches, prevIndex);

      return {
        ...state,
        currentMatchIndex: prevIndex,
        decorations,
      };
    }

    case 'toggleCaseSensitive': {
      const caseSensitive = meta.caseSensitive ?? !state.caseSensitive;
      // Re-search with new case sensitivity
      const matches = findMatches(doc, state.query, caseSensitive);
      const currentMatchIndex = matches.length > 0 ? 0 : -1;
      const decorations = createDecorations(doc, matches, currentMatchIndex);

      return {
        ...state,
        caseSensitive,
        matches,
        currentMatchIndex,
        decorations,
      };
    }

    case 'close': {
      return createInitialState();
    }

    case 'replace':
    case 'replaceAll': {
      // After replacement, re-search to update matches.
      // Note: The actual text replacement is done via the transaction before this runs.
      // We need to re-search the (now modified) doc to find remaining matches.
      const matches = findMatches(doc, state.query, state.caseSensitive);

      // Carry on after the replaced text, so a replacement that contains the
      // query (Ada -> Adam) isn't matched again straight away.
      const currentMatchIndex = firstMatchFrom(matches, meta.startFrom ?? 0);

      const decorations = createDecorations(doc, matches, currentMatchIndex);

      return {
        ...state,
        matches,
        currentMatchIndex,
        decorations,
      };
    }

    default:
      return state;
  }
}

/**
 * Creates the find in document ProseMirror plugin.
 *
 * The plugin manages search state and highlights matches with CSS classes:
 * - `.find-match`: All matches
 * - `.find-match-current`: The currently selected match
 *
 * @returns A ProseMirror plugin for find functionality
 */
export function createFindPlugin(): Plugin<FindPluginState> {
  return new Plugin<FindPluginState>({
    key: findPluginKey,

    state: {
      init(): FindPluginState {
        return createInitialState();
      },

      apply(
        tr: Transaction,
        state: FindPluginState,
        _oldState,
        newState
      ): FindPluginState {
        const meta = tr.getMeta(findPluginKey) as FindPluginMeta | undefined;

        if (meta) {
          return applyFindAction(state, meta, newState.doc);
        }

        // If document changed and we have an active search, re-run it
        if (tr.docChanged && state.query) {
          const matches = findMatches(
            newState.doc,
            state.query,
            state.caseSensitive
          );

          // Try to preserve current match position if possible
          let currentMatchIndex = -1;
          if (matches.length > 0) {
            if (state.currentMatchIndex < matches.length) {
              currentMatchIndex = state.currentMatchIndex;
            } else {
              currentMatchIndex = matches.length - 1;
            }
          }

          const decorations = createDecorations(
            newState.doc,
            matches,
            currentMatchIndex
          );

          return {
            ...state,
            matches,
            currentMatchIndex,
            decorations,
          };
        }

        // Map decorations through document changes
        if (tr.docChanged) {
          return {
            ...state,
            decorations: state.decorations.map(tr.mapping, newState.doc),
          };
        }

        return state;
      },
    },

    props: {
      decorations(state) {
        return findPluginKey.getState(state)?.decorations;
      },
    },
  });
}

/**
 * Helper functions for controlling the find plugin from external code
 */

/**
 * Dispatch a search action to the find plugin. The current match is the first
 * one from the cursor on, wrapping round to the top of the document.
 */
export function dispatchSearch(view: EditorView, query: string): void {
  const tr = view.state.tr.setMeta(findPluginKey, {
    action: 'search',
    query,
    startFrom: view.state.selection.from,
  } satisfies FindPluginMeta);
  view.dispatch(tr);

  // Scroll to first match if found
  const state = findPluginKey.getState(view.state);
  if (state && state.matches.length > 0 && state.currentMatchIndex >= 0) {
    scrollToMatch(view, state.matches[state.currentMatchIndex]);
  }
}

/**
 * Navigate to the next match
 */
export function dispatchNextMatch(view: EditorView): void {
  const tr = view.state.tr.setMeta(findPluginKey, {
    action: 'nextMatch',
  } satisfies FindPluginMeta);
  view.dispatch(tr);

  const state = findPluginKey.getState(view.state);
  if (state && state.matches.length > 0 && state.currentMatchIndex >= 0) {
    scrollToMatch(view, state.matches[state.currentMatchIndex]);
  }
}

/**
 * Navigate to the previous match
 */
export function dispatchPreviousMatch(view: EditorView): void {
  const tr = view.state.tr.setMeta(findPluginKey, {
    action: 'previousMatch',
  } satisfies FindPluginMeta);
  view.dispatch(tr);

  const state = findPluginKey.getState(view.state);
  if (state && state.matches.length > 0 && state.currentMatchIndex >= 0) {
    scrollToMatch(view, state.matches[state.currentMatchIndex]);
  }
}

/**
 * Close the find functionality
 */
export function dispatchClose(view: EditorView): void {
  const tr = view.state.tr.setMeta(findPluginKey, {
    action: 'close',
  } satisfies FindPluginMeta);
  view.dispatch(tr);
}

/**
 * Toggle case sensitivity
 */
export function dispatchToggleCaseSensitive(
  view: EditorView,
  caseSensitive: boolean
): void {
  const tr = view.state.tr.setMeta(findPluginKey, {
    action: 'toggleCaseSensitive',
    caseSensitive,
  } satisfies FindPluginMeta);
  view.dispatch(tr);

  // Scroll to first match if found
  const state = findPluginKey.getState(view.state);
  if (state && state.matches.length > 0 && state.currentMatchIndex >= 0) {
    scrollToMatch(view, state.matches[state.currentMatchIndex]);
  }
}

/**
 * Scroll the editor to show a match
 */
function scrollToMatch(
  view: EditorView,
  match: { from: number; to: number }
): void {
  // Ensure the view is still valid (not destroyed)
  // Check both dom and isDestroyed (if available in this ProseMirror version)
  if (!view.dom || (view as unknown as { isDestroyed?: boolean }).isDestroyed) {
    return;
  }

  try {
    // First, set selection and use ProseMirror's scrollIntoView
    const selection = TextSelection.create(
      view.state.doc,
      match.from,
      match.to
    );
    const tr = view.state.tr.setSelection(selection).scrollIntoView();
    view.dispatch(tr);
  } catch {
    // View may have been destroyed mid-operation, silently ignore
    return;
  }

  // Then centre it. Use setTimeout to ensure decorations are rendered first.
  setTimeout(() => {
    if (!view.dom) {
      return;
    }
    const matchElement = view.dom.querySelector('.find-match-current');
    if (matchElement) centerInEditor(view, matchElement);
  }, 0);
}

/**
 * Centre an element in the editor's own scroll container. Not
 * `scrollIntoView`: that also scrolls the clipped ancestors, which pushed the
 * breadcrumbs above the editor out of sight.
 */
function centerInEditor(view: EditorView, element: Element): void {
  const container = view.dom.closest('.NgxEditor__Content');
  if (!container || typeof container.scrollBy !== 'function') return;
  const rect = element.getBoundingClientRect();
  const containerRect = container.getBoundingClientRect();
  container.scrollBy({
    top:
      rect.top +
      rect.height / 2 -
      (containerRect.top + container.clientHeight / 2),
    behavior: 'smooth',
  });
}

/**
 * Get the current find state
 */
export function getFindState(view: EditorView): FindPluginState | undefined {
  return findPluginKey.getState(view.state);
}

/**
 * Replace the current match with the replacement text, or step over it when it
 * is a mention. Returns true if a replacement was made, false otherwise.
 */
export function dispatchReplace(
  view: EditorView,
  replacement: string
): boolean {
  const state = findPluginKey.getState(view.state);
  if (
    !view.editable ||
    !state ||
    state.matches.length === 0 ||
    state.currentMatchIndex < 0
  ) {
    return false;
  }

  const match = state.matches[state.currentMatchIndex];
  if (match.mention) {
    dispatchNextMatch(view);
    return false;
  }
  const tr = replaceText(view.state.tr, match.from, match.to, replacement);

  // Mark this transaction with metadata so the plugin knows a replace happened
  tr.setMeta(findPluginKey, {
    action: 'replace',
    replacement,
    startFrom: match.from + replacement.length,
  } satisfies FindPluginMeta);

  view.dispatch(tr);

  // The plugin has re-searched the changed document.
  // Scroll to the new current match if there is one.
  setTimeout(() => {
    // Check if view is still valid (not destroyed)
    if (!view.dom) {
      return;
    }
    const newState = findPluginKey.getState(view.state);
    if (
      newState &&
      newState.matches.length > 0 &&
      newState.currentMatchIndex >= 0
    ) {
      scrollToMatch(view, newState.matches[newState.currentMatchIndex]);
    }
  }, 0);

  return true;
}

/**
 * Replace all matches with the replacement text.
 * Returns the number of replacements made.
 */
export function dispatchReplaceAll(
  view: EditorView,
  replacement: string
): number {
  const state = findPluginKey.getState(view.state);
  if (!view.editable || !state || state.matches.length === 0) {
    return 0;
  }

  const matches = state.matches.filter(match => !match.mention);
  const replaceCount = matches.length;
  if (replaceCount === 0) return 0;

  // Create a transaction that replaces all matches.
  // We need to replace from the end to avoid position shifts affecting earlier replacements.
  let tr = view.state.tr;

  // Sort matches by position descending (from end to start)
  const sortedMatches = [...matches].sort((a, b) => b.from - a.from);

  for (const match of sortedMatches) {
    tr = replaceText(tr, match.from, match.to, replacement);
  }

  // Mark this transaction with metadata
  tr.setMeta(findPluginKey, {
    action: 'replaceAll',
    replacement,
  } satisfies FindPluginMeta);

  view.dispatch(tr);

  return replaceCount;
}
