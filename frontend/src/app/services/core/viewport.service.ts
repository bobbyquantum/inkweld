import { isPlatformBrowser } from '@angular/common';
import {
  computed,
  inject,
  Injectable,
  type OnDestroy,
  PLATFORM_ID,
  signal,
} from '@angular/core';

/**
 * The part of the page that can be seen, in the coordinates that
 * `position: fixed` goes by.
 */
export interface VisibleArea {
  /** Above 0 on an iPhone that has moved the page up for the keyboard. */
  top: number;
  /** The height above the keyboard. */
  height: number;
  width: number;
}

/**
 * ViewportService manages viewport-related state, particularly for handling
 * mobile virtual keyboards. It uses the Visual Viewport API to detect when
 * the keyboard is open and adjusts CSS custom properties accordingly.
 *
 * The problem: On iOS Safari and Android Chrome, the virtual keyboard overlays
 * content instead of resizing the viewport. CSS units like `dvh` don't reliably
 * update when the keyboard appears.
 *
 * The solution: Use `visualViewport.height` to get the actual visible area,
 * then set CSS custom properties that components can use for their heights.
 * Zooming in with two fingers makes that height smaller too, although nothing
 * covers the page then, so it is counted back to the size without the zoom.
 */
@Injectable({
  providedIn: 'root',
})
export class ViewportService implements OnDestroy {
  private readonly platformId = inject(PLATFORM_ID);

  /** The full layout viewport height */
  private readonly layoutHeight = signal<number>(0);

  private readonly area = signal<VisibleArea>(
    { top: 0, height: 0, width: 0 },
    {
      equal: (a, b) =>
        a.top === b.top && a.height === b.height && a.width === b.width,
    }
  );

  /** What can be seen now. Follows the keyboard, the window and a turned phone. */
  readonly visibleArea = this.area.asReadonly();

  /** The actual visible viewport height (for CSS var injection) */
  readonly availableHeight = computed(() => this.visibleArea().height);

  /** Whether the keyboard is currently open (visual height < layout height) */
  readonly isKeyboardOpen = computed(() => {
    const visual = this.availableHeight();
    const layout = this.layoutHeight();
    // Consider keyboard open if visual viewport is significantly smaller
    // Use a threshold to avoid false positives from browser chrome changes
    return layout > 0 && visual > 0 && layout - visual > 100;
  });

  /** The estimated keyboard height in pixels */
  readonly keyboardHeight = computed(() => {
    if (!this.isKeyboardOpen()) return 0;
    return this.layoutHeight() - this.availableHeight();
  });

  private stopListening?: () => void;

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      this.initialize();
    }
  }

  ngOnDestroy(): void {
    this.stopListening?.();
  }

  private initialize(): void {
    const { visualViewport } = globalThis;
    const update = () => this.update(visualViewport);

    // The window's own event is all that older browsers have
    globalThis.addEventListener('resize', update);
    visualViewport?.addEventListener('resize', update);
    visualViewport?.addEventListener('scroll', update);
    this.stopListening = () => {
      globalThis.removeEventListener('resize', update);
      visualViewport?.removeEventListener('resize', update);
      visualViewport?.removeEventListener('scroll', update);
    };

    update();
  }

  private update(visualViewport: VisualViewport | null): void {
    this.layoutHeight.set(globalThis.innerHeight);
    this.area.set(
      visualViewport
        ? areaWithoutZoom(visualViewport)
        : {
            top: 0,
            height: globalThis.innerHeight,
            width: globalThis.innerWidth,
          }
    );
    this.updateCssVariables();
  }

  /**
   * Updates CSS custom properties on :root to reflect current viewport state.
   * Components can use these variables to adapt to keyboard visibility.
   */
  private updateCssVariables(): void {
    const root = document.documentElement;
    const height = this.availableHeight();

    // Set the actual visible height as a CSS variable
    root.style.setProperty('--visual-viewport-height', `${height}px`);

    // Calculate offset variants for common layout needs
    root.style.setProperty('--visual-viewport-height-48', `${height - 48}px`);
    root.style.setProperty('--visual-viewport-height-50', `${height - 50}px`);
    root.style.setProperty('--visual-viewport-height-82', `${height - 82}px`);
    root.style.setProperty('--visual-viewport-height-130', `${height - 130}px`);

    // Set a boolean-like property for CSS to check keyboard state
    root.style.setProperty(
      '--keyboard-open',
      this.isKeyboardOpen() ? '1' : '0'
    );
    root.style.setProperty('--keyboard-height', `${this.keyboardHeight()}px`);
  }
}

/** What could be seen if nobody had zoomed in: only a keyboard makes it less. */
function areaWithoutZoom(viewport: VisualViewport): VisibleArea {
  const { height, offsetTop, scale, width } = viewport;
  return {
    top: scale > 1 ? 0 : offsetTop,
    height: toHundredths(height * scale),
    width: toHundredths(width * scale),
  };
}

/** Without the crumbs of a multiplication, which would come out as a change. */
function toHundredths(pixels: number): number {
  return Math.round(pixels * 100) / 100;
}
