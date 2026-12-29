export interface TestTouch {
  clientX: number;
  clientY: number;
}

/**
 * A touch event with these fingers on the screen. jsdom has no touch lists,
 * so it is a plain event that carries what the app and the CDK read.
 */
export function touchEvent(type: string, touches: TestTouch[]): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', { value: touches });
  Object.defineProperty(event, 'targetTouches', { value: touches });
  return event;
}
