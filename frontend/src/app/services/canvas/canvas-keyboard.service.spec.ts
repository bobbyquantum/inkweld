import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  type CanvasKeyboardHandlers,
  CanvasKeyboardService,
} from './canvas-keyboard.service';

@Component({
  selector: 'app-host',
  template: '',
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [CanvasKeyboardService],
})
class HostComponent {
  readonly svc = inject(CanvasKeyboardService);
  readonly destroyRef = inject(DestroyRef);
}

function createHandlers(): CanvasKeyboardHandlers {
  return {
    isEnabled: vi.fn(() => true),
    onCopy: vi.fn(),
    onCut: vi.fn(),
    onPaste: vi.fn(),
    onDuplicate: vi.fn(),
    onSelectAll: vi.fn(),
    onDelete: vi.fn(),
    onEscape: vi.fn(),
    onToolChange: vi.fn(),
    onZoomIn: vi.fn(),
    onZoomOut: vi.fn(),
    onFitAll: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onAdjustStrokeWidth: vi.fn(),
    onSpacePanChange: vi.fn(),
  };
}

function makeEvent(
  key: string,
  opts: {
    code?: string;
    ctrl?: boolean;
    meta?: boolean;
    shift?: boolean;
    target?: EventTarget;
    type?: 'keydown' | 'keyup';
  } = {}
): KeyboardEvent {
  const ev = new KeyboardEvent(opts.type ?? 'keydown', {
    key,
    code: opts.code,
    ctrlKey: opts.ctrl,
    metaKey: opts.meta,
    shiftKey: opts.shift,
    cancelable: true,
  });
  if (opts.target) Object.defineProperty(ev, 'target', { value: opts.target });
  vi.spyOn(ev, 'preventDefault');
  return ev;
}

describe('CanvasKeyboardService', () => {
  let svc: CanvasKeyboardService;
  let handlers: CanvasKeyboardHandlers;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), HostComponent],
    });
    const fixture = TestBed.createComponent(HostComponent);
    svc = fixture.componentInstance.svc;
    handlers = createHandlers();
  });

  describe('typing target guard', () => {
    it('ignores events from input elements', () => {
      const target = document.createElement('input');
      svc.dispatch(makeEvent('c', { ctrl: true, target }), handlers);
      expect(handlers.onCopy).not.toHaveBeenCalled();
    });

    it('ignores events from textarea elements', () => {
      const target = document.createElement('textarea');
      svc.dispatch(makeEvent('v', { ctrl: true, target }), handlers);
      expect(handlers.onPaste).not.toHaveBeenCalled();
    });

    it('ignores events from contentEditable elements', () => {
      const target = document.createElement('div');
      target.setAttribute('contenteditable', 'true');
      svc.dispatch(makeEvent('d', { ctrl: true, target }), handlers);
      expect(handlers.onDuplicate).not.toHaveBeenCalled();
    });
  });

  describe('when shortcuts apply', () => {
    let host: HTMLElement;

    beforeEach(() => {
      host = document.createElement('div');
      document.body.append(host);
      svc.attach(handlers, host);
    });

    afterEach(() => host.remove());

    function press(target: Element, key: string): KeyboardEvent {
      const ev = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(ev);
      return ev;
    }

    function button(parent: Element): HTMLButtonElement {
      const el = document.createElement('button');
      parent.append(el);
      return el;
    }

    it('ignores every key while the canvas is not enabled', () => {
      vi.mocked(handlers.isEnabled).mockReturnValue(false);
      press(document.body, 'Delete');
      press(document.body, 'v');
      expect(handlers.onDelete).not.toHaveBeenCalled();
      expect(handlers.onToolChange).not.toHaveBeenCalled();
    });

    it('ignores keys pressed in a menu or other overlay', () => {
      const overlay = document.createElement('div');
      overlay.className = 'cdk-overlay-container';
      document.body.append(overlay);
      press(button(overlay), 'Delete');
      overlay.remove();
      expect(handlers.onDelete).not.toHaveBeenCalled();
    });

    it('leaves a key alone that something else has answered', () => {
      // Escape closed a menu whose button still has the focus.
      const ev = makeEvent('Escape');
      ev.preventDefault();
      svc.dispatch(ev, handlers);
      expect(handlers.onEscape).not.toHaveBeenCalled();
    });

    it('does not delete objects when focus is elsewhere on the page', () => {
      const outside = button(document.body);
      press(outside, 'Delete');
      outside.remove();
      expect(handlers.onDelete).not.toHaveBeenCalled();
    });

    it('deletes from within the canvas tab', () => {
      press(button(host), 'Delete');
      expect(handlers.onDelete).toHaveBeenCalled();
    });

    it('deletes when the page around the canvas has the focus', () => {
      const main = document.createElement('main');
      host.replaceWith(main);
      main.append(host);
      press(main, 'Delete');
      main.replaceWith(host);
      expect(handlers.onDelete).toHaveBeenCalled();
    });

    it('tells a plain button reached with Tab from one that was clicked', () => {
      const plain = button(host);
      press(document.body, 'Tab');
      plain.focus();
      expect(press(plain, ' ').defaultPrevented).toBe(false);
      expect(handlers.onSpacePanChange).not.toHaveBeenCalled();
      plain.blur();

      plain.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, buttons: 1, detail: 1 })
      );
      plain.focus();
      press(plain, 'v');
      expect(press(plain, ' ').defaultPrevented).toBe(true);
      expect(handlers.onSpacePanChange).toHaveBeenCalledWith(true);
    });

    it('leaves Space to a button reached by keyboard', () => {
      const focused = button(host);
      focused.classList.add('cdk-keyboard-focused');
      const ev = press(focused, ' ');
      expect(ev.defaultPrevented).toBe(false);
      expect(handlers.onSpacePanChange).not.toHaveBeenCalled();
    });
  });

  describe('clipboard shortcuts', () => {
    it('Ctrl+C → onCopy', () => {
      const ev = makeEvent('c', { ctrl: true });
      svc.dispatch(ev, handlers);
      expect(handlers.onCopy).toHaveBeenCalled();
      expect(ev.preventDefault).toHaveBeenCalled();
    });

    it('Cmd+X → onCut', () => {
      svc.dispatch(makeEvent('x', { meta: true }), handlers);
      expect(handlers.onCut).toHaveBeenCalled();
    });

    it('Ctrl+V → onPaste', () => {
      svc.dispatch(makeEvent('v', { ctrl: true }), handlers);
      expect(handlers.onPaste).toHaveBeenCalled();
    });

    it('Ctrl+D → onDuplicate', () => {
      svc.dispatch(makeEvent('d', { ctrl: true }), handlers);
      expect(handlers.onDuplicate).toHaveBeenCalled();
    });

    it('Ctrl+A → onSelectAll, and the text of the page is not marked', () => {
      const ev = makeEvent('a', { ctrl: true });
      svc.dispatch(ev, handlers);
      expect(handlers.onSelectAll).toHaveBeenCalledTimes(1);
      expect(ev.defaultPrevented).toBe(true);

      svc.dispatch(makeEvent('a'), handlers);
      expect(handlers.onSelectAll).toHaveBeenCalledTimes(1);
    });

    it('plain "c" without modifier does not trigger copy', () => {
      svc.dispatch(makeEvent('c'), handlers);
      expect(handlers.onCopy).not.toHaveBeenCalled();
    });
  });

  describe('tool selection shortcuts', () => {
    it.each([
      ['v', 'select'],
      ['r', 'rectSelect'],
      ['h', 'pan'],
      ['p', 'pin'],
      ['l', 'line'],
      ['s', 'shape'],
      ['t', 'text'],
    ])('"%s" → onToolChange(%s)', (key, tool) => {
      svc.dispatch(makeEvent(key), handlers);
      expect(handlers.onToolChange).toHaveBeenCalledWith(tool);
    });

    it('does not switch tool when modifier is held', () => {
      svc.dispatch(makeEvent('p', { ctrl: true }), handlers);
      expect(handlers.onToolChange).not.toHaveBeenCalled();
    });
  });

  describe('on a keyboard for another alphabet', () => {
    it('goes by the place of a key', () => {
      svc.dispatch(makeEvent('я', { code: 'KeyZ', ctrl: true }), handlers);
      expect(handlers.onUndo).toHaveBeenCalledTimes(1);

      const redo = { code: 'KeyZ', ctrl: true, shift: true };
      svc.dispatch(makeEvent('Я', redo), handlers);
      expect(handlers.onRedo).toHaveBeenCalledTimes(1);

      svc.dispatch(makeEvent('у', { code: 'KeyE' }), handlers);
      expect(handlers.onToolChange).toHaveBeenLastCalledWith('eraser');

      svc.dispatch(makeEvent('ъ', { code: 'BracketRight' }), handlers);
      expect(handlers.onAdjustStrokeWidth).toHaveBeenLastCalledWith(1);
    });
  });

  describe('editing shortcuts', () => {
    it('Delete → onDelete', () => {
      svc.dispatch(makeEvent('Delete'), handlers);
      expect(handlers.onDelete).toHaveBeenCalled();
    });

    it('Backspace → onDelete', () => {
      svc.dispatch(makeEvent('Backspace'), handlers);
      expect(handlers.onDelete).toHaveBeenCalled();
    });

    it('Escape → onEscape', () => {
      svc.dispatch(makeEvent('Escape'), handlers);
      expect(handlers.onEscape).toHaveBeenCalled();
    });
  });

  describe('zoom shortcuts', () => {
    it('Ctrl++ → onZoomIn', () => {
      svc.dispatch(makeEvent('=', { ctrl: true }), handlers);
      expect(handlers.onZoomIn).toHaveBeenCalled();
    });

    it('Ctrl+- → onZoomOut', () => {
      svc.dispatch(makeEvent('-', { ctrl: true }), handlers);
      expect(handlers.onZoomOut).toHaveBeenCalled();
    });

    it('Ctrl+0 → onFitAll', () => {
      svc.dispatch(makeEvent('0', { ctrl: true }), handlers);
      expect(handlers.onFitAll).toHaveBeenCalled();
    });

    it('plain "0" without modifier is ignored', () => {
      svc.dispatch(makeEvent('0'), handlers);
      expect(handlers.onFitAll).not.toHaveBeenCalled();
    });
  });

  describe('history shortcuts', () => {
    it('Ctrl+Z → onUndo', () => {
      svc.dispatch(makeEvent('z', { ctrl: true }), handlers);
      expect(handlers.onUndo).toHaveBeenCalled();
      expect(handlers.onRedo).not.toHaveBeenCalled();
    });

    it('Cmd+Shift+Z → onRedo', () => {
      svc.dispatch(makeEvent('z', { meta: true, shift: true }), handlers);
      expect(handlers.onRedo).toHaveBeenCalled();
      expect(handlers.onUndo).not.toHaveBeenCalled();
    });

    it('Ctrl+Y → onRedo', () => {
      svc.dispatch(makeEvent('y', { ctrl: true }), handlers);
      expect(handlers.onRedo).toHaveBeenCalled();
    });

    it('plain "z" does not undo', () => {
      svc.dispatch(makeEvent('z'), handlers);
      expect(handlers.onUndo).not.toHaveBeenCalled();
    });
  });

  describe('brush shortcuts', () => {
    it('"]" grows the stroke', () => {
      svc.dispatch(makeEvent(']'), handlers);
      expect(handlers.onAdjustStrokeWidth).toHaveBeenCalledWith(1);
    });

    it('"[" shrinks the stroke', () => {
      svc.dispatch(makeEvent('['), handlers);
      expect(handlers.onAdjustStrokeWidth).toHaveBeenCalledWith(-1);
    });

    it('ignores bracket keys with a modifier', () => {
      svc.dispatch(makeEvent(']', { meta: true }), handlers);
      expect(handlers.onAdjustStrokeWidth).not.toHaveBeenCalled();
    });

    it('"e" selects the eraser', () => {
      svc.dispatch(makeEvent('e'), handlers);
      expect(handlers.onToolChange).toHaveBeenCalledWith('eraser');
    });
  });

  describe('space to pan', () => {
    it('reports space held down once', () => {
      svc.dispatch(makeEvent(' '), handlers);
      svc.dispatch(makeEvent(' '), handlers);
      expect(handlers.onSpacePanChange).toHaveBeenCalledTimes(1);
      expect(handlers.onSpacePanChange).toHaveBeenCalledWith(true);
    });

    it('reports space released', () => {
      svc.dispatch(makeEvent(' '), handlers);
      svc.dispatchKeyUp(makeEvent(' ', { type: 'keyup' }), handlers);
      expect(handlers.onSpacePanChange).toHaveBeenCalledWith(false);
    });

    it('ignores a release that was never pressed', () => {
      svc.dispatchKeyUp(makeEvent(' ', { type: 'keyup' }), handlers);
      expect(handlers.onSpacePanChange).not.toHaveBeenCalled();
    });

    it('releases the pan when the window loses focus', () => {
      svc.attach(handlers);
      svc.dispatch(makeEvent(' '), handlers);
      vi.mocked(handlers.onSpacePanChange).mockClear();

      globalThis.dispatchEvent(new Event('blur'));
      expect(handlers.onSpacePanChange).toHaveBeenCalledWith(false);
    });

    it('does nothing on blur when space was never held', () => {
      svc.attach(handlers);
      globalThis.dispatchEvent(new Event('blur'));
      expect(handlers.onSpacePanChange).not.toHaveBeenCalled();
    });

    it('ignores other keys on release', () => {
      svc.dispatch(makeEvent(' '), handlers);
      vi.mocked(handlers.onSpacePanChange).mockClear();
      svc.dispatchKeyUp(makeEvent('a', { type: 'keyup' }), handlers);
      expect(handlers.onSpacePanChange).not.toHaveBeenCalled();
    });
  });

  describe('attach', () => {
    it('registers a document listener that dispatches', () => {
      svc.attach(handlers);
      const ev = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true });
      document.dispatchEvent(ev);
      expect(handlers.onCopy).toHaveBeenCalled();
    });

    it('is idempotent', () => {
      svc.attach(handlers);
      svc.attach(handlers);
      const ev = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true });
      document.dispatchEvent(ev);
      expect(handlers.onCopy).toHaveBeenCalledTimes(1);
    });

    it('stops listening when detached, and can be attached again', () => {
      const press = () =>
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'c', ctrlKey: true })
        );
      svc.attach(handlers);
      svc.detach();
      press();
      expect(handlers.onCopy).not.toHaveBeenCalled();

      svc.attach(handlers);
      press();
      expect(handlers.onCopy).toHaveBeenCalledTimes(1);
    });
  });
});
