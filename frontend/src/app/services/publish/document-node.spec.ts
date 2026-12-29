import { describe, expect, it } from 'vitest';

import {
  blocksOf,
  type DocumentNode,
  isBlank,
  isInline,
  isPrinted,
  mergeTextRuns,
  pictureSourcesOf,
  plainTextOf,
} from './document-node';

const text = (value: string, ...marks: string[]): DocumentNode => ({
  type: 'text',
  text: value,
  marks: marks.map(type => ({ type })),
});

describe('blocksOf', () => {
  const paragraph: DocumentNode = { type: 'paragraph' };

  it.each<[string, unknown, DocumentNode[]]>([
    ['a document', { type: 'doc', content: [paragraph] }, [paragraph]],
    ['a document without blocks', { type: 'doc' }, []],
    ['the list of its blocks', [paragraph, null, 'x', []], [paragraph]],
    ['a single block', paragraph, [paragraph]],
    ['nothing', null, []],
    ['a text', 'Once', []],
  ])('takes %s', (_, content, blocks) => {
    expect(blocksOf(content)).toEqual(blocks);
  });
});

describe('isPrinted', () => {
  const block = (type: string, ...content: DocumentNode[]): DocumentNode => ({
    type,
    content,
  });

  it.each<[string, DocumentNode]>([
    ['a word', text('Rain')],
    ['a word in a list', block('bullet_list', block('list_item', text('a')))],
    ['a picture', block('paragraph', { type: 'image' })],
    ['a scene break', { type: 'horizontal_rule' }],
    ['a table without text', block('table', block('table_row'))],
    ['the name of a character', block('paragraph', { type: 'elementRef' })],
  ])('sees %s', (_what, node) => {
    expect(isPrinted(node)).toBe(true);
  });

  it.each<[string, DocumentNode]>([
    ['an empty paragraph', { type: 'paragraph' }],
    ['blanks', block('paragraph', text(' \u00a0'), { type: 'hard_break' })],
    ['an empty list', block('bullet_list', block('list_item'))],
    ['a node without a type', {}],
  ])('sees nothing of %s', (_what, node) => {
    expect(isPrinted(node)).toBe(false);
  });
});

describe('isInline', () => {
  it.each([
    ['text', true],
    ['hard_break', true],
    ['image', true],
    ['elementRef', true],
    ['paragraph', false],
    ['table', false],
    [undefined, false],
  ])('says of %s: %s', (type, expected) => {
    expect(isInline({ type })).toBe(expected);
  });
});

describe('isBlank', () => {
  it.each<[string, DocumentNode, boolean]>([
    ['blanks', text(' \t\n'), true],
    ['nothing', { type: 'text' }, true],
    ['a word', text(' a '), false],
    ['a no-break space, which keeps its line', text('\u00a0'), false],
    ['a line break', { type: 'hard_break' }, false],
  ])('looks at %s', (_what, node, expected) => {
    expect(isBlank(node)).toBe(expected);
  });
});

describe('plainTextOf', () => {
  const heading = (...content: DocumentNode[]): DocumentNode => ({
    type: 'heading',
    content,
  });

  it.each<[string, DocumentNode, string]>([
    ['its styles', heading(text('The '), text('inn', 'em')), 'The inn'],
    [
      'its line breaks',
      heading(text('Part one'), { type: 'hard_break' }, text('The  inn ')),
      'Part one The inn',
    ],
    [
      'links to other elements, whose names it keeps',
      heading(text('To '), {
        type: 'elementRef',
        attrs: { displayText: 'Mia', elementId: 'mia' },
      }),
      'To Mia',
    ],
    ['anything at all', heading(), ''],
  ])('gives the text of a title without %s', (_what, node, expected) => {
    expect(plainTextOf(node)).toBe(expected);
  });
});

describe('mergeTextRuns', () => {
  it('joins neighbours with the same styles, in whatever order they are', () => {
    expect(
      mergeTextRuns([
        text('a', 'em', 'strong'),
        text('b', 'strong', 'em'),
        text('c', 'em'),
        text('d'),
        { type: 'text', text: 'e' },
      ])
    ).toEqual([text('ab', 'em', 'strong'), text('c', 'em'), text('de')]);
  });

  it('keeps what stands between texts, and the nodes it was given', () => {
    const nodes = [text('a'), text('b'), { type: 'hard_break' }, text('c')];
    const given = structuredClone(nodes);

    expect(mergeTextRuns(nodes)).toEqual([
      text('ab'),
      { type: 'hard_break' },
      text('c'),
    ]);
    expect(nodes).toEqual(given);
  });
});

describe('pictureSourcesOf', () => {
  const picture = (src: unknown): DocumentNode => ({
    type: 'image',
    attrs: { src },
  });

  it('finds the pictures of a document, each once and in its order', () => {
    const blocks: DocumentNode[] = [
      { type: 'paragraph', content: [text('Before'), picture('media:one')] },
      { type: 'blockquote', content: [{ content: [picture('media:two')] }] },
      picture('media:one'),
      picture(' '),
      picture(7),
    ];
    expect([...pictureSourcesOf(blocks)]).toEqual(['media:one', 'media:two']);
  });
});
