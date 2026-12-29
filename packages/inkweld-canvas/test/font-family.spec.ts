import { describe, expect, it } from 'vitest';

import { cssFontFamily, fontStackNames } from '../src/font-family';

describe('cssFontFamily', () => {
  it.each([
    ['Lato', "'Lato'"],
    ['Source Sans 3', "'Source Sans 3'"],
    ['Georgia, Times New Roman, serif', "'Georgia','Times New Roman',serif"],
    [`"EB Garamond", 'Lato', Sans-Serif`, "'EB Garamond','Lato',Sans-Serif"],
    // Quoted, it is the name of some font
    ['"serif"', "'serif'"],
    [`a"b'c\\`, "'abc'"],
    [' , Lato,', "'Lato'"],
    ['', ''],
  ])('writes %s as %s', (family, expected) => {
    expect(cssFontFamily(family)).toBe(expected);
  });
});

describe('fontStackNames', () => {
  it('lists the names as they are written', () => {
    expect(fontStackNames(' Georgia , "EB Garamond",, serif')).toEqual([
      'Georgia',
      '"EB Garamond"',
      'serif',
    ]);
  });
});
