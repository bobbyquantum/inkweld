import { describe, expect, it } from 'vitest';

import { mediaExtension } from './media-extension';

describe('mediaExtension', () => {
  it.each([
    ['image/jpeg', 'jpg'],
    ['text/markdown', 'md'],
    ['text/markdown;charset=utf-8', 'md'],
    ['application/epub+zip', 'epub'],
    ['application/x-unknown', 'bin'],
    ['', 'bin'],
  ])('names a %s file .%s', (type, extension) => {
    expect(mediaExtension(type)).toBe(extension);
  });
});
