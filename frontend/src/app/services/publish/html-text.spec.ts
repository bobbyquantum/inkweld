import { describe, expect, it } from 'vitest';

import { paragraphsHtml, textHtml } from './html-text';

describe('textHtml', () => {
  it('escapes a text, and turns one that is written against the book', () => {
    expect(textHtml('Ada & <Ben>', 'ltr')).toBe('Ada &amp; &lt;Ben&gt;');
    expect(textHtml('Ada!', 'rtl')).toBe('<span dir="ltr">Ada!</span>');
  });
});

describe('paragraphsHtml', () => {
  const p = (inner: string, dir = '') =>
    `<p class="ink-doc-paragraph"${dir}>${inner}</p>`;

  it('makes paragraphs of a typed text, and keeps its line breaks', () => {
    expect(paragraphsHtml('One & two\r\nline\n\n \n<Three>\n', 'ltr')).toBe(
      `${p('One &amp; two<br />line')}\n${p('&lt;Three&gt;')}`
    );
    expect(paragraphsHtml('   ', 'ltr')).toBe('');
  });

  it('turns a paragraph that is written against the book', () => {
    const text = 'For Anna,\nand Tom.\n\nלאנה!';

    expect(paragraphsHtml(text, 'ltr')).toBe(
      `${p('For Anna,<br />and Tom.')}\n${p('לאנה!', ' dir="rtl"')}`
    );
    expect(paragraphsHtml(text, 'rtl')).toBe(
      `${p('For Anna,<br />and Tom.', ' dir="ltr"')}\n${p('לאנה!')}`
    );
  });
});
