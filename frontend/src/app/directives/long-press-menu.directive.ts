import { DestroyRef, Directive, ElementRef, inject } from '@angular/core';

/** How long a finger has to rest, as in the browsers that do this themselves. */
const HOLD_MS = 500;
/** How far a resting finger may still wander, in px. */
const TOUCH_SLOP = 10;

/**
 * Opens the right-click menus inside its element for a finger that rests on
 * something. Android sends `contextmenu` for that by itself, but an iPhone or
 * an iPad only does so for a mouse or trackpad (WebKit bug 213953), and what
 * is offered in such a menu alone is out of reach there.
 *
 * It sends the missing event to whatever the finger is on, so everything that
 * listens for a right-click works as before. Where the browser sends one too,
 * the CDK's trigger only opens its menu once.
 */
@Directive({ selector: '[appLongPressMenu]' })
export class LongPressMenuDirective {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private startX = 0;
  private startY = 0;
  /** The finger that is down has opened a menu, so lifting it is not a tap. */
  private hasOpened = false;

  constructor() {
    const el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    el.addEventListener('touchstart', this.onTouchStart, { passive: true });
    el.addEventListener('touchmove', this.onTouchMove, { passive: true });
    el.addEventListener('touchend', this.onTouchEnd);
    el.addEventListener('touchcancel', this.stopWaiting);
    // Capture: a trigger inside keeps the event from coming up here
    el.addEventListener('contextmenu', this.stopWaiting, true);
    inject(DestroyRef).onDestroy(() => {
      this.stopWaiting();
      el.removeEventListener('touchstart', this.onTouchStart);
      el.removeEventListener('touchmove', this.onTouchMove);
      el.removeEventListener('touchend', this.onTouchEnd);
      el.removeEventListener('touchcancel', this.stopWaiting);
      el.removeEventListener('contextmenu', this.stopWaiting, true);
    });
  }

  private readonly onTouchStart = (event: TouchEvent): void => {
    this.stopWaiting();
    this.hasOpened = false;
    const { target, touches } = event;
    if (touches.length !== 1 || !target) return;

    const { clientX, clientY } = touches[0];
    this.startX = clientX;
    this.startY = clientY;
    this.timer = setTimeout(() => {
      const press = new PointerEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerType: 'touch',
        button: 2,
        clientX,
        clientY,
      });
      // Whoever opens a menu cancels the event, or the browser's opens as well
      this.hasOpened = !target.dispatchEvent(press);
    }, HOLD_MS);
  };

  /** A finger that moves is scrolling or dragging. */
  private readonly onTouchMove = (event: TouchEvent): void => {
    const { clientX, clientY } = event.touches[0];
    const moved = Math.hypot(clientX - this.startX, clientY - this.startY);
    if (moved > TOUCH_SLOP) this.stopWaiting();
  };

  private readonly onTouchEnd = (event: TouchEvent): void => {
    this.stopWaiting();
    if (!this.hasOpened) return;
    this.hasOpened = false;
    // Or the click that follows closes the menu, and opens what is below it
    if (event.cancelable) event.preventDefault();
  };

  private readonly stopWaiting = (): void => clearTimeout(this.timer);
}
