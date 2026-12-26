import {
  DestroyRef,
  Directive,
  ElementRef,
  inject,
  input,
  output,
} from '@angular/core';

/**
 * For a popover anchored to a place in the text: asks to be dismissed on
 * Escape, on a press outside it, and when the page scrolls away under it.
 */
@Directive({ selector: '[appDismissable]' })
export class DismissableDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Something unsaved is in the popover: only Escape dismisses it. */
  readonly keepOpen = input(false);

  readonly dismissed = output<void>();

  constructor() {
    const onKeydown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // One Escape closes one thing: not zen mode or the find bar as well
      event.preventDefault();
      event.stopPropagation();
      this.dismissed.emit();
    };
    const onOutside = (event: Event): void => {
      if (this.keepOpen() || this.isInside(event.target)) return;
      this.dismissed.emit();
    };
    const onScroll = (event: Event): void => {
      // A phone's keyboard scrolls the page when the popover is typed in
      if (this.isInside(document.activeElement)) return;
      onOutside(event);
    };

    // Capture: scroll events don't bubble, and the editor stops some others
    document.addEventListener('keydown', onKeydown, true);
    document.addEventListener('mousedown', onOutside, true);
    document.addEventListener('scroll', onScroll, true);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('keydown', onKeydown, true);
      document.removeEventListener('mousedown', onOutside, true);
      document.removeEventListener('scroll', onScroll, true);
    });
  }

  private isInside(target: EventTarget | null): boolean {
    return target instanceof Node && this.host.nativeElement.contains(target);
  }
}
