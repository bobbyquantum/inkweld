/**
 * Publish-time typography: straight quotes and hyphen runs become the curly
 * quotes, apostrophes and dashes a typeset book uses.
 *
 * Stored documents are never touched. The editor keeps what was typed, and
 * generators run the content tree through {@link smartenDocument} on the way
 * out. Kept free of Angular so it can be tested directly.
 */
import {
  PublishFormat,
  type PublishPlan,
  PublishPlanItemType,
} from '@models/publish-plan';
import { mayHoldAddress, piecesOf } from '@utils/web-addresses';

import type { RenderedWorldbuildingEntry } from './worldbuilding-publish-renderer.service';

/** Quote marks for one language. */
export interface QuoteStyle {
  open: string;
  close: string;
  openInner: string;
  closeInner: string;
  /** Text inserted inside the outer quotes (French wants a no-break space). */
  pad?: string;
}

const EN: QuoteStyle = {
  open: '“',
  close: '”',
  openInner: '‘',
  closeInner: '’',
};

const QUOTE_STYLES: Record<string, QuoteStyle> = {
  en: EN,
  nl: EN,
  pt: EN,
  ar: EN,
  he: EN,
  de: {
    open: '„',
    close: '“',
    openInner: '‚',
    closeInner: '‘',
  },
  cs: {
    open: '„',
    close: '“',
    openInner: '‚',
    closeInner: '‘',
  },
  sk: {
    open: '„',
    close: '“',
    openInner: '‚',
    closeInner: '‘',
  },
  sl: {
    open: '„',
    close: '“',
    openInner: '‚',
    closeInner: '‘',
  },
  pl: {
    open: '„',
    close: '”',
    openInner: '‚',
    closeInner: '’',
  },
  sv: {
    open: '”',
    close: '”',
    openInner: '’',
    closeInner: '’',
  },
  fi: {
    open: '”',
    close: '”',
    openInner: '’',
    closeInner: '’',
  },
  da: {
    open: '»',
    close: '«',
    openInner: '›',
    closeInner: '‹',
  },
  nb: {
    open: '«',
    close: '»',
    openInner: '‘',
    closeInner: '’',
  },
  fr: {
    open: '«',
    close: '»',
    openInner: '“',
    closeInner: '”',
    pad: ' ',
  },
  es: {
    open: '«',
    close: '»',
    openInner: '“',
    closeInner: '”',
  },
  it: {
    open: '«',
    close: '»',
    openInner: '“',
    closeInner: '”',
  },
  ru: {
    open: '«',
    close: '»',
    openInner: '„',
    closeInner: '“',
  },
  uk: {
    open: '«',
    close: '»',
    openInner: '„',
    closeInner: '“',
  },
  ja: {
    open: '「',
    close: '」',
    openInner: '『',
    closeInner: '』',
  },
  zh: EN,
  th: EN,
};
QUOTE_STYLES['no'] = QUOTE_STYLES['nb'];
QUOTE_STYLES['nn'] = QUOTE_STYLES['nb'];

/** Languages that set a parenthetical dash as a spaced en dash, not an em dash. */
const SPACED_EN_DASH = new Set([
  'de',
  'cs',
  'sk',
  'pl',
  'ru',
  'uk',
  'fr',
  'it',
  'nl',
]);

const EN_DASH = '–';
const EM_DASH = '—';
const APOSTROPHE = '’';
/** Feet or minutes, and inches or seconds. */
const PRIME = '′';
const DOUBLE_PRIME = '″';
/** Stands in for non-text content (inline code, images…) in a text run. */
const OBJECT = '￼';

const primaryLanguage = (language: string | undefined): string =>
  (language ?? 'en').split(/[-_]/)[0].toLowerCase();

export function quoteStyleFor(language: string | undefined): QuoteStyle {
  return QUOTE_STYLES[primaryLanguage(language)] ?? EN;
}

/** Written without blanks, so that quotes are told apart by turns. */
const PAIRED_QUOTES = new Set(['zh', 'ja', 'th']);

/**
 * Words that take a leading apostrophe, not an opening quote ('tis, 'em…).
 * What is short for something in one language is a word in another ('im Haus').
 */
const ELISIONS: Record<string, RegExp> = {
  en: /^(?:tis|twas|twere|twill|em|cause|cos|til|round|n|im|ere)(?![\p{L}\p{N}])/iu,
  de: /^(?:s|n|ne|nen|nem|ner|ran|rauf|raus|rein|rum|runter|rüber)(?![\p{L}\p{N}])/iu,
  nl: /^(?:s|t|n|k|m|r|ns)(?![\p{L}\p{N}])/iu,
};

const OPENING_CONTEXT = new RegExp(
  String.raw`[\s([{${EM_DASH}${EN_DASH}\u00A0${OBJECT}]`
);
const DASH = /[—–]/;
/** What follows a quotation and doesn't begin one, as three dots might. */
const AFTER_QUOTATION = /^(?:[\s,;:!?)\]}]|\.(?!\.))/;
const QUOTE_MARK = /["']/;
const WORD_CHAR = /[\p{L}\p{N}]/u;
const LATIN_CHAR = /[\p{Script=Latin}\p{N}]/u;
const isOpeningContext = (prev: string | undefined, quotes: QuoteStyle) =>
  prev === undefined ||
  OPENING_CONTEXT.test(prev) ||
  prev === quotes.open ||
  prev === quotes.openInner;

/** Working state while converting one run of text. */
interface RunContext {
  language: string;
  quotes: QuoteStyle;
  dash: string;
  /** The input, one entry per character. */
  chars: string[];
  /** What each input character becomes ('' when merged into a neighbour). */
  out: string[];
  /** How many quotes of each kind are open at this point. */
  outer: number;
  inner: number;
}

/** The last character already written before position `i`. */
function prevWritten(ctx: RunContext, i: number): string | undefined {
  for (let j = i - 1; j >= 0; j--) {
    if (ctx.out[j]) return ctx.out[j].slice(-1);
  }
  return undefined;
}

const isSpace = (ch: string | undefined): boolean =>
  ch !== undefined && /\s/.test(ch);

/** A blank between two words of a line, not the end of the line. */
const isBlank = (ch: string | undefined): boolean =>
  ch !== undefined && /[^\S\r\n]/.test(ch);

const matches = (pattern: RegExp, ch: string | undefined): boolean =>
  ch !== undefined && pattern.test(ch);

/**
 * `--` and `---` become a dash; a lone hyphen between spaced words becomes
 * an en dash. Returns how many extra characters were consumed, or -1 when
 * position `i` is not a dash.
 */
function convertDash(ctx: RunContext, i: number): number {
  const { chars, out } = ctx;
  if (chars[i] !== '-') return -1;
  if (chars[i + 1] === '-') {
    const long = chars[i + 2] === '-';
    out[i] = long ? EM_DASH : ctx.dash;
    out[i + 1] = '';
    if (long) out[i + 2] = '';
    return long ? 2 : 1;
  }
  const spaced = isBlank(chars[i - 1]) && isSpace(chars[i + 1]);
  if (spaced && i > 1 && !isSpace(chars[i - 2])) {
    out[i] = EN_DASH;
    return 0;
  }
  return -1;
}

/** A figure of a measure (6, 10½, 2.5) at the end, not a year or a word. */
const FIGURE =
  /(?:^|[\s([{“”„«»‘‚‹›「『—–\-′″°×x])\d{1,3}(?:[.,]\d{1,2})?\p{No}?$/u;
/** The same with feet or minutes before it: 5′10. */
const FIGURE_AFTER_FEET = /′ ?\d{1,2}(?:[.,]\d{1,2})?\p{No}?$/u;
const FIGURE_AFTER_DEGREES = /° ?\d{1,2}(?:[.,]\d{1,3})?$/;
/** Inches, or the other side of an area (6'x4'), but no thousands (1'000). */
const AFTER_FEET = /^(?: ?\d{1,2}(?!\d)|[x×] ?\d)/;
/** Feet and inches as they are typed. */
const TYPED_INCHES = /\d' ?\d{1,2}(?:[.,]\d{1,2})?\p{No}?"/gu;

/** The few characters written before position `i`, enough for a figure. */
const writtenBefore = ({ out }: RunContext, i: number): string =>
  out.slice(Math.max(0, i - 12), i).join('');

/** Whether the mark at `i` stands for feet (5'10", 6' tall) or minutes. */
function isFeet(ctx: RunContext, i: number): boolean {
  const before = writtenBefore(ctx, i);
  if (FIGURE_AFTER_DEGREES.test(before)) return true;
  if (!FIGURE.test(before)) return false;
  const rest = ctx.chars.slice(i + 1, i + 5).join('');
  if (AFTER_FEET.test(rest)) return true;
  return ctx.inner === 0 && !matches(WORD_CHAR, ctx.chars[i + 1]);
}

/** Whether the mark at `i` stands for inches (5'10", a 6" nail) or seconds. */
function isInches(ctx: RunContext, i: number): boolean {
  const before = writtenBefore(ctx, i);
  const afterFeet = FIGURE_AFTER_FEET.test(before);
  if (!afterFeet) {
    const mayOpen = ctx.outer > 0 || PAIRED_QUOTES.has(ctx.language);
    return !mayOpen && FIGURE.test(before);
  }
  if (ctx.outer === 0) return true;
  // "He's 5'10", she said. Or is it "He's 5'10"," she said? The quotes that
  // are still to come tell whether this one has to close the speech.
  const rest = ctx.chars
    .slice(i + 1)
    .join('')
    .replaceAll(TYPED_INCHES, '');
  return rest.split('"').length % 2 === 0;
}

/**
 * Whether the quote at `i` begins a quotation, by what stands beside it.
 * `open` is the number of its kind that are open.
 */
function opensQuotation(ctx: RunContext, i: number, open: number): boolean {
  const next = ctx.chars[i + 1];
  const prev = prevWritten(ctx, i);
  if (next === undefined || !isOpeningContext(prev, ctx.quotes)) return false;
  // "I thought--" he said: after a dash, what follows has to tell.
  const afterDash = matches(DASH, prev);
  const rest = ctx.chars.slice(i + 1, i + 3).join('');
  if (AFTER_QUOTATION.test(rest)) return open === 0 && !afterDash;
  return !(afterDash && open > 0 && matches(QUOTE_MARK, next));
}

function doubleQuote(ctx: RunContext, i: number): string {
  if (isInches(ctx, i)) return DOUBLE_PRIME;
  const { quotes, chars } = ctx;
  const pad = quotes.pad ?? '';
  const opens = PAIRED_QUOTES.has(ctx.language)
    ? ctx.outer === 0
    : opensQuotation(ctx, i, ctx.outer);
  if (opens) {
    ctx.outer++;
    return quotes.open + (isSpace(chars[i + 1]) ? '' : pad);
  }
  ctx.outer = Math.max(0, ctx.outer - 1);
  const before = chars[i - 1];
  const needsPad = before !== undefined && !isSpace(before);
  return (needsPad ? pad : '') + quotes.close;
}

/** Whether the mark at `i` stands for letters left out: 'tis, 'em, '90s. */
function isElision(ctx: RunContext, i: number): boolean {
  const rest = ctx.chars.slice(i + 1, i + 9).join('');
  return !!ELISIONS[ctx.language]?.test(rest) || /^\d\d(?!\d)/.test(rest);
}

function singleQuote(ctx: RunContext, i: number): string {
  if (isFeet(ctx, i)) return PRIME;
  const prev = prevWritten(ctx, i);
  const next = ctx.chars[i + 1];
  const paired = PAIRED_QUOTES.has(ctx.language);
  const letter = paired ? LATIN_CHAR : WORD_CHAR;
  if (matches(letter, prev) && matches(letter, next)) return APOSTROPHE;
  if (isOpeningContext(prev, ctx.quotes) && isElision(ctx, i)) {
    return APOSTROPHE;
  }
  const opens = paired
    ? ctx.inner === 0
    : !isSpace(next) && opensQuotation(ctx, i, ctx.inner);
  if (opens) {
    ctx.inner++;
    return ctx.quotes.openInner;
  }
  // The dogs' bowls: with no quotation to close, letters are left out.
  if (ctx.inner === 0) return APOSTROPHE;
  ctx.inner--;
  return ctx.quotes.closeInner;
}

/**
 * Where each web address in a text ends, by the place where it starts. They
 * stay as typed: with a dash in it, nobody could visit one.
 */
function webAddresses(text: string): Map<number, number> {
  const ends = new Map<number, number>();
  if (!mayHoldAddress(text)) return ends;
  let start = 0;
  for (const piece of piecesOf(text)) {
    const end = start + Array.from(piece.text).length;
    if (piece.href) ends.set(start, end);
    start = end;
  }
  return ends;
}

/**
 * Convert a run of text. The run may be a whole paragraph assembled from
 * several marked pieces, so a quote at the start of a piece still sees what
 * precedes it. Returns, for every input character, what it becomes (an empty
 * string when it was merged into the previous replacement), which lets the
 * caller split the result back into its pieces.
 */
function convertRun(text: string, language: string | undefined): string[] {
  const chars = Array.from(text);
  const primary = primaryLanguage(language);
  const ctx: RunContext = {
    language: QUOTE_STYLES[primary] ? primary : 'en',
    quotes: quoteStyleFor(language),
    dash: SPACED_EN_DASH.has(primary) ? EN_DASH : EM_DASH,
    chars,
    out: chars.slice(),
    outer: 0,
    inner: 0,
  };
  const addresses = webAddresses(text);

  let i = 0;
  while (i < chars.length) {
    const addressEnd = addresses.get(i);
    if (addressEnd !== undefined) {
      i = addressEnd;
      continue;
    }
    const merged = convertDash(ctx, i);
    if (merged < 0 && chars[i] === '"') ctx.out[i] = doubleQuote(ctx, i);
    if (merged < 0 && chars[i] === "'") ctx.out[i] = singleQuote(ctx, i);
    i += 1 + Math.max(0, merged);
  }
  return ctx.out;
}

/** Convert a text of its own. Each of its lines is a run. */
export function smartenText(text: string, language?: string): string {
  return text
    .split('\n')
    .map(line => convertRun(line, language).join(''))
    .join('\n');
}

/**
 * Convert text pieces that form one run (the leaves of a paragraph).
 * `null` entries are boundaries that must not be converted (inline code,
 * images, …): they keep their place in the context but are returned as-is.
 */
export function smartenSegments(
  segments: (string | null)[],
  language?: string
): (string | null)[] {
  const joined = segments.map(s => s ?? OBJECT).join('');
  const converted = convertRun(joined, language);
  const result: (string | null)[] = [];
  let offset = 0;
  for (const segment of segments) {
    if (segment === null) {
      result.push(null);
      offset += 1;
      continue;
    }
    const length = Array.from(segment).length;
    result.push(converted.slice(offset, offset + length).join(''));
    offset += length;
  }
  return result;
}

// ── Document tree ────────────────────────────────────────────────────────

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Block nodes whose text is literal and must stay as typed. */
const LITERAL_NODES = new Set(['code_block', 'codeblock', 'pre', 'code']);
const LINE_BREAKS = new Set(['hard_break', 'hardbreak', 'br']);

function nodeName(node: Rec): string {
  if (typeof node['nodeName'] === 'string')
    return node['nodeName'].toLowerCase();
  if (typeof node['type'] === 'string') return node['type'].toLowerCase();
  return '';
}

function hasCodeMark(node: Rec): boolean {
  const marks = node['marks'];
  if (!Array.isArray(marks)) return false;
  return (marks as unknown[]).some(m => {
    const type = isRec(m) ? m['type'] : m;
    return typeof type === 'string' && type.toLowerCase() === 'code';
  });
}

/** The name a linked element shows in the text, or null for other nodes. */
function linkedName(node: Rec): string | null {
  const attrs = node['attrs'];
  if (nodeName(node) !== 'elementref' || !isRec(attrs)) return null;
  return typeof attrs['displayText'] === 'string' ? attrs['displayText'] : null;
}

/** What a child adds to the text of its block, or null if it isn't text. */
function textOf(child: unknown): string | null {
  if (typeof child === 'string') return child;
  if (!isRec(child)) return null;
  if (typeof child['text'] === 'string') {
    return hasCodeMark(child) ? null : child['text'];
  }
  return LINE_BREAKS.has(nodeName(child)) ? '\n' : linkedName(child);
}

/** The child with its text, see {@link textOf}, replaced by `text`. */
function withText(child: unknown, text: string): unknown {
  if (!isRec(child)) return text;
  if (typeof child['text'] === 'string') return { ...child, text };
  if (linkedName(child) === null) return child;
  return { ...child, attrs: { ...(child['attrs'] as Rec), displayText: text } };
}

/**
 * Return a copy of a document tree with typographic quotes and dashes
 * applied. Accepts both ProseMirror JSON (`type`/`content`/`text`) and the
 * Yjs shape (`nodeName`/`children`, string leaves). Code blocks and
 * code-marked text are left alone; the input is not modified.
 */
export function smartenDocument<T>(doc: T, language?: string): T {
  return smartenNode(doc, language) as T;
}

function childKey(node: Rec): 'content' | 'children' | null {
  if (Array.isArray(node['content'])) return 'content';
  if (Array.isArray(node['children'])) return 'children';
  return null;
}

function smartenNode(node: unknown, language: string | undefined): unknown {
  if (Array.isArray(node)) return smartenChildren(node, language);
  if (!isRec(node)) return node;
  if (LITERAL_NODES.has(nodeName(node))) return node;

  const key = childKey(node);
  if (!key) return node;
  return {
    ...node,
    [key]: smartenChildren(node[key] as unknown[], language),
  };
}

function smartenChildren(
  children: unknown[],
  language: string | undefined
): unknown[] {
  // A textblock: convert its text as one run so context carries across marks.
  const segments = children.map(textOf);
  const converted = smartenSegments(segments, language);
  return children.map((child, i) => {
    const text = converted[i];
    return text === null ? smartenNode(child, language) : withText(child, text);
  });
}

// ── Plan option ──────────────────────────────────────────────────────────

/**
 * The language to typeset a plan's text in, or null when typographic
 * conversion is off. Plans that never set the option follow the format's
 * default: on for the typeset outputs (EPUB, PDF, HTML, website), off for
 * Markdown, whose output is source text a person may edit further.
 */
export function typographyLanguageFor(plan: PublishPlan): string | null {
  const enabled =
    plan.options.typographicQuotes ?? plan.format !== PublishFormat.MARKDOWN;
  return enabled ? plan.metadata.language || 'en' : null;
}

/**
 * The plan with the text it prints itself (book details, headings, front and
 * back matter) typeset like the documents, so a chapter title in the contents
 * has the same quotes as the one above the chapter. Returns the plan as it is
 * when typographic conversion is off.
 */
export function typesetPlan(plan: PublishPlan): PublishPlan {
  const language = typographyLanguageFor(plan);
  if (language === null) return plan;
  const smart = <T extends string | undefined>(text: T): T =>
    (text ? smartenText(text, language) : text) as T;
  return {
    ...plan,
    metadata: {
      ...plan.metadata,
      title: smart(plan.metadata.title),
      subtitle: smart(plan.metadata.subtitle),
      author: smart(plan.metadata.author),
      series: smart(plan.metadata.series),
    },
    items: plan.items.map(item => {
      switch (item.type) {
        case PublishPlanItemType.Element:
          return { ...item, titleOverride: smart(item.titleOverride) };
        case PublishPlanItemType.TableOfContents:
        case PublishPlanItemType.Worldbuilding:
          return { ...item, title: smart(item.title) };
        case PublishPlanItemType.Frontmatter:
        case PublishPlanItemType.Backmatter:
          return {
            ...item,
            customTitle: smart(item.customTitle),
            customContent: smart(item.customContent),
          };
        default:
          return item;
      }
    }),
  };
}

/** Elements with their names typeset; see {@link typesetPlan}. */
export function typesetElements<T extends { name: string }>(
  elements: readonly T[],
  language: string | null
): T[] {
  if (language === null) return [...elements];
  return elements.map(element => ({
    ...element,
    name: smartenText(element.name, language),
  }));
}

/**
 * Characters, places and other entries with their texts typeset; see
 * {@link typesetPlan}.
 */
export function typesetEntries(
  entries: RenderedWorldbuildingEntry[],
  language: string | null
): RenderedWorldbuildingEntry[] {
  if (language === null) return entries;
  const smart = <T extends string | undefined>(text: T): T =>
    (text ? smartenText(text, language) : text) as T;
  return entries.map(entry => ({
    ...entry,
    title: smart(entry.title),
    schemaLabel: smart(entry.schemaLabel),
    description: smart(entry.description),
    tabs: entry.tabs.map(tab => ({
      ...tab,
      label: smart(tab.label),
      fields: tab.fields.map(field => ({
        ...field,
        label: smart(field.label),
        displayValue: smart(field.displayValue),
        links: field.links?.map(link => ({ ...link, name: smart(link.name) })),
      })),
    })),
  }));
}
