import { extendedSchema as schema } from '@components/element-ref/extended-schema';
import { type Mark, type Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';

import { parsePastedText } from './pasted-text';

const strong = schema.mark('strong');
const code = schema.mark('code');
const link = schema.mark('link', { href: 'https://inkweld.org' });

/** What a text becomes: a line per paragraph, "⏎" for a line break in it. */
function parse(text: string, { marks = [] as Mark[], plain = false } = {}) {
  const paragraph = schema.node('paragraph', null, [schema.text('ab', marks)]);
  const cursor = schema.node('doc', null, [paragraph]).resolve(2);
  const slice = parsePastedText(text, cursor, plain);
  const blocks: Node[] = [];
  slice.content.forEach(block => blocks.push(block));
  return { slice, blocks, lines: blocks.map(show) };
}

function show(block: Node): string {
  return block.textBetween(0, block.content.size, null, '⏎');
}

/** The pieces of the only paragraph, with their marks. */
const pieces = (block: Node) =>
  block.children.map(({ text, marks }) => [
    text,
    ...marks.map(({ type, attrs }) => (attrs['href'] as string) ?? type.name),
  ]);

describe('parsePastedText', () => {
  it.each([
    ['one line', 'She slept.', ['She slept.']],
    ['a paragraph for each line', 'a\nb\nc', ['a', 'b', 'c']],
    [
      'the empty line between two scenes',
      'She slept.\r\nThe end came.\r\n\r\nMorning.',
      ['She slept.', 'The end came.', '', 'Morning.'],
    ],
    ['as many as there are', 'a\nb\n\n\nc', ['a', 'b', '', '', 'c']],
    ['a line of spaces as an empty one', 'a\nb\n \t\nc', ['a', 'b', '', 'c']],
    ['the lines of an old Mac', 'a\rb\r\rc', ['a', 'b', '', 'c']],
    ['page breaks', 'a\nb\fc', ['a', 'b', 'c']],
    ['separators of Unicode', 'a\u2028b\u2029c', ['a', 'b', 'c']],
    ['a line break of a slide', 'a\vb', ['a⏎b']],
    ['spaces inside a line', '  a   b', ['  a   b']],
  ])('keeps %s', (_, text, expected) => {
    expect(parse(text).lines).toEqual(expected);
  });

  describe('when an empty line follows every paragraph', () => {
    it.each([
      ['takes it for the end of the paragraph', 'a\n\nb\n\nc', ['a', 'b', 'c']],
      [
        'keeps an empty line that comes on top of it',
        'a\n\nb\n\n\nc\n\nd',
        ['a', 'b', '', 'c', 'd'],
      ],
      [
        'keeps an empty paragraph of this editor',
        'a\n\nb\n\n\n\nc\n\nd',
        ['a', 'b', '', 'c', 'd'],
      ],
      [
        'also with a few that have none',
        'a\n\nb\n\nc\nd\n\ne\n\nf',
        ['a', 'b', 'c', 'd', 'e', 'f'],
      ],
    ])('%s', (_, text, expected) => {
      expect(parse(text).lines).toEqual(expected);
    });
  });

  it.each([
    ['ends the paragraph once', 'a\nb\n\n\n', ['a', 'b', '']],
    ['begins a new paragraph', '\na', ['', 'a']],
    ['holds nothing but line ends', '\n\n\n', ['', '']],
  ])('%s when the text does', (_, text, expected) => {
    expect(parse(text).lines).toEqual(expected);
  });

  it('joins its ends to the text around the cursor', () => {
    const { slice } = parse('a\nb');

    expect([slice.openStart, slice.openEnd]).toEqual([1, 1]);
  });

  it('takes over the marks at the cursor', () => {
    const { blocks } = parse('see https://a.org', { marks: [strong] });

    expect(pieces(blocks[0])).toEqual([
      ['see ', 'strong'],
      ['https://a.org', 'https://a.org', 'strong'],
    ]);
  });

  describe('links', () => {
    const text = 'Read www.example.org/a.';
    const plainText = [[text]];

    it('makes them of web addresses', () => {
      expect(pieces(parse(text).blocks[0])).toEqual([
        ['Read '],
        ['www.example.org/a', 'https://www.example.org/a'],
        ['.'],
      ]);
    });

    it('makes none of times, prices and initials', () => {
      const line = 'J.K. paid 3.50 at 9 p.m.';

      expect(pieces(parse(line).blocks[0])).toEqual([[line]]);
    });

    it('makes none when pasting without formatting', () => {
      const { blocks } = parse(`${text}\na\n\nb`, { plain: true });

      expect(blocks.map(pieces)).toEqual([plainText, [['a']], [], [['b']]]);
    });

    it.each([
      ['a link', link, 'https://inkweld.org'],
      ['code', code, 'code'],
    ])('makes none inside %s', (_, mark, name) => {
      expect(pieces(parse(text, { marks: [mark] }).blocks[0])).toEqual([
        [text, name],
      ]);
    });
  });
});
