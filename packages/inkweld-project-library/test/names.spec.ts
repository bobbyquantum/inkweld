import { describe, expect, it } from 'vitest';

import { compareNames } from '../src/names';

describe('compareNames', () => {
  it.each([
    [
      ['Chapter 10', 'Chapter 2', 'chapter 1'],
      ['chapter 1', 'Chapter 2', 'Chapter 10'],
    ],
    [
      ['Zoe', 'émile', 'Elara', 'anna'],
      ['anna', 'Elara', 'émile', 'Zoe'],
    ],
    [
      ['2.10 Storm', '10 End', '2.9 Calm'],
      ['2.9 Calm', '2.10 Storm', '10 End'],
    ],
  ])('sorts %j as people read them', (names, sorted) => {
    expect([...names].sort(compareNames)).toEqual(sorted);
  });

  it('leaves names that differ only in case where they are', () => {
    expect(['Mira', 'mira', 'MIRA'].sort(compareNames)).toEqual([
      'Mira',
      'mira',
      'MIRA',
    ]);
  });
});
