import {
  ChangeDetectionStrategy,
  Component,
  provideZonelessChangeDetection,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ScrollHintDirective } from './scroll-hint.directive';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ScrollHintDirective],
  template: `<div appScrollHint></div>`,
})
class HostComponent {}

describe('ScrollHintDirective', () => {
  let row: HTMLElement;
  let directive: ScrollHintDirective;

  const scrollTo = (scrollLeft: number, scrollWidth = 300) => {
    Object.defineProperties(row, {
      clientWidth: { value: 100, configurable: true },
      scrollWidth: { value: scrollWidth, configurable: true },
      scrollLeft: { value: scrollLeft, configurable: true },
    });
    row.dispatchEvent(new Event('scroll'));
    return ['more-before', 'more-after'].filter(name =>
      row.classList.contains(name)
    );
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [provideZonelessChangeDetection()],
    });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    directive =
      fixture.debugElement.children[0].injector.get(ScrollHintDirective);
    row = (fixture.nativeElement as HTMLElement).querySelector('div')!;
  });

  it('should mark the ends that have more to show', () => {
    expect(scrollTo(0)).toEqual(['more-after']);
    expect(scrollTo(100)).toEqual(['more-before', 'more-after']);
    expect(scrollTo(200)).toEqual(['more-before']);
    expect(scrollTo(-200)).toEqual(['more-before']);
  });

  it('should mark neither end when everything fits', () => {
    expect(scrollTo(0, 100)).toEqual([]);
  });

  describe('with a mouse', () => {
    const turnWheel = (init: WheelEventInit) => {
      const event = new WheelEvent('wheel', { cancelable: true, ...init });
      row.dispatchEvent(event);
      return event.defaultPrevented;
    };

    beforeEach(() => {
      let position = 0;
      Object.defineProperties(row, {
        clientWidth: { value: 100, configurable: true },
        scrollWidth: { value: 300, configurable: true },
        scrollLeft: {
          get: () => position,
          set: (value: number) =>
            (position = Math.max(0, Math.min(200, value))),
          configurable: true,
        },
      });
    });

    it('should move with the wheel', () => {
      expect(turnWheel({ deltaY: 60 })).toBe(true);
      expect(row.scrollLeft).toBe(60);
      turnWheel({ deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE });
      expect(row.scrollLeft).toBe(120);
    });

    it('should leave the wheel to the page at its end', () => {
      row.scrollLeft = 200;
      expect(turnWheel({ deltaY: 60 })).toBe(false);
    });

    it('should leave sideways scrolling and zooming alone', () => {
      expect(turnWheel({ deltaX: 60, deltaY: 5 })).toBe(false);
      expect(turnWheel({ deltaY: 60, ctrlKey: true })).toBe(false);
      expect(row.scrollLeft).toBe(0);
    });

    it('should move by most of its width with a button', () => {
      row.scrollBy = vi.fn();
      directive.scrollPage(-1);
      expect(row.scrollBy).toHaveBeenCalledWith({
        left: -75,
        behavior: 'smooth',
      });
    });
  });
});
