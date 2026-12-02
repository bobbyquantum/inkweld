import { inject, Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { EDITOR_SHORTCUT_KEYS } from '@components/editor-shortcuts/editor-shortcut-definitions';
import {
  hasCommandModifier,
  isEditableTarget,
  isInsideEditor,
  matchesShortcut,
} from '@utils/keyboard-shortcut';

import { CommandRegistryService } from './command-registry.service';

/**
 * The app-wide keyboard handler. It runs the shortcut of any registered
 * command whose `shortcutBinding` is `'global'` (the default), so a command's
 * shortcut is declared once, on the command.
 *
 * Rules, in order:
 * - Shortcuts without a modifier (`?`) never fire while typing in a text
 *   field or the editor, nor while a dialog is open.
 * - Inside the editor, a key the editor keymap binds (`EDITOR_SHORTCUTS`)
 *   belongs to the editor: Mod-k inserts a link there instead of opening the
 *   palette.
 * - A hidden or disabled command lets the key through (Ctrl+P outside a
 *   project still reaches the browser).
 */
@Injectable({ providedIn: 'root' })
export class GlobalShortcutService {
  private readonly registry = inject(CommandRegistryService);
  private readonly dialog = inject(MatDialog);

  private listener: ((event: KeyboardEvent) => void) | null = null;

  /** Start listening. Called once by the app root; safe to call again. */
  start(): void {
    if (this.listener) return;
    this.listener = event => this.handleKeydown(event);
    // Capture phase, so the shortcuts work wherever focus is.
    document.addEventListener('keydown', this.listener, true);
  }

  /** Stop listening. */
  stop(): void {
    if (!this.listener) return;
    document.removeEventListener('keydown', this.listener, true);
    this.listener = null;
  }

  /**
   * Run the command bound to this key, if any.
   *
   * @returns whether a command ran
   */
  handleKeydown(event: KeyboardEvent): boolean {
    if (event.defaultPrevented || event.isComposing) return false;

    for (const command of this.registry.commands()) {
      if (command.shortcutBinding === 'display' || !command.shortcuts) {
        continue;
      }
      const key = command.shortcuts.find(spec =>
        matchesShortcut(event, spec, this.registry.isMac)
      );
      if (!key || !this.mayHandle(event, key)) continue;
      if (!this.registry.isEnabled(command)) continue;

      event.preventDefault();
      event.stopPropagation();
      this.registry.run(command.id);
      return true;
    }
    return false;
  }

  private mayHandle(event: KeyboardEvent, key: string): boolean {
    if (!hasCommandModifier(key)) {
      return (
        !isEditableTarget(event.target) && this.dialog.openDialogs.length === 0
      );
    }
    return !(isInsideEditor(event.target) && EDITOR_SHORTCUT_KEYS.has(key));
  }
}
