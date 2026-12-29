import { describe, expect, it } from 'vitest';

import {
  dirAttribute,
  isolatedHtml,
  isolatedTypst,
  ownDirection,
} from './direction-markup';

describe('directions in the markup of a book', () => {
  it.each([
    ['The Sea!', 'ltr', undefined],
    ['The Sea!', 'rtl', 'ltr'],
    ['הים!', 'ltr', 'rtl'],
    ['הים!', 'rtl', undefined],
    ['* * *', 'ltr', undefined],
    ['* * *', 'rtl', undefined],
  ] as const)(
    'says of “%s” in a book that is %s: %s',
    (text, book, expected) => {
      expect(ownDirection(text, book)).toBe(expected);
    }
  );

  it.each([
    ['ltr', ' dir="ltr"'],
    ['rtl', ' dir="rtl"'],
    [undefined, ''],
    // The content of a document comes from everybody who can edit it.
    ['rtl" onclick="alert(1)', ''],
    [null, ''],
  ])('writes the direction %s as “%s”', (direction, expected) => {
    expect(dirAttribute(direction)).toBe(expected);
  });

  it('turns only what has a direction of its own', () => {
    expect(isolatedHtml('<b>הים</b>!', 'rtl')).toBe(
      '<span dir="rtl"><b>הים</b>!</span>'
    );
    expect(isolatedHtml('<b>Sea</b>!', undefined)).toBe('<b>Sea</b>!');
  });

  it('turns it in Typst with signs that show nothing', () => {
    expect(isolatedTypst('הים!', 'rtl')).toBe('\u2067הים!\u2069');
    expect(isolatedTypst('Sea!', 'ltr')).toBe('\u2066Sea!\u2069');
    expect(isolatedTypst('Sea!', undefined)).toBe('Sea!');
  });
});
