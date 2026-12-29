import {
  createNovelLook,
  designOf,
  isReadable,
  type NovelCastEntry,
  type NovelLayout,
  type NovelLook,
  type Story,
  type StoryState,
} from '@inkweld/visual-novel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mountPlayer, type PlayerHandle } from './player';
import {
  choice,
  jump,
  memoryStorage,
  novel,
  p,
  passage,
  say,
  step,
  STRINGS,
  variable,
} from './testing';
import { type PlayerOptions } from './types';

const SETTINGS_KEY = 'inkweld-novel-settings';
const trust = variable('trust', 0, { shown: true, label: 'Trust' });

let host: HTMLElement;
let player: PlayerHandle | undefined;
let scope: HTMLElement | ShadowRoot;
const ownScrollIntoView = Object.getOwnPropertyDescriptor(
  Element.prototype,
  'scrollIntoView'
);

beforeEach(() => {
  // jsdom has no layout, so it has nothing to scroll.
  Element.prototype.scrollIntoView = vi.fn();
  host = document.createElement('div');
  document.body.append(host);
  scope = host;
});

afterEach(() => {
  player?.destroy();
  player = undefined;
  host.remove();
  vi.useRealTimers();
  if (ownScrollIntoView) {
    Object.defineProperty(
      Element.prototype,
      'scrollIntoView',
      ownScrollIntoView
    );
  } else {
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  }
});

/**
 * Puts the test in charge of the clock the player uses. Intervals stay real:
 * jsdom starts one when a focused element is removed, and on a fake clock it
 * would never end, leaving every later spec in the worker without animation
 * frames.
 */
function fakeTime(): void {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'performance',
      'Date',
    ],
  });
}

/** Storage of a reader who wants words at once, unless told otherwise. */
function reader(settings: Record<string, string> = {}) {
  return memoryStorage({
    [SETTINGS_KEY]: JSON.stringify({ speed: 'instant', ...settings }),
  });
}

/** Mount a player on its title screen. */
function mount(story: Story, options: Partial<PlayerOptions> = {}): void {
  player?.destroy();
  player = mountPlayer(scope, story, {
    strings: STRINGS,
    lang: 'en',
    storage: reader(),
    ...options,
  });
}

/** Mount a player and press Start. */
function begin(story: Story, options: Partial<PlayerOptions> = {}): void {
  mount(story, options);
  get('novel-start').click();
}

function all(testId: string): HTMLElement[] {
  return [...scope.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
}

function find(testId: string): HTMLElement | undefined {
  return all(testId)[0];
}

function get(testId: string): HTMLElement {
  const element = find(testId);
  if (!element) throw new Error(`No ${testId} on the page`);
  return element;
}

const root = () => get('novel-player');
const next = () => get('novel-next').click();
const words = () =>
  get('novel-line').querySelector('.vn-words')?.textContent ?? null;
const choices = () => all('novel-choice');

/** Entries of the log in `parent`, as text. */
function entries(parent: HTMLElement): string[] {
  return [...parent.querySelectorAll('.vn-entry')].map(
    entry => entry.textContent
  );
}

/** Press a key where the focus is. Returns whether the player used it. */
function press(key: string, init: KeyboardEventInit = {}): boolean {
  const { activeElement } = scope.getRootNode() as Document | ShadowRoot;
  return !(activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      composed: true,
      cancelable: true,
      ...init,
    })
  );
}

const { story: walk } = novel({ a: [p('One'), p('Two'), p('Three')] });

describe('the title', () => {
  it('introduces the story and starts it', () => {
    const { story } = novel(
      { a: [p('One')] },
      { subtitle: 'A tale', author: 'Ann', cover: 'cover.png' }
    );
    mount(story, { image: reference => `loaded/${reference}` });
    expect(root().querySelector('h1')?.textContent).toBe('My novel');
    expect(root().textContent).toContain('A tale');
    expect(root().textContent).toContain('Ann');
    expect(root().querySelector('.vn-backdrop')?.getAttribute('src')).toBe(
      'loaded/cover.png'
    );
    expect(find('novel-continue')).toBeUndefined();
    expect(get('novel-start').textContent).toBe('Start');

    get('novel-start').click();
    expect(get('novel-chapter').textContent).toBe('Chapter a');
  });

  it('offers to continue a reading that was left', () => {
    const storage = reader();
    begin(walk, { storage });
    next();
    next();
    mount(walk, { storage });
    expect(get('novel-start').textContent).toBe('Start over');
    get('novel-continue').click();
    expect(words()).toBe('Two');

    mount(walk, { storage });
    get('novel-start').click();
    expect(find('novel-chapter')).toBeDefined();
  });

  it('says so when there is nothing to play', () => {
    mount(novel({}).story);
    expect(root().textContent).toContain(STRINGS.empty);
    expect(find('novel-start')).toBeUndefined();
  });

  it('is skipped to try out a place in the story', () => {
    const { story } = novel({
      a: [p('One')],
      b: [p('Two'), passage('mid'), p('Middle')],
    });
    const onState = vi.fn<(state: StoryState) => void>();
    mount(story, { startAt: { chapterId: 'b', passageId: 'mid' }, onState });
    expect(words()).toBe('Middle');
    expect(onState.mock.lastCall?.[0].seen).toEqual({ 'b#mid': 1 });

    player?.play({ chapterId: 'a' });
    expect(get('novel-chapter').textContent).toContain('Chapter a');
    player?.toTitle();
    expect(find('novel-start')).toBeDefined();
  });
});

describe('asking the reader', () => {
  const { story } = novel(
    { a: [p('Hi {name} from {town}')] },
    {
      variables: [
        variable('name', 'Ace', { ask: true, label: 'Your name' }),
        variable('town', 'Oslo', { ask: true }),
        trust,
      ],
    }
  );

  it('uses the answers, and the suggestion where there is none', () => {
    begin(story);
    const inputs = all('novel-answer') as HTMLInputElement[];
    expect(inputs.map(input => input.value)).toEqual(['Ace', 'Oslo']);
    expect(inputs.map(input => input.labels?.[0].textContent)).toEqual([
      'Your name',
      'town',
    ]);
    expect(document.activeElement).toBe(inputs[0]);
    // Keys belong to the form here, not to the story.
    expect(press(' ')).toBe(false);

    inputs[0].value = '  Dubs ';
    inputs[1].value = '   ';
    get('novel-begin').click();
    next();
    expect(words()).toBe('Hi Dubs from Oslo');
  });
});

describe('typing', () => {
  beforeEach(() => {
    fakeTime();
  });

  const { story } = novel({
    a: [p('A long first line'), p('Then?'), choice('Yes'), p('Good')],
  });
  const unsaid = () => root().querySelector('.vn-unsaid')?.textContent;

  it('fills in a line, which going on finishes first', () => {
    begin(story, { storage: null });
    next();
    expect(unsaid()).toBe('A long first line');
    vi.advanceTimersByTime(100);
    expect(unsaid()?.length).toBeLessThan('A long first line'.length);
    expect(unsaid()).not.toBeUndefined();

    next();
    expect(unsaid()).toBeUndefined();
    expect(words()).toBe('A long first line');
    next();
    expect(words()).toBe('Then?');
  });

  it('keeps the choices back until the line is done', () => {
    begin(story, { storage: null });
    next();
    next();
    next();
    expect(get('novel-menu').hasAttribute('inert')).toBe(true);
    vi.advanceTimersByTime(2000);
    expect(get('novel-menu').hasAttribute('inert')).toBe(false);
  });

  it('gives the whole line to screen readers at once', () => {
    begin(novel({ a: [say('Juno', 'Hello there')] }).story, { storage: null });
    next();
    expect(root().querySelector('[aria-live]')?.textContent).toBe(
      'Juno: Hello there'
    );
  });
});

describe('a menu the reader comes back to', () => {
  const { story } = novel({
    a: [
      say('Juno', 'Ask me.'),
      choice('Why?', { target: 'why', once: 'true' }),
      choice('Enough', { target: '@end' }),
      passage('why'),
      p('Because.'),
      choice('And?', { target: '@choices' }),
    ],
  });

  it('keeps the last words in view above the choices', () => {
    fakeTime();
    begin(story, { storage: null });
    next();
    vi.advanceTimersByTime(2000);
    get('novel-choice').click();
    vi.advanceTimersByTime(2000);
    get('novel-choice').click();
    expect(all('novel-choice')).toHaveLength(1);
    expect(words()).toBe('Because.');
    // They have been read already, so the choices are there at once.
    expect(root().querySelector('.vn-unsaid')).toBeNull();
    expect(get('novel-menu').hasAttribute('inert')).toBe(false);
  });
});

describe('going on and back', () => {
  it('works with a press on the page', () => {
    begin(walk);
    next();
    get('novel-line').click();
    expect(words()).toBe('Two');
    // The stage above the words counts as well.
    root().querySelector<HTMLElement>('.vn-actors')?.click();
    expect(words()).toBe('Three');
  });

  it('does not turn the page while words are selected', () => {
    begin(walk);
    next();
    const drag = (x: number) => {
      const at = { clientX: x, clientY: 10, bubbles: true };
      getSelection()?.selectAllChildren(get('novel-line'));
      get('novel-line').dispatchEvent(
        new MouseEvent('pointerdown', { ...at, clientX: 10 })
      );
      get('novel-line').dispatchEvent(new MouseEvent('click', at));
    };
    drag(80);
    expect(words()).toBe('One');
    // Two quick clicks select a word too, without anybody wanting it.
    drag(11);
    expect(words()).toBe('Two');
    expect(getSelection()?.toString()).toBe('');
    getSelection()?.removeAllRanges();
  });

  it('works with the keyboard', () => {
    begin(walk);
    for (const [key, text] of [
      [' ', 'One'],
      ['Enter', 'Two'],
      ['ArrowRight', 'Three'],
      ['Backspace', 'Two'],
      ['ArrowLeft', 'One'],
    ]) {
      expect(press(key)).toBe(true);
      expect(words()).toBe(text);
    }
  });

  it("leaves the browser's own keys alone", () => {
    begin(walk);
    next();
    expect(press('ArrowRight', { altKey: true })).toBe(false);
    expect(press('Enter', { ctrlKey: true })).toBe(false);
    expect(press('x')).toBe(false);
    expect(press('ArrowDown')).toBe(false);
    // Space and Enter press the button that has the focus.
    get('novel-log').focus();
    expect(press(' ')).toBe(false);
    expect(words()).toBe('One');
  });

  it('stops at the first page', () => {
    begin(walk);
    const back = get('novel-back') as HTMLButtonElement;
    expect(back.disabled).toBe(true);
    next();
    expect(back.disabled).toBe(false);
    back.click();
    expect(find('novel-chapter')).toBeDefined();
    expect(back.disabled).toBe(true);
    press('Backspace');
    expect(find('novel-chapter')).toBeDefined();
  });
});

describe('choices', () => {
  const { story } = novel(
    {
      a: [
        p('What now?'),
        choice('Charm', { when: 'trust >= 3' }),
        choice('Bribe', { when: 'coins >= 9' }),
        choice('Secret', { when: 'trust >= 3', locked: 'hide' }),
        choice('Ask', { target: 'ask', once: 'true' }),
        choice('Help', { effects: 'trust += 3', target: 'ask' }),
        p('Done'),
        passage('ask'),
        p('Hm.'),
        jump('@choices'),
      ],
    },
    { variables: [trust, variable('coins', 0)] }
  );
  const labels = () => choices().map(c => c.textContent.replace(/^\d/, ''));
  const locked = () =>
    choices().map(c => c.getAttribute('aria-disabled') === 'true');

  function toMenu(): void {
    begin(story);
    next();
  }

  it('come with their line, without a way past them', () => {
    toMenu();
    expect(words()).toBe('What now?');
    expect(find('novel-next')).toBeUndefined();
    press(' ');
    get('novel-line').click();
    expect(choices()).toHaveLength(4);
  });

  it('are greyed out with what they need, unless that is a secret', () => {
    toMenu();
    expect(labels()).toEqual(['[Trust 3]Charm', 'Bribe', 'Ask', 'Help']);
    expect(locked()).toEqual([true, true, false, false]);
    expect(choices()[0].title).toBe(STRINGS.unavailable);
  });

  it('cannot be picked while greyed out', () => {
    toMenu();
    choices()[0].click();
    press('1');
    expect(words()).toBe('What now?');
    expect(labels()).toHaveLength(4);
  });

  it('are picked by number, counting the ones shown', () => {
    toMenu();
    expect(press('9')).toBe(false);
    expect(press('4')).toBe(true);
    expect(words()).toBe('Hm.');
  });

  it('go once picked when offered once, and appear when unlocked', () => {
    toMenu();
    press('3');
    expect(labels()).toEqual(['[Trust 3]Charm', 'Bribe', 'Help']);
    press('3');
    expect(labels()).toEqual([
      '[Trust 3]Charm',
      'Bribe',
      '[Trust 3]Secret',
      'Help',
    ]);
    expect(locked()).toEqual([false, true, false, false]);
    expect(choices().map(c => c.classList.contains('is-picked'))).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });

  it('are walked with the arrow keys, past the greyed-out ones', () => {
    toMenu();
    const [, , ask, help] = choices();
    press('ArrowDown');
    expect(document.activeElement).toBe(ask);
    press('ArrowDown');
    expect(document.activeElement).toBe(help);
    press('ArrowDown');
    expect(document.activeElement).toBe(ask);
    press('ArrowUp');
    expect(document.activeElement).toBe(help);
  });

  it('are finished typing by a number that picks one', () => {
    fakeTime();
    begin(story, { storage: null });
    next();
    expect(press('ArrowDown')).toBe(false);
    press('4');
    expect(root().querySelector('.vn-unsaid')?.textContent).toBe('Hm.');
  });
});

describe('what the reader is told', () => {
  it('shows changes of shown variables for a while', () => {
    fakeTime();
    const { story } = novel(
      {
        a: [
          choice('Help', { effects: 'trust += 2; secret += 1' }),
          p('Thanks'),
        ],
      },
      { variables: [trust, variable('secret', 0)] }
    );
    begin(story);
    next();
    expect(get('novel-changes').textContent).toBe('');
    choices()[0].click();
    expect(get('novel-changes').textContent).toBe('Trust +2');
    vi.advanceTimersByTime(5000);
    expect(get('novel-changes').textContent).toBe('');
  });

  it('does not say it again on the way back or when continuing', () => {
    const { story } = novel(
      { a: [step('set', { effects: 'trust += 2' }), p('One'), p('Two')] },
      { variables: [trust] }
    );
    const storage = reader();
    begin(story, { storage });
    if (find('novel-chapter')) next();
    expect(get('novel-changes').textContent).toBe('Trust +2');
    mount(story, { storage });
    get('novel-continue').click();
    expect(words()).toBe('One');
    expect(get('novel-changes').textContent).toBe('');
    next();
    get('novel-back').click();
    expect(words()).toBe('One');
    expect(get('novel-changes').textContent).toBe('');
  });

  it('numbers chapters only when that says something', () => {
    const { story } = novel({ a: [p('One')], b: [p('Two')] });
    const [first, second] = story.chapters;
    begin({
      ...story,
      chapters: [first, { ...second, title: 'Chapter 2: Rain' }],
    });
    expect(get('novel-chapter').textContent).toBe('Chapter 1Chapter a');
    next();
    expect(root().querySelector('.vn-bar__title')?.textContent).toBe(
      'Chapter a'
    );
    next();
    expect(get('novel-chapter').textContent).toBe('Chapter 2: Rain');
  });

  it('gives a picture a page of its own', () => {
    const image = { type: 'image', attrs: { src: 'map.png', alt: 'A map' } };
    begin(novel({ a: [image, p('One')] }).story, {
      image: reference => `loaded/${reference}`,
    });
    next();
    const picture = root().querySelector('.vn-picture img');
    expect(picture?.getAttribute('src')).toBe('loaded/map.png');
    expect(picture?.getAttribute('alt')).toBe('A map');
    next();
    expect(words()).toBe('One');
  });
});

describe('the ending', () => {
  it('can be named, and leads back to the title', () => {
    begin(novel({ a: [p('One'), jump('@end', { label: 'Exiled' })] }).story);
    next();
    next();
    expect(get('novel-end').textContent).toContain('Ending');
    expect(get('novel-end').querySelector('h2')?.textContent).toBe('Exiled');
    get('novel-again').click();
    expect(find('novel-continue')).toBeUndefined();
    expect(get('novel-start').textContent).toBe('Start');
  });

  it('is "The end" without a name, and can be left again', () => {
    begin(novel({ a: [p('One')] }).story);
    next();
    next();
    expect(get('novel-end').querySelector('h2')?.textContent).toBe('The end');
    press('ArrowLeft');
    expect(words()).toBe('One');
  });

  it('says when the story goes round in circles', () => {
    begin(novel({ a: [passage('p'), jump('p')] }).story);
    next();
    expect(get('novel-end').textContent).toContain(STRINGS.stuck);
    expect(get('novel-end').querySelector('h2')).toBeNull();
  });
});

describe('the stage', () => {
  const member = (key: string, more: Partial<NovelCastEntry>) => ({
    key: `name:${key}`,
    color: '#112233',
    side: 'auto' as const,
    portrait: `${key}.png`,
    expressions: [],
    ...more,
  });
  const { story } = novel(
    {
      a: [
        step('background', { src: 'harbour.png' }),
        say('Juno', 'Hi'),
        say('Me', 'Hello'),
        say('Juno', 'Oh', 'smiling, a little'),
        say('Juno', 'Psst', '', { extension: 'os' }),
        p('Silence.'),
        { type: 'horizontal_rule' },
        p('Alone.'),
      ],
    },
    {
      protagonist: 'name:me',
      cast: [
        member('juno', {
          expressions: [{ name: 'Smiling', image: 'juno-smile.png' }],
        }),
        member('me', {}),
      ],
    }
  );
  /** Pictures on stage; the ones not speaking in brackets. */
  const stage = () =>
    Object.fromEntries(
      ['left', 'right'].map(side => {
        const actor = root().querySelector(`.vn-actor.is-${side}`);
        const src = actor?.getAttribute('src');
        return [side, actor?.classList.contains('is-quiet') ? `(${src})` : src];
      })
    );
  const name = () => root().querySelector('.vn-name')?.textContent;

  it('puts speakers on their side with the face the note asks for', () => {
    begin(story);
    expect(stage()).toEqual({ left: undefined, right: undefined });
    next();
    expect(name()).toBe('Juno');
    expect(stage()).toEqual({ left: 'juno.png', right: undefined });
    next();
    expect(stage()).toEqual({ left: '(juno.png)', right: 'me.png' });
    next();
    expect(name()).toBe('Junosmiling, a little');
    expect(stage()).toEqual({ left: 'juno-smile.png', right: '(me.png)' });
    next();
    expect(name()).toBe('Junooff-screen');
    next();
    expect(name()).toBeUndefined();
    expect(stage()).toEqual({ left: 'juno-smile.png', right: 'me.png' });
    next();
    expect(stage()).toEqual({ left: undefined, right: undefined });
  });

  it('leaves out a note that only names a face', () => {
    const { story } = novel({ a: [say('Juno', 'Hm.', 'Smiling')] });
    begin({
      ...story,
      cast: {
        'name:juno': {
          ...story.cast['name:juno'],
          expressions: [{ name: 'smiling', image: 'juno-smile.png' }],
        },
      },
    });
    next();
    expect(stage()['left']).toBe('juno-smile.png');
    expect(name()).toBe('Juno');
  });

  it('keeps to the side the author chose', () => {
    begin({
      ...story,
      cast: {
        ...story.cast,
        'name:juno': { ...story.cast['name:juno'], side: 'right' },
      },
    });
    next();
    expect(stage()).toEqual({ left: undefined, right: 'juno.png' });
  });

  it('changes the backdrop, letting the old one fade out', () => {
    fakeTime();
    begin({ ...story, cover: 'cover.png' });
    next();
    const backdrops = () =>
      [...root().querySelectorAll('.vn-backdrop')].map(image =>
        image.getAttribute('src')
      );
    vi.advanceTimersByTime(1000);
    expect(backdrops()).toEqual(['harbour.png']);
    press('Backspace');
    vi.advanceTimersByTime(1000);
    expect(backdrops()).toEqual([]);
  });

  it('goes back to how the stage was', () => {
    begin(story);
    next();
    next();
    next();
    press('Backspace');
    expect(stage()).toEqual({ left: '(juno.png)', right: 'me.png' });
  });
});

describe('the scrolling view', () => {
  const { story } = novel(
    {
      a: [
        say('Juno', 'Hi'),
        say('Juno', 'Coming?'),
        choice('Yes'),
        say('Me', 'Off we go'),
      ],
    },
    {
      protagonist: 'name:me',
      look: { ...createNovelLook(), layout: 'scroll' },
    }
  );
  const page = () => root().querySelector<HTMLElement>('.vn-scroll')!;
  const now = () =>
    [...page().querySelectorAll('.is-now')].map(entry => entry.textContent);

  it('keeps everything on the page, with a name when it changes', () => {
    begin(story);
    next();
    next();
    expect(entries(page())).toEqual(['Chapter a', 'JunoHi', 'Coming?']);
    expect(now()).toEqual(['Coming?']);
    choices()[0].click();
    expect(entries(page()).slice(3)).toEqual(['MeYes', 'MeOff we go']);
    expect(now()).toEqual(['MeYes', 'MeOff we go']);
    expect(find('novel-menu')).toBeUndefined();
    next();
    expect(find('novel-end')).toBeDefined();
  });

  it('takes away what is gone back over', () => {
    begin(story);
    next();
    next();
    choices()[0].click();
    press('Backspace');
    expect(entries(page())).toEqual(['Chapter a', 'JunoHi', 'Coming?']);
    expect(choices()).toHaveLength(1);
  });

  it('points out the line gone back to', () => {
    begin(story);
    next();
    next();
    press('Backspace');
    expect(now()).toEqual(['JunoHi']);
  });

  it('is drawn whole when continuing', () => {
    const storage = reader();
    begin(story, { storage });
    next();
    next();
    mount(story, { storage });
    get('novel-continue').click();
    expect(entries(page())).toEqual(['Chapter a', 'JunoHi', 'Coming?']);
    expect(now()).toEqual(['Coming?']);
    expect(choices()).toHaveLength(1);
  });

  it('continues at the line reached, however much is above it', () => {
    const storage = reader();
    begin(story, { storage });
    next();
    next();
    const height = vi.spyOn(Element.prototype, 'clientHeight', 'get');
    height.mockReturnValue(400);
    const box = vi.spyOn(Element.prototype, 'getBoundingClientRect');
    box.mockImplementation(function (this: Element) {
      const index = [...(this.parentElement?.children ?? [])].indexOf(this);
      const isFoot = this.classList.contains('vn-scroll__foot');
      return new DOMRect(0, isFoot ? 700 : index * 300, 300, 40);
    });
    const scrolled = vi.mocked(Element.prototype.scrollIntoView);
    mount(story, { storage });
    scrolled.mockClear();
    get('novel-continue').click();
    height.mockRestore();
    box.mockRestore();
    // The last line starts at 600 and the foot ends at 740: both fit.
    expect(scrolled.mock.lastCall).toEqual([
      expect.objectContaining({ block: 'end' }),
    ]);
  });

  it('brings the ending into view, which has no entry of its own', () => {
    begin(story);
    next();
    next();
    choices()[0].click();
    vi.spyOn(page(), 'clientHeight', 'get').mockReturnValue(400);
    const foot = page().querySelector('.vn-scroll__foot')!;
    vi.spyOn(foot, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 900, 300, 200)
    );
    next();
    expect(find('novel-end')).toBeDefined();
    const scrolled = vi.mocked(Element.prototype.scrollIntoView);
    expect(scrolled.mock.contexts.at(-1)).toBe(foot);
    expect(scrolled.mock.lastCall).toEqual([
      expect.objectContaining({ block: 'end' }),
    ]);
  });

  it('types only the newest line', () => {
    fakeTime();
    begin(story, { storage: null });
    next();
    next();
    next();
    const unsaid = [...page().querySelectorAll('.vn-unsaid')];
    expect(unsaid.map(node => node.textContent)).toEqual(['Coming?']);
  });
});

describe('panels', () => {
  const { story } = novel(
    {
      a: [p('One'), choice('Help', { effects: 'trust += 1' }), p('Two')],
    },
    { variables: [trust, variable('secret', 7)] }
  );

  it('list what was read and picked', () => {
    begin(story);
    next();
    choices()[0].click();
    press('l');
    const panel = get('novel-panel');
    expect(panel.getAttribute('aria-label')).toBe('Log');
    expect(entries(panel)).toEqual(['Chapter a', 'One', 'Help', 'Two']);
  });

  it('show the state the reader may see', () => {
    begin(story);
    next();
    choices()[0].click();
    get('novel-state').click();
    expect(get('novel-panel').querySelector('dl')?.textContent).toBe('Trust1');
    mount(walk);
    expect(find('novel-state')).toBeUndefined();
  });

  it('close with Escape, which gives the keys back to the story', () => {
    begin(walk);
    next();
    for (const name of ['novel-log', 'novel-settings']) {
      get(name).click();
      expect(document.activeElement).toBe(get('novel-panel-close'));
      press('ArrowRight');
      expect(words()).toBe('One');
      expect(press('Escape')).toBe(true);
      expect(find('novel-panel')).toBeUndefined();
      expect(document.activeElement).toBe(
        root().querySelector('.vn-box__body')
      );
    }
    expect(press('Escape')).toBe(false);
    press('ArrowRight');
    expect(words()).toBe('Two');
  });

  it('open the log at its latest entry, also when that is an ending', () => {
    const height = vi
      .spyOn(Element.prototype, 'scrollHeight', 'get')
      .mockReturnValue(900);
    begin(novel({ a: [p('One')] }).story);
    next();
    next();
    expect(find('novel-end')).toBeDefined();
    get('novel-log').click();
    expect(root().querySelector('.vn-panel__body')?.scrollTop).toBe(900);
    height.mockRestore();
  });

  it('close with their button or a press beside them', () => {
    begin(walk);
    next();
    get('novel-log').click();
    get('novel-panel').click();
    expect(find('novel-panel')).toBeDefined();
    get('novel-panel-close').click();
    expect(find('novel-panel')).toBeUndefined();

    get('novel-log').click();
    get('novel-panel').parentElement?.click();
    expect(find('novel-panel')).toBeUndefined();
    expect(words()).toBe('One');
  });

  it('lead back to the title, keeping the place', () => {
    begin(walk);
    next();
    get('novel-settings').click();
    get('novel-to-title').click();
    expect(find('novel-panel')).toBeUndefined();
    get('novel-continue').click();
    expect(words()).toBe('One');
  });
});

describe('settings', () => {
  it('apply at once and are there next time', () => {
    const storage = reader();
    begin(walk, { storage });
    next();
    get('novel-settings').click();
    get('novel-set-large').click();
    get('novel-set-scroll').click();
    expect(get('novel-set-scroll').getAttribute('aria-pressed')).toBe('true');
    expect(get('novel-set-stage').getAttribute('aria-pressed')).toBe('false');
    // The other view is drawn behind the panel.
    expect(find('novel-panel')).toBeDefined();
    expect(entries(root())).toEqual(['Chapter a', 'One']);
    get('novel-set-stage').click();
    expect(words()).toBe('One');
    get('novel-set-scroll').click();

    mount(walk, { storage });
    expect(root().dataset).toMatchObject({ layout: 'scroll', size: 'large' });
    get('novel-continue').click();
    get('novel-settings').click();
    expect(get('novel-set-large').getAttribute('aria-pressed')).toBe('true');
  });

  it("start from the author's layout", () => {
    const layoutOf = (layout: NovelLayout) => {
      mount({ ...walk, look: { ...walk.look, layout } });
      return root().dataset['layout'];
    };
    expect(layoutOf('scroll')).toBe('scroll');
    expect(layoutOf('stage')).toBe('stage');
  });
});

describe('autoplay', () => {
  const LONG = 60_000;

  beforeEach(() => {
    fakeTime();
  });

  function setAutoplay(value: 'on' | 'off'): void {
    get('novel-settings').click();
    get(`novel-set-${value}`).click();
    press('Escape');
  }

  it('turns the pages, giving longer lines more time', () => {
    const { story } = novel({
      a: [p('Short'), p('This one has quite a few more words'), p('Last')],
    });
    begin(story);
    next();
    vi.advanceTimersByTime(LONG);
    expect(words()).toBe('Short');

    setAutoplay('on');
    vi.advanceTimersByTime(1000);
    expect(words()).toBe('Short');
    vi.advanceTimersByTime(1000);
    expect(words()).toMatch(/^This one/);
    vi.advanceTimersByTime(2000);
    expect(words()).toMatch(/^This one/);
    vi.advanceTimersByTime(2000);
    expect(words()).toBe('Last');
    vi.advanceTimersByTime(LONG);
    expect(find('novel-end')).toBeDefined();
  });

  it('waits for the reader at a choice and behind a panel', () => {
    begin(novel({ a: [p('One'), p('Two'), choice('Go'), p('End')] }).story);
    next();
    setAutoplay('on');
    get('novel-log').click();
    vi.advanceTimersByTime(LONG);
    expect(words()).toBe('One');
    press('Escape');
    vi.advanceTimersByTime(LONG);
    expect(words()).toBe('Two');
    expect(choices()).toHaveLength(1);
  });

  it('stops when turned off while a line is still being typed', () => {
    begin(walk, { storage: null });
    setAutoplay('on');
    next();
    get('novel-settings').click();
    // The line finishes behind the panel.
    vi.advanceTimersByTime(500);
    get('novel-set-off').click();
    press('Escape');
    vi.advanceTimersByTime(LONG);
    expect(words()).toBe('One');
  });

  it('stays on the title when that was opened from the settings', () => {
    begin(walk);
    next();
    setAutoplay('on');
    get('novel-settings').click();
    get('novel-to-title').click();
    vi.advanceTimersByTime(LONG);
    expect(find('novel-start')).toBeDefined();
  });

  it('ends with the player, even with a panel open', () => {
    const onState = vi.fn();
    begin(walk, { onState });
    next();
    setAutoplay('on');
    get('novel-log').click();
    onState.mockClear();
    player?.destroy();
    vi.advanceTimersByTime(LONG);
    expect(onState).not.toHaveBeenCalled();
  });
});

describe('living in a page', () => {
  it('listens where it is told to, until destroyed', () => {
    const onState = vi.fn();
    begin(walk, { keys: document, onState });
    root().blur();
    expect(document.activeElement).toBe(document.body);
    expect(press('ArrowRight')).toBe(true);
    expect(words()).toBe('One');

    onState.mockClear();
    player?.destroy();
    expect(host.childNodes).toHaveLength(0);
    expect(press('ArrowRight')).toBe(false);
    expect(onState).not.toHaveBeenCalled();
  });

  it('listens to its own keys only by default', () => {
    begin(walk);
    root().blur();
    expect(press('ArrowRight')).toBe(false);
    expect(find('novel-chapter')).toBeDefined();
  });

  it.each([
    ['itself', undefined],
    ['the document', document],
  ])('takes keys inside a shadow root, heard by %s', (_name, keys) => {
    scope = host.attachShadow({ mode: 'open' });
    const { story } = novel({
      a: [p('One'), choice('A'), choice('B'), p('Two')],
    });
    begin(story, { keys });
    press(' ');
    expect(words()).toBe('One');
    press('ArrowDown');
    press('ArrowDown');
    const focused = host.shadowRoot?.activeElement;
    expect(focused).toBe(choices()[1]);
    // Enter is left to the button that has the focus.
    expect(press('Enter')).toBe(false);
    expect(choices()).toHaveLength(2);
    press('2');
    expect(words()).toBe('Two');
    press('l');
    press('Escape');
    expect(find('novel-panel')).toBeUndefined();
  });
});

describe('for every reader', () => {
  const live = () =>
    [...(root().querySelector('[aria-live]')?.children ?? [])].map(
      part => part.textContent
    );
  const picture = {
    type: 'paragraph',
    content: [{ type: 'image', attrs: { src: 'map.png', alt: 'A map' } }],
  };

  it('says out loud whatever comes', () => {
    const { story } = novel({
      a: [picture, say('Juno', 'Well?'), choice('Yes'), choice('No')],
      b: [jump('@end', { label: 'Exiled' })],
    });
    begin(story);
    expect(root().getAttribute('role')).toBe('group');
    expect(root().getAttribute('aria-label')).toBe('My novel');
    const heard = [live()];
    next();
    heard.push(live());
    next();
    heard.push(live());
    choices()[0].click();
    heard.push(live());
    next();
    heard.push(live());
    expect(heard).toEqual([
      ['Chapter 1: Chapter a'],
      ['A map'],
      ['Juno: Well?', 'Choices: 2'],
      ['Chapter 2: Chapter b'],
      ['Ending: Exiled'],
    ]);
  });

  it('keeps the keyboard inside an open panel', () => {
    begin(walk);
    get('novel-log').click();
    const covered = root().querySelector('.vn-page');
    expect(covered?.hasAttribute('inert')).toBe(true);
    get('novel-panel-close').click();
    expect(covered?.hasAttribute('inert')).toBe(false);
  });

  it('picks once for a key held down or a double click', () => {
    const again = jump('@choices');
    const { story } = novel({
      a: [choice('Ask', { target: 'ask' }), passage('ask'), p('So.'), again],
    });
    begin(story);
    next();
    press('1', { repeat: true });
    expect(find('novel-menu')).toBeDefined();
    expect(find('novel-next')).toBeUndefined();
    const click = (detail: number) =>
      choices()[0].dispatchEvent(
        new MouseEvent('click', { detail, bubbles: true })
      );
    click(2);
    expect(find('novel-next')).toBeUndefined();
    click(1);
    expect(words()).toBe('So.');
  });

  it('describes a picture that is missing instead of asking for it', () => {
    begin(novel({ a: [picture] }).story, { image: () => '' });
    next();
    expect(root().querySelector('img')).toBeNull();
    expect(root().querySelector('.vn-picture')?.textContent).toBe('A map');
  });

  it('waits in a tab that nobody is looking at', () => {
    fakeTime();
    begin(walk);
    get('novel-settings').click();
    get('novel-set-on').click();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    get('novel-panel-close').click();
    vi.advanceTimersByTime(60_000);
    expect(find('novel-chapter')).toBeDefined();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(3000);
    expect(words()).toBe('One');
    hidden.mockRestore();
  });

  it('keeps words readable in the colours that an author picks', () => {
    const look = { ...walk.look, accent: '#4a0d0d', pageColor: '#101010' };
    mount({ ...walk, look });
    const { style } = root();
    const property = (name: string) => style.getPropertyValue(`--vn-${name}`);
    expect(property('on-accent')).toBe('#ffffff');
    expect(property('page-ink')).toBe('#ffffff');
    expect(isReadable(property('accent-on-page'), look.pageColor)).toBe(true);
    expect(isReadable(property('accent-on-box'), look.boxColor)).toBe(true);
    expect(property('text-font')).toContain('"vn-nunito"');
  });

  it('goes on from the saved place at once when asked to', () => {
    const storage = reader();
    begin(walk, { storage });
    next();
    const before = root().textContent;
    mount(walk, { storage, resume: true });
    expect(player!.inStory).toBe(true);
    expect(root().textContent).toBe(before);
    mount(walk, { storage: reader(), resume: true });
    expect(player!.inStory).toBe(false);
  });

  describe('design', () => {
    const lola = [
      { name: 'Lola', side: 'left' },
      { name: 'Finch', side: 'right' },
    ].map(({ name, side }) => ({
      key: `name:${name.toLowerCase()}`,
      color: '',
      side,
      portrait: `media://${name}`,
      expressions: [],
    })) as NovelCastEntry[];
    const design = (own: Partial<NovelLook>) =>
      designOf({ ...createNovelLook(), ...own });
    const { story } = novel(
      { a: [say('Lola', 'Well?'), say('Finch', 'No.'), choice('Yes')] },
      { cast: lola }
    );

    it('is on the player for its style sheet', () => {
      mount({ ...story, look: design({ theme: 'horror', boxOpacity: 40 }) });
      expect(root().dataset).toMatchObject({
        theme: 'horror',
        box: 'bottom',
        choices: 'list',
        effects: '',
        sheer: '',
      });
      mount({ ...story, look: design({ theme: 'horror', effects: false }) });
      expect(root().dataset).not.toHaveProperty('effects');
      expect(root().dataset).not.toHaveProperty('sheer');
    });

    it('puts the box beside whoever speaks', () => {
      begin({ ...story, look: design({ theme: 'noir' }) });
      next();
      expect(get('novel-line').dataset).toMatchObject({
        speaker: 'left',
        beside: 'right',
      });
      next();
      expect(get('novel-line').dataset).toMatchObject({
        speaker: 'right',
        beside: 'left',
      });
    });

    it('has the choices in the box or over the picture', () => {
      const inBox = (choices: NovelLook['choices']) => {
        begin({ ...story, look: design({ choices }) });
        next();
        next();
        return get('novel-line').contains(get('novel-menu'));
      };
      expect(inBox('list')).toBe(true);
      expect(inBox('row')).toBe(true);
      expect(inBox('screen')).toBe(false);
    });

    it('can show a line at once, whatever the speed', () => {
      const typing = (words: NovelLook['words']) => {
        begin(
          { ...story, look: design({ words }) },
          { storage: reader({ speed: 'slow' }) }
        );
        next();
        return root().classList.contains('is-typing');
      };
      expect(typing('typed')).toBe(true);
      expect(typing('whole')).toBe(false);
    });

    it("marks the reader's own lines on the page", () => {
      begin({
        ...story,
        protagonist: 'name:finch',
        look: design({ theme: 'chat' }),
      });
      next();
      next();
      const own = [...root().querySelectorAll('.is-you')];
      expect(own.map(entry => entry.textContent)).toEqual(['FinchNo.']);
    });
  });

  it('scrolls to a picture again once it has its height', () => {
    const { story } = novel({ a: [p('One'), picture, p('Two')] });
    begin(story, { storage: reader({ layout: 'scroll' }) });
    next();
    next();
    const scrolled = vi.mocked(Element.prototype.scrollIntoView);
    const image = root().querySelector('.is-picture img')!;
    scrolled.mockClear();
    image.dispatchEvent(new Event('load'));
    expect(scrolled).toHaveBeenCalledTimes(1);
    // Not when the reader has looked elsewhere in the meantime.
    root().querySelector('.vn-scroll')?.dispatchEvent(new Event('wheel'));
    image.dispatchEvent(new Event('load'));
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it('shows the beginning of a paragraph longer than the screen', () => {
    begin(walk, { storage: reader({ layout: 'scroll' }) });
    const view = root().querySelector('.vn-scroll')!;
    vi.spyOn(view, 'clientHeight', 'get').mockReturnValue(400);
    const foot = root().querySelector('.vn-scroll__foot')!;
    vi.spyOn(foot, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 900, 300, 40)
    );
    const scrolled = vi.mocked(Element.prototype.scrollIntoView);
    scrolled.mockClear();
    next();
    expect(scrolled).toHaveBeenCalledWith(
      expect.objectContaining({ block: 'start' })
    );
  });
});
