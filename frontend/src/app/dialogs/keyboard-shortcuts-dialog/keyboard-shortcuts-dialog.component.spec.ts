import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import {
  EDITOR_DISPLAY_ONLY_SHORTCUTS,
  EDITOR_SHORTCUTS,
} from '@components/editor-shortcuts/editor-shortcut-definitions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { CommandRegistryService } from '../../services/core/command-registry.service';
import { KeyboardShortcutsDialogComponent } from './keyboard-shortcuts-dialog.component';

describe('KeyboardShortcutsDialogComponent', () => {
  let fixture: ComponentFixture<KeyboardShortcutsDialogComponent>;
  let component: KeyboardShortcutsDialogComponent;
  let unregister: () => void;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), KeyboardShortcutsDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialogRef, useValue: { close: vi.fn() } },
      ],
    }).compileComponents();

    unregister = TestBed.inject(CommandRegistryService).register({
      id: 'help.shortcuts',
      labelKey: 'app.commands.showShortcuts',
      category: 'help',
      shortcuts: ['?', 'Mod-/'],
      run: vi.fn(),
    });

    fixture = TestBed.createComponent(KeyboardShortcutsDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
  });

  afterEach(() => unregister());

  const element = (): HTMLElement => fixture.nativeElement as HTMLElement;

  it('renders every editor shortcut and registered command shortcut', () => {
    const rows = element().querySelectorAll(
      '[data-testid^="keyboard-shortcut-"]'
    );
    expect(rows).toHaveLength(
      EDITOR_SHORTCUTS.length + EDITOR_DISPLAY_ONLY_SHORTCUTS.length + 1
    );
    expect(
      element().querySelector('[data-testid="keyboard-shortcut-editor.undo"]')
        ?.textContent
    ).toContain('Undo');
    expect(
      element().querySelector('[data-testid="keyboard-shortcut-editor.bold"]')
        ?.textContent
    ).toContain('Bold');
  });

  it('shows both keys of a command, joined by "or"', () => {
    const row = element().querySelector(
      '[data-testid="keyboard-shortcut-help.shortcuts"]'
    )!;
    expect(row.querySelectorAll('.key-combo')).toHaveLength(2);
    expect(row.textContent).toContain('or');
    expect(row.textContent).toContain('?');
  });

  it('renders groups with headings', () => {
    expect(
      element().querySelector(
        '[data-testid="keyboard-shortcuts-group-help"] h3'
      )?.textContent
    ).toContain('Help');
  });

  it('filters by action name', async () => {
    component.onFilterChange('heading 2');
    fixture.detectChanges();
    await fixture.whenStable();
    const rows = element().querySelectorAll(
      '[data-testid^="keyboard-shortcut-"]'
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].getAttribute('data-testid')).toBe(
      'keyboard-shortcut-editor.heading2'
    );
  });

  it('filters by key', () => {
    const query = component.keyText('Mod-Shift-h').toLowerCase();
    component.onFilterChange(query);
    const ids = component
      .filteredGroups()
      .flatMap(g => g.entries.map(e => e.id));
    expect(ids).toContain('editor.horizontalRule');
  });

  it('shows an empty state when nothing matches', async () => {
    component.onFilterChange('zzzzqqq');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(
      element().querySelector('[data-testid="keyboard-shortcuts-empty"]')
        ?.textContent
    ).toContain('zzzzqqq');
  });

  it('formats key caps for the platform', () => {
    const caps = component.keyCaps('Mod-b');
    expect(caps.at(-1)).toBe('B');
    expect(caps).toHaveLength(2);
  });
});
