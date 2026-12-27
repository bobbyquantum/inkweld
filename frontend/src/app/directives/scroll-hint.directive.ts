import { afterEveryRender, Directive, ElementRef, inject } from '@angular/core';

/** Rounding of scroll positions on zoomed pages. */
const SLACK = 2;

/** Pixels in a line, for a wheel that counts in lines. */
const LINE = 20;

/**
 * Tells a row that scrolls sideways where it has more to show: the element
 * gets the class `more-before` or `more-after` while something is cut off at
 * that end. The styles for them are up to the component.
 *
 * A mouse can move the row too: the wheel does, and buttons can call
 * {@link scrollPage}.
 */
@Directive({
  selector: '[appScrollHint]',
  exportAs: 'appScrollHint',
  host: {
    '(scroll)': 'update()',
    '(wheel)': 'onWheel($event)',
    '(window:resize)': 'update()',
  },
})
export class ScrollHintDirective {
  private readonly element =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    afterEveryRender({ read: () => this.update() });
  }

  /** Move on (1) or back (-1) by most of what is visible. */
  scrollPage(direction: 1 | -1): void {
    this.element.scrollBy({
      left: direction * this.element.clientWidth * 0.75,
      behavior: 'smooth',
    });
  }

  /** A plain wheel turns up and down, which the row has no other use for. */
  protected onWheel(event: WheelEvent): void {
    const sideways = Math.abs(event.deltaX) >= Math.abs(event.deltaY);
    if (sideways || event.ctrlKey || event.shiftKey) return;

    const before = this.element.scrollLeft;
    this.element.scrollLeft +=
      event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE : 1);
    // At its end, the wheel goes on to scroll what the row is in
    if (this.element.scrollLeft !== before) event.preventDefault();
  }

  protected update(): void {
    const { scrollLeft, scrollWidth, clientWidth, classList } = this.element;
    // Negative where text runs from right to left
    const scrolled = Math.abs(scrollLeft);
    classList.toggle('more-before', scrolled > SLACK);
    classList.toggle(
      'more-after',
      scrollWidth - clientWidth - scrolled > SLACK
    );
  }
}
