import { firstResultSequential, forEachSequential } from '@inkweld/async';

/**
 * Chooses the fonts of a PDF: the families that its styles name and, for signs
 * that these lack, others that have them. A font is a large file, so a book
 * loads only what it needs. The files stand in `assets/fonts/`, and
 * `scripts/publish-fonts.json` says where they come from.
 */

/** A family whose files have arrived. */
export interface LoadedFamily {
  /** Whether every face of the family has a sign. */
  has(codePoint: number): boolean;
}

/** Loads a family. Gives null for one that can't be had. */
export type LoadFamily = (name: string) => Promise<LoadedFamily | null>;

/** What decides about the fonts of a book. */
export interface BookText {
  /** The rules of its styles, which name a family with {@link typstFonts}. */
  rules: string;
  /** Its text, as Typst markup. */
  text: string;
  /** Its language, such as `de` or `zh-TW`. */
  language?: string;
}

export interface FontChoice {
  /** Typst code that defines what {@link typstFonts} calls. */
  rules: string;
  /** Signs that no family has. They are printed as empty boxes. */
  missing: string[];
}

/**
 * Typst code for the fonts of what is set in a family: a list of families, of
 * which Typst takes every sign from the first that has it.
 */
export function typstFonts(family: string): string {
  return `fonts("${family}")`;
}

function familiesIn(rules: string): string[] {
  const calls = rules.matchAll(/\bfonts\("([^"]+)"\)/g);
  return [...new Set(Array.from(calls, ([, family]) => family))];
}

/**
 * The families that a style can name, each with the one that stands in where it
 * lacks a letter: one that looks alike and has many.
 */
const STAND_INS: Readonly<Record<string, string>> = {
  'EB Garamond': 'Noto Serif',
  'Source Serif 4': 'Noto Serif',
  'Source Sans 3': 'Carlito',
  Lato: 'Carlito',
  'Source Code Pro': 'Noto Serif',
  'Courier Prime': 'Source Code Pro',
};

/** For letters and punctuation of Europe, those with the most of them first. */
const EUROPEAN_FONTS = [
  'Noto Serif',
  'Carlito',
  'EB Garamond',
  'Source Code Pro',
];

/** The family for a script, by the name that Unicode gives it. */
const SCRIPT_FONTS: Readonly<Record<string, string>> = {
  Arabic: 'Noto Naskh Arabic',
  Hebrew: 'Noto Serif Hebrew',
  Thaana: 'Noto Sans Thaana',
  Thai: 'Noto Serif Thai',
  Lao: 'Noto Serif Lao',
  Khmer: 'Noto Serif Khmer',
  Myanmar: 'Noto Serif Myanmar',
  Devanagari: 'Noto Serif Devanagari',
  Bengali: 'Noto Serif Bengali',
  Gurmukhi: 'Noto Serif Gurmukhi',
  Gujarati: 'Noto Serif Gujarati',
  Oriya: 'Noto Serif Oriya',
  Tamil: 'Noto Serif Tamil',
  Telugu: 'Noto Serif Telugu',
  Kannada: 'Noto Serif Kannada',
  Malayalam: 'Noto Serif Malayalam',
  Sinhala: 'Noto Serif Sinhala',
  Tibetan: 'Noto Serif Tibetan',
  Georgian: 'Noto Serif Georgian',
  Armenian: 'Noto Serif Armenian',
  Ethiopic: 'Noto Serif Ethiopic',
  Cherokee: 'Noto Sans Cherokee',
  Coptic: 'Noto Sans Coptic',
  Runic: 'Noto Sans Runic',
};

const JAPANESE = 'Noto Serif JP';
const SIMPLIFIED = 'Noto Serif SC';
const TRADITIONAL = 'Noto Serif TC';
const KOREAN = 'Noto Serif KR';

/** The Japanese one has the most characters, so it helps out the others. */
const EAST_ASIAN_FONTS = [JAPANESE, SIMPLIFIED, TRADITIONAL, KOREAN];

const EMOJI = 'Noto Emoji';
const SYMBOL_FONTS = [
  'Noto Sans Symbols',
  'Noto Sans Symbols 2',
  'Noto Sans Math',
];

/** Every family that a PDF can be set in. */
export const PDF_FONTS: readonly string[] = [
  ...new Set([
    ...Object.keys(STAND_INS),
    ...EUROPEAN_FONTS,
    ...Object.values(SCRIPT_FONTS),
    ...EAST_ASIAN_FONTS,
    EMOJI,
    ...SYMBOL_FONTS,
  ]),
];

const TEXT_FONTS = new Set([...Object.keys(STAND_INS), ...EUROPEAN_FONTS]);

/** A second face of these isn't to be had, or it would be a very large file. */
const FONTS_WITH_ONE_FACE = new Set([
  'Noto Sans Coptic',
  'Noto Sans Runic',
  ...EAST_ASIAN_FONTS,
  EMOJI,
  ...SYMBOL_FONTS,
]);

/** The files of a family, one for each of its faces. */
export function fontFilesOf(name: string): string[] {
  const slug = name.toLowerCase().replaceAll(' ', '-');
  return facesOf(name).map(face => `${slug}-${face}.ttf`);
}

function facesOf(name: string): string[] {
  if (TEXT_FONTS.has(name)) {
    return ['400-normal', '400-italic', '700-normal', '700-italic'];
  }
  return FONTS_WITH_ONE_FACE.has(name)
    ? ['400-normal']
    : ['400-normal', '700-normal'];
}

/** Signs that leave no mark on the paper, so no font needs to have them. */
const UNPRINTED =
  /[\p{Default_Ignorable_Code_Point}\p{White_Space}\p{Cc}\p{Cs}]/u;

const EUROPEAN_LETTER =
  /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u;

/** Chinese characters, kana, and the punctuation and wide letters with them. */
const EAST_ASIAN_SIGN =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\u3000-\u33FF\uFE30-\uFE4F\uFF00-\uFFEF]/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HANGUL = /\p{Script=Hangul}/u;

/** An emoji, or the key around a digit that makes one. */
const EMOJI_SIGN = /[\p{Emoji}\u20E3]/u;

/** Signs that belong to no script: punctuation, symbols, accents. */
const SHARED_SIGN = /[\p{Script=Common}\p{Script=Inherited}]/u;

/** Where the symbols begin in Unicode. Punctuation comes before them. */
const FIRST_SYMBOL = '\u2190'; // an arrow

/** Frequent characters that only one of the two ways of writing Chinese has. */
const SIMPLIFIED_ONLY = /[们这说时过还为对发门问间开见书让认话]/u;
const TRADITIONAL_ONLY = /[們這說時過還為對發門問間開見書讓認話]/u;

/** How often each sign occurs in a text. */
type SignAmounts = ReadonlyMap<string, number>;

function countSigns(text: string): SignAmounts {
  const amounts = new Map<string, number>();
  for (const sign of text) amounts.set(sign, (amounts.get(sign) ?? 0) + 1);
  return amounts;
}

function amountOf(pattern: RegExp, amounts: SignAmounts): number {
  let sum = 0;
  for (const [sign, amount] of amounts) if (pattern.test(sign)) sum += amount;
  return sum;
}

/**
 * The East Asian family that the language of a book asks for. A bare `zh` can
 * mean both ways of writing Chinese, so there the text has to tell.
 */
function eastAsianFontOf(language: string): string | null {
  const [name, ...parts] = language.toLowerCase().split(/[-_]/);
  if (name === 'ja') return JAPANESE;
  if (name === 'ko') return KOREAN;
  if (name !== 'zh') return null;
  if (parts.includes('hans')) return SIMPLIFIED;
  if (parts.includes('hant')) return TRADITIONAL;
  // Only a code without the way of writing leaves it to the country.
  if (parts.some(part => ['tw', 'hk', 'mo'].includes(part))) return TRADITIONAL;
  return parts.some(part => ['cn', 'sg'].includes(part)) ? SIMPLIFIED : null;
}

/**
 * The East Asian families in the order in which they are asked for a sign. Each
 * draws the same character in the way of its country. A Chinese book may quote
 * a Japanese word, so a few kana don't make it a Japanese one.
 */
function eastAsianFontsFor(amounts: SignAmounts, language: string): string[] {
  const some = amountOf(EAST_ASIAN_SIGN, amounts) / 10;
  let first = eastAsianFontOf(language);
  if (!first && amountOf(KANA, amounts) > some) first = JAPANESE;
  if (!first && amountOf(HANGUL, amounts) > some) first = KOREAN;
  first ??=
    amountOf(TRADITIONAL_ONLY, amounts) > amountOf(SIMPLIFIED_ONLY, amounts)
      ? TRADITIONAL
      : SIMPLIFIED;
  return [first, ...EAST_ASIAN_FONTS.filter(name => name !== first)];
}

/** The families that may have a sign which a family lacks, the best first. */
type FindCandidates = (sign: string, family: string) => readonly string[];

function candidateFinder(eastAsian: readonly string[]): FindCandidates {
  const scripts = Object.entries(SCRIPT_FONTS).map(([script, name]) => ({
    name,
    own: new RegExp(String.raw`\p{Script=${script}}`, 'u'),
    // Such as a comma that several scripts have in common.
    used: new RegExp(String.raw`\p{Script_Extensions=${script}}`, 'u'),
  }));
  const forSharedSign = (sign: string, texts: readonly string[]) => {
    if (EMOJI_SIGN.test(sign)) return [EMOJI, ...SYMBOL_FONTS, ...texts];
    if (sign >= FIRST_SYMBOL) return [...SYMBOL_FONTS, EMOJI, ...texts];
    const ofScripts = scripts.filter(({ used }) => used.test(sign));
    return [
      ...ofScripts.map(({ name }) => name),
      ...texts,
      ...SYMBOL_FONTS,
      EMOJI,
    ];
  };

  return (sign, family) => {
    const texts = [STAND_INS[family], ...EUROPEAN_FONTS].filter(Boolean);
    if (HANGUL.test(sign)) return [KOREAN];
    if (EAST_ASIAN_SIGN.test(sign)) return eastAsian;
    if (EUROPEAN_LETTER.test(sign)) return texts;
    if (SHARED_SIGN.test(sign)) return forSharedSign(sign, texts);
    return scripts.filter(({ own }) => own.test(sign)).map(({ name }) => name);
  };
}

/** The families that were asked for. Each is loaded only once. */
class Shelf {
  private readonly families = new Map<string, LoadedFamily | null>();

  constructor(private readonly load: LoadFamily) {}

  async add(names: Iterable<string>): Promise<void> {
    const wanted = [...new Set(names)].filter(name => !this.families.has(name));
    await Promise.all(
      wanted.map(async name => {
        this.families.set(name, await this.load(name));
      })
    );
  }

  has(name: string, sign: string): boolean {
    return this.families.get(name)?.has(sign.codePointAt(0) ?? 0) ?? false;
  }
}

/** Loads the fonts that a book needs. */
export async function chooseFonts(
  { rules, text, language = '' }: BookText,
  load: LoadFamily
): Promise<FontChoice> {
  const shelf = new Shelf(load);
  const amounts = countSigns(text);
  // The rules hold the title of the book, which can stand over every page.
  const signs = [...new Set([...amounts.keys(), ...rules])].filter(
    sign => !UNPRINTED.test(sign)
  );
  const eastAsian = eastAsianFontsFor(amounts, language);
  const candidatesFor = candidateFinder(eastAsian);

  const families = familiesIn(rules);
  await shelf.add(families);
  const lacks = families.flatMap(family =>
    signs
      .filter(sign => !shelf.has(family, sign))
      .map(sign => ({ family, sign, candidates: candidatesFor(sign, family) }))
  );
  // Nearly always the best one has the sign, so all of these load at once.
  await shelf.add(lacks.flatMap(({ candidates }) => candidates.slice(0, 1)));

  const standIns = new Set<string>();
  const others = new Set<string>();
  const missing = new Set<string>();
  // One after the other: a font that was loaded for a sign may have the next.
  await forEachSequential(lacks, async ({ family, sign, candidates }) => {
    const standIn = STAND_INS[family];
    const inUse = standIns.has(family) ? [standIn, ...others] : [...others];
    if (inUse.some(name => shelf.has(name, sign))) return;
    const found = await firstResultSequential(candidates, async name => {
      await shelf.add([name]);
      return shelf.has(name, sign) ? name : undefined;
    });
    if (found === undefined) missing.add(sign);
    else if (found === standIn) standIns.add(family);
    else others.add(found);
  });

  return {
    rules: fontRules(
      standIns,
      inOrder(others, eastAsian),
      isEastAsian(amounts)
    ),
    missing: [...missing],
  };
}

/** Whether most of a text is Chinese or Japanese. */
function isEastAsian(amounts: SignAmounts): boolean {
  return amountOf(EAST_ASIAN_SIGN, amounts) > amountOf(/\p{L}/u, amounts) / 2;
}

/**
 * Where two families have the same sign, the first draws it. An emoji font has
 * whole flags, of which others have only the letters.
 */
function inOrder(
  names: ReadonlySet<string>,
  eastAsian: readonly string[]
): string[] {
  const order = new Set([
    ...eastAsian,
    ...Object.values(SCRIPT_FONTS),
    EMOJI,
    ...SYMBOL_FONTS,
    ...EUROPEAN_FONTS,
  ]);
  return [...order].filter(name => names.has(name));
}

/**
 * Punctuation that Chinese and Japanese type has too, but as wide as a whole
 * character. In a book of theirs, it is taken from their font.
 */
const WIDE_PUNCTUATION = '·–—―‘’“”‥…‧⸺';

function fontRules(
  standIns: ReadonlySet<string>,
  others: readonly string[],
  withWidePunctuation: boolean
): string {
  const pairs = [...standIns].map(name => `"${name}": "${STAND_INS[name]}"`);
  const list = [
    'narrow(name)',
    'narrow(stand-ins.at(name, default: name))',
    ...others.map(name => `"${name}"`),
  ];
  const narrow = withWidePunctuation
    ? `(name: name, covers: regex("[^${WIDE_PUNCTUATION}]"))`
    : 'name';
  return `#let stand-ins = (${pairs.join(', ') || ':'})
#let narrow(name) = ${narrow}
#let fonts(name) = (${list.join(', ')})
`;
}

/**
 * Reads the list in which Typst says what a font has: how many code points are
 * missing from the beginning on, how many follow that are there, how many are
 * missing then, and so on.
 */
export function coverageOf(runs: readonly number[]): LoadedFamily['has'] {
  const ends: number[] = [];
  let end = 0;
  for (const length of runs) {
    end += length;
    ends.push(end);
  }
  return codePoint => {
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (ends[middle] <= codePoint) low = middle + 1;
      else high = middle;
    }
    return low < ends.length && low % 2 === 1;
  };
}
