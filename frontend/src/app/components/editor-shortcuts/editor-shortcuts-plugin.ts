/**
 * Editor Keyboard Shortcuts Plugin
 *
 * Provides keyboard shortcuts for common formatting operations in the ProseMirror editor.
 * These shortcuts match standard word processor conventions (Ctrl/Cmd + key combinations).
 * Which keys exist is defined once in `editor-shortcut-definitions.ts`, which the
 * keyboard shortcut sheet reads too; this file only supplies the commands.
 */
import { toggleMark } from 'prosemirror-commands';
import { keymap } from 'prosemirror-keymap';
import type { NodeType, Schema } from 'prosemirror-model';
import { liftListItem, wrapInList } from 'prosemirror-schema-list';
import { type Command, type Plugin } from 'prosemirror-state';

import {
  EDITOR_SHORTCUTS,
  type EditorShortcutId,
} from './editor-shortcut-definitions';

/**
 * Configuration options for the keyboard shortcuts plugin
 */
export interface KeyboardShortcutsOptions {
  /**
   * Callback to execute when insert link shortcut is triggered (Ctrl/Cmd + K)
   * If not provided, the shortcut will be disabled
   */
  onInsertLink?: () => void;

  /**
   * Callback to execute when find shortcut is triggered (Ctrl/Cmd + F)
   * If not provided, the shortcut will be disabled and browser default will apply
   */
  onOpenFind?: () => void;

  /**
   * Callback to execute when insert image shortcut is triggered (Ctrl/Cmd + Shift + I)
   * If not provided, the shortcut will be disabled
   */
  onInsertImage?: () => void;

  /**
   * Callback to execute when add comment shortcut is triggered (Ctrl/Cmd + Alt + M)
   * If not provided, the shortcut will be disabled
   */
  onAddComment?: () => void;
}

/**
 * Creates a command that sets a block type to a heading with the specified level
 * Note: This function is tested at integration level in e2e tests
 */
/* c8 ignore next -- @preserve */
function setHeading(schema: Schema, level: number): Command {
  return (state, dispatch) => {
    const headingType = schema.nodes['heading'];
    if (!headingType) return false;

    const { selection } = state;
    const { $from, $to } = selection;

    // Check if we can apply heading to the selection
    if (
      !$from.parent.type.spec.content?.includes('inline') &&
      $from.parent.type !== headingType
    ) {
      return false;
    }

    if (dispatch) {
      const tr = state.tr.setBlockType($from.pos, $to.pos, headingType, {
        level,
      });
      dispatch(tr);
    }
    return true;
  };
}

/**
 * Creates a command that sets a block type to paragraph (removes heading)
 * Note: This function is tested at integration level in e2e tests
 */
/* c8 ignore next -- @preserve */
function setParagraph(schema: Schema): Command {
  return (state, dispatch) => {
    const paragraphType = schema.nodes['paragraph'];
    if (!paragraphType) return false;

    const { selection } = state;
    const { $from, $to } = selection;

    if (dispatch) {
      const tr = state.tr.setBlockType($from.pos, $to.pos, paragraphType);
      dispatch(tr);
    }
    return true;
  };
}

/**
 * Creates a command that wraps the selection in a blockquote
 * Note: This function is tested at integration level in e2e tests
 */
/* c8 ignore next -- @preserve */
function toggleBlockquote(schema: Schema): Command {
  return (state, dispatch) => {
    const blockquoteType = schema.nodes['blockquote'];
    if (!blockquoteType) return false;

    const { selection } = state;
    const { $from } = selection;

    // Check if we're already in a blockquote
    for (let depth = $from.depth; depth >= 0; depth--) {
      if ($from.node(depth).type === blockquoteType) {
        // Lift out of blockquote
        if (dispatch) {
          const range = $from.blockRange();
          if (range) {
            const tr = state.tr.lift(range, depth - 1);
            dispatch(tr);
          }
        }
        return true;
      }
    }

    // Wrap in blockquote
    if (dispatch) {
      const { tr } = state;
      const range = $from.blockRange();
      if (range) {
        tr.wrap(range, [{ type: blockquoteType }]);
        dispatch(tr);
      }
    }
    return true;
  };
}

/**
 * Creates a command that inserts a horizontal rule
 * Note: This function is tested at integration level in e2e tests
 */
/* c8 ignore next -- @preserve */
function insertHorizontalRule(schema: Schema): Command {
  return (state, dispatch) => {
    const hrType = schema.nodes['horizontal_rule'];
    if (!hrType) return false;

    if (dispatch) {
      const { tr } = state;
      tr.replaceSelectionWith(hrType.create());
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/**
 * Creates a command that clears all formatting marks from the selection
 * Note: This function is tested at integration level in e2e tests
 */
/* c8 ignore next -- @preserve */
function clearFormatting(schema: Schema): Command {
  return (state, dispatch) => {
    const { from, to } = state.selection;

    if (dispatch) {
      const tr = state.tr;

      // Remove all marks in the selection
      for (const mark of Object.values(schema.marks)) {
        tr.removeMark(from, to, mark);
      }

      dispatch(tr);
    }
    return true;
  };
}

/**
 * Creates a toggle mark command with safety check
 * Note: This function is tested at integration level in e2e tests
 */
/* c8 ignore next -- @preserve */
function safeToggleMark(schema: Schema, markName: string): Command {
  return (state, dispatch, view) => {
    const markType = schema.marks[markName];
    if (!markType) return false;
    return toggleMark(markType)(state, dispatch, view);
  };
}

/**
 * Creates a command that toggles a list type (wraps in list or lifts out)
 * Note: This function is tested at integration level in e2e tests
 */
/* c8 ignore next -- @preserve */
function toggleList(listType: NodeType, listItemType: NodeType): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;

    // Check if we're already in this specific list type
    for (let depth = $from.depth; depth >= 0; depth--) {
      const node = $from.node(depth);
      if (node.type === listType) {
        // We're in this list type, lift out
        return liftListItem(listItemType)(state, dispatch);
      }
    }

    // Not in this list type, wrap in list
    return wrapInList(listType)(state, dispatch);
  };
}

/** Builds a shortcut's command, or undefined when it can't be bound. */
type CommandFactory = (
  schema: Schema,
  options: KeyboardShortcutsOptions
) => Command | undefined;

/** Binds a shortcut to an optional callback; unbound when it is missing. */
function callbackCommand(
  callback: (() => void) | undefined
): Command | undefined {
  if (!callback) return undefined;
  return () => {
    callback();
    return true;
  };
}

/* c8 ignore next -- @preserve */
function listCommand(schema: Schema, listName: string): Command {
  return (state, dispatch) => {
    const listType = schema.nodes[listName];
    const listItemType = schema.nodes['list_item'];
    if (!listType || !listItemType) return false;
    return toggleList(listType, listItemType)(state, dispatch);
  };
}

/**
 * The command behind each shortcut in `EDITOR_SHORTCUTS`. Keyed by id, so the
 * compiler requires exactly one command per defined shortcut; the keys
 * themselves only live in the definitions.
 */
const EDITOR_SHORTCUT_COMMANDS: Record<EditorShortcutId, CommandFactory> = {
  bold: s => safeToggleMark(s, 'strong'),
  italic: s => safeToggleMark(s, 'em'),
  underline: s => safeToggleMark(s, 'u'),
  strikethrough: s => safeToggleMark(s, 's'),
  inlineCode: s => safeToggleMark(s, 'code'),
  clearFormatting: s => clearFormatting(s),
  paragraph: s => setParagraph(s),
  heading1: s => setHeading(s, 1),
  heading2: s => setHeading(s, 2),
  heading3: s => setHeading(s, 3),
  heading4: s => setHeading(s, 4),
  heading5: s => setHeading(s, 5),
  heading6: s => setHeading(s, 6),
  bulletList: s => listCommand(s, 'bullet_list'),
  orderedList: s => listCommand(s, 'ordered_list'),
  blockquote: s => toggleBlockquote(s),
  horizontalRule: s => insertHorizontalRule(s),
  insertLink: (_s, o) => callbackCommand(o.onInsertLink),
  insertImage: (_s, o) => callbackCommand(o.onInsertImage),
  addComment: (_s, o) => callbackCommand(o.onAddComment),
  findInDocument: (_s, o) => callbackCommand(o.onOpenFind),
};

/**
 * Build the editor's key bindings from `EDITOR_SHORTCUTS`. Callback shortcuts
 * are left out when their callback isn't given.
 */
export function buildEditorKeyBindings(
  schema: Schema,
  options: KeyboardShortcutsOptions = {}
): Record<string, Command> {
  const bindings: Record<string, Command> = {};
  for (const definition of EDITOR_SHORTCUTS) {
    const command = EDITOR_SHORTCUT_COMMANDS[definition.id](schema, options);
    if (command) {
      bindings[definition.key] = command;
    }
  }
  return bindings;
}

/**
 * Creates the keyboard shortcuts plugin for the ProseMirror editor, binding
 * every shortcut in `EDITOR_SHORTCUTS` (`editor-shortcut-definitions.ts`).
 *
 * @param schema The ProseMirror schema
 * @param options Callbacks for the shortcuts that open dialogs or panels
 * @returns A ProseMirror plugin with keyboard shortcuts
 */
export function createKeyboardShortcutsPlugin(
  schema: Schema,
  options: KeyboardShortcutsOptions = {}
): Plugin {
  return keymap(buildEditorKeyBindings(schema, options));
}
