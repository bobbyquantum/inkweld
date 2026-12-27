import {
  ChangeDetectionStrategy,
  Component,
  provideZonelessChangeDetection,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { ScrollHintDirective } from './scroll-hint.directive';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ScrollHintDirective],
  template: `<div appScrollHint></div>`,
})
class HostComponent {}

describe('ScrollHintDirective', () => {
  let row: HTMLElement;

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
});
