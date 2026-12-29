/**
 * A compiled story: plain JSON the engine plays and an exported page embeds.
 *
 * Each chapter is a flat list of steps; places in it are indexes into that
 * list. Nothing here refers back to Inkweld, except ids kept so the designer
 * can open the document behind a step.
 */
import type { CastSide, NovelVariable } from './config';
import type { NovelDesign } from './look';

export type TextStyle = 'b' | 'i' | 'u' | 's';

/** A run of text. `{name}` in it is replaced by that variable's value. */
export interface TextRun {
  text: string;
  /** Styles, e.g. `bi`. */
  style?: string;
}

export type StoryText = TextRun[];

/**
 * Where a choice or jump goes:
 * - `below`: on to what follows
 * - `passage`: a place in some chapter (`chapter` omitted: the same one)
 * - `chapter`: the start of a chapter
 * - `choices`: back to the menu that led here
 * - `next`: the next chapter
 * - `end`: the end of the story
 */
export type StoryTarget =
  | { to: 'below' }
  | { to: 'passage'; id: string; chapter?: string }
  | { to: 'chapter'; chapter: string }
  | { to: 'choices' }
  | { to: 'next' }
  | { to: 'end' };

export interface StoryChoice {
  text: StoryText;
  target: StoryTarget;
  when?: string;
  effects?: string;
  /** Gone once picked. */
  once?: boolean;
  /** Left out, rather than greyed out, while `when` is not met. */
  hide?: boolean;
}

export type StoryStep =
  | {
      type: 'line';
      /** Key into {@link Story.cast}. */
      speaker: string;
      text: StoryText;
      /** How they say it. */
      note?: string;
      /** Off-screen or voice-over: heard, not seen. */
      unseen?: 'os' | 'vo';
    }
  | { type: 'narration'; text: StoryText }
  | { type: 'heading'; text: StoryText }
  | { type: 'picture'; src: string; alt: string }
  | { type: 'break' }
  | { type: 'background'; src: string }
  | { type: 'menu'; choices: StoryChoice[] }
  | { type: 'set'; effects: string }
  | { type: 'jump'; target: StoryTarget; when?: string; label?: string }
  /** Go to step `otherwise` unless `when` holds. */
  | { type: 'test'; when: string; otherwise: number }
  | { type: 'skip'; to: number }
  /** End of a passage or chapter: go back to where it was called from. */
  | { type: 'return' };

export interface StoryPassage {
  id: string;
  title: string;
  /** Index of its first step. */
  at: number;
}

export interface StoryChapter {
  id: string;
  title: string;
  steps: StoryStep[];
  passages: StoryPassage[];
}

export interface StoryCastMember {
  name: string;
  color: string;
  side: CastSide;
  portrait: string;
  expressions: { name: string; image: string }[];
}

export interface Story {
  format: 1;
  id: string;
  title: string;
  subtitle: string;
  author: string;
  cover: string;
  look: NovelDesign;
  variables: NovelVariable[];
  cast: Record<string, StoryCastMember>;
  protagonist: string;
  chapters: StoryChapter[];
}

const SPECIAL_TARGETS = {
  '@choices': 'choices',
  '@next': 'next',
  '@end': 'end',
} as const;

/**
 * Read a target as stored on a node: empty, `@choices`, `@next`, `@end`,
 * `passage`, `chapter:<id>` or `chapter:<id>#passage`.
 */
export function parseTarget(target: string | null | undefined): StoryTarget {
  const value = target?.trim() ?? '';
  if (!value) return { to: 'below' };
  if (Object.hasOwn(SPECIAL_TARGETS, value)) {
    return { to: SPECIAL_TARGETS[value as keyof typeof SPECIAL_TARGETS] };
  }
  if (!value.startsWith('chapter:')) return { to: 'passage', id: value };
  const rest = value.slice('chapter:'.length);
  const hash = rest.indexOf('#');
  if (hash === -1) return { to: 'chapter', chapter: rest };
  return {
    to: 'passage',
    chapter: rest.slice(0, hash),
    id: rest.slice(hash + 1),
  };
}

/** The stored form of a target; the reverse of {@link parseTarget}. */
export function formatTarget(target: StoryTarget): string {
  switch (target.to) {
    case 'below':
      return '';
    case 'passage':
      return target.chapter ? `chapter:${target.chapter}#${target.id}` : target.id;
    case 'chapter':
      return `chapter:${target.chapter}`;
    default:
      return `@${target.to}`;
  }
}

/** The words of a text without its styles. */
export function plainText(text: StoryText): string {
  return text.map((run) => run.text).join('');
}

export function countWords(text: string): number {
  return text.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu)?.length ?? 0;
}

/** Names inside `{braces}` in a text. */
export function placeholdersIn(text: string): string[] {
  return Array.from(text.matchAll(PLACEHOLDER), (match) => match[1]);
}

/** Replace each `{name}` for which `value` has something. */
export function fillPlaceholders(
  text: string,
  value: (name: string) => string | undefined,
): string {
  return text.replaceAll(PLACEHOLDER, (whole, name: string) => value(name) ?? whole);
}

const PLACEHOLDER = /\{([\p{L}_][\p{L}\p{M}\p{N}_]*)\}/gu;
