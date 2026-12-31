import { type Provider, signal } from '@angular/core';
import {
  ViewportService,
  type VisibleArea,
} from '@services/core/viewport.service';

/** A phone held upright, as high as its browser leaves it. */
const PHONE: VisibleArea = { top: 0, height: 780, width: 412 };

/** The page of a phone whose keyboard a test opens and closes. */
export function phonePage() {
  const visibleArea = signal(PHONE);
  return {
    provider: {
      provide: ViewportService,
      useValue: { visibleArea } satisfies Pick<ViewportService, 'visibleArea'>,
    } as Provider,
    /** An iPhone may also move the page up, by so many pixels. */
    openKeyboard: (movedUp = 0) =>
      visibleArea.set({ ...PHONE, top: movedUp, height: 480 }),
    closeKeyboard: () => visibleArea.set(PHONE),
  };
}

/** Where a small window stands: its fixed edge, and the room it may fill. */
export function placeOf(element: HTMLElement) {
  const { style } = element;
  return {
    above: style.translate === '0px -100%',
    left: Number.parseFloat(style.left),
    edge: Number.parseFloat(style.top),
    room: Number.parseFloat(style.maxHeight),
  };
}
