import { describe, expect, it } from 'vitest';

import { htmlExcerpt } from './html-excerpt';

describe('htmlExcerpt', () => {
  const html = '<h2>Title</h2><p>one two</p><p>three</p>';

  it('keeps whole blocks until there is enough text', () => {
    expect(htmlExcerpt(html, 6)).toEqual({
      html: '<h2>Title</h2><p>one two</p>',
      truncated: true,
    });
  });

  it('always keeps the first block', () => {
    expect(htmlExcerpt(html, 0).html).toBe('<h2>Title</h2>');
  });

  it('returns short text whole', () => {
    expect(htmlExcerpt(html, 1000)).toEqual({ html, truncated: false });
  });
});
