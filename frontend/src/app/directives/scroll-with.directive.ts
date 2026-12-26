import { Directive, effect, ElementRef, inject, input } from '@angular/core';

/** One of the two scrollers. */
interface Side {
  readonly element: HTMLElement;
  /** Where the other side put it last, until the user moves it. */
  placedAt: number | null;
}

/**
 * Keeps a list in step with the text it stands beside, like the comments of a
 * chapter. Scrolling either of them, by wheel, finger or keyboard, takes the
 * other along. Where the list reaches further down than the text, it scrolls
 * on alone.
 *
 * The host carries the least height its content needs to be able to follow the
 * text to its end in `--scroll-with-height`.
 */
@Directive({ selector: '[appScrollWith]' })
export class ScrollWithDirective {
  /** The element the text scrolls in. */
  readonly text = input.required<HTMLElement | null>({
    alias: 'appScrollWith',
  });

  constructor() {
    const list = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    effect(onCleanup => {
      const text = this.text();
      if (text) onCleanup(keepInStep(text, list));
    });
  }
}

function keepInStep(text: HTMLElement, list: HTMLElement): () => void {
  const textSide: Side = { element: text, placedAt: null };
  const listSide: Side = { element: list, placedAt: null };

  const setHeight = () => {
    const range = text.scrollHeight - text.clientHeight;
    list.style.setProperty(
      '--scroll-with-height',
      `${list.clientHeight + range}px`
    );
  };
  const follow = (moved: Side, other: Side) => {
    const { scrollTop } = moved.element;
    // This is the other side's own doing. Handing it back would hold on to a
    // list that is scrolled on below the end of the text.
    if (scrollTop === moved.placedAt) return;
    moved.placedAt = null;

    setHeight();
    other.element.scrollTop = scrollTop;
    other.placedAt = other.element.scrollTop;
  };
  const followText = () => follow(textSide, listSide);
  const followList = () => follow(listSide, textSide);

  // The text can grow without being scrolled, for example when somebody else
  // writes in it. Measured once per frame, not at every letter.
  let frame = 0;
  const measure = () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      setHeight();
    });
  };
  const written = new MutationObserver(measure);
  written.observe(text, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  const resized =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
  resized?.observe(text);
  resized?.observe(list);

  followText();
  // Images; their load event doesn't bubble.
  text.addEventListener('load', measure, { capture: true });
  text.addEventListener('scroll', followText, { passive: true });
  list.addEventListener('scroll', followList, { passive: true });
  return () => {
    cancelAnimationFrame(frame);
    written.disconnect();
    resized?.disconnect();
    text.removeEventListener('load', measure, { capture: true });
    text.removeEventListener('scroll', followText);
    list.removeEventListener('scroll', followList);
  };
}
