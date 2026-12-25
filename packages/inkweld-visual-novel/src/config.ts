/**
 * What a VISUAL_NOVEL element stores: which conversations are its chapters,
 * the state they share, who is in it and how it looks. The words themselves
 * stay in the conversations.
 *
 * It is one JSON string in the element's metadata, so archives, templates
 * and agents carry it without knowing about it. Everything read from it goes
 * through {@link readNovelConfig}, because any of those can have written it.
 */
import { isVariableName, type StoryValue } from './expression';

/** Element type of a visual novel in the project tree. */
export const VISUAL_NOVEL_ELEMENT_TYPE = 'VISUAL_NOVEL';

/** Key of the serialized {@link NovelConfig} in the element's metadata. */
export const NOVEL_CONFIG_META_KEY = 'visualNovelConfig';

export const NOVEL_CONFIG_VERSION = 1;

export const VARIABLE_TYPES = ['number', 'flag', 'text'] as const;
export type VariableType = (typeof VARIABLE_TYPES)[number];

/** One piece of the story's state. */
export interface NovelVariable {
  /** How conditions refer to it. */
  name: string;
  type: VariableType;
  initial: StoryValue;
  /** What the reader sees it called; the name when empty. */
  label: string;
  /** Show it to the reader, and tell them when it changes. */
  shown: boolean;
  /** Text only: ask the reader for it before the story starts. */
  ask: boolean;
}

export const CAST_SIDES = ['auto', 'left', 'right', 'none'] as const;
export type CastSide = (typeof CAST_SIDES)[number];

/** A portrait shown when a line's "how they say it" note mentions `name`. */
export interface NovelExpression {
  name: string;
  image: string;
}

/** How one speaker appears. Speakers without an entry get the defaults. */
export interface NovelCastEntry {
  /** See {@link speakerKeyOf}. */
  key: string;
  /** Name colour as `#rrggbb`; empty picks one. */
  color: string;
  side: CastSide;
  /** Image reference; empty uses the linked element's own picture. */
  portrait: string;
  expressions: NovelExpression[];
}

export const NOVEL_LAYOUTS = ['stage', 'scroll'] as const;
/** `stage` shows one line at a time over a backdrop; `scroll` keeps them all. */
export type NovelLayout = (typeof NOVEL_LAYOUTS)[number];

export const NOVEL_TONES = ['dark', 'light'] as const;
export type NovelTone = (typeof NOVEL_TONES)[number];

export const NOVEL_FONTS = ['serif', 'sans', 'mono'] as const;
export type NovelFont = (typeof NOVEL_FONTS)[number];

export interface NovelLook {
  layout: NovelLayout;
  tone: NovelTone;
  font: NovelFont;
  /** `#rrggbb` */
  accent: string;
}

export interface NovelConfig {
  version: number;
  /** Empty uses the element's name. */
  title: string;
  subtitle: string;
  author: string;
  /** Image reference for the title screen. */
  cover: string;
  /** Element ids of the conversations, in reading order. */
  chapters: string[];
  variables: NovelVariable[];
  cast: NovelCastEntry[];
  /** Speaker the reader's choices are said by; empty when nobody. */
  protagonist: string;
  look: NovelLook;
}

export const DEFAULT_ACCENT = '#d98f4e';

export function createNovelConfig(): NovelConfig {
  return {
    version: NOVEL_CONFIG_VERSION,
    title: '',
    subtitle: '',
    author: '',
    cover: '',
    chapters: [],
    variables: [],
    cast: [],
    protagonist: '',
    look: {
      layout: 'stage',
      tone: 'dark',
      font: 'serif',
      accent: DEFAULT_ACCENT,
    },
  };
}

/** Identity of a speaker: the linked element, else the name without case. */
export function speakerKeyOf(id: string | null | undefined, name: string): string {
  return id ? `id:${id}` : `name:${name.trim().toLocaleLowerCase()}`;
}

type Raw = Record<string, unknown>;

function isRecord(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return options.includes(value as T) ? (value as T) : fallback;
}

function records(value: unknown): Raw[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

/**
 * Without the rounding errors of decimals: 10 - 2.2 - 1.1 is 6.7, both to
 * the reader and in a condition.
 */
function tidyNumber(value: number): number {
  return Math.abs(value) < 1e9 ? Math.round(value * 1e6) / 1e6 : value;
}

/** `value` as the kind of value a variable of `type` holds. */
export function coerceValue(value: unknown, type: VariableType): StoryValue {
  if (type === 'flag') return value === 'true' || (typeof value !== 'string' && Boolean(value));
  if (type === 'number') {
    const number = Number(value);
    return Number.isFinite(number) ? tidyNumber(number) : 0;
  }
  return ['string', 'number', 'boolean'].includes(typeof value) ? String(value) : '';
}

/** The first entry for each key, dropping entries without one. */
function uniqueBy<T>(items: T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = keyOf(item);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function readVariable(raw: Raw): NovelVariable {
  const type = oneOf(raw['type'], VARIABLE_TYPES, 'flag');
  const name = text(raw['name']);
  return {
    name: isVariableName(name) ? name : '',
    type,
    initial: coerceValue(raw['initial'], type),
    label: text(raw['label']),
    shown: raw['shown'] === true,
    ask: type === 'text' && raw['ask'] === true,
  };
}

function readCastEntry(raw: Raw): NovelCastEntry {
  return {
    key: text(raw['key']),
    color: isHexColor(raw['color']) ? raw['color'] : '',
    side: oneOf(raw['side'], CAST_SIDES, 'auto'),
    portrait: text(raw['portrait']),
    expressions: records(raw['expressions']).map((e) => ({
      name: text(e['name']),
      image: text(e['image']),
    })),
  };
}

function readLook(value: unknown): NovelLook {
  const raw = isRecord(value) ? value : {};
  return {
    layout: oneOf(raw['layout'], NOVEL_LAYOUTS, 'stage'),
    tone: oneOf(raw['tone'], NOVEL_TONES, 'dark'),
    font: oneOf(raw['font'], NOVEL_FONTS, 'serif'),
    accent: isHexColor(raw['accent']) ? raw['accent'] : DEFAULT_ACCENT,
  };
}

/** Build a complete config from anything, keeping only what is valid. */
export function normalizeNovelConfig(value: unknown): NovelConfig {
  const raw = isRecord(value) ? value : {};
  const chapters = Array.isArray(raw['chapters']) ? raw['chapters'].map(text) : [];
  return {
    version: NOVEL_CONFIG_VERSION,
    title: text(raw['title']),
    subtitle: text(raw['subtitle']),
    author: text(raw['author']),
    cover: text(raw['cover']),
    chapters: uniqueBy(chapters, (id) => id),
    variables: uniqueBy(records(raw['variables']).map(readVariable), (v) => v.name),
    cast: uniqueBy(records(raw['cast']).map(readCastEntry), (c) => c.key),
    protagonist: text(raw['protagonist']),
    look: readLook(raw['look']),
  };
}

/** Read a config from element metadata. */
export function readNovelConfig(metadata: Record<string, string> | null | undefined): NovelConfig {
  const serialized = metadata?.[NOVEL_CONFIG_META_KEY];
  if (!serialized) return createNovelConfig();
  try {
    return normalizeNovelConfig(JSON.parse(serialized));
  } catch {
    return createNovelConfig();
  }
}

/** Metadata that stores `config`. */
export function novelConfigMetadata(config: NovelConfig): Record<string, string> {
  return { [NOVEL_CONFIG_META_KEY]: JSON.stringify(config) };
}
