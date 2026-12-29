/**
 * The visual novel player: plain DOM, no framework, so the same code runs in
 * the designer's preview and inside an exported page.
 *
 * It draws one {@link Frame} of a {@link ReadingSession} at a time, either
 * as a stage (one line over a backdrop) or as a page that scrolls.
 */
import {
  countWords,
  inkOn,
  isReadable,
  labelInkOn,
  type MenuOption,
  NOVEL_FONTS,
  plainText,
  readableOn,
  type StageSide,
  type Story,
  type StoryText,
} from '@inkweld/visual-novel';

import { button, el, icon, type IconName } from './dom';
import { fontStack } from './fonts';
import { choiceOf, openPanel, type PanelHandle } from './panels';
import {
  type Frame,
  type LogEntry,
  ReadingSession,
  revisionOf,
} from './session';
import {
  type ReaderSettings,
  readSettings,
  saveSetting,
  TEXT_SIZES,
  TEXT_SPEEDS,
} from './settings';
import { renderText, Typewriter } from './text';
import { fill, type PlayerOptions, type PlayerStart } from './types';
import { StoryWording } from './words';

const TOAST_MS = 2800;
const FADE_MS = 900;
/** What the bar covers of the scrolling page. */
const BAR_PX = 72;
/** Reading time while the story plays by itself. */
const AUTOPLAY_BASE_MS = 1200;
const AUTOPLAY_WORD_MS = 260;

/** Pointer travel, in pixels, that marks words rather than turning the page. */
const DRAG_PX = 6;

/** Below this the words need a glow, to be read over what shines through. */
const SHEER_PERCENT = 70;

/** What the stage gives the whole page to. */
const CARDS = new Set(['chapter', 'picture', 'end', 'stuck']);

export interface PlayerHandle {
  /** Start again from a place in the story. */
  play(start: PlayerStart): void;
  toTitle(): void;
  /** Whether the reader is past the title screen. */
  readonly inStory: boolean;
  destroy(): void;
}

/** Put a player for `story` into `host`. */
export function mountPlayer(
  host: HTMLElement | ShadowRoot,
  story: Story,
  options: PlayerOptions
): PlayerHandle {
  return new Player(host, story, options);
}

class Player implements PlayerHandle {
  private readonly session: ReadingSession;
  private readonly settings: ReaderSettings;
  private readonly wording: StoryWording;
  private readonly typewriter = new Typewriter();

  private readonly root: HTMLElement;
  private readonly scene = el('div', { class: 'vn-scene' });
  private readonly actors = el('div', { class: 'vn-actors' });
  private readonly page = el('div', { class: 'vn-page' });
  private readonly chapterName = el('span', { class: 'vn-bar__title' });
  private readonly backButton: HTMLButtonElement;
  private readonly bar: HTMLElement;
  private readonly toasts = el('div', {
    class: 'vn-toasts',
    role: 'status',
    'data-testid': 'novel-changes',
  });
  /** What is said, for screen readers: the page itself fills in slowly. */
  private readonly spoken = el('div', {
    class: 'vn-hidden',
    'aria-live': 'polite',
  });

  private panel: PanelHandle | null = null;
  /** The scrolling view's list, and how many log entries are in it. */
  private scroll: {
    list: HTMLElement;
    foot: HTMLElement;
    count: number;
    /** The reader has moved the page since the last step. */
    moved: boolean;
  } | null = null;
  /** Where the pointer went down. */
  private pressedAt = { x: 0, y: 0 };
  private background: string | null = null;
  private autoplayTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly keys: Document | HTMLElement;

  constructor(
    host: HTMLElement | ShadowRoot,
    private readonly story: Story,
    private readonly options: PlayerOptions
  ) {
    const { strings } = options;
    const storage = options.storage ?? null;
    this.session = new ReadingSession(story, revisionOf(story), storage);
    this.wording = new StoryWording(story, strings);
    this.settings = readSettings(
      storage,
      story.look.layout,
      prefersReducedMotion()
    );

    this.backButton = this.barButton('back', strings.back, () => this.back());
    this.bar = el(
      'header',
      { class: 'vn-bar' },
      this.chapterName,
      this.backButton,
      this.barButton('log', strings.log, () => this.openLog()),
      story.variables.some(variable => variable.shown)
        ? this.barButton('state', strings.state, () => this.openState())
        : null,
      this.barButton('settings', strings.settings, () => this.openSettings())
    );
    this.root = el(
      'div',
      {
        class: 'vn',
        lang: options.lang,
        role: 'group',
        'aria-label': story.title,
        tabindex: '-1',
        'data-theme': story.look.theme,
        'data-box': story.look.boxPosition,
        'data-choices': story.look.choices,
        'data-sheer': story.look.boxOpacity < SHEER_PERCENT ? '' : null,
        'data-effects': story.look.effects ? '' : null,
        'data-testid': 'novel-player',
      },
      this.scene,
      this.actors,
      this.page,
      this.bar,
      this.toasts,
      this.spoken
    );
    this.applyDesign();
    this.applySettings();
    host.append(this.root);

    // The words and the stage above them; not the bar or an open panel.
    this.root.addEventListener('pointerdown', this.onPointerDown);
    this.page.addEventListener('click', this.onPageClick);
    this.actors.addEventListener('click', this.onPageClick);
    this.keys = options.keys ?? this.root;
    this.keys.addEventListener('keydown', this.onKey);
    document.addEventListener('visibilitychange', this.onVisibility);

    if (options.startAt) this.play(options.startAt);
    else this.toTitle();
    if (options.resume) this.resume();
  }

  // ── What the page can ask for ───────────────────────────────────────

  play(start: PlayerStart): void {
    this.session.startAt(start);
    this.render(true);
  }

  toTitle(): void {
    this.leave();
    this.root.dataset['screen'] = 'title';
    this.root.dataset['view'] = 'title';
    this.setBackground(this.story.cover);
    const { strings } = this.options;
    const { story } = this;
    const playable = story.chapters.length > 0;
    const canContinue = playable && this.session.hasSave;
    const start = button(
      {
        class: `vn-button${canContinue ? '' : ' is-main'}`,
        'data-testid': 'novel-start',
      },
      () => this.begin(),
      canContinue ? strings.startOver : strings.start
    );
    this.page.replaceChildren(
      el(
        'div',
        { class: 'vn-title' },
        el('h1', {}, story.title),
        story.subtitle && el('p', { class: 'vn-title__sub' }, story.subtitle),
        story.author && el('p', { class: 'vn-title__author' }, story.author),
        playable
          ? el(
              'div',
              { class: 'vn-title__actions' },
              canContinue &&
                button(
                  {
                    class: 'vn-button is-main',
                    'data-testid': 'novel-continue',
                  },
                  () => this.resume(),
                  strings.continue
                ),
              start
            )
          : el('p', {}, strings.empty)
      )
    );
  }

  destroy(): void {
    this.leave();
    this.keys.removeEventListener('keydown', this.onKey);
    document.removeEventListener('visibilitychange', this.onVisibility);
    for (const timer of this.timers) clearTimeout(timer);
    this.root.remove();
  }

  // ── Moving through the story ────────────────────────────────────────

  /** Ask the reader for what the story wants to know, then start. */
  private begin(): void {
    const questions = this.story.variables.filter(variable => variable.ask);
    if (questions.length === 0) {
      this.start({});
      return;
    }
    const inputs = questions.map(({ name, label, initial }) => {
      const input = el('input', {
        type: 'text',
        name,
        value: String(initial),
        maxlength: '60',
        autocomplete: 'off',
        'data-testid': 'novel-answer',
      });
      return { name, input, field: el('label', {}, label || name, input) };
    });
    const form = el(
      'form',
      { class: 'vn-ask' },
      ...inputs.map(({ field }) => field),
      el(
        'button',
        {
          type: 'submit',
          class: 'vn-button is-main',
          'data-testid': 'novel-begin',
        },
        this.options.strings.begin
      )
    );
    form.addEventListener('submit', event => {
      event.preventDefault();
      this.start(
        Object.fromEntries(
          inputs.map(({ name, input }) => [
            name,
            input.value.trim() || input.defaultValue,
          ])
        )
      );
    });
    this.root.dataset['screen'] = 'ask';
    this.page.replaceChildren(form);
    inputs[0].input.focus();
    inputs[0].input.select();
  }

  private start(answers: Record<string, string>): void {
    this.session.start(answers);
    this.render(true);
  }

  private resume(): void {
    if (this.session.resume()) this.render(true, true);
  }

  /** The reader wants to go on: finish the line first if it is not done. */
  private next(): void {
    if (this.typewriter.running) {
      this.typewriter.finish();
      return;
    }
    const before = this.session.frame;
    this.session.advance();
    if (this.session.frame !== before) this.render();
  }

  private choose(option: MenuOption): void {
    if (!option.available) return;
    this.session.choose(option);
    this.render();
  }

  private back(): void {
    if (!this.session.canGoBack) return;
    this.session.back();
    this.render(false, true);
  }

  get inStory(): boolean {
    return this.root.dataset['screen'] === 'story';
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.pressedAt = { x: event.clientX, y: event.clientY };
  };

  private readonly onPageClick = (event: MouseEvent): void => {
    if (!this.inStory || this.panel) return;
    const target = event.target as Element;
    if (target.closest('button, a, input')) return;
    const selection = globalThis.getSelection();
    if (selection?.toString()) {
      // Selecting words is not turning the page. The browser also selects a
      // word when somebody clicks twice quickly, which is only impatience.
      const { x, y } = this.pressedAt;
      const travel = Math.hypot(event.clientX - x, event.clientY - y);
      if (travel > DRAG_PX) return;
      selection.removeAllRanges();
    }
    this.next();
  };

  /** Nobody is reading in a hidden tab, so the story waits there. */
  private readonly onVisibility = (): void => {
    clearTimeout(this.autoplayTimer);
    const { frame } = this.session;
    if (frame && this.inStory && !this.typewriter.running) {
      this.planAutoplay(frame);
    }
  };

  private readonly onKey = (event: Event): void => {
    if (!(event instanceof KeyboardEvent)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape' && this.panel) {
      event.preventDefault();
      this.panel.close();
      return;
    }
    if (!this.inStory || this.panel) return;
    // Inside a shadow root the event's own target is the host.
    const target = event.composedPath()[0];
    const onButton = target instanceof HTMLButtonElement;
    // A number held down would also pick from the menus that come next.
    if (event.repeat && /^\d$/.test(event.key)) return;
    const handled = this.handleKey(event.key, onButton);
    if (handled) event.preventDefault();
  };

  private handleKey(key: string, onButton: boolean): boolean {
    switch (key) {
      case ' ':
      case 'Enter':
        if (onButton) return false;
        this.next();
        return true;
      case 'ArrowRight':
        this.next();
        return true;
      case 'ArrowLeft':
      case 'Backspace':
        this.back();
        return true;
      case 'ArrowDown':
      case 'ArrowUp':
        return this.moveFocus(key === 'ArrowDown' ? 1 : -1);
      case 'l':
        this.openLog();
        return true;
      default:
        return this.pickByNumber(key);
    }
  }

  private pickByNumber(key: string): boolean {
    const option = /^[1-9]$/.test(key)
      ? this.session.frame?.menu?.[Number(key) - 1]
      : undefined;
    if (!option) return false;
    if (this.typewriter.running) this.typewriter.finish();
    this.choose(option);
    return true;
  }

  private moveFocus(by: 1 | -1): boolean {
    const options = Array.from(
      this.page.querySelectorAll<HTMLElement>('.vn-choice:not([aria-disabled])')
    );
    if (options.length === 0 || this.typewriter.running) return false;
    const root = this.root.getRootNode() as Document | ShadowRoot;
    const current = options.indexOf(root.activeElement as HTMLElement);
    // With none focused, down goes to the first and up to the last.
    const from = current === -1 && by === -1 ? 0 : current;
    options[(from + by + options.length) % options.length].focus();
    return true;
  }

  // ── Drawing ─────────────────────────────────────────────────────────

  /** Stop everything that belongs to what is on the page now. */
  private leave(): void {
    // Closing a panel lets the story play on by itself, so it comes first.
    this.panel?.close();
    clearTimeout(this.autoplayTimer);
    this.typewriter.stop();
    this.scroll = null;
    this.actors.replaceChildren();
    this.toasts.replaceChildren();
    this.page.replaceChildren();
  }

  /** `afresh`: draw everything anew. `settled`: show words at once. */
  private render(afresh = false, settled = false): void {
    const { frame } = this.session;
    if (!frame) return;
    if (afresh) this.leave();
    clearTimeout(this.autoplayTimer);
    this.typewriter.stop();
    this.root.dataset['screen'] = 'story';
    this.chapterName.textContent = this.session.chapterTitle;
    this.backButton.disabled = !this.session.canGoBack;
    this.setBackground(frame.state.background);
    const words =
      this.settings.layout === 'stage'
        ? this.drawStage(frame)
        : this.drawScroll(frame, afresh);
    // Settled: the reader has been here before, so nothing has just changed.
    if (!settled) this.showChanges(frame);
    this.speak(frame);
    this.focusPage();
    this.options.onState?.(frame.state);
    this.typeOut(words, frame, settled || (afresh && this.scroll !== null));
  }

  /** Focus what scrolls, so that the keys for that work. */
  private focusPage(): void {
    const target = this.page.querySelector<HTMLElement>(
      '.vn-scroll, .vn-box__body'
    );
    (target ?? this.root).focus({ preventScroll: true });
  }

  private typeOut(
    words: HTMLElement | null,
    frame: Frame,
    atOnce: boolean
  ): void {
    const { speed } = this.settings;
    const menu = this.page.querySelector<HTMLElement>('.vn-menu');
    const done = () => {
      menu?.removeAttribute('inert');
      this.root.classList.remove('is-typing');
      this.planAutoplay(frame);
    };
    const whole = this.story.look.words === 'whole';
    if (!words || atOnce || whole || speed === 'instant') {
      done();
      return;
    }
    menu?.setAttribute('inert', '');
    this.root.classList.add('is-typing');
    this.typewriter.type(words, speed, done);
  }

  private planAutoplay(frame: Frame): void {
    // Words can finish behind a panel; closing it plans the next page.
    if (this.panel || document.hidden) return;
    if (!this.settings.autoplay || frame.menu || this.session.isOver) return;
    const words =
      frame.moment && 'text' in frame.moment
        ? countWords(plainText(frame.moment.text))
        : 4;
    this.autoplayTimer = setTimeout(
      () => this.next(),
      AUTOPLAY_BASE_MS + words * AUTOPLAY_WORD_MS
    );
  }

  /** One moment at a time. Returns the words to type out, if any. */
  private drawStage(frame: Frame): HTMLElement | null {
    const { moment, menu } = frame;
    this.scroll = null;
    const isCard = CARDS.has(moment?.type ?? 'menu');
    this.root.dataset['view'] = isCard ? 'card' : 'line';
    this.drawActors(frame);
    if (moment?.type === 'chapter') {
      this.page.replaceChildren(
        el(
          'div',
          { class: 'vn-card', 'data-testid': 'novel-chapter' },
          ...this.chapterHeading(moment.number, moment.title)
        ),
        this.nextButton()
      );
      return null;
    }
    if (moment?.type === 'picture') {
      this.page.replaceChildren(
        el('figure', { class: 'vn-picture' }, this.picture(moment)),
        this.nextButton()
      );
      return null;
    }
    if (moment?.type === 'end' || moment?.type === 'stuck') {
      this.page.replaceChildren(this.ending(moment));
      return null;
    }
    const shown = moment ?? this.lastWords();
    const words = shown ? this.wordsOf(shown.text) : null;
    const options = menu && this.menu(menu);
    const inBox = this.story.look.choices !== 'screen';
    this.page.replaceChildren(
      el(
        'div',
        {
          class: `vn-box is-${shown?.type ?? 'menu'}`,
          'data-testid': 'novel-line',
          ...this.besideWhom(frame),
        },
        shown?.type === 'line' && this.speakerName(shown),
        el(
          'div',
          { class: 'vn-box__body', tabindex: '-1' },
          words,
          inBox ? options : null
        ),
        menu ? null : this.nextButton()
      ),
      ...(options && !inBox ? [options] : [])
    );
    return moment ? words : null;
  }

  /** The side of whoever speaks, and the side that leaves for the box. */
  private besideWhom({ state, moment }: Frame): Record<string, string | null> {
    const { left, right } = state.stage;
    const speaking = moment?.type === 'line' ? moment.speaker : null;
    let speaker: StageSide | null = null;
    if (speaking && left?.speaker === speaking) speaker = 'left';
    if (speaking && right?.speaker === speaking) speaker = 'right';
    const covered = speaker ?? (left && !right ? 'left' : 'right');
    return {
      'data-speaker': speaker,
      'data-beside': covered === 'left' ? 'right' : 'left',
    };
  }

  /**
   * What was said before a menu that comes on its own, such as one the reader
   * returns to: it stays in view, so that the box is not empty.
   */
  private lastWords(): Extract<
    LogEntry,
    { type: 'line' | 'narration' }
  > | null {
    const { log } = this.session;
    for (let index = log.length - 1; index >= 0; index--) {
      const entry = log[index];
      if (entry.type === 'line' || entry.type === 'narration') return entry;
      if (entry.type !== 'picked') break;
    }
    return null;
  }

  /** Put an empty page on the screen, for the log and what comes below it. */
  private emptyScroll(): NonNullable<typeof this.scroll> {
    const list = el('div', { class: 'vn-scroll__log' });
    const foot = el('div', { class: 'vn-scroll__foot' });
    const view = el('div', { class: 'vn-scroll', tabindex: '-1' }, list, foot);
    const drawn = { list, foot, count: 0, moved: false };
    for (const type of ['wheel', 'touchmove', 'keydown']) {
      view.addEventListener(type, () => (drawn.moved = true), {
        passive: true,
      });
    }
    this.page.replaceChildren(view);
    return drawn;
  }

  /**
   * The first entry to read now, when `shown` of them were on the page. Going
   * back adds nothing: then it is the last, as it is on a page drawn afresh,
   * together with the chapter it opens.
   */
  private firstToRead(shown: number, afresh: boolean): number {
    const { log } = this.session;
    const last = log.length - 1;
    if (!afresh) return Math.min(shown, last);
    return log[last - 1]?.type === 'chapter' ? last - 1 : last;
  }

  private drawScroll(frame: Frame, afresh: boolean): HTMLElement | null {
    this.actors.replaceChildren();
    this.root.dataset['view'] = 'page';
    if (!this.scroll || afresh) this.scroll = this.emptyScroll();
    const { scroll } = this;
    scroll.moved = false;
    const log = this.session.log;
    while (scroll.count > log.length) {
      scroll.list.lastElementChild?.remove();
      scroll.count--;
    }
    const added = scroll.count;
    for (; scroll.count < log.length; scroll.count++) {
      scroll.list.append(this.logEntry(log, scroll.count));
    }
    for (const entry of scroll.list.children) {
      entry.classList.remove('is-now');
    }
    const now = this.firstToRead(added, afresh);
    for (const entry of Array.from(scroll.list.children).slice(now)) {
      entry.classList.add('is-now');
    }
    const { moment, menu } = frame;
    if (moment?.type === 'end' || moment?.type === 'stuck') {
      scroll.foot.replaceChildren(this.ending(moment));
    } else {
      scroll.foot.replaceChildren(menu ? this.menu(menu) : this.nextButton());
    }
    const last = scroll.list.lastElementChild;
    const newest = afresh ? now : added;
    // The entry of an ending is not drawn: its words stand in the foot.
    const first =
      log[newest]?.type === 'end'
        ? scroll.foot
        : (scroll.list.children[newest] ?? null);
    this.scrollToNow(first, afresh);
    // A picture has no height until it is there.
    last?.querySelector('.is-picture > img')?.addEventListener('load', () => {
      const isCurrent = this.scroll === scroll && scroll.count === log.length;
      if (isCurrent && !scroll.moved) this.scrollToNow(first, afresh);
    });
    return frame.moment && added < log.length
      ? (last?.querySelector<HTMLElement>('.vn-words') ?? null)
      : null;
  }

  /** Bring what is new into view: all of it, or its beginning if it is long. */
  private scrollToNow(first: Element | null, atOnce: boolean): void {
    if (!this.scroll) return;
    const { list, foot } = this.scroll;
    const behavior = atOnce || prefersReducedMotion() ? 'auto' : 'smooth';
    const room = (list.parentElement?.clientHeight ?? 0) - BAR_PX;
    const height =
      first &&
      foot.getBoundingClientRect().bottom - first.getBoundingClientRect().top;
    if (height && height > room) {
      first.scrollIntoView({ block: 'start', behavior });
    } else {
      foot.scrollIntoView({ block: 'end', behavior });
    }
  }

  /** A picture of the story, or its description when it can't be had. */
  private picture({ src, alt }: { src: string; alt: string }): HTMLElement {
    const url = this.image(src);
    return url
      ? el('img', { src: url, alt })
      : el('p', { class: 'vn-words' }, alt);
  }

  /** An entry of the log; the name is left out while the speaker stays. */
  private logEntry(log: readonly LogEntry[], index: number): HTMLElement {
    const entry = log[index];
    const previous = log[index - 1];
    switch (entry.type) {
      case 'chapter':
        return el(
          'div',
          { class: 'vn-entry is-chapter' },
          ...this.chapterHeading(entry.number, entry.title)
        );
      case 'line': {
        const same =
          previous?.type === 'line' && previous.speaker === entry.speaker;
        const own = entry.speaker === this.story.protagonist;
        const kind = `is-line${same ? ' is-same' : ''}${own ? ' is-you' : ''}`;
        return el(
          'div',
          { class: `vn-entry ${kind}` },
          same ? null : this.speakerName(entry, true),
          this.wordsOf(entry.text)
        );
      }
      case 'narration':
      case 'heading':
        return el(
          'div',
          { class: `vn-entry is-${entry.type}` },
          this.wordsOf(entry.text)
        );
      case 'picture':
        return el(
          'figure',
          { class: 'vn-entry is-picture' },
          this.picture(entry)
        );
      case 'picked':
        return el(
          'div',
          { class: 'vn-entry is-picked' },
          this.protagonistName(),
          this.wordsOf(entry.text)
        );
      default:
        return el('div', { class: 'vn-entry is-end' });
    }
  }

  private wordsOf(text: StoryText): HTMLElement {
    return el('p', { class: 'vn-words' }, renderText(text));
  }

  private chapterHeading(number: number, title: string): HTMLElement[] {
    const count = fill(this.options.strings.chapter, { number });
    // Neither "Chapter 1: Chapter 1" nor a number for an only chapter.
    const repeats = title.toLowerCase().startsWith(count.toLowerCase());
    const isNumbered = !repeats && this.story.chapters.length > 1;
    return [
      ...(isNumbered ? [el('p', { class: 'vn-card__count' }, count)] : []),
      el('h2', {}, title),
    ];
  }

  private speakerName(
    line: Extract<LogEntry, { type: 'line' }>,
    withFace = false
  ): HTMLElement {
    const { strings } = this.options;
    const member = this.story.cast[line.speaker];
    const manner = [
      line.unseen === 'os' && strings.offscreen,
      line.unseen === 'vo' && strings.voiceover,
      // The name of an expression is only there to pick its picture.
      !isExpression(member, line.note) && line.note,
    ].filter(Boolean);
    const name = el(
      'div',
      { class: 'vn-name' },
      withFace && member ? this.face(member.portrait) : null,
      el('span', {}, member?.name ?? ''),
      manner.length > 0 &&
        el('span', { class: 'vn-name__how' }, manner.join(', '))
    );
    if (member) this.setSpeaker(name, member.color);
    return name;
  }

  /** A small round picture, closer in on one that shows more than a face. */
  private face(reference: string): HTMLElement | null {
    const url = this.image(reference);
    if (!url) return null;
    const image = el('img', { src: url, alt: '' });
    image.addEventListener('load', () => {
      const isTall = image.naturalHeight > image.naturalWidth * 1.2;
      image.classList.toggle('is-tall', isTall);
    });
    return el('span', { class: 'vn-face' }, image);
  }

  private protagonistName(): HTMLElement | null {
    const member = this.story.cast[this.story.protagonist];
    if (!member) return null;
    const name = el('div', { class: 'vn-name' }, member.name);
    this.setSpeaker(name, member.color);
    return name;
  }

  private menu(options: MenuOption[]): HTMLElement {
    const { strings } = this.options;
    const items = options.map((option, index) => {
      const needs = this.wording.requirement(option.when);
      const choice = button(
        {
          class: `vn-choice${option.picked ? ' is-picked' : ''}`,
          // Greyed out rather than disabled, so that it can still be read.
          'aria-disabled': option.available ? null : 'true',
          title: option.available ? null : strings.unavailable,
          'data-testid': 'novel-choice',
        },
        // The second half of a double click belongs to what was there before.
        event => event.detail < 2 && this.choose(option),
        el('span', { class: 'vn-choice__number' }, String(index + 1)),
        el(
          'span',
          {},
          needs && el('span', { class: 'vn-choice__needs' }, `[${needs}]`),
          renderText(option.text)
        )
      );
      return el('li', {}, choice);
    });
    return el(
      'ol',
      {
        class: 'vn-menu',
        'aria-label': strings.choices,
        'data-testid': 'novel-menu',
      },
      ...items
    );
  }

  private nextButton(): HTMLElement {
    return button(
      { class: 'vn-next', 'data-testid': 'novel-next' },
      () => this.next(),
      this.options.strings.next
    );
  }

  private ending(
    moment: Extract<LogEntry, { type: 'end' | 'stuck' }>
  ): HTMLElement {
    const { strings } = this.options;
    const stuck = moment.type === 'stuck';
    const name = stuck ? undefined : moment.label;
    return el(
      'div',
      { class: 'vn-card is-end', 'data-testid': 'novel-end' },
      stuck ? el('p', {}, strings.stuck) : null,
      name ? el('p', { class: 'vn-card__count' }, strings.ending) : null,
      stuck ? null : el('h2', {}, name || strings.theEnd),
      el(
        'div',
        { class: 'vn-title__actions' },
        button(
          { class: 'vn-button is-main', 'data-testid': 'novel-again' },
          () => this.toTitle(),
          strings.playAgain
        ),
        this.session.canGoBack
          ? button({ class: 'vn-button' }, () => this.back(), strings.back)
          : null
      )
    );
  }

  private drawActors({ state, moment }: Frame): void {
    const speaking = moment?.type === 'line' ? moment.speaker : null;
    const hidden =
      moment?.type === 'chapter' ||
      moment?.type === 'picture' ||
      this.session.isOver;
    for (const side of ['left', 'right'] as StageSide[]) {
      const actor = hidden ? undefined : state.stage[side];
      let image = this.actors.querySelector<HTMLImageElement>(`.is-${side}`);
      const src = actor ? this.image(actor.image) : '';
      if (!actor || !src) {
        image?.remove();
        continue;
      }
      if (image?.dataset['speaker'] !== actor.speaker) {
        image?.remove();
        image = this.actorImage(side, actor.speaker);
      }
      if (image.getAttribute('src') !== src) image.src = src;
      image.classList.toggle(
        'is-quiet',
        speaking !== null && speaking !== actor.speaker
      );
    }
  }

  private actorImage(side: StageSide, speaker: string): HTMLImageElement {
    const image = el('img', {
      class: `vn-actor is-${side}`,
      alt: '',
      'data-speaker': speaker,
    });
    image.addEventListener('load', () => {
      image.classList.toggle('is-cutout', isCutOut(image));
    });
    this.actors.append(image);
    return image;
  }

  private setBackground(reference: string): void {
    if (reference === this.background) return;
    this.background = reference;
    const old = Array.from(this.scene.children);
    for (const layer of old) layer.classList.add('is-leaving');
    this.later(FADE_MS, () => old.forEach(layer => layer.remove()));
    const src = this.image(reference);
    this.root.classList.toggle('has-backdrop', !!src);
    if (src)
      this.scene.append(el('img', { class: 'vn-backdrop', src, alt: '' }));
  }

  /** What to load for a picture; empty when there is none. */
  private image(reference: string): string {
    if (!reference) return '';
    return this.options.image?.(reference) ?? reference;
  }

  private showChanges({ changes }: Frame): void {
    for (const change of changes) {
      const toast = el(
        'div',
        { class: 'vn-toast' },
        this.wording.change(change)
      );
      this.toasts.append(toast);
      this.later(TOAST_MS, () => toast.remove());
    }
  }

  /** Tell screen readers what has come, and that it can be answered. */
  private speak({ moment, menu }: Frame): void {
    const { choicesCount } = this.options.strings;
    const parts = [
      moment && this.inWords(moment),
      menu && fill(choicesCount, { count: menu.length }),
    ];
    this.spoken.replaceChildren(
      ...parts.filter(Boolean).map(part => el('p', {}, part))
    );
  }

  private inWords(moment: LogEntry): string {
    const { strings } = this.options;
    switch (moment.type) {
      case 'chapter':
        return this.chapterHeading(moment.number, moment.title)
          .map(line => line.textContent)
          .join(': ');
      case 'line':
        return [this.story.cast[moment.speaker]?.name, plainText(moment.text)]
          .filter(Boolean)
          .join(': ');
      case 'picture':
        return moment.alt;
      case 'end':
        return moment.label
          ? `${strings.ending}: ${moment.label}`
          : strings.theEnd;
      case 'stuck':
        return strings.stuck;
      default:
        return plainText(moment.text);
    }
  }

  private later(delay: number, run: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      run();
    }, delay);
    this.timers.add(timer);
  }

  // ── Panels ──────────────────────────────────────────────────────────

  private barButton(
    name: IconName,
    label: string,
    onClick: () => void
  ): HTMLButtonElement {
    return button(
      { 'aria-label': label, title: label, 'data-testid': `novel-${name}` },
      onClick,
      icon(name)
    );
  }

  private open(title: string, ...content: Node[]): void {
    this.panel?.close();
    clearTimeout(this.autoplayTimer);
    this.panel = openPanel(
      this.root,
      { title, close: this.options.strings.close },
      content,
      () => {
        this.panel = null;
        this.focusPage();
        const { frame } = this.session;
        if (frame && this.inStory && !this.typewriter.running) {
          this.planAutoplay(frame);
        }
      }
    );
  }

  private openLog(): void {
    const { log } = this.session;
    const list = el('div', { class: 'vn-scroll__log' });
    log.forEach((_, index) => list.append(this.logEntry(log, index)));
    this.open(this.options.strings.log, list);
    // The last entry can be an ending, which has no height to scroll to.
    const body = list.parentElement;
    if (body) body.scrollTop = body.scrollHeight;
  }

  private openState(): void {
    const variables = this.session.engine.state.variables;
    const rows = this.wording
      .rows(variables)
      .map(([label, value]) =>
        el('div', {}, el('dt', {}, label), el('dd', {}, value))
      );
    this.open(
      this.options.strings.state,
      el('dl', { class: 'vn-state' }, ...rows)
    );
  }

  private openSettings(): void {
    const { strings } = this.options;
    const { settings } = this;
    this.open(
      strings.settings,
      choiceOf(
        strings.view,
        { stage: strings.stageView, scroll: strings.scrollView },
        settings.layout,
        value => this.set('layout', value)
      ),
      choiceOf(
        strings.textSpeed,
        optionsOf(TEXT_SPEEDS, strings),
        settings.speed,
        value => this.set('speed', value)
      ),
      choiceOf(
        strings.textSize,
        optionsOf(TEXT_SIZES, strings),
        settings.size,
        value => this.set('size', value)
      ),
      choiceOf(
        strings.autoplay,
        { off: strings.off, on: strings.on },
        settings.autoplay ? 'on' : 'off',
        value => (settings.autoplay = value === 'on')
      ),
      el('p', { class: 'vn-panel__hint' }, strings.keys),
      button(
        { class: 'vn-button', 'data-testid': 'novel-to-title' },
        () => this.toTitle(),
        strings.toTitle
      )
    );
  }

  private set<K extends keyof ReaderSettings>(
    key: K,
    value: ReaderSettings[K]
  ): void {
    this.settings[key] = value;
    saveSetting(this.options.storage ?? null, key, value);
    this.applySettings();
    if (key !== 'layout' || !this.inStory) return;
    // Draw the other view behind the panel, which stays open.
    const { frame } = this.session;
    this.typewriter.stop();
    this.root.classList.remove('is-typing');
    if (!frame) return;
    if (value === 'stage') this.drawStage(frame);
    else this.drawScroll(frame, true);
  }

  /** Hand the style sheet the colours and typefaces of the story. */
  private applyDesign(): void {
    const { look } = this.story;
    const { accent, second, boxColor, pageColor, textColor } = look;
    const text = NOVEL_FONTS[look.textFont];
    const title = NOVEL_FONTS[look.titleFont];
    this.setProperties(this.root, {
      page: pageColor,
      'page-ink': isReadable(textColor, pageColor)
        ? textColor
        : inkOn(pageColor),
      'box-color': boxColor,
      'box-ink': textColor,
      'box-opacity': `${look.boxOpacity}%`,
      accent,
      'on-accent': labelInkOn(accent),
      'accent-on-page': readableOn(accent, pageColor),
      'accent-on-box': readableOn(accent, boxColor),
      second,
      'on-second': labelInkOn(second),
      'second-on-page': readableOn(second, pageColor),
      'text-font': fontStack(look.textFont),
      'text-scale': String(text.scale),
      'title-font': fontStack(look.titleFont),
      'title-scale': String(title.scale),
    });
  }

  /** A speaker's colour, and versions of it for words in that colour. */
  private setSpeaker(name: HTMLElement, color: string): void {
    const { boxColor, pageColor } = this.story.look;
    this.setProperties(name, {
      speaker: color,
      'on-speaker': labelInkOn(color),
      'speaker-on-box': readableOn(color, boxColor),
      'speaker-on-page': readableOn(color, pageColor),
    });
  }

  private setProperties(
    { style }: HTMLElement,
    values: Record<string, string>
  ): void {
    for (const [name, value] of Object.entries(values)) {
      style.setProperty(`--vn-${name}`, value);
    }
  }

  private applySettings(): void {
    this.root.dataset['layout'] = this.settings.layout;
    this.root.dataset['size'] = this.settings.size;
  }
}

function prefersReducedMotion(): boolean {
  return (
    globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  );
}

function optionsOf<T extends string>(
  names: readonly T[],
  strings: Record<T, string>
): Record<T, string> {
  return Object.fromEntries(names.map(name => [name, strings[name]])) as Record<
    T,
    string
  >;
}

/**
 * Whether a portrait has a see-through background: such a figure stands on
 * the stage, while a photo or painting is hung as a card.
 */
function isCutOut(image: HTMLImageElement): boolean {
  try {
    const size = 24;
    const canvas = el('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (!context) return false;
    context.drawImage(image, 0, 0, size, size);
    const { data } = context.getImageData(0, 0, size, 1);
    return data[3] < 32 && data[(size - 1) * 4 + 3] < 32;
  } catch {
    // An image from another site can't be looked at.
    return false;
  }
}

/** Whether a note is nothing more than the name of a member's expression. */
function isExpression(
  member: Story['cast'][string] | undefined,
  note: string | undefined
): boolean {
  const name = note?.trim().toLowerCase();
  return !!member?.expressions.some(
    expression => expression.name.trim().toLowerCase() === name
  );
}
