import { pressEnter } from './press-enter';
import { touchEvent } from './touch-event';

/**
 * From here on the last input was a key, the mouse or a finger, as the CDK's
 * `InputModalityDetector` tells it. Something has to have injected it before.
 */
export function lastInputIs(input: 'keyboard' | 'mouse' | 'touch'): void {
  if (input === 'keyboard') {
    pressEnter(document.body, { key: 'F13' });
  } else if (input === 'mouse') {
    // Without a pressed button it would be a click made by a screen reader
    document.body.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, buttons: 1, detail: 1 })
    );
  } else {
    document.body.dispatchEvent(
      touchEvent('touchstart', [{ clientX: 1, clientY: 1 }])
    );
  }
}
