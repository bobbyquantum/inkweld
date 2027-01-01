import { PUBLISH_FONT_TOKENS } from '@models/publish-style';
import { describe, expect, it, vi } from 'vitest';

import publishFonts from '../../../../scripts/publish-fonts.json';
import {
  type BookText,
  chooseFonts,
  coverageOf,
  fontFilesOf,
  type LoadFamily,
  PDF_FONTS,
  typstFonts,
} from './typst-fonts';

const LATIN = /[ -~\u00A0-\u00FF–—‘’“”…]/u;
const EUROPEAN = /[ -\u052F–—‘’“”…⁂]/u;
const HAN = /[\p{Script=Han}\u3000-\u303F\uFF00-\uFFEF–—‘’“”…]/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}ー]/u;

/** What the fonts of these tests have. All others have nothing. */
const SHELF: Readonly<Record<string, RegExp[]>> = {
  'EB Garamond': [EUROPEAN],
  Lato: [LATIN],
  'Courier Prime': [LATIN],
  'Source Code Pro': [LATIN, /[\u0400-\u04FF]/u],
  Carlito: [/[ -\u04FF]/u],
  'Noto Serif': [EUROPEAN, /[⁂※]/u],
  'Noto Naskh Arabic': [/[\p{Script=Arabic}،؛؟]/u],
  'Noto Serif Thai': [/\p{Script=Thai}/u],
  'Noto Serif SC': [HAN],
  'Noto Serif TC': [HAN],
  'Noto Serif JP': [HAN, KANA, /[㌀龘]/u],
  'Noto Serif KR': [/\p{Script=Hangul}/u],
  'Noto Emoji': [/[\p{Emoji}\u20E3]/u],
  'Noto Sans Symbols': [/[★✓]/u],
  'Noto Sans Symbols 2': [/[❦✓]/u],
  'Noto Sans Math': [/[∑★]/u],
};

function shelf(changes: Readonly<Record<string, RegExp[] | null>> = {}) {
  const fonts = { ...SHELF, ...changes };
  return vi.fn<LoadFamily>(name => {
    const patterns = name in fonts ? fonts[name] : [];
    return Promise.resolve(
      patterns && {
        has: codePoint =>
          patterns.some(pattern =>
            pattern.test(String.fromCodePoint(codePoint))
          ),
      }
    );
  });
}

/** Which fonts a text in EB Garamond gets, and from what they are loaded. */
async function choose(
  text: string,
  {
    family = 'EB Garamond',
    language,
    load = shelf(),
  }: Partial<BookText & { family: string; load: ReturnType<typeof shelf> }> = {}
) {
  const rules = `set text(font: ${typstFonts(family)})`;
  const choice = await chooseFonts({ rules, text, language }, load);
  const [, standIns, list] =
    /stand-ins = \((.*?)\)\n[^]*#let fonts\(name\) = \((.*)\)\n$/.exec(
      choice.rules
    ) ?? [];
  return {
    ...choice,
    standIns,
    others: Array.from(list.matchAll(/"([^"]+)"/g), ([, name]) => name),
    loaded: load.mock.calls.map(([name]) => name),
  };
}

describe('typst-fonts', () => {
  describe('the font files', () => {
    it('are those that the install script downloads', () => {
      const listed = Object.entries(publishFonts).map(
        ([name, { files }]) => [name, Object.keys(files)] as const
      );
      expect(Object.fromEntries(listed)).toEqual(
        Object.fromEntries(PDF_FONTS.map(name => [name, fontFilesOf(name)]))
      );
    });

    it('come from addresses whose content never changes', () => {
      for (const { files } of Object.values(publishFonts)) {
        for (const { url, sha256 } of Object.values(files)) {
          expect(url).toMatch(
            /^https:\/\/fonts\.gstatic\.com\/s\/\w+\/v\d+\/[\w-]+\.ttf$/
          );
          expect(sha256).toMatch(/^[0-9a-f]{64}$/);
        }
      }
    });

    it('include all four faces of every font that a style can name', () => {
      for (const { typst } of Object.values(PUBLISH_FONT_TOKENS)) {
        expect(PDF_FONTS).toContain(typst);
        expect(fontFilesOf(typst)).toHaveLength(4);
      }
    });

    it('have the name of the family, the weight and the style', () => {
      expect(fontFilesOf('Source Serif 4')).toEqual([
        'source-serif-4-400-normal.ttf',
        'source-serif-4-400-italic.ttf',
        'source-serif-4-700-normal.ttf',
        'source-serif-4-700-italic.ttf',
      ]);
      expect(fontFilesOf('Noto Serif Thai')).toEqual([
        'noto-serif-thai-400-normal.ttf',
        'noto-serif-thai-700-normal.ttf',
      ]);
      expect(fontFilesOf('Noto Serif JP')).toEqual([
        'noto-serif-jp-400-normal.ttf',
      ]);
    });
  });

  describe('chooseFonts', () => {
    it('loads nothing but the fonts of the styles for a text that they can print', async () => {
      const load = shelf();
      const { rules, missing } = await chooseFonts(
        {
          rules: 'font: fonts("EB Garamond") … fonts("Lato") … fonts("Lato")',
          text: 'Garcia “walked” home…',
        },
        load
      );

      expect(load.mock.calls).toEqual([['EB Garamond'], ['Lato']]);
      expect(missing).toEqual([]);
      expect(rules).toBe(
        [
          '#let stand-ins = (:)',
          '#let narrow(name) = name',
          '#let fonts(name) = (narrow(name), narrow(stand-ins.at(name, default: name)))',
          '',
        ].join('\n')
      );
    });

    it('takes letters that a font lacks from the one that looks most like it', async () => {
      const { standIns, others, missing } = await choose('Дорога', {
        family: 'Courier Prime',
      });

      expect(standIns).toBe('"Courier Prime": "Source Code Pro"');
      expect(others).toEqual([]);
      expect(missing).toEqual([]);
    });

    it('gives each font of a book its own', async () => {
      const load = shelf();
      const { rules } = await chooseFonts(
        {
          rules: 'fonts("Lato"), fonts("Courier Prime"), fonts("EB Garamond")',
          text: 'Дорога',
        },
        load
      );

      expect(rules).toContain(
        '#let stand-ins = ("Lato": "Carlito", "Courier Prime": "Source Code Pro")'
      );
    });

    it('takes what the one most like it lacks from another', async () => {
      const { standIns, others } = await choose('Ο δρόμος ※', {
        family: 'Courier Prime',
      });

      expect(standIns).toBe(':');
      expect(others).toEqual(['Noto Serif']);
    });

    it.each([
      ['Arabic', 'الطريق، البحر', ['Noto Naskh Arabic']],
      ['Thai', 'ถนน', ['Noto Serif Thai']],
      ['a star', '★', ['Noto Sans Symbols']],
      ['a flower', '❦', ['Noto Sans Symbols 2']],
      ['a sum', '∑', ['Noto Sans Math']],
      ['an emoji', '😀', ['Noto Emoji']],
      ['a digit on a key', '1\uFE0F\u20E3', ['Noto Emoji']],
      ['three stars', '⁂', []],
      ['Korean', '바다로', ['Noto Serif KR']],
    ])('finds a font for %s', async (_name, text, expected) => {
      const { others, missing } = await choose(text);

      expect(others).toEqual(expected);
      expect(missing).toEqual([]);
    });

    it('has a font for every script that it knows', async () => {
      const samples =
        'ا ש ހ ก ກ ក က अ অ ਅ અ ଅ அ అ ಅ അ අ ཀ ა Ա አ Ꭰ ⲁ ᚠ 中 あ 한'.split(' ');
      const load = vi.fn<LoadFamily>(name =>
        Promise.resolve({ has: () => name !== 'EB Garamond' })
      );
      const found = await Promise.all(
        samples.map(async text => (await choose(text, { load })).others)
      );

      expect(found.flat()).toEqual(
        [
          ...'Naskh_Arabic Serif_Hebrew Sans_Thaana Serif_Thai Serif_Lao'.split(
            ' '
          ),
          ...'Khmer Myanmar Devanagari Bengali Gurmukhi Gujarati Oriya Tamil'
            .split(' ')
            .map(script => `Serif_${script}`),
          ...'Telugu Kannada Malayalam Sinhala Tibetan Georgian Armenian'
            .split(' ')
            .map(script => `Serif_${script}`),
          ...'Serif_Ethiopic Sans_Cherokee Sans_Coptic Sans_Runic'.split(' '),
          ...'Serif_SC Serif_JP Serif_KR'.split(' '),
        ].map(name => `Noto ${name.replace('_', ' ')}`)
      );
    });

    describe('for Chinese characters', () => {
      it.each([
        ['ja', '道'],
        ['ja-JP', '道'],
        ['zh', '道の'],
        ['zh-CN', '這'],
        ['zh_Hans', '這'],
        ['zh-SG', '這'],
        ['zh-TW', '这'],
        ['zh-Hant-HK', '这'],
        ['zh-MO', '这'],
        // How it is written counts more than where.
        ['zh-Hans-HK', '這'],
        ['zh-Hans-TW', '這'],
        ['zh-Hant-CN', '这'],
        ['ko', '道'],
      ])('goes by the language %s', async (language, text) => {
        const { loaded } = await choose(text, { language });
        const region = { ja: 'JP', ko: 'KR' }[language.slice(0, 2)];
        const isTraditional = text === '这';

        expect(loaded[1]).toBe(
          `Noto Serif ${region ?? (isTraditional ? 'TC' : language === 'zh' ? 'JP' : 'SC')}`
        );
      });

      it.each([
        ['kana', '海への道', 'JP'],
        ['Hangul', '바다로 가는 길 道', 'KR'],
        ['simplified characters', '这条路', 'SC'],
        ['traditional characters', '這條路', 'TC'],
        ['neither', '道路', 'SC'],
        ['one kana in a long Chinese text', `${'这条路'.repeat(9)}の`, 'SC'],
        ['one old character in a new text', '这条路，她说：“見”', 'SC'],
      ])('goes by the text without one: %s', async (_name, text, region) => {
        const { others } = await choose(text, { language: 'en' });

        expect(others[0]).toBe(`Noto Serif ${region}`);
      });

      it('takes a rare character from another country', async () => {
        const { others, missing } = await choose('这龘', {
          load: shelf({ 'Noto Serif SC': [/[这]/u] }),
        });

        expect(others).toEqual(['Noto Serif SC', 'Noto Serif JP']);
        expect(missing).toEqual([]);
      });

      it('gives them their own wide punctuation', async () => {
        const wide = await choose('“这条路通向大海……”', { language: 'zh' });
        const narrow = await choose('She read “这条路” and went home…');

        expect(wide.rules).toContain(
          '#let narrow(name) = (name: name, covers: regex("[^·–—―‘’“”‥…‧⸺]"))'
        );
        expect(narrow.rules).toContain('#let narrow(name) = name\n');
      });
    });

    it('asks first for the font that shall draw what several have', async () => {
      const { others } = await choose('道 ا ★ ✓ 😀 ∑', { family: 'Lato' });

      expect(others).toEqual([
        'Noto Serif SC',
        'Noto Naskh Arabic',
        'Noto Emoji',
        'Noto Sans Symbols',
        'Noto Sans Math',
      ]);
    });

    it.each([
      ['an emoji in the font of emoji', '❤', 'Noto Emoji'],
      ['a comma in the font of its script', '،', 'Noto Naskh Arabic'],
      ['rare punctuation in a font of symbols', '⁑', 'Noto Sans Symbols 2'],
    ])('prints %s', async (_name, sign, expected) => {
      const load = shelf({
        'Noto Sans Symbols': [/❤/u],
        'Noto Sans Symbols 2': [/⁑/u],
      });
      const { others, missing } = await choose(sign, { load });

      expect(others).toEqual([expected]);
      expect(missing).toEqual([]);
    });

    it.each([
      ['a font of its language', '日①', { 'Noto Serif JP': [HAN, /①/u] }],
      ['the one that helps its own', 'ő→', { Carlito: [/[ -\u04FF→]/u] }],
    ])('takes no other font if %s has the sign', async (_name, text, fonts) => {
      const load = shelf({ ...fonts, 'Noto Sans Symbols': [/[①→]/u] });
      const { others } = await choose(text, {
        family: 'Lato',
        language: 'ja',
        load,
      });

      expect(others).not.toContain('Noto Sans Symbols');
    });

    it('loads the fonts of several scripts at the same time', async () => {
      const fonts = shelf();
      const waiting: (() => void)[] = [];
      const load = vi.fn<LoadFamily>(async name => {
        if (name !== 'EB Garamond') {
          // Each arrives only after the other one was asked for, too.
          await new Promise<void>(arrive => {
            waiting.push(arrive);
            if (waiting.length === 2) for (const go of waiting) go();
          });
        }
        return fonts(name);
      });

      const { others } = await choose('ا ถ', { load });

      expect(others).toEqual(['Noto Naskh Arabic', 'Noto Serif Thai']);
    });

    it('loads no font for a sign that one of the others has', async () => {
      // The first font of symbols has the tick too, so the second isn't asked.
      const { loaded } = await choose('★✓');

      expect(loaded).toEqual(['EB Garamond', 'Noto Sans Symbols']);
    });

    it('looks at the title of the book too, which is part of the rules', async () => {
      const { missing, rules } = await chooseFonts(
        { rules: 'header: [ถนน], font: fonts("EB Garamond")', text: 'Text' },
        shelf()
      );

      expect(rules).toContain('"Noto Serif Thai"');
      expect(missing).toEqual([]);
    });

    it('names every sign once that no font has', async () => {
      const { missing } = await choose('\u{12000} and \u{12001} and \u{12000}');

      expect(missing).toEqual(['\u{12000}', '\u{12001}']);
    });

    it('misses nothing that leaves no mark on the paper', async () => {
      const { missing, loaded } = await choose(
        'a\u00ADb\u200D\u200Bc\u2009d\u3000e\uFE0F\u2028f\tg\nh\uFEFF'
      );

      expect(missing).toEqual([]);
      expect(loaded).toEqual(['EB Garamond']);
    });

    it('goes on with the next font when one does not arrive', async () => {
      const load = shelf({ 'Noto Sans Symbols': null });
      const { others, missing } = await choose('★', { load });

      expect(others).toEqual(['Noto Sans Math']);
      expect(missing).toEqual([]);
    });

    it('prints a book whose own font did not arrive in another', async () => {
      const load = shelf({ Lato: null });
      const { standIns, missing } = await choose('Text', {
        family: 'Lato',
        load,
      });

      expect(standIns).toBe('"Lato": "Carlito"');
      expect(missing).toEqual([]);
    });

    it('loads each font once', async () => {
      const { loaded } = await choose('Дорога 道 这 ★ ✓ ∑ ❦ 😀 ا \u{12000}', {
        family: 'Lato',
      });

      expect(new Set(loaded).size).toBe(loaded.length);
    });
  });

  it('reads what a font has from gaps and runs', () => {
    // Nothing up to A, 26 letters, 6 other signs, 26 letters.
    const has = coverageOf([65, 26, 6, 26]);
    const found = Array.from({ length: 200 }, (_, code) => code)
      .filter(has)
      .map(code => String.fromCodePoint(code))
      .join('');

    expect(found).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz');
    expect(coverageOf([])(65)).toBe(false);
    expect(coverageOf([0, 3])(0)).toBe(true);
    expect(coverageOf([2, 3, 4])(100)).toBe(false);
  });
});
