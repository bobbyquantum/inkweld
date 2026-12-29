import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { lastInputIs } from '../../../testing/last-input';
import { pressEnter } from '../../../testing/press-enter';
import { KeyboardFocusService } from './keyboard-focus.service';

describe('KeyboardFocusService', () => {
  let service: KeyboardFocusService;
  let button: HTMLButtonElement;
  const heard = vi.fn<(event: Event) => void>();

  const letGo = (key: string): KeyboardEvent => {
    const event = new KeyboardEvent('keyup', {
      key,
      bubbles: true,
      cancelable: true,
    });
    button.dispatchEvent(event);
    return event;
  };

  beforeEach(() => {
    heard.mockClear();
    button = document.createElement('button');
    button.addEventListener('keydown', heard);
    document.body.append(button);
    service = TestBed.inject(KeyboardFocusService);
  });

  afterEach(() => button.remove());

  it('knows what was used last', () => {
    expect(service.lastInput).toBeNull();

    lastInputIs('mouse');
    expect(service.lastInput).toBe('mouse');

    lastInputIs('keyboard');
    expect(service.lastInput).toBe('keyboard');

    lastInputIs('touch');
    expect(service.lastInput).toBe('touch');
  });

  it('reports every press of the mouse and of a finger, and no key', () => {
    const inputs: unknown[] = [];
    const listening = service.pointed.subscribe(input => inputs.push(input));

    lastInputIs('mouse');
    lastInputIs('mouse');
    lastInputIs('keyboard');
    lastInputIs('touch');

    expect(inputs).toEqual(['mouse', 'mouse', 'touch']);
    listening.unsubscribe();
  });

  it('keeps the rest of a press from what it has moved the focus to', () => {
    pressEnter(button);
    service.move(() => button.focus());
    expect(document.activeElement).toBe(button);
    heard.mockClear();

    const held = pressEnter(button, { repeat: true });
    pressEnter(button, { repeat: true });

    expect(heard).not.toHaveBeenCalled();
    expect(held.defaultPrevented).toBe(true);

    letGo('Enter');
    pressEnter(button);
    expect(heard).toHaveBeenCalledOnce();
  });

  it('keeps Space, which presses a button when it is let go, from it too', () => {
    pressEnter(button, { key: ' ' });
    service.move(() => button.focus());

    expect(letGo(' ').defaultPrevented).toBe(true);

    pressEnter(button, { key: ' ' });
    expect(letGo(' ').defaultPrevented).toBe(false);
  });

  it('hears the next press also when nobody saw the key come up', () => {
    pressEnter(button);
    service.move(() => button.focus());
    heard.mockClear();

    // The window lost the keyboard in between
    expect(pressEnter(button).defaultPrevented).toBe(false);
    expect(pressEnter(button, { repeat: true }).defaultPrevented).toBe(false);

    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('leaves a key alone that is held down for something else', () => {
    pressEnter(button, { key: 'ArrowDown' });
    const held = pressEnter(button, { key: 'ArrowDown', repeat: true });

    expect(heard).toHaveBeenCalledTimes(2);
    expect(held.defaultPrevented).toBe(false);
    expect(letGo('ArrowDown').defaultPrevented).toBe(false);
  });

  it('listens to nothing once it is destroyed', () => {
    service.move(() => button.focus());
    TestBed.resetTestingModule();

    const held = pressEnter(button, { repeat: true });

    expect(heard).toHaveBeenCalledOnce();
    expect(held.defaultPrevented).toBe(false);
  });
});
