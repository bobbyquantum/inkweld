import { InputModalityDetector } from '@angular/cdk/a11y';
import { DestroyRef, inject, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs';

/**
 * Moves the focus for people who use the keyboard: to a page that was opened,
 * or to what stands in the place of a control that is gone.
 *
 * After a click nobody looks for the focus, and after a tap it could bring up
 * the on-screen keyboard over the page, so ask {@link lastInput} first.
 */
@Injectable({ providedIn: 'root' })
export class KeyboardFocusService {
  private readonly input = inject(InputModalityDetector);

  /** The key that is down, unless the mouse or a finger was used since. */
  private held: string | null = null;

  /** The key whose press has moved the focus, until it comes up. */
  private spent: string | null = null;

  constructor() {
    this.pointed.pipe(takeUntilDestroyed()).subscribe(() => {
      this.held = null;
    });
    const listening = new AbortController();
    inject(DestroyRef).onDestroy(() => listening.abort());
    // Capture phase, to be asked before anything on the page
    const options = { capture: true, signal: listening.signal };
    document.addEventListener('keydown', key => this.onKeydown(key), options);
    document.addEventListener('keyup', key => this.onKeyup(key), options);
  }

  /** What was used last: `'keyboard'`, `'mouse'` or `'touch'`. */
  get lastInput(): InputModalityDetector['mostRecentModality'] {
    return this.input.mostRecentModality;
  }

  /** Emits with every press of the mouse or a finger, before it is handled. */
  readonly pointed = this.input.modalityDetected.pipe(
    filter(input => input !== 'keyboard')
  );

  /**
   * Move the focus. The rest of the press that led to it isn't meant for what
   * has the focus now: Enter that is held down would write empty lines into
   * the chapter it has opened, or delete one row after the other.
   */
  move(focus: () => void): void {
    this.spent = this.held;
    focus();
  }

  private onKeydown(event: KeyboardEvent): void {
    const key = nameOf(event);
    if (!event.repeat) {
      this.held = key;
      // It came up while nobody was looking.
      if (key === this.spent) this.spent = null;
    } else if (key === this.spent) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }

  /** Space presses a button when it is let go. */
  private onKeyup(event: KeyboardEvent): void {
    const key = nameOf(event);
    if (key === this.held) this.held = null;
    if (key !== this.spent) return;
    event.preventDefault();
    this.spent = null;
  }
}

/** The place on the keyboard. What it writes can change while it is down. */
function nameOf({ code, key }: KeyboardEvent): string {
  return code || key;
}
