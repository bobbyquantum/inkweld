import { describe, expect, it } from 'vitest';

import { keepEmptyLines } from './empty-lines';

const p = (text = '') => ({
  type: 'paragraph',
  ...(text && { content: [{ type: 'text', text }] }),
});
const block = (type: string, ...content: unknown[]) => ({ type, content });
const heading = block('heading', { type: 'text', text: 'Part two' });
const rule = { type: 'horizontal_rule' };

/** The blocks of a text in letters: "_" has no height, "=" is a kept line. */
function lines(content: unknown): string {
  return (content as { type: string; content?: { type: string }[] }[])
    .map(({ type, content }) => {
      if (type !== 'paragraph') return type[0].toUpperCase();
      if (content?.[0]?.type === 'hard_break') return '=';
      return content?.some(child => child.type !== 'text') ||
        content
          ?.map(child => (child as { text?: string }).text)
          .join('')
          .trim()
        ? 'p'
        : '_';
    })
    .join('');
}

describe('keepEmptyLines', () => {
  it.each([
    ['one between two scenes', [p('a'), p(), p('b')], 'p=p'],
    ['as many as were typed', [p('a'), p(), p(), p('b')], 'p==p'],
    ['a line of spaces', [p('a'), p('  \t'), p('b')], 'p=p'],
    [
      'beside a quotation',
      [p('a'), p(), block('blockquote', p('b')), p(), p('c')],
      'p=B=p',
    ],
    ['none at the start and the end', [p(), p('a'), p('b'), p()], '_pp_'],
    [
      'none beside a heading or a scene break',
      [p('a'), p(), rule, p(), p('b'), p(), heading, p(), p('c')],
      'p_H_p_H_p',
    ],
    ['none in an empty text', [p(), p()], '__'],
  ])('keeps %s', (_, content, expected) => {
    expect(lines(keepEmptyLines(content))).toBe(expected);
  });

  it('counts a line that only shows a space', () => {
    const line = p('\u00A0');

    expect(keepEmptyLines([p('a'), line, p('b')])).toEqual([
      p('a'),
      line,
      p('b'),
    ]);
  });

  it('does not take a mention for an empty line', () => {
    const mention = block('paragraph', { type: 'elementRef' });

    expect(keepEmptyLines([p('a'), mention, p('b')])).toEqual([
      p('a'),
      mention,
      p('b'),
    ]);
  });

  describe('of a writer who presses Enter twice after a paragraph', () => {
    const paragraphs = (count: number) =>
      Array.from({ length: count }, () => [p('a'), p()]).flat();

    it('leaves them out', () => {
      expect(lines(keepEmptyLines(paragraphs(6)))).toBe('p_'.repeat(6));
    });

    it('does so when a few paragraphs have none', () => {
      const content = [...paragraphs(9), p('b'), p('c')];

      expect(lines(keepEmptyLines(content))).toBe('p_'.repeat(9) + 'pp');
    });

    it('takes a short text as it stands', () => {
      expect(lines(keepEmptyLines([...paragraphs(4), p('b')]))).toBe(
        'p=p=p=p=p'
      );
    });

    it('keeps the lines between scenes of several paragraphs', () => {
      const scene = [p('a'), p('b'), p()];
      const content = Array.from({ length: 6 }, () => scene).flat();

      expect(lines(keepEmptyLines(content))).toBe('pp='.repeat(5) + 'pp_');
    });
  });

  it('reaches the text of a quotation, a list and a whole document', () => {
    const inner = () => [p('a'), p(), p('b')];
    const line = block('paragraph', { type: 'hard_break' });
    const kept = [p('a'), line, p('b')];

    expect(
      keepEmptyLines(
        block(
          'doc',
          block('blockquote', ...inner()),
          block('bullet_list', block('list_item', ...inner()))
        )
      )
    ).toEqual(
      block(
        'doc',
        block('blockquote', ...kept),
        block('bullet_list', block('list_item', ...kept))
      )
    );
  });

  it('changes neither what it was given nor what is no document', () => {
    const content = [p('a'), p(), p('b')];
    const before = structuredClone(content);

    keepEmptyLines(content);

    expect(content).toEqual(before);
    expect(keepEmptyLines('text')).toBe('text');
    expect(keepEmptyLines(null)).toBeNull();
  });
});
