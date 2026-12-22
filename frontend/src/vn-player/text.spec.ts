import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { el } from './dom';
import { renderText, Typewriter } from './text';

describe('renderText', () => {
  it('nests the styles of a run', () => {
    const element = el(
      'p',
      {},
      renderText([
        { text: 'Go ' },
        { text: 'now', style: 'bi' },
        { text: '!', style: 'us' },
      ])
    );
    expect(element.innerHTML).toBe(
      'Go <em><strong>now</strong></em><s><u>!</u></s>'
    );
  });

  it('keeps markup in the story as words', () => {
    const element = el('p', {}, renderText([{ text: '<img src=x>\nHm' }]));
    expect(element.children).toHaveLength(0);
    expect(element.textContent).toBe('<img src=x>\nHm');
  });

  it('ignores styles it does not know', () => {
    const element = el('p', {}, renderText([{ text: 'x', style: '?b' }]));
    expect(element.innerHTML).toBe('<strong>x</strong>');
  });
});

describe('Typewriter', () => {
  let typewriter: Typewriter;

  beforeEach(() => {
    vi.useFakeTimers();
    typewriter = new Typewriter();
  });

  afterEach(() => {
    typewriter.stop();
    vi.useRealTimers();
  });

  /** The words that can be seen so far. */
  function visible(element: HTMLElement): string {
    const copy = element.cloneNode(true) as HTMLElement;
    for (const hidden of copy.querySelectorAll('.vn-unsaid')) hidden.remove();
    return copy.textContent;
  }

  it('fills in the words without moving them', () => {
    const element = el(
      'p',
      {},
      renderText([{ text: 'Hello ' }, { text: 'there', style: 'b' }])
    );
    const html = element.innerHTML;
    const done = vi.fn();
    typewriter.type(element, 'slow', done);
    expect(visible(element)).toBe('');
    expect(element.textContent).toBe('Hello there');

    vi.advanceTimersByTime(250);
    expect(typewriter.running).toBe(true);
    expect(visible(element).length).toBeGreaterThan(3);
    expect('Hello there'.startsWith(visible(element))).toBe(true);
    expect(visible(element)).not.toBe('Hello there');
    expect(element.textContent).toBe('Hello there');

    vi.advanceTimersByTime(1000);
    expect(typewriter.running).toBe(false);
    expect(done).toHaveBeenCalledOnce();
    expect(element.innerHTML).toBe(html);
  });

  it('waits after a sentence, but not inside a number', () => {
    const sentence = el('p', {}, 'Oh. No');
    const number = el('p', {}, 'Oh.5No');
    const other = new Typewriter();
    typewriter.type(sentence, 'normal', vi.fn());
    other.type(number, 'normal', vi.fn());
    vi.advanceTimersByTime(150);
    expect(visible(sentence)).toBe('Oh.');
    expect(visible(number)).toBe('Oh.5No');
    vi.advanceTimersByTime(300);
    expect(visible(sentence)).toBe('Oh. No');
  });

  it('never shows half of a character', () => {
    const element = el('p', {}, '😀😀😀');
    typewriter.type(element, 'slow', vi.fn());
    for (let time = 0; time < 5; time++) {
      expect(visible(element)).toMatch(/^(?:😀)*$/u);
      vi.advanceTimersByTime(20);
    }
  });

  it('shows the rest at once when told to finish', () => {
    const element = el('p', {}, 'Hello there');
    const done = vi.fn();
    typewriter.type(element, 'slow', done);
    typewriter.finish();
    expect(element.innerHTML).toBe('Hello there');
    expect(done).toHaveBeenCalledOnce();
    typewriter.finish();
    vi.advanceTimersByTime(2000);
    expect(done).toHaveBeenCalledOnce();
  });

  it('finishes one element before it starts on the next', () => {
    const first = el('p', {}, 'First');
    typewriter.type(first, 'slow', vi.fn());
    typewriter.type(el('p', {}, 'Second'), 'slow', vi.fn());
    expect(first.innerHTML).toBe('First');
    expect(typewriter.running).toBe(true);
  });

  it('says nothing more once stopped', () => {
    const done = vi.fn();
    typewriter.type(el('p', {}, 'Hello'), 'slow', done);
    typewriter.stop();
    vi.advanceTimersByTime(2000);
    expect(typewriter.running).toBe(false);
    expect(done).not.toHaveBeenCalled();
  });
});
