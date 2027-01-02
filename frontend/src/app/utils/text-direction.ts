/**
 * Which way a text is written.
 *
 * A browser finds it out from the first letter (`dir="auto"`). That turns a
 * Hebrew sentence that begins with a Latin name the wrong way, and an English
 * one that begins with a Hebrew word. So the words are counted here, and a text
 * without any goes with what surrounds it.
 */

export type TextDirection = 'ltr' | 'rtl';

/** How many words of a text are written in each direction. */
export type DirectionCount = Readonly<Record<TextDirection, number>>;

/** The first letter decides. A web address is one word, whatever it holds. */
const WORD = /(\p{L})\S*/gu;

/** Hebrew, Arabic, Syriac, Thaana, N'Ko, Adlam and the like. */
const RTL_LETTER =
  /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;

/** Signs that show nothing and say which way the text after them runs. */
const LEADING_MARK = /^\P{L}*?([\u061C\u200E\u200F])/u;

const LEFT_TO_RIGHT_MARK = '\u200E';

const NO_WORDS: DirectionCount = { ltr: 0, rtl: 0 };

/** The scripts of living and some older languages, by their ISO 15924 codes. */
const RTL_SCRIPTS = new Set([
  'Adlm',
  'Arab',
  'Aran',
  'Armi',
  'Hebr',
  'Mand',
  'Mend',
  'Nkoo',
  'Rohg',
  'Samr',
  'Syrc',
  'Thaa',
  'Yezi',
]);

/**
 * Counts the words of a text. A direction mark before the first of them, as
 * Word and others write it, says outright how the text runs.
 */
export function countDirections(text: string): DirectionCount {
  const mark = LEADING_MARK.exec(text)?.[1];
  if (mark) {
    return mark === LEFT_TO_RIGHT_MARK
      ? { ltr: 1, rtl: 0 }
      : { ltr: 0, rtl: 1 };
  }
  let rtl = 0;
  let all = 0;
  for (const [, firstLetter] of text.matchAll(WORD)) {
    all++;
    if (RTL_LETTER.test(firstLetter)) rtl++;
  }
  return { ltr: all - rtl, rtl };
}

export function sumDirections(
  counts: Iterable<DirectionCount>
): DirectionCount {
  let sum = NO_WORDS;
  for (const { ltr, rtl } of counts) {
    sum = { ltr: sum.ltr + ltr, rtl: sum.rtl + rtl };
  }
  return sum;
}

/** The direction of most words. `otherwise` counts where neither has more. */
export function mainDirection(
  { ltr, rtl }: DirectionCount,
  otherwise: TextDirection
): TextDirection {
  if (ltr === rtl) return otherwise;
  return rtl > ltr ? 'rtl' : 'ltr';
}

/**
 * The direction of one paragraph or line among others. Latin names and terms
 * are common in Hebrew and Arabic texts, more than the other way round, so one
 * word of theirs is enough between paragraphs that run from right to left.
 */
export function directionAmong(
  count: DirectionCount,
  around: TextDirection
): TextDirection {
  return around === 'rtl' && count.rtl > 0
    ? 'rtl'
    : mainDirection(count, around);
}

/** {@link directionAmong} for a text of its own, such as a title. */
export function textDirection(
  text: string,
  around: TextDirection
): TextDirection {
  return directionAmong(countDirections(text), around);
}

/** The direction of a language, given by its code, such as `ar` or `pa-PK`. */
export function languageDirection(language: string | undefined): TextDirection {
  try {
    const code = (language ?? '').trim().replaceAll('_', '-');
    const { script = '' } = new Intl.Locale(code).maximize();
    return RTL_SCRIPTS.has(script) ? 'rtl' : 'ltr';
  } catch {
    return 'ltr'; // Not a language code
  }
}
