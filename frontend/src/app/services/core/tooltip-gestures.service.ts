import { DestroyRef, DOCUMENT, inject, Injectable } from '@angular/core';

/** The class that Material gives every element with a tooltip. */
const HAS_TOOLTIP = '.mat-mdc-tooltip-trigger';

/**
 * Lets a finger scroll from a button, a name or an icon that has a tooltip.
 *
 * On phones a tooltip opens for a finger that rests on its element, and
 * Material keeps the browser from scrolling there with `touch-action: none`.
 * In a bar or a list full of tooltips hardly any place was left to swipe
 * from. `theme.scss` lets the browser scroll again. What remains is to tell
 * the tooltip when it does: Material waits for a `touchcancel`, which browsers
 * no longer send for that, so in a slow swipe the tooltip would open.
 */
@Injectable({ providedIn: 'root' })
export class TooltipGesturesService {
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  start(): void {
    const { document } = this;
    // The browser has taken the finger over, to scroll or to zoom
    document.addEventListener('pointercancel', forgetTooltips);
    this.destroyRef.onDestroy(() =>
      document.removeEventListener('pointercancel', forgetTooltips)
    );
  }
}

function forgetTooltips({ target }: Event): void {
  if (!(target instanceof Element)) return;
  let element = target.closest(HAS_TOOLTIP);
  while (element) {
    // Only for the tooltip: lists and canvases have their own use for touches
    element.dispatchEvent(new Event('touchcancel'));
    element = element.parentElement?.closest(HAS_TOOLTIP) ?? null;
  }
}
