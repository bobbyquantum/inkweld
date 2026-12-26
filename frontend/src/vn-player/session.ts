/**
 * One reading of a story: the engine, everything shown so far, and the way
 * back. Knows nothing about the page.
 */
import {
  fillPlaceholders,
  type MenuOption,
  type Story,
  StoryEngine,
  type StoryMoment,
  type StoryState,
  type StoryText,
  type StoryValue,
  type VariableChange,
} from '@inkweld/visual-novel';

import { type PlayerStart, type PlayerStorage } from './types';

/** Something in the log, and on the page in the scrolling view. */
export type LogEntry = Exclude<StoryMoment, { type: 'menu' }> | PickedEntry;

export interface PickedEntry {
  type: 'picked';
  text: StoryText;
}

/** What the reader sees at one point. */
export interface Frame {
  state: StoryState;
  /** What was shown last; absent when there is only a menu. */
  moment: Exclude<StoryMoment, { type: 'menu' }> | null;
  menu: MenuOption[] | null;
  changes: VariableChange[];
  /** How much of the log belongs to it. */
  logLength: number;
}

interface SavedReading {
  /** The version of the story it was saved from. */
  revision: string;
  /** The chapter to begin again when the story has changed since. */
  chapterId: string;
  frame: Frame;
  log: LogEntry[];
}

/** Steps the reader can take back. */
const MAX_FRAMES = 200;
/** Entries of the log kept in a save. */
const SAVED_LOG = 300;

export class ReadingSession {
  readonly engine: StoryEngine;
  private frames: Frame[] = [];
  private entries: LogEntry[] = [];
  private readonly saveKey: string;

  constructor(
    readonly story: Story,
    /** Differs between versions of the story. */
    private readonly revision: string,
    private readonly storage: PlayerStorage | null = null
  ) {
    this.engine = new StoryEngine(story);
    this.saveKey = `inkweld-novel:${story.id}`;
  }

  get frame(): Frame | undefined {
    return this.frames.at(-1);
  }

  get log(): readonly LogEntry[] {
    return this.entries;
  }

  get canGoBack(): boolean {
    return this.frames.length > 1;
  }

  get chapterTitle(): string {
    const chapter = this.frame?.state.chapter ?? 0;
    return this.story.chapters[chapter]?.title ?? '';
  }

  start(answers: Record<string, string>): void {
    this.reset();
    this.show(this.engine.start(answers));
  }

  startAt({ chapterId, passageId }: PlayerStart): void {
    this.reset();
    this.show(this.engine.startAt(chapterId, passageId));
  }

  /** On to the next thing. Waits at a menu and at the end. */
  advance(): void {
    const frame = this.frame;
    if (!frame || frame.menu || this.isOver) return;
    this.show(this.engine.advance());
  }

  choose(option: MenuOption): void {
    if (!this.frame?.menu || !option.available) return;
    this.entries.push({ type: 'picked', text: option.text });
    this.show(this.engine.choose(option.index));
  }

  get isOver(): boolean {
    const type = this.frame?.moment?.type;
    return type === 'end' || type === 'stuck';
  }

  back(): void {
    if (!this.canGoBack) return;
    this.frames.pop();
    const frame = this.frame!;
    this.entries.length = frame.logLength;
    this.engine.restore(frame.state);
    this.save();
  }

  /** Whether there is a reading to continue. */
  get hasSave(): boolean {
    return !!this.readSave();
  }

  /** Go on where the reader left off, as closely as the story still allows. */
  resume(): boolean {
    const saved = this.readSave();
    if (!saved) return false;
    this.reset();
    if (saved.revision !== this.revision) {
      this.show(this.engine.resumeAt(saved.chapterId, saved.frame.state.entry));
      return true;
    }
    this.engine.restore(saved.frame.state);
    this.entries = saved.log;
    this.frames = [{ ...saved.frame, logLength: saved.log.length }];
    return true;
  }

  forget(): void {
    try {
      this.storage?.removeItem(this.saveKey);
    } catch {
      // Storage can be switched off; then there was nothing to forget.
    }
  }

  private reset(): void {
    this.frames = [];
    this.entries = [];
  }

  private show(moment: StoryMoment): void {
    const { changes = [], ...shown } = moment;
    let menu: MenuOption[] | null = null;
    let entry: Frame['moment'] = null;
    let more: VariableChange[] = [];
    if (shown.type === 'menu') {
      menu = this.withValues(shown.options);
    } else {
      entry = 'text' in shown ? this.withValues([shown])[0] : shown;
      this.entries.push(entry);
      // What someone says stays in view while the reader answers it.
      if (shown.type === 'line' || shown.type === 'narration') {
        const ahead = this.engine.menuAhead();
        if (ahead?.type === 'menu') {
          menu = this.withValues(ahead.options);
          more = ahead.changes ?? [];
        }
      }
    }
    this.frames.push({
      state: this.engine.state,
      moment: entry,
      menu,
      changes: [...changes, ...more],
      logLength: this.entries.length,
    });
    if (this.frames.length > MAX_FRAMES) this.frames.shift();
    this.save();
  }

  /** Fill in `{name}` as it is now, so that the log keeps what was said. */
  private withValues<T extends { text: StoryText }>(items: T[]): T[] {
    const { variables } = this.engine.state;
    const value = (name: string): StoryValue | undefined =>
      Object.hasOwn(variables, name) ? variables[name] : undefined;
    return items.map(item => ({
      ...item,
      text: item.text.map(run => ({
        ...run,
        text: fillPlaceholders(run.text, name => value(name)?.toString()),
      })),
    }));
  }

  private save(): void {
    const frame = this.frame;
    if (!this.storage || !frame) return;
    if (this.isOver) {
      this.forget();
      return;
    }
    const saved: SavedReading = {
      revision: this.revision,
      chapterId: this.story.chapters[frame.state.entry.chapter]?.id ?? '',
      frame,
      log: this.entries.slice(-SAVED_LOG),
    };
    try {
      this.storage.setItem(this.saveKey, JSON.stringify(saved));
    } catch {
      // Full or switched off: the story plays on, without a saved place.
    }
  }

  private readSave(): SavedReading | null {
    try {
      const saved = JSON.parse(
        this.storage?.getItem(this.saveKey) ?? 'null'
      ) as SavedReading | null;
      return saved?.frame?.state?.entry && Array.isArray(saved.log)
        ? saved
        : null;
    } catch {
      return null;
    }
  }
}

/** A short fingerprint that changes when the story's steps do. */
export function revisionOf(story: Story): string {
  const text = JSON.stringify(story.chapters);
  let hash = 5381;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 33 + (text.codePointAt(i) ?? 0)) % 4_294_967_291;
  }
  return hash.toString(36);
}
