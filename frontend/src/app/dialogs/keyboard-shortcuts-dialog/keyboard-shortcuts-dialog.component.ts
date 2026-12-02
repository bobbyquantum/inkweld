import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import {
  EDITOR_DISPLAY_ONLY_SHORTCUTS,
  EDITOR_SHORTCUTS,
} from '@components/editor-shortcuts/editor-shortcut-definitions';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { formatShortcutText } from '@utils/keyboard-shortcut';

import { CommandRegistryService } from '../../services/core/command-registry.service';
import { buildShortcutSheet, type ShortcutSheetGroup } from './shortcut-sheet';

/**
 * The keyboard shortcut sheet (`?` or Cmd/Ctrl + /). Lists the editor
 * shortcuts and every registered command's shortcut, grouped, with key caps
 * for the user's platform. The filter matches action names and keys.
 */
@Component({
  selector: 'app-keyboard-shortcuts-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatDialogModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    TranslocoModule,
  ],
  templateUrl: './keyboard-shortcuts-dialog.component.html',
  styleUrl: './keyboard-shortcuts-dialog.component.scss',
})
export class KeyboardShortcutsDialogComponent {
  private readonly registry = inject(CommandRegistryService);
  private readonly transloco = inject(TranslocoService);

  readonly filter = signal('');

  private readonly groups = computed<ShortcutSheetGroup[]>(() =>
    buildShortcutSheet(
      EDITOR_SHORTCUTS,
      this.registry.commands(),
      EDITOR_DISPLAY_ONLY_SHORTCUTS,
      this.registry.isMac
    )
  );

  /** Groups with only the entries matching the filter; empty groups dropped. */
  readonly filteredGroups = computed<ShortcutSheetGroup[]>(() => {
    const query = this.filter().trim().toLowerCase();
    if (!query) return this.groups();
    return this.groups()
      .map(group => ({
        ...group,
        entries: group.entries.filter(entry =>
          this.entryText(entry.labelKey, entry.keys).includes(query)
        ),
      }))
      .filter(group => group.entries.length > 0);
  });

  onFilterChange(value: string): void {
    this.filter.set(value);
  }

  /** Key caps for a shortcut on this platform. */
  keyCaps(spec: string): string[] {
    return this.registry.formatShortcut(spec);
  }

  /** A shortcut as one string, for screen readers. */
  keyText(spec: string): string {
    return formatShortcutText(spec, this.registry.isMac);
  }

  private entryText(labelKey: string, keys: readonly string[]): string {
    const label = this.transloco.translate(labelKey);
    const keyTexts = keys.map(key => this.keyText(key));
    return [label, ...keyTexts].join(' ').toLowerCase();
  }
}
