import { describe, expect, it } from 'vitest';

import {
  readConditionClauses,
  readEffectClauses,
  writeConditionClauses,
  writeEffectClauses,
} from '../src';

describe('condition rows', () => {
  it('reads comparisons joined by "and"', () => {
    expect(
      readConditionClauses('charm >= 3 and met and not rude and name != "x" and t > -1'),
    ).toEqual([
      { name: 'charm', op: '>=', value: 3 },
      { name: 'met', op: '==', value: true },
      { name: 'rude', op: '==', value: false },
      { name: 'name', op: '!=', value: 'x' },
      { name: 't', op: '>', value: -1 },
    ]);
    expect(readConditionClauses('')).toEqual([]);
  });

  it.each([
    'a or b',
    'a > b',
    'seen("x")',
    'a + 1 > 2',
    'not (a and b)',
    'a >',
    '3 > a',
    'a > -"x"',
  ])('leaves %s as text', (source) => {
    expect(readConditionClauses(source)).toBeNull();
  });

  it('writes rows back as they are usually typed', () => {
    const source = 'charm >= 3 and met and not rude and name != "x"';
    expect(writeConditionClauses(readConditionClauses(source)!)).toBe(source);
    expect(writeConditionClauses([{ name: 'met', op: '!=', value: true }])).toBe('not met');
    expect(readConditionClauses('met != true')).toEqual([{ name: 'met', op: '==', value: false }]);
  });
});

describe('effect rows', () => {
  it('round-trips simple changes', () => {
    const source = 'trust += 1; met = true; name = "Dubs"; heat -= 2';
    expect(writeEffectClauses(readEffectClauses(source)!)).toBe(source);
  });

  it('leaves anything else as text', () => {
    expect(readEffectClauses('a = b + 1')).toBeNull();
    expect(readEffectClauses('a >')).toBeNull();
  });
});
