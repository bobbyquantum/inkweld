import { vi } from 'vitest';

interface ViewObserver {
  /** What it watches. */
  observed: Element[];
  options?: IntersectionObserverInit;
  disconnected: boolean;
  /** The first ones have come into view, the others have left it. */
  tell(seen: Element[], gone?: Element[]): void;
}

/**
 * Nothing is laid out in a unit test, so nothing comes into view there. This
 * gives every `IntersectionObserver` that is made from now on, to tell it what
 * it sees. `vi.unstubAllGlobals()` ends it.
 */
export function stubViewObservers(): ViewObserver[] {
  const observers: ViewObserver[] = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private readonly record: ViewObserver;

      constructor(
        callback: (entries: Partial<IntersectionObserverEntry>[]) => void,
        options?: IntersectionObserverInit
      ) {
        this.record = {
          tell: (seen, gone = []) =>
            callback([
              ...seen.map(target => ({ target, isIntersecting: true })),
              ...gone.map(target => ({ target, isIntersecting: false })),
            ]),
          observed: [],
          options,
          disconnected: false,
        };
        observers.push(this.record);
      }

      observe(element: Element) {
        this.record.observed.push(element);
      }

      disconnect() {
        this.record.disconnected = true;
      }
    }
  );
  return observers;
}
