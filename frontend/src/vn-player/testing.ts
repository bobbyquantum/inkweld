/** Shared by the player's specs; never part of the player itself. */
import { plainText } from '@inkweld/visual-novel';

import { type LogEntry } from './session';
import { type PlayerStorage, type PlayerStrings } from './types';

export {
  choice,
  jump,
  novel,
  p,
  passage,
  say,
  step,
  variable,
} from '../../../packages/inkweld-visual-novel/test/helpers';

export const STRINGS: PlayerStrings = {
  start: 'Start',
  continue: 'Continue',
  startOver: 'Start over',
  playAgain: 'Play again',
  next: 'Next',
  back: 'Back',
  log: 'Log',
  state: 'State',
  settings: 'Settings',
  close: 'Close',
  chapter: 'Chapter {number}',
  theEnd: 'The end',
  ending: 'Ending',
  begin: 'Begin',
  choices: 'Choices',
  choicesCount: 'Choices: {count}',
  unavailable: 'Not available',
  offscreen: 'off-screen',
  voiceover: 'voice-over',
  textSpeed: 'Text speed',
  slow: 'Slow',
  normal: 'Normal',
  instant: 'Instant',
  textSize: 'Text size',
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
  view: 'View',
  stageView: 'Stage',
  scrollView: 'Scroll',
  autoplay: 'Autoplay',
  on: 'On',
  off: 'Off',
  toTitle: 'To the title',
  keys: 'Keys',
  stuck: 'The story goes round in circles.',
  empty: 'Nothing to play yet.',
  needsBrowser: 'Open this file in a web browser.',
  yes: 'Yes',
  no: 'No',
  not: 'not {name}',
};

/** Storage that lasts as long as the test. */
export function memoryStorage(
  initial: Record<string, string> = {}
): PlayerStorage & { items: Map<string, string> } {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: key => {
      items.delete(key);
    },
  };
}

/** Storage as it is when the browser refuses it. */
export function brokenStorage(): PlayerStorage {
  const refuse = () => {
    throw new Error('Storage is switched off');
  };
  return { getItem: refuse, setItem: refuse, removeItem: refuse };
}

/** What an entry of the log says, on one line. */
export function said(entry: LogEntry | null | undefined): string {
  if (!entry) return '';
  switch (entry.type) {
    case 'chapter':
      return `# ${entry.title}`;
    case 'picked':
      return `> ${plainText(entry.text)}`;
    case 'picture':
      return `[${entry.src}]`;
    case 'end':
    case 'stuck':
      return entry.type.toUpperCase();
    default:
      return plainText(entry.text);
  }
}
