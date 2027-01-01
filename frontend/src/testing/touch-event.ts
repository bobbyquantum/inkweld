export interface TestTouch {
  clientX: number;
  clientY: number;
}

/**
 * A touch event with these fingers on the screen, and with those that it is
 * about, such as one that was lifted. jsdom has no touch lists, so it is a
 * plain event that carries what the app and the CDK read.
 */
export function touchEvent(
  type: string,
  touches: TestTouch[],
  changedTouches = touches
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', { value: touches });
  Object.defineProperty(event, 'targetTouches', { value: touches });
  Object.defineProperty(event, 'changedTouches', { value: changedTouches });
  return event;
}
