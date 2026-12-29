/** What the player needs from the page it runs in. */
import { type StoryState } from '@inkweld/visual-novel';

/** Everything the player says that is not part of the story. */
export interface PlayerStrings {
  start: string;
  continue: string;
  startOver: string;
  playAgain: string;
  next: string;
  back: string;
  log: string;
  state: string;
  settings: string;
  close: string;
  chapter: string;
  theEnd: string;
  ending: string;
  begin: string;
  choices: string;
  /** Read out after a line that the reader can answer. */
  choicesCount: string;
  unavailable: string;
  offscreen: string;
  voiceover: string;
  textSpeed: string;
  slow: string;
  normal: string;
  instant: string;
  textSize: string;
  small: string;
  medium: string;
  large: string;
  view: string;
  stageView: string;
  scrollView: string;
  autoplay: string;
  on: string;
  off: string;
  toTitle: string;
  keys: string;
  stuck: string;
  empty: string;
  /** In place of the story where scripts do not run. */
  needsBrowser: string;
  yes: string;
  no: string;
  not: string;
}

/** Texts with something filled in use `{name}`-style places. */
export function fill(
  text: string,
  values: Record<string, string | number>
): string {
  return text.replaceAll(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? String(values[key]) : whole
  );
}

/** Where the player keeps the reader's place; the page's own storage. */
export interface PlayerStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Skip the title and start somewhere in the story, to try it out. */
export interface PlayerStart {
  chapterId: string;
  passageId?: string;
}

export interface PlayerOptions {
  strings: PlayerStrings;
  /** Language of the strings, for the page's `lang`. */
  lang: string;
  /**
   * Turns an image reference of the story into something to load. An empty
   * answer means that there is no such picture, and it is left out.
   */
  image?: (reference: string) => string;
  storage?: PlayerStorage | null;
  startAt?: PlayerStart;
  /** Go on from the place in `storage` at once, when there is one. */
  resume?: boolean;
  /** Where key presses are listened to; the player itself by default. */
  keys?: Document | HTMLElement;
  /** Called with the story's state whenever something new is shown. */
  onState?: (state: StoryState) => void;
}
