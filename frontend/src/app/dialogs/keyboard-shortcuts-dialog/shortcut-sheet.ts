import {
  displayOnlyShortcutKey,
  type EditorDisplayOnlyShortcut,
  type EditorShortcutDefinition,
  editorShortcutLabelKey,
} from '@components/editor-shortcuts/editor-shortcut-definitions';
import {
  SHORTCUT_GROUPS,
  type ShortcutGroupId,
  shortcutGroupTitleKey,
} from '@models/keyboard-shortcuts';

import { type AppCommand } from '../../services/core/command-registry.service';

/** One row of the shortcut sheet. */
export interface ShortcutSheetEntry {
  id: string;
  /** Translation key of the action. */
  labelKey: string;
  /** Alternative keys for the action, in `prosemirror-keymap` notation. */
  keys: readonly string[];
}

/** One section of the shortcut sheet. */
export interface ShortcutSheetGroup {
  id: ShortcutGroupId;
  titleKey: string;
  entries: ShortcutSheetEntry[];
}

/**
 * Build the keyboard shortcut sheet from the places shortcuts are defined:
 * the editor shortcut definitions (which the editor keymap is built from),
 * the display-only editor shortcuts ngx-editor binds (undo, redo; shown with
 * this platform's key) and the shortcuts of registered commands. Nothing is
 * listed by hand, so the sheet always shows what is bound.
 *
 * A command shortcut that is only displayed (`shortcutBinding: 'display'`)
 * because the editor binds it is left out, so it isn't listed twice. Groups
 * come in `SHORTCUT_GROUPS` order; empty groups are dropped.
 */
export function buildShortcutSheet(
  editorShortcuts: readonly EditorShortcutDefinition[],
  commands: readonly AppCommand[],
  displayOnly: readonly EditorDisplayOnlyShortcut[] = [],
  isMac = false
): ShortcutSheetGroup[] {
  const editorKeys = new Set(editorShortcuts.map(s => s.key));
  const entries = new Map<ShortcutGroupId, ShortcutSheetEntry[]>();
  const add = (group: ShortcutGroupId, entry: ShortcutSheetEntry): void => {
    const list = entries.get(group) ?? [];
    list.push(entry);
    entries.set(group, list);
  };

  for (const command of commands) {
    const keys = (command.shortcuts ?? []).filter(
      key => command.shortcutBinding !== 'display' || !editorKeys.has(key)
    );
    if (keys.length === 0) continue;
    add(command.category, {
      id: command.id,
      labelKey: command.labelKey,
      keys,
    });
  }

  for (const shortcut of editorShortcuts) {
    add(shortcut.group, {
      id: `editor.${shortcut.id}`,
      labelKey: editorShortcutLabelKey(shortcut.id),
      keys: [shortcut.key],
    });
  }

  for (const shortcut of displayOnly) {
    add(shortcut.group, {
      id: `editor.${shortcut.id}`,
      labelKey: editorShortcutLabelKey(shortcut.id),
      keys: [displayOnlyShortcutKey(shortcut, isMac)],
    });
  }

  return SHORTCUT_GROUPS.filter(group => entries.has(group)).map(group => ({
    id: group,
    titleKey: shortcutGroupTitleKey(group),
    entries: entries.get(group) ?? [],
  }));
}
