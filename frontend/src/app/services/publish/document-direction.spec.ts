import { type TextDirection } from '@utils/text-direction';
import { describe, expect, it } from 'vitest';

import { countWords, withDirections } from './document-direction';
import { type DocumentNode } from './document-node';

const HEBREW = 'הדרך ירדה אל הים בין שני קירות.';
const ENGLISH = 'The road went down to the sea.';

const block = (type: string, ...content: DocumentNode[]): DocumentNode => ({
  type,
  content,
});
const line = (type: string, value: string): DocumentNode =>
  block(type, { type: 'text', text: value });
const p = (value: string) => line('paragraph', value);
const li = (...content: DocumentNode[]) => block('list_item', ...content);
const list = (...items: string[]) =>
  block('bullet_list', ...items.map(item => li(p(item))));
const table = (...cells: string[]) =>
  block(
    'table',
    block('table_row', ...cells.map(cell => block('table_cell', p(cell))))
  );

/**
 * The marks of a document as one line a block, such as `paragraph rtl`. The
 * direction of the words stands in brackets where it isn't that of the block.
 */
function marksOf(
  blocks: readonly DocumentNode[],
  book: TextDirection
): string[] {
  const lines = (nodes: readonly DocumentNode[], depth: number): string[] =>
    nodes
      .filter(node => node.type !== 'text')
      .flatMap(({ type, dir, textDir, content = [] }) => [
        [
          `${'  '.repeat(depth)}${type}`,
          ...(dir ? [dir] : []),
          ...(textDir ? [`(${textDir})`] : []),
        ].join(' '),
        ...lines(content, depth + 1),
      ]);
  return lines(withDirections(blocks, book), 0);
}

describe('withDirections', () => {
  it('leaves a book from left to right as it is', () => {
    const blocks = [p(ENGLISH), list('One.', '2')];

    const marked = withDirections(blocks, 'ltr');

    expect(marked).toEqual(blocks);
    expect(marked[0]).toBe(blocks[0]);
  });

  it('marks nothing in a chapter that runs like its book', () => {
    const blocks = [line('heading', HEBREW), p(HEBREW), list(HEBREW, '2')];

    expect(withDirections(blocks, 'rtl')).toEqual(blocks);
  });

  it('marks the paragraphs that run against the book', () => {
    expect(marksOf([p(ENGLISH), p(HEBREW), p(ENGLISH)], 'ltr')).toEqual([
      'paragraph',
      'paragraph rtl',
      'paragraph',
    ]);
    expect(marksOf([p(HEBREW), p(ENGLISH), p(HEBREW)], 'rtl')).toEqual([
      'paragraph',
      'paragraph ltr',
      'paragraph',
    ]);
  });

  it('marks a whole chapter in another language', () => {
    const chapter = (value: string) => [line('heading', value), p(value)];

    expect(marksOf(chapter(ENGLISH), 'rtl')).toEqual([
      'heading ltr',
      'paragraph ltr',
    ]);
    expect(marksOf(chapter(HEBREW), 'ltr')).toEqual([
      'heading rtl',
      'paragraph rtl',
    ]);
  });

  it('goes by the chapter where a paragraph has only a few words', () => {
    const mixed = 'Anna, Tom ו-Mia הלכו';

    expect(marksOf([p(ENGLISH), p(mixed), p('12!')], 'ltr')).toEqual([
      'paragraph',
      'paragraph',
      'paragraph',
    ]);
    // A Hebrew chapter in an English book
    expect(marksOf([p(HEBREW), p(mixed), p('12!')], 'ltr')).toEqual([
      'paragraph rtl',
      'paragraph rtl',
      'paragraph rtl',
    ]);
  });

  it('goes by the book where the chapter has as many words of each', () => {
    const blocks = [p('Berlin.'), p('חיפה.'), p('…')];

    expect(marksOf(blocks, 'ltr').at(-1)).toBe('paragraph');
    expect(marksOf(blocks, 'rtl')).toEqual([
      'paragraph ltr',
      'paragraph',
      'paragraph',
    ]);
  });

  it('keeps headings on the side of the text below them', () => {
    const blocks = [line('heading', 'Berlin!'), p(HEBREW)];

    expect(marksOf(blocks, 'rtl')).toEqual(['heading (ltr)', 'paragraph']);
    expect(marksOf(blocks, 'ltr')).toEqual([
      'heading rtl (ltr)',
      'paragraph rtl',
    ]);
    expect(marksOf([line('heading', 'חיפה!'), p(ENGLISH)], 'ltr')).toEqual([
      'heading (rtl)',
      'paragraph',
    ]);
  });

  it.each(['bullet_list', 'ordered_list'])(
    'keeps the lines of a %s on one side',
    type => {
      const places = block(type, li(p('חיפה.')), li(p('Berlin.')));

      expect(marksOf([p(HEBREW), places], 'rtl')).toEqual([
        'paragraph',
        type,
        '  list_item',
        '    paragraph',
        '  list_item',
        '    paragraph (ltr)',
      ]);
    }
  );

  it('turns a list with most of its words', () => {
    expect(marksOf([p(ENGLISH), list('חיפה.', '2')], 'ltr')).toEqual([
      'paragraph',
      'bullet_list rtl',
      '  list_item rtl',
      '    paragraph rtl',
      '  list_item rtl',
      '    paragraph rtl',
    ]);
  });

  it('lets a list in a list stand like the outer one unless it differs', () => {
    const inner = (value: string) =>
      block('bullet_list', li(p(HEBREW), list(value)));

    expect(withDirections([inner('2')], 'rtl')).toEqual([inner('2')]);
    expect(marksOf([inner(ENGLISH)], 'rtl')).toEqual([
      'bullet_list',
      '  list_item',
      '    paragraph',
      '    bullet_list ltr',
      '      list_item ltr',
      '        paragraph ltr',
    ]);
  });

  it('turns a table with its cells, and a cell on its own never', () => {
    expect(marksOf([p(ENGLISH), table('חיפה.', 'Tom')], 'ltr')).toEqual([
      'paragraph',
      'table',
      '  table_row',
      '    table_cell',
      '      paragraph (rtl)',
      '    table_cell',
      '      paragraph',
    ]);
    expect(marksOf([p(ENGLISH), table('חיפה.', 'דן', 'Tom')], 'ltr')).toEqual([
      'paragraph',
      'table rtl',
      '  table_row rtl',
      '    table_cell rtl',
      '      paragraph rtl',
      '    table_cell rtl',
      '      paragraph rtl',
      '    table_cell rtl',
      '      paragraph rtl (ltr)',
    ]);
  });

  it('keeps the names of the columns above them', () => {
    const names = ['שם', 'Email'].map(name => block('table_header', p(name)));

    expect(
      marksOf([block('table', block('table_row', ...names))], 'rtl')
    ).toEqual([
      'table',
      '  table_row',
      '    table_header',
      '      paragraph',
      '    table_header',
      '      paragraph (ltr)',
    ]);
  });

  // In an e-book, the style of a block goes by what the block says itself.
  it('judges the paragraphs of a quotation by the quotation', () => {
    const quotation = block('blockquote', p(HEBREW), p('Tom ו-Mia'), p('Tom'));

    expect(marksOf([p(ENGLISH), quotation], 'ltr')).toEqual([
      'paragraph',
      'blockquote rtl',
      '  paragraph rtl',
      '  paragraph rtl',
      '  paragraph ltr',
    ]);
  });

  it('writes code from left to right unless most of it is something else', () => {
    const code = (value: string) => line('code_block', value);

    expect(marksOf([p(HEBREW), code('SELECT 1; -- אחד')], 'rtl')).toEqual([
      'paragraph',
      'code_block ltr',
    ]);
    expect(marksOf([p(HEBREW), code('1 + 1')], 'rtl')).toEqual([
      'paragraph',
      'code_block ltr',
    ]);
    expect(marksOf([p(HEBREW), code('אם אחד אז שתיים')], 'rtl')).toEqual([
      'paragraph',
      'code_block',
    ]);
    expect(
      marksOf([block('bullet_list', li(p(HEBREW), code('1 + 1')))], 'rtl')
    ).toEqual([
      'bullet_list',
      '  list_item',
      '    paragraph',
      '    code_block ltr',
    ]);
  });

  it('counts the names of elements, and reads blocks without a content', () => {
    const mention = {
      type: 'elementRef',
      attrs: { displayText: 'מרים' },
    };

    expect(
      marksOf([p(ENGLISH), block('paragraph', mention), { type: 'x' }], 'ltr')
    ).toEqual(['paragraph', 'paragraph rtl', '  elementRef', 'x']);
    expect(marksOf([block('bullet_list'), { type: 'table' }], 'rtl')).toEqual([
      'bullet_list',
      'table',
    ]);
  });

  it('counts the words of each paragraph by what the writer put before it', () => {
    // The mark of an English heading says nothing about the lines below it.
    const blocks = [line('heading', `\u200e${HEBREW}`), p(HEBREW), p('12')];

    expect(countWords(blocks)).toEqual({ ltr: 1, rtl: 7 });
    expect(countWords([])).toEqual({ ltr: 0, rtl: 0 });
  });

  it('does not change the document that it reads', () => {
    const blocks = [p(ENGLISH), p(HEBREW), list(HEBREW, ENGLISH)];
    const before = structuredClone(blocks);

    withDirections(blocks, 'ltr');

    expect(blocks).toEqual(before);
  });
});
