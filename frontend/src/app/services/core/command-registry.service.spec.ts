import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  type AppCommand,
  CommandRegistryService,
} from './command-registry.service';

const RECENT_KEY = 'inkweld-recent-commands';

function command(overrides: Partial<AppCommand> & { id: string }): AppCommand {
  return {
    labelKey: 'app.commands.openMedia',
    category: 'general',
    run: vi.fn(),
    ...overrides,
  };
}

describe('CommandRegistryService', () => {
  let registry: CommandRegistryService;

  beforeEach(() => {
    localStorage.removeItem(RECENT_KEY);
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [provideZonelessChangeDetection()],
    });
    registry = TestBed.inject(CommandRegistryService);
  });

  afterEach(() => {
    localStorage.removeItem(RECENT_KEY);
  });

  describe('register / unregister', () => {
    it('registers single commands and lists', () => {
      registry.register(command({ id: 'a' }));
      registry.register([command({ id: 'b' }), command({ id: 'c' })]);
      expect(registry.commands().map(c => c.id)).toEqual(['a', 'b', 'c']);
      expect(registry.get('b')?.id).toBe('b');
    });

    it('returns a function that unregisters exactly those commands', () => {
      const off = registry.register([
        command({ id: 'a' }),
        command({ id: 'b' }),
      ]);
      registry.register(command({ id: 'c' }));
      off();
      expect(registry.commands().map(c => c.id)).toEqual(['c']);
    });

    it('lets a later registration replace a command, and keeps it when the first one unregisters', () => {
      const original = command({ id: 'a', icon: 'one' });
      const override = command({ id: 'a', icon: 'two' });
      const offOriginal = registry.register(original);
      const offOverride = registry.register(override);
      expect(registry.get('a')?.icon).toBe('two');
      offOriginal();
      expect(registry.get('a')?.icon).toBe('two');
      offOverride();
      expect(registry.get('a')).toBeUndefined();
    });

    it('unregisters by id', () => {
      registry.register([command({ id: 'a' }), command({ id: 'b' })]);
      registry.unregister('a');
      expect(registry.commands().map(c => c.id)).toEqual(['b']);
    });
  });

  describe('predicates and run', () => {
    it('runs visible, enabled commands', () => {
      const run = vi.fn();
      registry.register(command({ id: 'a', run }));
      expect(registry.run('a')).toBe(true);
      expect(run).toHaveBeenCalledOnce();
    });

    it('does not run hidden or disabled commands', () => {
      const hiddenRun = vi.fn();
      const disabledRun = vi.fn();
      registry.register([
        command({ id: 'hidden', visible: () => false, run: hiddenRun }),
        command({ id: 'disabled', enabled: () => false, run: disabledRun }),
      ]);
      expect(registry.run('hidden')).toBe(false);
      expect(registry.run('disabled')).toBe(false);
      expect(registry.run('missing')).toBe(false);
      expect(hiddenRun).not.toHaveBeenCalled();
      expect(disabledRun).not.toHaveBeenCalled();
    });

    it('treats a hidden command as not enabled', () => {
      const cmd = command({
        id: 'a',
        visible: () => false,
        enabled: () => true,
      });
      expect(registry.isVisible(cmd)).toBe(false);
      expect(registry.isEnabled(cmd)).toBe(false);
    });

    it('logs a failing async command instead of throwing', async () => {
      const error = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      registry.register(
        command({ id: 'a', run: () => Promise.reject(new Error('nope')) })
      );
      expect(registry.run('a')).toBe(true);
      await Promise.resolve();
      await Promise.resolve();
      expect(error).toHaveBeenCalled();
      error.mockRestore();
    });

    it('records recent commands only when asked, most recent first, without duplicates', () => {
      registry.register([command({ id: 'a' }), command({ id: 'b' })]);
      registry.run('a');
      expect(registry.recentCommandIds()).toEqual([]);
      registry.run('a', { recordRecent: true });
      registry.run('b', { recordRecent: true });
      registry.run('a', { recordRecent: true });
      expect(registry.recentCommandIds()).toEqual(['a', 'b']);
      expect(JSON.parse(localStorage.getItem(RECENT_KEY)!)).toEqual(['a', 'b']);
    });
  });

  describe('contexts', () => {
    it('balances nested entries and ignores a second leave', () => {
      const leave1 = registry.enterContext('project');
      const leave2 = registry.enterContext('project');
      leave1();
      leave1();
      expect(registry.isInContext('project')).toBe(true);
      leave2();
      expect(registry.isInContext('project')).toBe(false);
    });
  });

  describe('search', () => {
    beforeEach(() => {
      registry.register([
        command({
          id: 'zen',
          labelKey: 'app.commands.toggleZenMode',
          keywordsKey: 'app.commands.keywords.zen',
          category: 'view',
        }),
        command({
          id: 'media',
          labelKey: 'app.commands.openMedia',
          category: 'navigation',
        }),
        command({
          id: 'dark',
          labelKey: 'app.commands.themeDark',
          category: 'view',
        }),
        command({
          id: 'palette',
          labelKey: 'app.commands.openPalette',
          showInPalette: false,
        }),
        command({
          id: 'hidden',
          labelKey: 'app.commands.newScene',
          visible: () => false,
        }),
        command({
          id: 'snapshot',
          labelKey: 'app.commands.takeSnapshot',
          category: 'document',
          enabled: () => false,
          shortcuts: ['Mod-Alt-s'],
        }),
      ]);
    });

    it('leaves out hidden commands and those not shown in the palette', () => {
      const ids = registry.search('').map(m => m.command.id);
      expect(ids).not.toContain('palette');
      expect(ids).not.toContain('hidden');
      expect(ids).toContain('zen');
    });

    it('lists disabled commands last, greyed', () => {
      const matches = registry.search('');
      expect(matches.at(-1)?.command.id).toBe('snapshot');
      expect(matches.at(-1)?.enabled).toBe(false);
    });

    it('orders by category then label without a query', () => {
      const ids = registry.search('').map(m => m.command.id);
      // navigation comes before view; within view, labels sort alphabetically
      expect(ids.slice(0, 3)).toEqual(['media', 'dark', 'zen']);
    });

    it('puts recently used commands first without a query', () => {
      registry.run('zen', { recordRecent: true });
      const matches = registry.search('');
      expect(matches[0].command.id).toBe('zen');
      expect(matches[0].isRecent).toBe(true);
    });

    it('fuzzy-matches labels and reports match positions', () => {
      const [first] = registry.search('tzm');
      expect(first.command.id).toBe('zen');
      expect(first.label).toBe('Toggle zen mode');
      expect(first.matchPositions).toEqual([0, 7, 11]);
    });

    it('matches keywords', () => {
      const ids = registry.search('fullscreen').map(m => m.command.id);
      expect(ids).toEqual(['zen']);
    });

    it('returns nothing for a query that matches no command', () => {
      expect(registry.search('qqqzzz')).toEqual([]);
    });

    it('formats the primary shortcut for this platform', () => {
      const snapshot = registry.search('snapshot')[0];
      expect(snapshot.shortcutKeys).toEqual(
        registry.formatShortcut('Mod-Alt-s')
      );
      expect(snapshot.shortcutKeys.at(-1)).toBe('S');
    });

    it('re-evaluates predicates that read signals', () => {
      const allowed = signal(false);
      registry.register(
        command({
          id: 'gated',
          labelKey: 'app.commands.newFolder',
          visible: allowed,
        })
      );
      expect(registry.search('folder').map(m => m.command.id)).not.toContain(
        'gated'
      );
      allowed.set(true);
      expect(registry.search('folder').map(m => m.command.id)).toContain(
        'gated'
      );
    });
  });

  describe('stored recents', () => {
    it('loads valid ids and ignores junk', () => {
      localStorage.setItem(RECENT_KEY, JSON.stringify(['a', 3, 'b']));
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [translocoTestProvider()],
        providers: [provideZonelessChangeDetection()],
      });
      expect(TestBed.inject(CommandRegistryService).recentCommandIds()).toEqual(
        ['a', 'b']
      );
    });

    it('survives unparsable storage', () => {
      localStorage.setItem(RECENT_KEY, '{nope');
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [translocoTestProvider()],
        providers: [provideZonelessChangeDetection()],
      });
      expect(TestBed.inject(CommandRegistryService).recentCommandIds()).toEqual(
        []
      );
    });
  });
});
