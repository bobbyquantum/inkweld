/**
 * Where the suggestions of an auto-review belong in the text.
 *
 * A model quotes the words that it would change and says where they stand. It
 * miscounts letters, quotes words that occur twice, and corrects a word and
 * the sentence around it at the same time. And while it reads, people go on
 * writing. A suggestion that can't be placed for certain is left out: accepted
 * in the wrong place it would spoil the text.
 */

import type * as YModule from 'yjs';
import type { DocumentCorrectionDto } from './openai-lint.service';

export interface LintSuggestion {
  id: string;
  message: string;
  /** What takes the place of `originalText`. Empty for a remark, which can't be accepted. */
  suggestion: string;
  category: string;
  severity: 'error' | 'warning' | 'suggestion';
  /** Start offset within the paragraph text. */
  paragraphStart: number;
  /** End offset within the paragraph text. */
  paragraphEnd: number;
  originalText: string;
}

/** A letter of the document: a character of one of its texts. */
export interface TextPlace {
  textNode: YModule.XmlText;
  offset: number;
}

export interface ParagraphInfo {
  /** Flat text of the paragraph for LLM input (includes elementRef display text). */
  text: string;
  /**
   * Where each character of `text` stands in the document. Null for what can't
   * be marked: the name in an elementRef chip, and the line end that stands
   * for a line break or a picture.
   */
  places: (TextPlace | null)[];
}

/** A suggestion with the first and the last letter that it is about. */
export interface PlacedSuggestion {
  suggestion: LintSuggestion;
  first: TextPlace;
  last: TextPlace;
  /** The quote begins and ends with a whole word. */
  wholeWords: boolean;
}

const LETTER = /[\p{L}\p{M}\p{N}]/u;

/** Whether the passage begins or ends in the middle of a word. */
function cutsWord(text: string, start: number, end: number): boolean {
  const isLetter = (at: number) => LETTER.test(text.charAt(at));
  // "it" goes on in "it's", but "homme" is a word of its own in "l'homme"
  const next = /['’]/.test(text.charAt(end)) ? end + 1 : end;
  return (isLetter(start - 1) && isLetter(start)) || (isLetter(end - 1) && isLetter(next));
}

/**
 * Where a quote stands in a text. Whole words come before parts of words, and
 * `near`, the position that the model gives, decides between several places.
 * Null when the quote isn't there or nothing tells which place is meant.
 */
export function findQuote(text: string, quote: string, near: number): number | null {
  if (!quote) return null;
  const places: number[] = [];
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) places.push(at);
  const whole = places.filter((at) => !cutsWord(text, at, at + quote.length));

  const distance = (at: number) => Math.abs(at - near);
  const [nearest, next] = (whole.length > 0 ? whole : places).toSorted(
    (a, b) => distance(a) - distance(b)
  );
  // A model that gives no position makes both distances NaN
  if (next !== undefined && !(distance(nearest) < distance(next))) return null;
  return nearest ?? null;
}

/** Turn the model's corrections into suggestions for the text that it has read. */
export function placeCorrections(
  corrections: DocumentCorrectionDto[],
  paragraphs: ParagraphInfo[]
): PlacedSuggestion[] {
  return withoutOverlaps(
    corrections
      .map((correction) => placeCorrection(correction, paragraphs[correction.paragraph_index]))
      .filter((placed) => placed !== null)
  );
}

function placeCorrection(
  correction: DocumentCorrectionDto,
  paragraph: ParagraphInfo | undefined
): PlacedSuggestion | null {
  if (!paragraph) return null;
  const originalText = asString(correction.original_text);
  // Some models write the number as text; others leave it out or write null
  const near = Number.parseFloat(String(correction.start_pos));
  const start = findQuote(paragraph.text, originalText, near);
  if (start === null) return null;

  // A mark can't hold a mention or a line break, and Accept replaces the words
  // of one text only.
  const end = start + originalText.length;
  const places = paragraph.places.slice(start, end);
  const [first] = places;
  const last = places.at(-1);
  if (!first || !last || places.some((place) => place?.textNode !== first.textNode)) return null;

  const corrected = asString(correction.corrected_text);
  const category = asString(correction.error_type);
  return {
    suggestion: {
      id: `${correction.paragraph_index}-${start}-${crypto.randomUUID()}`,
      message: asString(correction.recommendation),
      suggestion: corrected === originalText ? '' : corrected,
      category,
      severity: severityOf(category),
      paragraphStart: start,
      paragraphEnd: end,
      originalText,
    },
    first,
    last,
    wholeWords: !cutsWord(paragraph.text, start, end),
  };
}

/**
 * A letter carries the mark of one suggestion only. Of those that share words
 * the shortest stays, so the corrections in a sentence win over a new version
 * of the whole sentence.
 */
function withoutOverlaps(placed: PlacedSuggestion[]): PlacedSuggestion[] {
  const overlap = (a: PlacedSuggestion, b: PlacedSuggestion) =>
    a.first.textNode === b.first.textNode &&
    a.first.offset <= b.last.offset &&
    b.first.offset <= a.last.offset;
  const length = ({ suggestion }: PlacedSuggestion) => suggestion.originalText.length;

  const kept = new Set<PlacedSuggestion>();
  for (const one of placed.toSorted((a, b) => length(a) - length(b))) {
    if (![...kept].some((other) => overlap(one, other))) kept.add(one);
  }
  return placed.filter((one) => kept.has(one));
}

/**
 * Where the words that a model has read stand in the document now: `placed` is
 * about a copy that was made before. Null when they read differently by now or
 * are gone, or when the last word has grown into another one.
 */
export function findAgain(
  Y: typeof YModule,
  { suggestion, first, last, wholeWords }: PlacedSuggestion,
  doc: YModule.Doc
): TextPlace | null {
  const now = ({ textNode, offset }: TextPlace) =>
    Y.createAbsolutePositionFromRelativePosition(
      Y.createRelativePositionFromTypeIndex(textNode, offset),
      doc
    );
  const start = now(first);
  const end = now(last);
  if (!(start?.type instanceof Y.XmlText) || end?.type !== start.type) return null;

  const text = textOf(start.type);
  const stop = end.index + 1;
  if (text.slice(start.index, stop) !== suggestion.originalText) return null;
  if (wholeWords && cutsWord(text, start.index, stop)) return null;
  return { textNode: start.type, offset: start.index };
}

/** The characters of a Yjs text without its formatting; positions in it are Yjs offsets. */
export function textOf(text: YModule.XmlText): string {
  return (text.toDelta() as { insert: unknown }[]).map(({ insert }) => asString(insert)).join('');
}

/**
 * How a suggestion is marked: mistakes stand out from matters of style.
 * The model names the category freely, so match on what the name contains.
 */
function severityOf(category: string): LintSuggestion['severity'] {
  if (/spell|typo(?!graph(?:y|ic)\b)|gramma|punctuation/i.test(category)) return 'error';
  if (/agreement|tense|consisten|repeat|repetit/i.test(category)) return 'warning';
  return 'suggestion';
}

/** Coerce an unknown value to a string without risking the
 *  "[object Object]" fallback that `String(obj)` would produce. */
export function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
