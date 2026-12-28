import { afterEach, describe, expect, it } from 'vitest';

import {
  formatShortcut,
  formatShortcutText,
  hasCommandModifier,
  isEditableTarget,
  isInsideEditor,
  isMacPlatform,
  matchesShortcut,
  parseShortcut,
  shortcutKey,
} from './keyboard-shortcut';

function key(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent('keydown', init);
}

describe('parseShortcut', () => {
  it('splits modifiers from the key', () => {
    expect(parseShortcut('Mod-Shift-P')).toEqual({
      mod: true,
      ctrl: false,
      meta: false,
      alt: false,
      shift: true,
      key: 'p',
    });
  });

  it('keeps "-" as a key', () => {
    expect(parseShortcut('Mod--').key).toBe('-');
  });

  it('keeps named keys as written', () => {
    expect(parseShortcut('Ctrl-Alt-ArrowUp')).toMatchObject({
      ctrl: true,
      alt: true,
      key: 'ArrowUp',
    });
  });
});

describe('hasCommandModifier', () => {
  it('counts Mod, Ctrl, Meta and Alt but not Shift', () => {
    expect(hasCommandModifier('Mod-k')).toBe(true);
    expect(hasCommandModifier('Alt-x')).toBe(true);
    expect(hasCommandModifier('Shift-x')).toBe(false);
    expect(hasCommandModifier('?')).toBe(false);
  });
});

describe('matchesShortcut', () => {
  it('maps Mod to Ctrl off Apple platforms', () => {
    expect(
      matchesShortcut(key({ key: 'p', ctrlKey: true }), 'Mod-p', false)
    ).toBe(true);
    expect(
      matchesShortcut(key({ key: 'p', metaKey: true }), 'Mod-p', false)
    ).toBe(false);
  });

  it('maps Mod to Cmd on Apple platforms', () => {
    expect(
      matchesShortcut(key({ key: 'p', metaKey: true }), 'Mod-p', true)
    ).toBe(true);
    expect(
      matchesShortcut(key({ key: 'p', ctrlKey: true }), 'Mod-p', true)
    ).toBe(false);
  });

  it('requires Shift to match exactly for modifier shortcuts', () => {
    expect(
      matchesShortcut(
        key({ key: 'P', ctrlKey: true, shiftKey: true }),
        'Mod-Shift-p',
        false
      )
    ).toBe(true);
    expect(
      matchesShortcut(
        key({ key: 'P', ctrlKey: true, shiftKey: true }),
        'Mod-p',
        false
      )
    ).toBe(false);
  });

  it('ignores Shift for bare keys such as ?', () => {
    expect(matchesShortcut(key({ key: '?', shiftKey: true }), '?', false)).toBe(
      true
    );
    expect(matchesShortcut(key({ key: '?', ctrlKey: true }), '?', false)).toBe(
      false
    );
  });

  it('rejects extra Alt', () => {
    expect(
      matchesShortcut(
        key({ key: 'k', ctrlKey: true, altKey: true }),
        'Mod-k',
        false
      )
    ).toBe(false);
  });
});

describe('shortcutKey', () => {
  it.each([
    ['z', 'KeyY', 'z'], // German: the letter counts, not its place
    ['Z', 'KeyZ', 'z'],
    ['я', 'KeyZ', 'z'], // Russian
    ['Я', 'KeyZ', 'z'],
    ['ω', 'KeyV', 'v'], // Greek
    ['ז', 'KeyZ', 'z'], // Hebrew
    ['х', 'BracketLeft', '['],
    ['ъ', 'BracketRight', ']'],
    ['ж', 'Semicolon', 'ж'],
    ['é', 'Digit2', 'é'], // French
    ['€', 'KeyE', '€'],
    ['µ', 'KeyM', 'µ'],
    ['?', 'Digit7', '?'],
    ['Escape', 'Escape', 'Escape'],
  ])('%s at %s is %s', (typed, code, expected) => {
    expect(shortcutKey(key({ key: typed, code }))).toBe(expected);
  });

  it('leaves the signs that a Mac types with Option', () => {
    expect(shortcutKey(key({ key: 'π', code: 'KeyP', altKey: true }))).toBe(
      'π'
    );
  });

  it('lets shortcuts work on a keyboard for another alphabet', () => {
    const cyrillic = key({
      key: 'З',
      code: 'KeyP',
      ctrlKey: true,
      shiftKey: true,
    });
    expect(matchesShortcut(cyrillic, 'Mod-Shift-p', false)).toBe(true);
    expect(matchesShortcut(cyrillic, 'Mod-Shift-f', false)).toBe(false);
  });
});

describe('formatShortcut', () => {
  it('uses Mac symbols in Apple order', () => {
    expect(formatShortcut('Mod-Shift-p', true)).toEqual(['⇧', '⌘', 'P']);
    expect(formatShortcut('Mod-Alt-m', true)).toEqual(['⌥', '⌘', 'M']);
  });

  it('uses key names elsewhere', () => {
    expect(formatShortcut('Mod-Shift-p', false)).toEqual([
      'Ctrl',
      'Shift',
      'P',
    ]);
    expect(formatShortcut('Mod-\\', false)).toEqual(['Ctrl', '\\']);
  });

  it('names special keys', () => {
    expect(formatShortcut('Escape', false)).toEqual(['Esc']);
    expect(formatShortcut('Meta-ArrowDown', false)).toEqual(['Meta', '↓']);
    expect(formatShortcut('Ctrl-x', true)).toEqual(['⌃', 'X']);
  });

  it('joins caps into one string', () => {
    expect(formatShortcutText('Mod-k', false)).toBe('Ctrl+K');
    expect(formatShortcutText('Mod-k', true)).toBe('⌘K');
  });
});

describe('isEditableTarget', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('treats text inputs, textareas and selects as editable', () => {
    expect(isEditableTarget(document.createElement('input'))).toBe(true);
    expect(isEditableTarget(document.createElement('textarea'))).toBe(true);
    expect(isEditableTarget(document.createElement('select'))).toBe(true);
  });

  it('does not treat checkboxes and buttons as editable', () => {
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    expect(isEditableTarget(checkbox)).toBe(false);
    expect(isEditableTarget(document.createElement('button'))).toBe(false);
  });

  it('treats content inside a contenteditable as editable', () => {
    document.body.innerHTML =
      '<div class="ProseMirror" contenteditable="true"><p><span id="t">x</span></p></div>';
    expect(isEditableTarget(document.getElementById('t'))).toBe(true);
  });

  it('does not treat contenteditable="false" as editable', () => {
    document.body.innerHTML =
      '<div contenteditable="false"><span id="t">x</span></div>';
    expect(isEditableTarget(document.getElementById('t'))).toBe(false);
  });

  it('handles non-elements', () => {
    expect(isEditableTarget(null)).toBe(false);
    expect(isEditableTarget(document)).toBe(false);
  });
});

describe('isInsideEditor', () => {
  it('detects ProseMirror ancestors', () => {
    document.body.innerHTML =
      '<div class="ProseMirror"><p id="p">x</p></div><p id="o">y</p>';
    expect(isInsideEditor(document.getElementById('p'))).toBe(true);
    expect(isInsideEditor(document.getElementById('o'))).toBe(false);
    expect(isInsideEditor(null)).toBe(false);
    document.body.innerHTML = '';
  });
});

describe('isMacPlatform', () => {
  const originalUserAgent = navigator.userAgent;

  afterEach(() => {
    Object.defineProperty(navigator, 'userAgentData', {
      value: undefined,
      configurable: true,
    });
    Object.defineProperty(navigator, 'userAgent', {
      value: originalUserAgent,
      configurable: true,
    });
  });

  it('prefers userAgentData.platform', () => {
    Object.defineProperty(navigator, 'userAgentData', {
      value: { platform: 'macOS' },
      configurable: true,
    });
    expect(isMacPlatform()).toBe(true);
  });

  it('falls back to the user agent string', () => {
    Object.defineProperty(navigator, 'userAgentData', {
      value: undefined,
      configurable: true,
    });
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      configurable: true,
    });
    expect(isMacPlatform()).toBe(false);
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)',
      configurable: true,
    });
    expect(isMacPlatform()).toBe(true);
  });
});
