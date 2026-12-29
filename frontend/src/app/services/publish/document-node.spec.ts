import { describe, expect, it } from 'vitest';

import { blocksOf, type DocumentNode, mergeTextRuns } from './document-node';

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
