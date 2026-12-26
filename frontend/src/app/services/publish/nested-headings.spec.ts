import { describe, expect, it } from 'vitest';

import { nestHeadings } from './nested-headings';

const heading = (level: unknown, text = 'x') => ({
  type: 'heading',
  attrs: { level, align: 'center' },
  content: [{ type: 'text', text }],
});
const levels = (content: unknown) =>
  (content as { attrs?: { level: number } }[]).map(node => node.attrs?.level);

describe('nestHeadings', () => {
  it('puts the shallowest heading on the base level and keeps distances', () => {
    expect(levels(nestHeadings([heading(2), heading(3)], 5))).toEqual([5, 6]);
  });

  it('stops at the deepest level there is', () => {
    expect(
      levels(nestHeadings([heading(1), heading(2), heading(4)], 5))
    ).toEqual([5, 6, 6]);
  });

  it('reaches headings inside other nodes and keeps other attributes', () => {
    const content = [{ type: 'blockquote', content: [heading(1)] }];
    expect(nestHeadings(content, 5)).toEqual([
      { type: 'blockquote', content: [heading(5)] },
    ]);
    expect(content[0].content[0].attrs.level).toBe(1);
  });

  it('returns text without headings as it is', () => {
    const content = [{ type: 'paragraph' }];
    expect(nestHeadings(content, 5)).toBe(content);
    expect(nestHeadings(null, 5)).toBeNull();
  });

  it('reads a missing level as the first', () => {
    expect(levels(nestHeadings([heading(undefined)], 5))).toEqual([5]);
  });
});
