import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { CommandRegistryService } from './command-registry.service';
import { GlobalShortcutService } from './global-shortcut.service';

describe('GlobalShortcutService', () => {
  let service: GlobalShortcutService;
  let registry: CommandRegistryService;
  let dialog: { openDialogs: unknown[] };
  let palette: ReturnType<typeof vi.fn<() => void>>;
  let sheet: ReturnType<typeof vi.fn<() => void>>;
  let display: ReturnType<typeof vi.fn<() => void>>;
  let unregister: () => void;

  /** The modifier the registry treats as Mod on this machine. */
  const mod = (): KeyboardEventInit =>
    registry.isMac ? { metaKey: true } : { ctrlKey: true };

  function press(init: KeyboardEventInit, target?: HTMLElement): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ...init,
    });
    (target ?? document.body).dispatchEvent(event);
    return event;
  }

  beforeEach(() => {
    dialog = { openDialogs: [] };
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialog, useValue: dialog },
      ],
    });
    service = TestBed.inject(GlobalShortcutService);
    registry = TestBed.inject(CommandRegistryService);
    palette = vi.fn<() => void>();
    sheet = vi.fn<() => void>();
    display = vi.fn<() => void>();
    unregister = registry.register([
      {
        id: 'palette',
        labelKey: 'app.commands.openPalette',
        category: 'general',
        shortcuts: ['Mod-Shift-p', 'Mod-k'],
        run: palette,
      },
      {
        id: 'sheet',
        labelKey: 'app.commands.showShortcuts',
        category: 'help',
        shortcuts: ['?', 'Mod-/'],
        run: sheet,
      },
      {
        id: 'find',
        labelKey: 'app.commands.findInDocument',
        category: 'find',
        shortcuts: ['Mod-f'],
        shortcutBinding: 'display',
        run: display,
      },
    ]);
    service.start();
  });

  afterEach(() => {
    service.stop();
    unregister();
    document.body.innerHTML = '';
  });

  it('runs a command when its shortcut is pressed and stops the event', () => {
    const event = press({ key: 'P', shiftKey: true, ...mod() });
    expect(palette).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(true);
  });

  it('runs a command from its second shortcut', () => {
    press({ key: 'k', ...mod() });
    expect(palette).toHaveBeenCalledOnce();
  });

  it('opens the sheet with ? outside text fields', () => {
    press({ key: '?', shiftKey: true });
    expect(sheet).toHaveBeenCalledOnce();
  });

  it('does not fire ? while typing in an input', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    const event = press({ key: '?', shiftKey: true }, input);
    expect(sheet).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('does not fire ? inside the editor', () => {
    document.body.innerHTML =
      '<div class="ProseMirror" contenteditable="true"><p id="p">x</p></div>';
    press({ key: '?', shiftKey: true }, document.getElementById('p')!);
    expect(sheet).not.toHaveBeenCalled();
  });

  it('does not fire ? while a dialog is open', () => {
    dialog.openDialogs = [{}];
    press({ key: '?', shiftKey: true });
    expect(sheet).not.toHaveBeenCalled();
  });

  it('fires modifier shortcuts in text fields', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    press({ key: '/', ...mod() }, input);
    expect(sheet).toHaveBeenCalledOnce();
  });

  it('lets the editor keep Mod-k (insert link) when focus is in the editor', () => {
    document.body.innerHTML =
      '<div class="ProseMirror" contenteditable="true"><p id="p">x</p></div>';
    const event = press({ key: 'k', ...mod() }, document.getElementById('p')!);
    expect(palette).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('still opens the palette with Mod-Shift-p in the editor', () => {
    document.body.innerHTML =
      '<div class="ProseMirror" contenteditable="true"><p id="p">x</p></div>';
    press(
      { key: 'P', shiftKey: true, ...mod() },
      document.getElementById('p')!
    );
    expect(palette).toHaveBeenCalledOnce();
  });

  it('ignores display-only shortcuts', () => {
    const event = press({ key: 'f', ...mod() });
    expect(display).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('lets the key through when the command is disabled', () => {
    unregister();
    const run = vi.fn();
    unregister = registry.register({
      id: 'quick',
      labelKey: 'app.commands.quickOpen',
      category: 'navigation',
      shortcuts: ['Mod-p'],
      visible: () => false,
      run,
    });
    const event = press({ key: 'p', ...mod() });
    expect(run).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('ignores events already handled or composing', () => {
    expect(
      service.handleKeydown(
        new KeyboardEvent('keydown', { key: '?', isComposing: true })
      )
    ).toBe(false);
    const handled = new KeyboardEvent('keydown', {
      key: '?',
      cancelable: true,
    });
    handled.preventDefault();
    expect(service.handleKeydown(handled)).toBe(false);
  });

  it('stops listening after stop() and starts only once', () => {
    service.start();
    press({ key: '?', shiftKey: true });
    expect(sheet).toHaveBeenCalledTimes(1);
    service.stop();
    service.stop();
    press({ key: '?', shiftKey: true });
    expect(sheet).toHaveBeenCalledTimes(1);
  });
});
