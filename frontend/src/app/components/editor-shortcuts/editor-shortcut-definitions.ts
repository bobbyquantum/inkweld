/**
 * Editor keyboard shortcut definitions: the single source of truth for which
 * keys the editor binds. The editor keymap (`editor-shortcuts-plugin.ts`)
 * binds every entry and the keyboard shortcut sheet lists them, so the two
 * cannot drift apart.
 *
 * This file has no ProseMirror imports on purpose: the app-wide shortcut
 * handler and the shortcut sheet read it without pulling the editor into
 * their bundles.
 */
import { type ShortcutGroupId } from '@models/keyboard-shortcuts';

/** One editor keyboard shortcut. */
export interface EditorShortcutDefinition {
  /** Stable id; its label is `editor.shortcuts.<id>`. */
  readonly id: string;
  /** Key in `prosemirror-keymap` notation (`Mod` = Cmd on Mac, Ctrl elsewhere). */
  readonly key: string;
  /** Section of the shortcut sheet. */
  readonly group: Extract<
    ShortcutGroupId,
    'formatting' | 'blocks' | 'insert' | 'find'
  >;
}

/** Every editor keyboard shortcut, in the order the shortcut sheet lists them. */
export const EDITOR_SHORTCUTS = [
  // Text formatting
  { id: 'bold', key: 'Mod-b', group: 'formatting' },
  { id: 'italic', key: 'Mod-i', group: 'formatting' },
  { id: 'underline', key: 'Mod-u', group: 'formatting' },
  { id: 'strikethrough', key: 'Mod-Shift-x', group: 'formatting' },
  { id: 'inlineCode', key: 'Mod-e', group: 'formatting' },
  { id: 'clearFormatting', key: 'Mod-\\', group: 'formatting' },

  // Headings and blocks
  { id: 'paragraph', key: 'Mod-0', group: 'blocks' },
  { id: 'heading1', key: 'Mod-1', group: 'blocks' },
  { id: 'heading2', key: 'Mod-2', group: 'blocks' },
  { id: 'heading3', key: 'Mod-3', group: 'blocks' },
  { id: 'heading4', key: 'Mod-4', group: 'blocks' },
  { id: 'heading5', key: 'Mod-5', group: 'blocks' },
  { id: 'heading6', key: 'Mod-6', group: 'blocks' },
  { id: 'bulletList', key: 'Mod-Shift-7', group: 'blocks' },
  { id: 'orderedList', key: 'Mod-Shift-8', group: 'blocks' },
  { id: 'blockquote', key: 'Mod-Shift-9', group: 'blocks' },

  // Insert
  { id: 'horizontalRule', key: 'Mod-Shift-h', group: 'insert' },
  { id: 'insertLink', key: 'Mod-k', group: 'insert' },
  { id: 'insertImage', key: 'Mod-Shift-i', group: 'insert' },
  { id: 'addComment', key: 'Mod-Alt-m', group: 'insert' },

  // Find
  { id: 'findInDocument', key: 'Mod-f', group: 'find' },
] as const satisfies readonly EditorShortcutDefinition[];

export type EditorShortcutId = (typeof EDITOR_SHORTCUTS)[number]['id'];

/** Translation key of an editor shortcut's action. */
export function editorShortcutLabelKey(id: string): string {
  return `editor.shortcuts.${id}`;
}

/**
 * An editor shortcut Inkweld documents but does not bind itself: the editor
 * gets it from ngx-editor's history keymap. Listed in the shortcut sheet so
 * the sheet is complete; `editor-shortcuts-plugin.ts` never binds these.
 */
export interface EditorDisplayOnlyShortcut {
  /** Stable id; its label is `editor.shortcuts.<id>`. */
  readonly id: string;
  /** Key on Windows/Linux (and on Mac unless `macKey` is set). */
  readonly key: string;
  /** Key on Apple platforms, when it differs. */
  readonly macKey?: string;
  readonly group: Extract<ShortcutGroupId, 'history'>;
}

/**
 * Undo and redo, as ngx-editor binds them (`getKeyboardShortcuts` with
 * `history: true`): Mod-z, and Mod-y for redo except on Mac, where it is
 * Shift-Mod-z.
 */
export const EDITOR_DISPLAY_ONLY_SHORTCUTS: readonly EditorDisplayOnlyShortcut[] =
  [
    { id: 'undo', key: 'Mod-z', group: 'history' },
    { id: 'redo', key: 'Mod-y', macKey: 'Mod-Shift-z', group: 'history' },
  ];

/** The key of a display-only shortcut on this platform. */
export function displayOnlyShortcutKey(
  shortcut: EditorDisplayOnlyShortcut,
  isMac: boolean
): string {
  return isMac && shortcut.macKey ? shortcut.macKey : shortcut.key;
}

/**
 * Keys the editor handles, its own and ngx-editor's; app-wide shortcuts give
 * way to them in the editor.
 */
export const EDITOR_SHORTCUT_KEYS: ReadonlySet<string> = new Set([
  ...EDITOR_SHORTCUTS.map(s => s.key),
  ...EDITOR_DISPLAY_ONLY_SHORTCUTS.flatMap(s =>
    s.macKey ? [s.key, s.macKey] : [s.key]
  ),
]);
