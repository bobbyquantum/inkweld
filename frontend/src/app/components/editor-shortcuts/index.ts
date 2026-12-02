/**
 * Editor Shortcuts Module
 *
 * Provides keyboard shortcuts for the ProseMirror editor.
 */
export type {
  EditorShortcutDefinition,
  EditorShortcutId,
} from './editor-shortcut-definitions';
export {
  EDITOR_SHORTCUT_KEYS,
  EDITOR_SHORTCUTS,
  editorShortcutLabelKey,
} from './editor-shortcut-definitions';
export type { KeyboardShortcutsOptions } from './editor-shortcuts-plugin';
export {
  buildEditorKeyBindings,
  createKeyboardShortcutsPlugin,
} from './editor-shortcuts-plugin';
