import { describe, expect, it } from 'vitest';

import { crash } from './typst-engine';

// What the program does when nothing goes wrong is in `typst-app-files.spec.ts`.
describe('crash', () => {
  it.each([
    ['RangeError: Maximum call stack size exceeded', 1200, 'pages'],
    ['InternalError: too much recursion', 1200, 'pages'],
    ['RuntimeError: memory access out of bounds', 1901, 'pages'],
    ['RuntimeError: memory access out of bounds', 1900, 'size'],
    ['RangeError: Maximum call stack size exceeded', undefined, 'size'],
  ])('says why there is no book (%s, %s pages: %s)', (message, pages, why) => {
    expect(crash(message, pages)).toMatchObject({
      failure: why,
      message,
      pages,
    });
  });
});
