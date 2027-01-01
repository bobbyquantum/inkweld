import { describe, expect, it } from 'vitest';

import { escapeTypst, typstString } from './typst-text';

describe('escapeTypst', () => {
  it.each([
    ['signs of markup', 'a_b *c* $d$ #e @f [g] `h`'],
    ['a label and a no-break space', '<label> a~b'],
    ['comments', 'and/or//later /* x */'],
    ['a web address', 'https://example.org/a_b?c=1#d'],
    ['a backslash', String.raw`C:\new`],
  ])('escapes %s', (_, text) => {
    const markup = escapeTypst(text);

    // Every sign has a backslash of its own, and without them the text is back.
    expect(markup.replaceAll(/\\(.)/g, '')).toMatch(/^[^\\#$_*@[\]`/<>~]*$/);
    expect(markup.replaceAll(/\\(.)/g, '$1')).toBe(text);
  });

  it.each([
    ['a word that breaks off with a question', 'was-?', String.raw`was\-?`],
    ['two hyphens', 'a -- b', String.raw`a \-- b`],
    ['three hyphens', 'a---b', String.raw`a\-\--b`],
    ['a hyphen before a figure', 'It is -5', String.raw`It is \-5`],
    ['three full stops', 'Yes...', String.raw`Yes\.\..`],
    ['a compound', 'well-known', 'well-known'],
  ])('keeps %s as it was typed', (_, text, markup) => {
    expect(escapeTypst(text)).toBe(markup);
  });

  it.each([
    ['12. March 1945', String.raw`12\. March 1945`],
    ['1984.', String.raw`1984\.`],
    ['- a dash', String.raw`\- a dash`],
    ['+ a plus', String.raw`\+ a plus`],
    ['= an equals sign', String.raw`\= an equals sign`],
    [' - behind a blank', String.raw` \- behind a blank`],
  ])('makes no list or heading of "%s"', (text, markup) => {
    expect(escapeTypst(text)).toBe(markup);
  });

  it('leaves numbers and signs in the middle of a text alone', () => {
    expect(escapeTypst('On 12. March = 1 + 1 - 2')).toBe(
      'On 12. March = 1 + 1 - 2'
    );
  });

  it('makes one blank of line ends and several blanks', () => {
    expect(escapeTypst('one\n\ntwo\u2028three \t four\u0085- five')).toBe(
      'one two three four - five'
    );
  });

  it('keeps a no-break space', () => {
    expect(escapeTypst('10\u00A0km')).toBe('10\u00A0km');
  });
});

describe('typstString', () => {
  it('escapes quotes and backslashes, and nothing else', () => {
    expect(typstString(String.raw`say("a\n") // *b*`)).toBe(
      String.raw`"say(\"a\\n\") // *b*"`
    );
  });
});
