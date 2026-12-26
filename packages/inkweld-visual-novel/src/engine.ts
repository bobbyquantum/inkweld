/**
 * Plays a compiled {@link Story}.
 *
 * The engine only decides what comes next; it draws nothing and keeps
 * everything that can change in {@link StoryState}, which is plain JSON.
 * Saving, going back and testing from a given place are all "put this state
 * back".
 */
import { coerceValue, type NovelVariable } from './config';
import {
  applyEffect,
  evaluate,
  type Expression,
  parseCondition,
  parseEffects,
  type StoryScope,
  type StoryValue,
} from './expression';
import type { Story, StoryChapter, StoryChoice, StoryStep, StoryTarget, StoryText } from './story';

export type StageSide = 'left' | 'right';

/** Who is standing on a side, and in which of their pictures. */
export interface StageActor {
  speaker: string;
  image: string;
}

/** Where to go back to after a passage. */
interface Frame {
  chapter: number;
  /** The menu that led to the passage. */
  menu: number;
}

/** How things stood when a chapter began, before anything in it. */
export interface ChapterEntry {
  chapter: number;
  variables: Record<string, StoryValue>;
  seen: Record<string, number>;
}

export interface StoryState {
  chapter: number;
  /** Index of the next step to run. */
  step: number;
  /** Menus to come back to, in this chapter or in those that led to it. */
  stack: Frame[];
  /** The last menu shown in this chapter, for "back to the choices". */
  lastMenu: number | null;
  variables: Record<string, StoryValue>;
  /** Times each chapter (`chapterId`) and passage (`chapterId#id`) has been entered. */
  seen: Record<string, number>;
  /** Choices picked so far, as `chapterId/menu/choice`. */
  picked: Record<string, true>;
  background: string;
  stage: Partial<Record<StageSide, StageActor>>;
  /** The last chapter that was begun, to begin it again after a correction. */
  entry: ChapterEntry;
  ended: boolean;
}

export interface MenuOption {
  index: number;
  text: StoryText;
  /** `false` when shown but greyed out. */
  available: boolean;
  /** Picked before. */
  picked: boolean;
  /** Condition to describe to the reader, when there is one. */
  when?: string;
}

/** A variable the reader is told about. */
export interface VariableChange {
  name: string;
  from: StoryValue;
  to: StoryValue;
}

/** What to show the reader now. */
export type StoryMoment = (
  | { type: 'chapter'; number: number; title: string }
  | {
      type: 'line';
      speaker: string;
      text: StoryText;
      note?: string;
      unseen?: 'os' | 'vo';
    }
  | { type: 'narration'; text: StoryText }
  | { type: 'heading'; text: StoryText }
  | { type: 'picture'; src: string; alt: string }
  | { type: 'menu'; options: MenuOption[] }
  | { type: 'end'; label?: string }
  /** The story went round in circles without showing anything. */
  | { type: 'stuck' }
) & { changes?: VariableChange[] };

/** Steps without anything to show before the engine calls it a loop. */
const MAX_SILENT_STEPS = 5000;

type ConditionCache = Map<string, Expression | null>;

export class StoryEngine {
  private current: StoryState;
  private changes: VariableChange[] = [];
  private readonly conditions: ConditionCache = new Map();
  private readonly shown: Set<string>;

  constructor(
    readonly story: Story,
    private readonly random: () => number = Math.random,
  ) {
    this.current = initialState(story);
    this.shown = new Set(story.variables.filter((v) => v.shown).map((v) => v.name));
  }

  /** A copy of the state, to save or come back to. */
  get state(): StoryState {
    return copyState(this.current);
  }

  restore(state: StoryState): void {
    this.current = copyState(state);
    // A variable the novel has gained since the state was saved.
    const { variables } = initialState(this.story);
    this.current.variables = { ...variables, ...this.current.variables };
    this.changes = [];
  }

  /** Start over, with answers for the variables the reader is asked for. */
  start(answers: Record<string, string> = {}): StoryMoment {
    this.current = initialState(this.story);
    this.changes = [];
    for (const { name, type } of this.story.variables) {
      if (Object.hasOwn(answers, name)) {
        this.current.variables[name] = coerceValue(answers[name], type);
      }
    }
    return this.enterChapter(0);
  }

  /** Start at a chapter, or a passage in it, to try it out. */
  startAt(chapterId: string, passageId?: string): StoryMoment {
    this.current = initialState(this.story);
    this.changes = [];
    const chapter = this.story.chapters.findIndex((c) => c.id === chapterId);
    if (chapter === -1) return this.enterChapter(0);
    if (!passageId) return this.enterChapter(chapter);
    this.current.chapter = chapter;
    this.goToPassage(passageId);
    this.current.background = this.backgroundBefore(this.current.step);
    return this.advance();
  }

  /**
   * Begin a chapter again with the variables and history the reader brought
   * to it in an earlier version of the story, whose places mean nothing in
   * this one. What they did in the chapter doesn't count: they do it again.
   */
  resumeAt(chapterId: string, entry: ChapterEntry): StoryMoment {
    const fresh = initialState(this.story);
    for (const name of Object.keys(fresh.variables)) {
      if (Object.hasOwn(entry.variables, name)) {
        fresh.variables[name] = entry.variables[name];
      }
    }
    this.current = { ...fresh, seen: { ...entry.seen } };
    this.changes = [];
    const chapter = this.story.chapters.findIndex((c) => c.id === chapterId);
    return this.enterChapter(Math.max(0, chapter));
  }

  /** The backdrop last set above a step, for starting in mid-chapter. */
  private backgroundBefore(step: number): string {
    let src = '';
    for (const above of this.chapter?.steps.slice(0, step) ?? []) {
      if (above.type === 'background') src = above.src;
    }
    return src;
  }

  setVariable(name: string, value: StoryValue): void {
    this.current.variables[name] = value;
  }

  /** Run to the next thing to show. */
  advance(): StoryMoment {
    for (let count = 0; count < MAX_SILENT_STEPS; count++) {
      if (this.current.ended) return this.moment({ type: 'end' });
      const step = this.chapter?.steps[this.current.step];
      const moment = step ? this.run(step) : this.leaveSection();
      if (moment) return moment;
    }
    return this.moment({ type: 'stuck' });
  }

  /**
   * The menu that comes straight after the line being shown, if one does, so
   * the reader can see both at once. Otherwise nothing changes.
   */
  menuAhead(): StoryMoment | null {
    const before = this.state;
    const moment = this.advance();
    // A new scene on the way must not change the one the line is said in.
    if (moment.type === 'menu' && this.looksLike(before)) return moment;
    this.restore(before);
    return null;
  }

  /** Whether the reader sees the same backdrop and people as in `state`. */
  private looksLike({ background, stage }: StoryState): boolean {
    const { current } = this;
    return (
      background === current.background &&
      (['left', 'right'] as const).every(
        (side) =>
          stage[side]?.speaker === current.stage[side]?.speaker &&
          stage[side]?.image === current.stage[side]?.image,
      )
    );
  }

  /** Pick an option of the menu being shown. */
  choose(index: number): StoryMoment {
    const menu = this.current.lastMenu;
    const step = menu === null ? undefined : this.chapter?.steps[menu];
    const choice = step?.type === 'menu' ? step.choices[index] : undefined;
    if (menu === null || !choice) return this.advance();
    this.current.picked[this.choiceKey(menu, index)] = true;
    if (choice.effects) this.apply(choice.effects);
    return this.follow(choice.target, { chapter: this.current.chapter, menu }) ?? this.advance();
  }

  /** Whether a condition holds now. A blank or broken one does. */
  holds(when: string | undefined): boolean {
    if (!when) return true;
    let expression = this.conditions.get(when);
    if (expression === undefined) {
      const parsed = parseCondition(when);
      expression = parsed.ok ? parsed.value : null;
      this.conditions.set(when, expression);
    }
    return !expression || Boolean(evaluate(expression, this.scope));
  }

  private get chapter(): StoryChapter | undefined {
    return this.story.chapters[this.current.chapter];
  }

  private readonly scope: StoryScope = {
    get: (name) =>
      Object.hasOwn(this.current.variables, name) ? this.current.variables[name] : undefined,
    seen: (id) => this.visits(id),
    random: () => this.random(),
  };

  /**
   * How often the reader has been in a chapter or passage. Passages are named
   * per chapter: a bare name is the one in this chapter, else the one that
   * has it elsewhere (any of them, if several do).
   */
  private visits(id: string): number {
    const { seen } = this.current;
    const count = (key: string) => (Object.hasOwn(seen, key) ? seen[key] : 0);
    const { chapter } = this;
    if (chapter && hasPassage(chapter, id)) return count(passageKey(chapter.id, id));
    return this.story.chapters
      .filter((other) => hasPassage(other, id))
      .reduce((sum, other) => sum + count(passageKey(other.id, id)), count(id));
  }

  /** Attach what has changed since the last moment. */
  private moment(moment: StoryMoment): StoryMoment {
    const changes = this.changes.filter((change) => change.from !== change.to);
    this.changes = [];
    return changes.length > 0 ? { ...moment, changes } : moment;
  }

  private run(step: StoryStep): StoryMoment | null {
    this.current.step++;
    switch (step.type) {
      case 'line':
        this.takeStage(step.speaker, step.note, !!step.unseen);
        return this.moment(step);
      case 'narration':
      case 'heading':
      case 'picture':
        return this.moment(step);
      case 'menu':
        return this.openMenu(step.choices);
      case 'jump':
        return this.holds(step.when) ? this.follow(step.target, null, step.label) : null;
      case 'return':
        return this.leaveSection();
      default:
        this.runSilently(step);
        return null;
    }
  }

  private runSilently(step: StoryStep): void {
    switch (step.type) {
      case 'break':
        this.current.stage = {};
        break;
      case 'background':
        this.current.background = step.src;
        this.current.stage = {};
        break;
      case 'set':
        this.apply(step.effects);
        break;
      case 'test':
        if (!this.holds(step.when)) this.current.step = step.otherwise;
        break;
      case 'skip':
        this.current.step = step.to;
        break;
    }
  }

  /** Show a menu, or pass it by when it has nothing the reader can pick. */
  private openMenu(choices: StoryChoice[]): StoryMoment | null {
    const menu = this.current.step - 1;
    const options: MenuOption[] = [];
    choices.forEach((choice, index) => {
      const picked = this.choiceKey(menu, index) in this.current.picked;
      const available = this.holds(choice.when);
      if ((picked && choice.once) || (!available && choice.hide)) return;
      options.push({
        index,
        text: choice.text,
        available,
        picked,
        ...(choice.when ? { when: choice.when } : {}),
      });
    });
    if (!options.some((option) => option.available)) return null;
    this.current.lastMenu = menu;
    return this.moment({ type: 'menu', options });
  }

  private choiceKey(menu: number, index: number): string {
    return `${this.chapter?.id ?? ''}/${menu}/${index}`;
  }

  /**
   * Go to `target`. `from` is the menu it was picked in: a passage reached
   * that way ends by returning to just below the menu.
   */
  private follow(target: StoryTarget, from: Frame | null, label?: string): StoryMoment | null {
    switch (target.to) {
      case 'below':
        return null;
      case 'passage':
        this.followToPassage(target, from);
        return null;
      case 'chapter': {
        const index = this.story.chapters.findIndex((c) => c.id === target.chapter);
        return index === -1 ? null : this.enterChapter(index);
      }
      case 'choices':
        this.backToMenu(from);
        return null;
      case 'next':
        return this.enterChapter(this.current.chapter + 1);
      case 'end':
        this.current.ended = true;
        return this.moment({ type: 'end', ...(label ? { label } : {}) });
    }
  }

  private followToPassage(target: { id: string; chapter?: string }, from: Frame | null): void {
    const index = target.chapter
      ? this.story.chapters.findIndex((c) => c.id === target.chapter)
      : this.current.chapter;
    const exists = this.story.chapters[index]?.passages.some((p) => p.id === target.id);
    if (!exists) return;
    const stack = this.framesInto(index, target.id, from);
    if (index !== this.current.chapter) this.moveToChapter(index);
    this.current.stack = stack;
    this.goToPassage(target.id);
  }

  /**
   * The menus to come back to once in passage `id` of a chapter. Entering the passage that
   * holds one of them again is the way back to it, so it and those after it
   * are done with; otherwise what is below it would be read once per visit.
   */
  private framesInto(chapter: number, id: string, from: Frame | null): Frame[] {
    const frames = [...this.current.stack, ...(from ? [from] : [])];
    const { passages } = this.story.chapters[chapter];
    const index = passages.findIndex((p) => p.id === id);
    const start = passages[index].at;
    const end = passages[index + 1]?.at ?? Infinity;
    const again = frames.findIndex(
      (frame) => frame.chapter === chapter && frame.menu >= start && frame.menu < end,
    );
    return again === -1 ? frames : frames.slice(0, again);
  }

  private goToPassage(id: string): void {
    const passage = this.chapter?.passages.find((p) => p.id === id);
    if (!passage) return;
    this.current.step = passage.at;
    this.markPassage(id);
  }

  /** Reopen the menu that led here, or the last one shown in this chapter. */
  private backToMenu(from: Frame | null): void {
    const frame = from ?? this.current.stack.pop();
    if (frame) this.comeBackTo(frame, frame.menu);
    else if (this.current.lastMenu !== null) this.current.step = this.current.lastMenu;
  }

  /** On with `step` of the chapter that led here. */
  private comeBackTo({ chapter, menu }: Frame, step: number): void {
    if (chapter !== this.current.chapter) {
      const { stack } = this.current;
      this.moveToChapter(chapter);
      this.current.stack = stack;
      this.current.lastMenu = menu;
    }
    this.current.step = step;
  }

  /** The end of a passage or chapter. */
  private leaveSection(): StoryMoment | null {
    const frame = this.current.stack.pop();
    if (!frame) return this.enterChapter(this.current.chapter + 1);
    this.comeBackTo(frame, frame.menu + 1);
    return null;
  }

  private moveToChapter(index: number): void {
    this.current.chapter = index;
    this.current.step = 0;
    this.current.stack = [];
    this.current.lastMenu = null;
    this.current.stage = {};
  }

  private enterChapter(index: number): StoryMoment {
    const chapter = this.story.chapters[index];
    if (!chapter) {
      this.current.ended = true;
      return this.moment({ type: 'end' });
    }
    this.moveToChapter(index);
    this.current.background = '';
    const { variables, seen } = this.current;
    this.current.entry = { chapter: index, variables: { ...variables }, seen: { ...seen } };
    this.markSeen(chapter.id);
    const first = chapter.passages.find((passage) => passage.at === 0);
    if (first) this.markPassage(first.id);
    return this.moment({
      type: 'chapter',
      number: index + 1,
      title: chapter.title,
    });
  }

  private markSeen(id: string): void {
    const { seen } = this.current;
    seen[id] = (Object.hasOwn(seen, id) ? seen[id] : 0) + 1;
  }

  private markPassage(id: string): void {
    this.markSeen(passageKey(this.chapter?.id ?? '', id));
  }

  private apply(source: string): void {
    const parsed = parseEffects(source);
    if (!parsed.ok) return;
    for (const effect of parsed.value) {
      const from = this.scope.get(effect.name) ?? false;
      const declared = this.story.variables.find((v) => v.name === effect.name);
      const value = applyEffect(effect, this.scope);
      const to = declared ? coerceValue(value, declared.type) : value;
      this.current.variables[effect.name] = to;
      if (this.shown.has(effect.name)) this.changes.push({ name: effect.name, from, to });
    }
  }

  /** Put the speaker on stage in the right picture, if they have one. */
  private takeStage(speaker: string, note: string | undefined, unseen: boolean): void {
    const member = this.story.cast[speaker];
    if (unseen || !member || member.side === 'none') return;
    const image = portraitFor(member, note);
    const { stage } = this.current;
    const standing = sideOf(stage, speaker);
    if (!image) return;
    const side = standing ?? this.pickSide(speaker, member.side);
    // Whoever spoke last is the one to keep when a third person arrives.
    this.current.stage = { ...stage, [side]: { speaker, image } };
  }

  private pickSide(speaker: string, wanted: 'auto' | StageSide | 'none'): StageSide {
    if (wanted === 'left' || wanted === 'right') return wanted;
    if (speaker === this.story.protagonist) return 'right';
    const { left, right } = this.current.stage;
    // The right is kept for a protagonist with a face; others share the left.
    if (!left || this.story.cast[this.story.protagonist]?.portrait) return 'left';
    if (!right) return 'right';
    return this.previousSpeaker() === left.speaker ? 'right' : 'left';
  }

  /** Speaker of the line before the one being shown. */
  private previousSpeaker(): string | undefined {
    const steps = this.chapter?.steps ?? [];
    for (let index = this.current.step - 2; index >= 0; index--) {
      const step = steps[index];
      if (step.type === 'line') return step.speaker;
      if (step.type === 'break' || step.type === 'return') return undefined;
    }
    return undefined;
  }
}

function sideOf(stage: StoryState['stage'], speaker: string): StageSide | undefined {
  if (stage.left?.speaker === speaker) return 'left';
  return stage.right?.speaker === speaker ? 'right' : undefined;
}

function hasPassage(chapter: StoryChapter, id: string): boolean {
  return chapter.passages.some((passage) => passage.id === id);
}

function passageKey(chapterId: string, id: string): string {
  return `${chapterId}#${id}`;
}

/** Scripts written without spaces, where a word can start anywhere. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const WORD_CHARACTER = /[\p{L}\p{M}\p{N}]/u;

/** Whether a word of `text` starts with `name`: "sad" in "sadly", not "happy" in "unhappy". */
function mentions(text: string, name: string): boolean {
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
    const before = Array.from(text.slice(0, at)).at(-1);
    if (!before || !WORD_CHARACTER.test(before) || UNSPACED.test(before)) return true;
  }
  return false;
}

/** The picture whose expression the note mentions, else the usual one. */
export function portraitFor(member: Story['cast'][string], note: string | undefined): string {
  const words = note?.toLocaleLowerCase() ?? '';
  let longest = '';
  let image = member.portrait;
  for (const expression of words ? member.expressions : []) {
    const name = expression.name.trim().toLocaleLowerCase();
    if (name.length > longest.length && mentions(words, name)) {
      longest = name;
      image = expression.image;
    }
  }
  return image;
}

/** Copy what changes in place; frames and actors are only ever replaced. */
function copyState(state: StoryState): StoryState {
  return {
    ...state,
    stack: [...state.stack],
    variables: { ...state.variables },
    seen: { ...state.seen },
    picked: { ...state.picked },
    stage: { ...state.stage },
  };
}

function initialState(story: Story): StoryState {
  return {
    chapter: 0,
    step: 0,
    stack: [],
    lastMenu: null,
    variables: Object.fromEntries(story.variables.map((v: NovelVariable) => [v.name, v.initial])),
    seen: {},
    picked: {},
    background: '',
    stage: {},
    entry: { chapter: 0, variables: {}, seen: {} },
    ended: false,
  };
}
