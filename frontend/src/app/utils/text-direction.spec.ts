import { describe, expect, it } from 'vitest';

import {
  countDirections,
  languageDirection,
  mainDirection,
  sumDirections,
  textDirection,
} from './text-direction';

const RIGHT_TO_LEFT_MARK = '\u200F';
const ARABIC_LETTER_MARK = '\u061C';
const LEFT_TO_RIGHT_MARK = '\u200E';

describe('the direction of a text', () => {
  it.each([
    ['Hebrew', 'שלום', 'rtl'],
    ['Arabic', 'سلام', 'rtl'],
    ['Persian', 'پنجره', 'rtl'],
    ['Arabic in its old code points', 'ﺳﻼﻡ', 'rtl'],
    ['Syriac', 'ܫܠܡܐ', 'rtl'],
    ['Thaana', 'ދިވެހި', 'rtl'],
    ['N’Ko', 'ߒߞߏ', 'rtl'],
    ['Adlam', '𞤀𞤣𞤤𞤢𞤥', 'rtl'],
    ['Rohingya', '𐴀𐴁𐴂', 'rtl'],
    ['Latin', 'Zażółć', 'ltr'],
    ['Greek', 'δρόμος', 'ltr'],
    ['Hindi', 'सड़क', 'ltr'],
    ['Japanese', '海への道', 'ltr'],
  ] as const)('knows how %s letters are written', (_script, text, expected) => {
    const none = { ltr: 0, rtl: 0 };
    expect(countDirections(`12 (${text})!`)).toEqual({
      ...none,
      [expected]: 1,
    });
  });

  it.each([
    ['', 0, 0],
    ['12, 1984 – €!', 0, 0],
    ['The road to שלום', 3, 1],
    ['“שלום!” (Berlin)', 1, 1],
    // The first letter of a word decides, and an address is one word.
    ['Xשלום', 1, 0],
    ['https://example.org/שלום', 1, 0],
    // What Word writes to say how a line runs.
    [`${RIGHT_TO_LEFT_MARK}Berlin, Haifa`, 0, 1],
    [`(${ARABIC_LETTER_MARK}Berlin)`, 0, 1],
    [`${LEFT_TO_RIGHT_MARK}שלום לך`, 1, 0],
    // Between words it only orders the signs beside it.
    [`Berlin ${RIGHT_TO_LEFT_MARK}שלום`, 1, 1],
  ])('counts the words of “%s”', (text, ltr, rtl) => {
    expect(countDirections(text)).toEqual({ ltr, rtl });
  });

  it('adds the words of several texts', () => {
    const counts = ['Two words', 'שלום', ''].map(countDirections);

    expect(sumDirections(counts)).toEqual({ ltr: 2, rtl: 1 });
    expect(sumDirections([])).toEqual({ ltr: 0, rtl: 0 });
  });

  it.each([
    [{ ltr: 3, rtl: 1 }, 'ltr', 'ltr'],
    [{ ltr: 1, rtl: 3 }, 'rtl', 'rtl'],
    [{ ltr: 2, rtl: 2 }, 'ltr', 'rtl'],
    [{ ltr: 0, rtl: 0 }, 'ltr', 'rtl'],
  ])('takes %o for %s, or for %s where rtl goes before', (count, ltr, rtl) => {
    expect(mainDirection(count, 'ltr')).toBe(ltr);
    expect(mainDirection(count, 'rtl')).toBe(rtl);
  });

  it.each([
    ['12!', 'ltr', 'rtl'],
    ['Berlin.', 'ltr', 'ltr'],
    ['שלום.', 'rtl', 'rtl'],
    // One Hebrew word is a guest in an English text. In a Hebrew one, three
    // Latin names are.
    ['שלום is how they greet each other', 'ltr', 'rtl'],
    ['Anna, Tom ו-Mia הלכו', 'ltr', 'rtl'],
    ['Anna הלכה אל הים', 'rtl', 'rtl'],
  ])('writes “%s” as %s, or as %s among others', (text, ltr, rtl) => {
    expect(textDirection(text, 'ltr')).toBe(ltr);
    expect(textDirection(text, 'rtl')).toBe(rtl);
  });

  it.each(
    'ar arc ar-EG AR he iw he_IL yi fa fa-IR ur ps sd ug ckb ks dv nqo pa-PK az-IR ha-Arab syr ff-Adlm rhg-Rohg sam-Samr'.split(
      ' '
    )
  )('knows that the language %s runs from right to left', language => {
    expect(languageDirection(` ${language} `)).toBe('rtl');
  });

  it.each([
    'en',
    'de-AT',
    'ja',
    'zh-Hant-TW',
    'el',
    'hi',
    'pa',
    'ar-Latn',
    'tr',
    // Not codes
    'English',
    'he"><x',
    '',
    undefined,
  ])('takes the language %s for one from left to right', language => {
    expect(languageDirection(language)).toBe('ltr');
  });
});
