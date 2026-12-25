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
import type { Schema } from 'prosemirror-model';
import { type Command, type Plugin } from 'prosemirror-state';

import {
  clearFormatting,
  insertHorizontalRule,
  setTextStyle,
  toggleBlockquote,
  toggleList,
} from './editor-commands';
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
  clearFormatting: () => clearFormatting,
  paragraph: () => setTextStyle(0),
  heading1: () => setTextStyle(1),
  heading2: () => setTextStyle(2),
  heading3: () => setTextStyle(3),
  heading4: () => setTextStyle(4),
  heading5: () => setTextStyle(5),
  heading6: () => setTextStyle(6),
  bulletList: s => listCommand(s, 'bullet_list'),
  orderedList: s => listCommand(s, 'ordered_list'),
  blockquote: () => toggleBlockquote,
  horizontalRule: () => insertHorizontalRule,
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
