/**
 * Editor Shortcuts Module
 *
 * Provides keyboard shortcuts for the ProseMirror editor.
 */
export type {
  EditorDisplayOnlyShortcut,
  EditorShortcutDefinition,
  EditorShortcutId,
} from './editor-shortcut-definitions';
export {
  displayOnlyShortcutKey,
  EDITOR_DISPLAY_ONLY_SHORTCUTS,
  EDITOR_SHORTCUT_KEYS,
  EDITOR_SHORTCUTS,
  editorShortcutLabelKey,
} from './editor-shortcut-definitions';
export type { KeyboardShortcutsOptions } from './editor-shortcuts-plugin';
export {
  buildEditorKeyBindings,
  createKeyboardShortcutsPlugin,
} from './editor-shortcuts-plugin';
