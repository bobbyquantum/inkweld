import { afterEveryRender, Directive, ElementRef, inject } from '@angular/core';

/** Rounding of scroll positions on zoomed pages. */
const SLACK = 2;

/**
 * Tells a row that scrolls sideways where it has more to show: the element
 * gets the class `more-before` or `more-after` while something is cut off at
 * that end. The styles for them are up to the component.
 */
@Directive({
  selector: '[appScrollHint]',
  host: {
    '(scroll)': 'update()',
    '(window:resize)': 'update()',
  },
})
export class ScrollHintDirective {
  private readonly element =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    afterEveryRender({ read: () => this.update() });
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
