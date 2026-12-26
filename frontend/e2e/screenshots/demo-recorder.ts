import { type Locator, type Page } from '@playwright/test';
import { writeFile } from 'fs/promises';
import sharp from 'sharp';

/** Mouse pointer drawn on the page, because screenshots leave the real one out. */
const POINTER_SVG = `<svg width="22" height="28" viewBox="0 0 22 28">
  <path d="M2 2v20l5-4.6 3.4 7.8 3.6-1.6-3.4-7.6h6.9z" fill="#111" stroke="#fff" stroke-width="1.6"/>
</svg>`;

const POINTER_STEPS = 9;
const POINTER_STEP_MS = 40;
const KEY_MS = 60;

interface Frame {
  readonly image: Buffer;
  readonly durationMs: number;
}

/**
 * Records a looping GIF of the app as a series of screenshots.
 *
 * Each frame is taken once the app has reached the state it should show and
 * carries its own duration, so loading never appears in the result and a slow
 * machine produces the same recording as a fast one.
 */
export class DemoRecorder {
  private readonly frames: Frame[] = [];
  private pointer = { x: 0, y: 0 };

  constructor(private readonly page: Page) {}

  /** Draw the pointer and put it at its starting position. */
  async start(x: number, y: number): Promise<void> {
    await this.page.evaluate(svg => {
      const pointer = document.createElement('div');
      pointer.style.cssText =
        'position:fixed;left:-2px;top:-2px;z-index:2147483647;pointer-events:none';
      pointer.innerHTML = svg;
      document.body.append(pointer);
      window.addEventListener(
        'mousemove',
        event => {
          pointer.style.transform = `translate(${event.clientX}px, ${event.clientY}px)`;
        },
        true
      );
    }, POINTER_SVG);
    this.pointer = { x, y };
    await this.page.mouse.move(x, y);
  }

  /** Show the page as it is now for the given time. */
  async hold(durationMs: number): Promise<void> {
    const image = await this.page.screenshot({ caret: 'initial' });
    this.frames.push({ image, durationMs });
  }

  /** Type text one key at a time, a frame per key. */
  async type(text: string, keyMs = KEY_MS): Promise<void> {
    // Sequential: each frame shows the text up to its key.
    for (const key of text) {
      await this.page.keyboard.type(key);
      await this.hold(keyMs);
    }
  }

  /** Glide the pointer onto an element, without clicking it. */
  async pointAt(target: Locator): Promise<void> {
    const box = await target.boundingBox();
    if (!box) {
      throw new Error('Cannot point at an element that is not visible');
    }
    const from = this.pointer;
    const to = { x: box.x + box.width / 2, y: box.y + box.height * 0.6 };
    // Sequential: the pointer passes through each position in turn.
    for (let step = 1; step <= POINTER_STEPS; step++) {
      const eased = (1 - Math.cos((Math.PI * step) / POINTER_STEPS)) / 2;
      await this.page.mouse.move(
        from.x + (to.x - from.x) * eased,
        from.y + (to.y - from.y) * eased
      );
      await this.hold(POINTER_STEP_MS);
    }
    this.pointer = to;
  }

  /** Glide the pointer onto an element and click where it points. */
  async click(target: Locator): Promise<void> {
    await this.pointAt(target);
    await this.hold(150);
    await this.page.mouse.click(this.pointer.x, this.pointer.y);
  }

  /** Write the frames recorded so far as a GIF that loops forever. */
  async save(path: string): Promise<void> {
    await sharp(
      this.frames.map(frame => frame.image),
      { join: { animated: true } }
    )
      // Dithering would add noise to flat UI colours and grow the file.
      .gif({
        loop: 0,
        delay: this.frames.map(frame => frame.durationMs),
        dither: 0,
      })
      .toFile(path);
  }

  /** Write the most recent frame as a still image. */
  async saveStill(path: string): Promise<void> {
    const last = this.frames.at(-1);
    if (!last) {
      throw new Error('Nothing has been recorded yet');
    }
    await writeFile(path, last.image);
  }
}
