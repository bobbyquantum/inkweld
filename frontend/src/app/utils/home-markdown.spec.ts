import { describe, expect, it } from 'vitest';

import { renderHomeMarkdown } from './home-markdown';

describe('renderHomeMarkdown', () => {
  it('renders headings, emphasis, lists and line breaks', () => {
    const html = renderHomeMarkdown('# Hi\n\n**bold**\nnext\n\n- one');
    expect(html).toContain('<h1>Hi</h1>');
    expect(html).toContain('<strong>bold</strong><br>next');
    expect(html).toContain('<li>one</li>');
  });

  it('opens web links in a new tab and drops other addresses', () => {
    expect(
      renderHomeMarkdown('[site](https://example.com/?a=1&b=2)')
    ).toContain(
      '<a href="https://example.com/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">site</a>'
    );
    const unsafe = renderHomeMarkdown('[x](javascript:alert(1)) [y](/admin)');
    expect(unsafe).not.toContain('<a');
    expect(unsafe).toContain('x');
    expect(unsafe).toContain('y');
  });

  it('never loads an image from an address in the text', () => {
    const html = renderHomeMarkdown('![pixel](https://tracker.example/p.png)');
    expect(html).not.toContain('<img');
    expect(html).toContain('pixel');
  });

  it('falls back to plain text when it cannot be parsed', () => {
    const text = '>'.repeat(20_000) + '<b>';
    const html = renderHomeMarkdown(text);
    expect(html).toContain('&gt;');
    expect(html).not.toContain('<b>');
  });

  it('shows HTML as typed', () => {
    const html = renderHomeMarkdown('<img src=x onerror=alert(1)> a <b>c</b>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>');
    expect(html).toContain('&lt;b&gt;');
  });
});
