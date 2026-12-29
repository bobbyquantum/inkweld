/** Presses Enter on an element, as a browser reports it. */
export function pressEnter(
  target: EventTarget,
  init: KeyboardEventInit = {}
): KeyboardEvent {
  const press = new KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(press);
  return press;
}
