import {
  Component,
  type ElementRef,
  signal,
  viewChild,
  type WritableSignal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ScrollWithDirective } from './scroll-with.directive';

@Component({
  imports: [ScrollWithDirective],
  template: `<div #list [appScrollWith]="text()"></div>`,
})
class HostComponent {
  readonly text: WritableSignal<HTMLElement | null> = signal(null);
  readonly list = viewChild.required<ElementRef<HTMLElement>>('list');
}

/** Scroll events on their way; a browser sends them after the change. */
let pending: HTMLElement[] = [];

/** jsdom lays nothing out: gives an element a height and a range to scroll. */
function makeScroller(
  element: HTMLElement,
  clientHeight: number,
  range: number | (() => number)
): HTMLElement {
  let top = 0;
  const rangeNow = () => (typeof range === 'number' ? range : range());
  Object.defineProperties(element, {
    clientHeight: { get: () => clientHeight },
    scrollHeight: { get: () => clientHeight + rangeNow() },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        const next = Math.min(Math.max(value, 0), rangeNow());
        if (next !== top) pending.push(element);
        top = next;
      },
    },
  });
  return element;
}

/** Sends the scroll events, and those that the handlers cause in turn. */
function settle(): void {
  for (let sent = 0; pending.length > 0; sent++) {
    if (sent > 20) throw new Error('The two keep scrolling each other');
    pending.shift()!.dispatchEvent(new Event('scroll'));
  }
}

describe('ScrollWithDirective', () => {
  let host: HostComponent;
  let list: HTMLElement;
  let text: HTMLElement;

  const scroll = (element: HTMLElement, top: number) => {
    element.scrollTop = top;
    settle();
  };

  beforeEach(() => {
    pending = [];
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    host = fixture.componentInstance;
    // The list reaches 300 px further down than the text
    list = makeScroller(host.list().nativeElement, 400, 1300);
    text = makeScroller(document.createElement('div'), 500, 1000);
    text.scrollTop = 250;
    host.text.set(text);
    fixture.detectChanges();
    settle();
  });

  it('puts the list where the text already is', () => {
    expect(list.scrollTop).toBe(250);
    expect(text.scrollTop).toBe(250);
  });

  it('gives the list the height to follow the text to its end', () => {
    expect(list.style.getPropertyValue('--scroll-with-height')).toBe('1400px');
  });

  it('gives it more height when the text grows without being scrolled', async () => {
    let range = 0;
    const growing = makeScroller(
      document.createElement('div'),
      500,
      () => range
    );
    host.text.set(growing);
    TestBed.tick();
    settle();
    scroll(list, 120);
    const height = () => list.style.getPropertyValue('--scroll-with-height');
    expect(height()).toBe('400px');

    range = 700;
    growing.append(document.createElement('p'));
    await vi.waitFor(() => expect(height()).toBe('1100px'));
    // The list stays where it was scrolled to.
    expect(list.scrollTop).toBe(120);
  });

  it('takes each along when the other is scrolled', () => {
    scroll(text, 600);
    expect(list.scrollTop).toBe(600);

    scroll(list, 100);
    expect(text.scrollTop).toBe(100);

    scroll(text, 600);
    expect(list.scrollTop).toBe(600);
  });

  it('lets the list scroll on alone below the end of the text', () => {
    scroll(list, 1200);
    expect(text.scrollTop).toBe(1000);
    expect(list.scrollTop).toBe(1200);

    scroll(list, 1100);
    expect(text.scrollTop).toBe(1000);
    expect(list.scrollTop).toBe(1100);

    scroll(text, 900);
    expect(list.scrollTop).toBe(900);
  });

  it('leaves the old text alone when it gets another one', () => {
    const other = makeScroller(document.createElement('div'), 500, 50);
    host.text.set(other);
    TestBed.tick();
    settle();
    expect(list.scrollTop).toBe(0);

    scroll(text, 700);
    expect(list.scrollTop).toBe(0);

    scroll(list, 40);
    expect(other.scrollTop).toBe(40);
    expect(text.scrollTop).toBe(700);
  });
});
