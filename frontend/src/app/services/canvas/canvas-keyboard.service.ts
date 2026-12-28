import { InputModalityDetector } from '@angular/cdk/a11y';
import { DestroyRef, inject, Injectable } from '@angular/core';
import type { CanvasTool } from '@models/canvas.model';
import { shortcutKey } from '@utils/keyboard-shortcut';

/**
 * Behaviour callbacks that the canvas component supplies to the keyboard
 * service. The service owns dispatch logic and the document-level listener
 * lifetime; the component owns side-effects on its own state.
 */
export interface CanvasKeyboardHandlers {
  /**
   * Whether shortcuts apply right now: no dialog covers the canvas. Asked on
   * every key, since that changes while the tab is open.
   */
  isEnabled(): boolean;
  onCopy(): void;
  onCut(): void;
  /** Paste from the keyboard (no context-menu position available). */
  onPaste(): void;
  onDuplicate(): void;
  /** Ctrl+A. The page's own text is never marked by it. */
  onSelectAll(): void;
  /** Delete or backspace on the selected object. */
  onDelete(): void;
  /** Escape: clear selection and revert to the select tool. */
  onEscape(): void;
  onToolChange(tool: CanvasTool): void;
  onZoomIn(): void;
  onZoomOut(): void;
  onFitAll(): void;
  onUndo(): void;
  onRedo(): void;
  /** Step the active stroke width up or down (`]` / `[`). */
  onAdjustStrokeWidth(direction: 1 | -1): void;
  /** Space held: pan the canvas without leaving the current tool. */
  onSpacePanChange(active: boolean): void;
}

/** Controls that Space activates. */
const INTERACTIVE_SELECTOR =
  'button, a, summary, [role="button"], [role="tab"], [role="treeitem"], [role="menuitem"], [role="option"]';

/**
 * Document-level keyboard shortcut dispatcher for the canvas tab.
 *
 * Knows nothing about Konva, dialogs, or component state — it just
 * translates key events into the {@link CanvasKeyboardHandlers} contract.
 * Handles its own listener cleanup via the host's {@link DestroyRef}.
 */
@Injectable()
export class CanvasKeyboardService {
  private readonly destroyRef = inject(DestroyRef);
  private readonly inputModality = inject(InputModalityDetector);

  private static readonly TOOL_KEY_MAP: Record<string, CanvasTool> = {
    v: 'select',
    r: 'rectSelect',
    h: 'pan',
    p: 'pin',
    d: 'draw',
    e: 'eraser',
    l: 'line',
    s: 'shape',
    t: 'text',
    g: 'polygon',
  };

  /** The canvas tab's element; keys pressed inside it are always the canvas's. */
  private host: HTMLElement | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => this.detach());
  }

  /** Attach the listeners. A no-op while they are attached. */
  attach(handlers: CanvasKeyboardHandlers, host?: HTMLElement): void {
    if (this.removeListeners) return;
    this.host = host ?? null;
    // A fast navigation can destroy the tab before its deferred init runs;
    // attaching then would leak document listeners with nothing to detach them.
    if (this.destroyRef.destroyed) return;
    const onKeyDown = (e: KeyboardEvent) => this.dispatch(e, handlers);
    const onKeyUp = (e: KeyboardEvent) => this.dispatchKeyUp(e, handlers);
    // Alt-tabbing away while space is held never delivers the keyup, which
    // would otherwise leave the canvas stuck in pan mode.
    const onBlur = () => this.releaseSpacePan(handlers);
    const onFocusIn = (e: FocusEvent) => this.trackFocus(e.target);

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    document.addEventListener('focusin', onFocusIn);
    globalThis.addEventListener('blur', onBlur);
    this.removeListeners = () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('focusin', onFocusIn);
      globalThis.removeEventListener('blur', onBlur);
    };
  }

  /** Stop listening, until {@link attach} is called again. */
  detach(): void {
    this.removeListeners?.();
    this.removeListeners = null;
    this.spaceHeld = false;
    this.keyboardFocused = null;
  }

  /** Set while the listeners are attached. */
  private removeListeners: (() => void) | null = null;

  /** The focused control, when it was reached with the keyboard. */
  private keyboardFocused: EventTarget | null = null;

  /**
   * Note whether focus arrived by keyboard. `:focus-visible` can't tell later:
   * a clicked button matches it as soon as any key is pressed.
   */
  private trackFocus(target: EventTarget | null): void {
    this.keyboardFocused =
      this.inputModality.mostRecentModality === 'keyboard' ? target : null;
  }

  /** Whether space is currently held down (temporary pan). */
  private spaceHeld = false;

  /** Exposed for unit tests. */
  dispatch(e: KeyboardEvent, h: CanvasKeyboardHandlers): void {
    // Something else has answered this key: Escape has closed an open menu.
    if (e.defaultPrevented) return;
    if (this.isTypingTarget(e.target)) return;
    if (!h.isEnabled() || this.isInOverlay(e.target)) return;

    const key = shortcutKey(e).toLowerCase();
    if (this.belongsToFocusedControl(key, e.target)) return;
    if (this.handleHistoryShortcuts(e, key, h)) return;
    if (this.handleClipboardShortcuts(e, key, h)) return;
    if (this.handleSpacePan(e, key, h)) return;
    if (this.handleToolSelectionShortcuts(key, e.ctrlKey || e.metaKey, h))
      return;
    if (this.handleBrushShortcuts(e, key, h)) return;
    if (this.handleEditingShortcuts(e, key, h)) return;
    this.handleZoomShortcuts(e, key, h);
  }

  /** Exposed for unit tests. */
  dispatchKeyUp(e: KeyboardEvent, h: CanvasKeyboardHandlers): void {
    if (e.key !== ' ' && e.key !== 'Spacebar') return;
    this.releaseSpacePan(h);
  }

  /** End temporary panning, if it was active. Exposed for unit tests. */
  releaseSpacePan(h: CanvasKeyboardHandlers): void {
    if (!this.spaceHeld) return;
    this.spaceHeld = false;
    h.onSpacePanChange(false);
  }

  private handleHistoryShortcuts(
    e: KeyboardEvent,
    key: string,
    h: CanvasKeyboardHandlers
  ): boolean {
    if (!e.ctrlKey && !e.metaKey) return false;

    if (key === 'z') {
      e.preventDefault();
      if (e.shiftKey) h.onRedo();
      else h.onUndo();
      return true;
    }
    if (key === 'y') {
      e.preventDefault();
      h.onRedo();
      return true;
    }
    return false;
  }

  private handleSpacePan(
    e: KeyboardEvent,
    key: string,
    h: CanvasKeyboardHandlers
  ): boolean {
    if (key !== ' ' && key !== 'spacebar') return false;
    e.preventDefault();
    if (this.spaceHeld) return true;
    this.spaceHeld = true;
    h.onSpacePanChange(true);
    return true;
  }

  private handleBrushShortcuts(
    e: KeyboardEvent,
    key: string,
    h: CanvasKeyboardHandlers
  ): boolean {
    if (e.ctrlKey || e.metaKey) return false;
    if (key === '[') {
      e.preventDefault();
      h.onAdjustStrokeWidth(-1);
      return true;
    }
    if (key === ']') {
      e.preventDefault();
      h.onAdjustStrokeWidth(1);
      return true;
    }
    return false;
  }

  private isTypingTarget(target: EventTarget | null): boolean {
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    ) {
      return true;
    }
    if (target instanceof HTMLElement) {
      return (
        target.isContentEditable ||
        target.getAttribute('contenteditable') === 'true'
      );
    }
    return false;
  }

  /** Keys pressed in an open menu or popover are that overlay's own. */
  private isInOverlay(target: EventTarget | null): boolean {
    return (
      target instanceof Element && !!target.closest('.cdk-overlay-container')
    );
  }

  /**
   * Whether a key acts on the focused control rather than on the canvas.
   *
   * The canvas itself never takes focus, so focus often rests elsewhere: on
   * the toolbar button that was just clicked, or on the project tree. Tool
   * keys still work from there, but Space must press a button that was reached
   * with the keyboard or lies outside the canvas tab, and Delete outside the
   * tab must not remove an object the user isn't looking at.
   */
  private belongsToFocusedControl(
    key: string,
    target: EventTarget | null
  ): boolean {
    if (!(target instanceof HTMLElement) || target === document.body) {
      return false;
    }
    // What is around the tab isn't outside: "Skip to content" and clicks on
    // the canvas after it give the focus to the page's <main>.
    const outside =
      !!this.host && !this.host.contains(target) && !target.contains(this.host);
    if (key === ' ' || key === 'spacebar') {
      if (!target.closest(INTERACTIVE_SELECTOR)) return false;
      return (
        outside ||
        target === this.keyboardFocused ||
        !!target.closest('.cdk-keyboard-focused')
      );
    }
    return outside && (key === 'delete' || key === 'backspace');
  }

  private handleClipboardShortcuts(
    e: KeyboardEvent,
    key: string,
    h: CanvasKeyboardHandlers
  ): boolean {
    if (!e.ctrlKey && !e.metaKey) return false;
    switch (key) {
      case 'c':
        e.preventDefault();
        h.onCopy();
        return true;
      case 'x':
        e.preventDefault();
        h.onCut();
        return true;
      case 'v':
        e.preventDefault();
        h.onPaste();
        return true;
      case 'd':
        e.preventDefault();
        h.onDuplicate();
        return true;
      case 'a':
        e.preventDefault();
        h.onSelectAll();
        return true;
      default:
        return false;
    }
  }

  private handleToolSelectionShortcuts(
    key: string,
    hasModifier: boolean,
    h: CanvasKeyboardHandlers
  ): boolean {
    if (hasModifier) return false;
    const tool = CanvasKeyboardService.TOOL_KEY_MAP[key];
    if (!tool) return false;
    h.onToolChange(tool);
    return true;
  }

  private handleEditingShortcuts(
    e: KeyboardEvent,
    key: string,
    h: CanvasKeyboardHandlers
  ): boolean {
    if (key === 'delete' || key === 'backspace') {
      e.preventDefault();
      h.onDelete();
      return true;
    }
    if (key !== 'escape') return false;
    h.onEscape();
    return true;
  }

  private handleZoomShortcuts(
    e: KeyboardEvent,
    key: string,
    h: CanvasKeyboardHandlers
  ): void {
    if (!e.ctrlKey && !e.metaKey) return;
    if (key === '=' || key === '+') {
      e.preventDefault();
      h.onZoomIn();
      return;
    }
    if (key === '-') {
      e.preventDefault();
      h.onZoomOut();
      return;
    }
    if (key === '0') {
      e.preventDefault();
      h.onFitAll();
    }
  }
}
