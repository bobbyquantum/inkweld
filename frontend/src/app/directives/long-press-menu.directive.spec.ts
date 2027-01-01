import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type TestTouch, touchEvent } from '../../testing/touch-event';
import { LongPressMenuDirective } from './long-press-menu.directive';

/** Mirrors HOLD_MS in the directive. */
const HOLD_MS = 500;

const FINGER: TestTouch = { clientX: 40, clientY: 60 };

@Component({
  imports: [LongPressMenuDirective],
  template: `
    @if (isShown()) {
      <div appLongPressMenu>
        <button (contextmenu)="onMenu($event)"><span>Chapter</span></button>
        <p>Nothing here</p>
      </div>
    }
  `,
})
class HostComponent {
  readonly isShown = signal(true);
  readonly menus: PointerEvent[] = [];

  onMenu(event: Event): void {
    event.preventDefault();
    this.menus.push(event as PointerEvent);
  }
}

describe('LongPressMenuDirective', () => {
  let fixture: ComponentFixture<HostComponent>;
  let menus: PointerEvent[];
  let name: HTMLElement;

  const find = (selector: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      selector
    )!;

  beforeEach(() => {
    vi.useFakeTimers();
    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    menus = fixture.componentInstance.menus;
    name = find('span');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function press(target = name, touches = [FINGER]): void {
    target.dispatchEvent(touchEvent('touchstart', touches));
  }

  function lift(target = name): Event {
    const event = touchEvent('touchend', []);
    target.dispatchEvent(event);
    return event;
  }

  it('opens the menu of what a finger rests on, where the finger is', () => {
    press();
    vi.advanceTimersByTime(HOLD_MS - 1);
    expect(menus).toHaveLength(0);

    vi.advanceTimersByTime(1);

    expect(menus).toHaveLength(1);
    expect(menus[0].target).toBe(name);
    expect(menus[0].pointerType).toBe('touch');
    expect(menus[0].clientX).toBe(FINGER.clientX);
    expect(menus[0].clientY).toBe(FINGER.clientY);
  });

  it('takes away the click that follows, once', () => {
    press();
    vi.advanceTimersByTime(HOLD_MS);
    expect(lift().defaultPrevented).toBe(true);

    press();
    expect(lift().defaultPrevented).toBe(false);
  });

  it('leaves a tap alone', () => {
    press();
    vi.advanceTimersByTime(HOLD_MS - 1);

    expect(lift().defaultPrevented).toBe(false);
    vi.advanceTimersByTime(HOLD_MS);

    expect(menus).toHaveLength(0);
  });

  it('hears of a lifted finger also where the row keeps the event', () => {
    name.addEventListener('touchend', event => event.stopPropagation());
    press();
    lift();
    vi.advanceTimersByTime(HOLD_MS);

    expect(menus).toHaveLength(0);
  });

  it('leaves the click alone where there is no menu to open', () => {
    const text = find('p');

    press(text);
    vi.advanceTimersByTime(HOLD_MS);

    expect(lift(text).defaultPrevented).toBe(false);
  });

  it.each([
    [
      'scrolls or drags',
      touchEvent('touchmove', [{ clientX: 40, clientY: 71 }]),
    ],
    ['is taken over by the browser', touchEvent('touchcancel', [])],
    ['gets company', touchEvent('touchstart', [FINGER, FINGER])],
  ])('opens nothing when the finger %s', (_what, event) => {
    press();

    name.dispatchEvent(event);
    vi.advanceTimersByTime(HOLD_MS);

    expect(menus).toHaveLength(0);
  });

  it('opens the menu although the finger trembles', () => {
    press();
    name.dispatchEvent(touchEvent('touchmove', [{ clientX: 46, clientY: 68 }]));
    vi.advanceTimersByTime(HOLD_MS);

    expect(menus).toHaveLength(1);
  });

  it('opens nothing a second time where the browser sends the event itself', () => {
    press();
    const own = new PointerEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
    });
    name.dispatchEvent(own);
    vi.advanceTimersByTime(HOLD_MS);

    expect(menus).toEqual([own]);
  });

  it('leaves it to Android to tell a long press from a tap', () => {
    vi.spyOn(globalThis.navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Linux; Android 16; Pixel 8 Pro; wv) Chrome/147.0.0.0 Mobile'
    );
    const phone = TestBed.createComponent(HostComponent);
    phone.detectChanges();
    const row = (phone.nativeElement as HTMLElement).querySelector('span')!;

    press(row);
    vi.advanceTimersByTime(HOLD_MS);

    expect(phone.componentInstance.menus).toHaveLength(0);
  });

  it('opens nothing after its element is gone', () => {
    const gone = name;
    press();

    fixture.componentInstance.isShown.set(false);
    fixture.detectChanges();
    vi.advanceTimersByTime(HOLD_MS);
    press(gone);
    vi.advanceTimersByTime(HOLD_MS);

    expect(menus).toHaveLength(0);
  });
});
