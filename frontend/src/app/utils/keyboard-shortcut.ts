/**
 * Keyboard shortcut helpers shared by the command registry, the global
 * shortcut handler, the command palette and the shortcut sheet.
 *
 * Shortcuts are written the way `prosemirror-keymap` writes them: modifiers
 * joined to the key with `-`, `Mod` meaning Cmd on Apple platforms and Ctrl
 * elsewhere (`'Mod-Shift-p'`, `'Mod-\\'`, `'?'`). Using the same notation as
 * the editor keymap lets the editor shortcuts and the app commands share one
 * format, one display and one matcher.
 */

/** Navigator with User-Agent Client Hints (not yet in TS lib.dom) */
interface NavigatorWithUAData extends Navigator {
  userAgentData?: { platform: string };
}

/**
 * Whether the app runs on an Apple platform, detected the same way
 * ProseMirror does. Prefers the User-Agent Client Hints API and falls back to
 * the legacy `navigator.userAgent` string.
 */
export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform =
    (navigator as NavigatorWithUAData).userAgentData?.platform ??
    navigator.userAgent;
  return /Mac|iP(hone|[oa]d)/i.test(platform);
}

/** A shortcut split into its modifiers and key. */
export interface ParsedShortcut {
  mod: boolean;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
  /** The key, as in `KeyboardEvent.key` (letters lowercase). */
  key: string;
}

/** Parse a shortcut such as `'Mod-Shift-p'` or `'Mod--'`. */
export function parseShortcut(spec: string): ParsedShortcut {
  // Split on every '-' that is not the last character, so 'Mod--' keeps '-'
  // as its key.
  const parts = spec.split(/-(?!$)/);
  const key = parts.pop() ?? '';
  const mods = new Set(parts.map(p => p.toLowerCase()));
  return {
    mod: mods.has('mod'),
    ctrl: mods.has('ctrl') || mods.has('control'),
    meta: mods.has('meta') || mods.has('cmd'),
    alt: mods.has('alt'),
    shift: mods.has('shift'),
    key: key.length === 1 ? key.toLowerCase() : key,
  };
}

/** Whether a shortcut uses Mod, Ctrl, Meta or Alt (Shift alone doesn't count). */
export function hasCommandModifier(spec: string): boolean {
  const parsed = parseShortcut(spec);
  return parsed.mod || parsed.ctrl || parsed.meta || parsed.alt;
}

/** A letter of another alphabet than the Latin one. */
const FOREIGN_LETTER = /^(?=\p{L})[^\p{Script=Latin}\p{Script=Common}]$/u;

const BRACKET_CODES: Readonly<Record<string, string>> = {
  BracketLeft: '[',
  BracketRight: ']',
};

/**
 * The key of an event, as shortcuts name it (letters lowercase).
 *
 * A Cyrillic, Greek or Hebrew keyboard reports its own letters, also while
 * Ctrl is held. Such a key counts as the one that a Latin keyboard has in its
 * place, as it does for the shortcuts of the browser and of the editor. With
 * Alt a Mac types signs such as π, which are no keys of their own.
 */
export function shortcutKey(event: KeyboardEvent): string {
  const { key, code } = event;
  if (!event.altKey && FOREIGN_LETTER.test(key)) {
    if (code.startsWith('Key')) return code.slice(3).toLowerCase();
    return BRACKET_CODES[code] ?? key;
  }
  return key.length === 1 ? key.toLowerCase() : key;
}

/**
 * Whether a keyboard event is the given shortcut.
 *
 * Modifiers must match exactly. A shortcut without modifiers (`'?'`) ignores
 * Shift, because the character already says whether it was needed.
 */
export function matchesShortcut(
  event: KeyboardEvent,
  spec: string,
  isMac: boolean
): boolean {
  const parsed = parseShortcut(spec);
  const wantCtrl = parsed.ctrl || (parsed.mod && !isMac);
  const wantMeta = parsed.meta || (parsed.mod && isMac);
  if (
    event.ctrlKey !== wantCtrl ||
    event.metaKey !== wantMeta ||
    event.altKey !== parsed.alt
  ) {
    return false;
  }
  const bare = !wantCtrl && !wantMeta && !parsed.alt;
  if (!bare && event.shiftKey !== parsed.shift) {
    return false;
  }
  return shortcutKey(event) === parsed.key;
}

const MAC_MODIFIER_LABELS = {
  ctrl: '⌃',
  alt: '⌥',
  shift: '⇧',
  meta: '⌘',
} as const;

// Key caps, written as they appear on the keyboard (like the `Enter` / `Esc`
// hints the dialogs already show), not translated text.
const OTHER_MODIFIER_LABELS = {
  ctrl: 'Ctrl',
  alt: 'Alt',
  shift: 'Shift',
  meta: 'Meta',
} as const;

const NAMED_KEY_LABELS: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
  Enter: 'Enter',
  Backspace: '⌫',
  Delete: 'Del',
  Tab: 'Tab',
  ' ': 'Space',
};

/**
 * Key caps for a shortcut on the given platform, in the order they are
 * pressed: `'Mod-Shift-p'` is `['⌘', '⇧', 'P']` on a Mac and
 * `['Ctrl', 'Shift', 'P']` elsewhere.
 */
export function formatShortcut(spec: string, isMac: boolean): string[] {
  const parsed = parseShortcut(spec);
  const labels = isMac ? MAC_MODIFIER_LABELS : OTHER_MODIFIER_LABELS;
  const caps: string[] = [];
  if (parsed.ctrl || (parsed.mod && !isMac)) caps.push(labels.ctrl);
  if (parsed.alt) caps.push(labels.alt);
  if (parsed.shift) caps.push(labels.shift);
  if (parsed.meta || (parsed.mod && isMac)) caps.push(labels.meta);
  caps.push(NAMED_KEY_LABELS[parsed.key] ?? parsed.key.toUpperCase());
  return caps;
}

/** A shortcut as one string, for tooltips and screen readers. */
export function formatShortcutText(spec: string, isMac: boolean): string {
  return formatShortcut(spec, isMac).join(isMac ? '' : '+');
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/**
 * Whether typing at this target edits text: a text input, a textarea, a
 * select or anything content-editable (the ProseMirror editor included).
 * Bare-key shortcuts such as `?` must not fire there.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) {
    return !NON_TEXT_INPUT_TYPES.has(target.type);
  }
  if (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return true;
  }
  return (
    target.isContentEditable ||
    target.closest('[contenteditable]:not([contenteditable="false"])') !== null
  );
}

/** Whether the target is inside a ProseMirror editor. */
export function isInsideEditor(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('.ProseMirror') !== null;
}
