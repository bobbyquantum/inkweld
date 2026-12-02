import {
  EDITOR_DISPLAY_ONLY_SHORTCUTS,
  EDITOR_SHORTCUTS,
} from '@components/editor-shortcuts/editor-shortcut-definitions';
import { SHORTCUT_GROUPS } from '@models/keyboard-shortcuts';
import { describe, expect, it, vi } from 'vitest';

import { type AppCommand } from '../../services/core/command-registry.service';
import { buildShortcutSheet } from './shortcut-sheet';

const commands: AppCommand[] = [
  {
    id: 'palette.open',
    labelKey: 'app.commands.openPalette',
    category: 'general',
    shortcuts: ['Mod-Shift-p', 'Mod-k'],
    run: vi.fn(),
  },
  {
    id: 'search.project',
    labelKey: 'app.commands.projectSearch',
    category: 'find',
    shortcuts: ['Mod-Shift-f'],
    run: vi.fn(),
  },
  {
    id: 'project.findInDocument',
    labelKey: 'app.commands.findInDocument',
    category: 'find',
    shortcuts: ['Mod-f'],
    shortcutBinding: 'display',
    run: vi.fn(),
  },
  {
    id: 'view.themeDark',
    labelKey: 'app.commands.themeDark',
    category: 'view',
    run: vi.fn(),
  },
];

describe('buildShortcutSheet', () => {
  const sheet = buildShortcutSheet(EDITOR_SHORTCUTS, commands);
  const allEntries = sheet.flatMap(group => group.entries);

  it('lists every editor shortcut from the shared definitions', () => {
    for (const shortcut of EDITOR_SHORTCUTS) {
      const entry = allEntries.find(e => e.id === `editor.${shortcut.id}`);
      expect(entry?.keys).toEqual([shortcut.key]);
      expect(entry?.labelKey).toBe(`editor.shortcuts.${shortcut.id}`);
    }
  });

  it('puts each editor shortcut in its group', () => {
    const blocks = sheet.find(g => g.id === 'blocks')!;
    expect(blocks.entries.map(e => e.id)).toContain('editor.heading1');
    const formatting = sheet.find(g => g.id === 'formatting')!;
    expect(formatting.entries.map(e => e.id)).toContain('editor.bold');
  });

  it('lists command shortcuts with all their keys', () => {
    const palette = allEntries.find(e => e.id === 'palette.open');
    expect(palette?.keys).toEqual(['Mod-Shift-p', 'Mod-k']);
    expect(sheet.find(g => g.id === 'general')?.entries[0].id).toBe(
      'palette.open'
    );
  });

  it('leaves out commands without shortcuts', () => {
    expect(allEntries.find(e => e.id === 'view.themeDark')).toBeUndefined();
  });

  it('does not list an editor-bound key twice', () => {
    expect(
      allEntries.find(e => e.id === 'project.findInDocument')
    ).toBeUndefined();
    const find = sheet.find(g => g.id === 'find')!;
    expect(find.entries.map(e => e.id)).toEqual([
      'search.project',
      'editor.findInDocument',
    ]);
  });

  it('orders groups like SHORTCUT_GROUPS and drops empty ones', () => {
    const ids = sheet.map(g => g.id);
    const expected = SHORTCUT_GROUPS.filter(g => ids.includes(g));
    expect(ids).toEqual(expected);
    expect(ids).not.toContain('view');
    expect(sheet[0].titleKey).toBe('app.commands.categories.general');
  });

  it('lists undo and redo with the platform key', () => {
    const keysFor = (isMac: boolean) => {
      const history = buildShortcutSheet(
        EDITOR_SHORTCUTS,
        commands,
        EDITOR_DISPLAY_ONLY_SHORTCUTS,
        isMac
      ).find(g => g.id === 'history')!;
      return history.entries.map(e => [e.id, e.keys[0]]);
    };
    expect(keysFor(false)).toEqual([
      ['editor.undo', 'Mod-z'],
      ['editor.redo', 'Mod-y'],
    ]);
    expect(keysFor(true)).toEqual([
      ['editor.undo', 'Mod-z'],
      ['editor.redo', 'Mod-Shift-z'],
    ]);
    expect(sheet.find(g => g.id === 'history')).toBeUndefined();
  });
});
