import { type CDPSession, expect, type Page } from '@playwright/test';

/** Longer than the 300 ms the project tree waits before a touch drags. */
const DRAG_HOLD_MS = 350;

export type Point = { x: number; y: number };

/**
 * Fingers on the screen, sent as raw touch points over CDP (Chromium only), so
 * the browser scrolls and long presses just as it would under real ones.
 * Playwright's own touchscreen can only tap. Needs `hasTouch`.
 */
export class Finger {
  private constructor(
    private readonly page: Page,
    private readonly cdp: CDPSession
  ) {}

  static async on(page: Page): Promise<Finger> {
    return new Finger(page, await page.context().newCDPSession(page));
  }

  /** After a tap the browser also sends the mouse events of a click. */
  async tap(at: Point): Promise<void> {
    await this.send('touchStart', [at]);
    await this.send('touchEnd', []);
  }

  /** Two fingers land one after the other, move, and are lifted. */
  async pinch(from: [Point, Point], to: [Point, Point]): Promise<void> {
    await this.send('touchStart', [from[0]]);
    await this.send('touchStart', from);
    await this.slide(from, to);
    await this.send('touchEnd', [to[1]]);
    await this.send('touchEnd', []);
  }

  /** A quick swipe from `from` to `to`, the way a list is scrolled. */
  async swipe(from: Point, to: Point): Promise<void> {
    await this.send('touchStart', [from]);
    await this.slide([from], [to]);
    await this.send('touchEnd', []);
  }

  /** Holds still until `meanwhile` is through, as for a long press. */
  async hold(at: Point, meanwhile: () => Promise<void>): Promise<void> {
    await this.send('touchStart', [at]);
    await meanwhile();
    await this.send('touchEnd', []);
  }

  /**
   * A long press then a slide: the CDK only starts a touch drag once the
   * finger has been still for its delay. Nothing on the page changes while
   * the finger is held that briefly, so there is no condition to wait for but
   * time. Pass `held` to slide later, once it is through.
   */
  async drag(
    from: Point,
    to: Point,
    held = () => this.page.waitForTimeout(DRAG_HOLD_MS)
  ): Promise<void> {
    await this.send('touchStart', [from]);
    await held();
    await this.slide([from], [to]);
    await expect(this.page.locator('.cdk-drag-preview')).toBeAttached();
    await this.send('touchEnd', []);
    await expect(this.page.locator('.cdk-drag-preview')).toHaveCount(0);
  }

  /**
   * Moves to `to` in small steps, each its own touchmove. Chromium only
   * reports moves once the finger leaves a slop region of about 15 px.
   */
  private async slide(from: Point[], to: Point[], steps = 10): Promise<void> {
    for (let i = 1; i <= steps; i++) {
      const points = from.map((start, finger) => ({
        x: start.x + ((to[finger].x - start.x) * i) / steps,
        y: start.y + ((to[finger].y - start.y) * i) / steps,
      }));
      await this.send('touchMove', points);
    }
  }

  private async send(
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    touchPoints: Point[]
  ): Promise<void> {
    await this.cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: touchPoints.map((point, id) => ({ ...point, id })),
    });
  }
}
