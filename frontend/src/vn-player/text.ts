/** Story text on the page, whole or a character at a time. */
import { type StoryText } from '@inkweld/visual-novel';

import { el } from './dom';

const STYLE_TAGS = { b: 'strong', i: 'em', u: 'u', s: 's' } as const;

/** Text with its styles. Line breaks are kept by the style sheet. */
export function renderText(text: StoryText): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const { text: words, style = '' } of text) {
    let node: Node = document.createTextNode(words);
    for (const letter of style) {
      const tag = STYLE_TAGS[letter as keyof typeof STYLE_TAGS];
      if (tag) node = el(tag, {}, node);
    }
    fragment.append(node);
  }
  return fragment;
}

/** Characters shown per second. */
const RATES = { slow: 32, normal: 70 } as const;
/** Characters' worth of time a sentence ending waits. */
const PAUSE = 14;

/**
 * Shows the words of an element one after another. They are all there from
 * the start, only invisible, so lines never jump as they fill.
 */
export class Typewriter {
  private frame = 0;
  private finishNow: (() => void) | null = null;

  /** Whether words are still appearing. */
  get running(): boolean {
    return this.finishNow !== null;
  }

  type(
    element: HTMLElement,
    speed: keyof typeof RATES,
    onDone: () => void
  ): void {
    this.finish();
    const characters = splitCharacters(element);
    const done = () => {
      cancelAnimationFrame(this.frame);
      this.finishNow = null;
      for (const { span, text } of characters.nodes) span.replaceWith(text);
      onDone();
    };
    this.finishNow = done;
    const started = performance.now();
    let shown = 0;
    const tick = (now: number) => {
      const due = ((now - started) / 1000) * RATES[speed];
      while (shown < characters.all.length && characters.all[shown].at <= due) {
        characters.all[shown].reveal();
        shown++;
      }
      if (shown === characters.all.length) done();
      else this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  /** Show the rest at once. */
  finish(): void {
    this.finishNow?.();
  }

  /** Forget about the element, which is going away. */
  stop(): void {
    cancelAnimationFrame(this.frame);
    this.finishNow = null;
  }
}

interface TypedNode {
  span: HTMLElement;
  text: Text;
}

/**
 * Split each text into a shown and a hidden part, and work out when each
 * character moves from one to the other.
 */
function splitCharacters(element: HTMLElement): {
  nodes: TypedNode[];
  all: { at: number; reveal: () => void }[];
} {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  const nodes: TypedNode[] = [];
  const all: { at: number; reveal: () => void }[] = [];
  let at = 0;
  for (const text of texts) {
    const words = text.data;
    const shown = document.createTextNode('');
    const rest = document.createTextNode(words);
    const span = el(
      'span',
      {},
      shown,
      el('span', { class: 'vn-unsaid' }, rest)
    );
    text.replaceWith(span);
    nodes.push({ span, text });
    let end = 0;
    for (const character of words) {
      end += character.length;
      const upTo = end;
      all.push({
        at,
        reveal: () => {
          shown.data = words.slice(0, upTo);
          rest.data = words.slice(upTo);
        },
      });
      const next = words[end];
      const pauses = /[.!?…]/.test(character) && (!next || /\s/.test(next));
      at += pauses ? PAUSE : 1;
    }
  }
  return { nodes, all };
}
