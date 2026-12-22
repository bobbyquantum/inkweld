import { describe, expect, it } from 'vitest';

import { childElementsOf } from './element-children';

describe('childElementsOf', () => {
  const tree = [
    { id: 'a', level: 0 },
    { id: 'a1', level: 1 },
    { id: 'a1x', level: 2 },
    { id: 'a2', level: 1 },
    { id: 'b', level: 0 },
    { id: 'b1', level: 1 },
  ];

  it('lists direct children in tree order', () => {
    expect(childElementsOf(tree, 'a').map(e => e.id)).toEqual(['a1', 'a2']);
  });

  it('is empty for a leaf or an unknown folder', () => {
    expect(childElementsOf(tree, 'a2')).toEqual([]);
    expect(childElementsOf(tree, 'gone')).toEqual([]);
  });
});
