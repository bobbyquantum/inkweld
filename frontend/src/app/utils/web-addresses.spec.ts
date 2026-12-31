import { describe, expect, it } from 'vitest';

import {
  distantTarget,
  linkTarget,
  mayHoldAddress,
  piecesOf,
  typedHref,
} from './web-addresses';

/** The addresses of a text with where they lead: "text → href". */
const linksIn = (text: string) =>
  piecesOf(text)
    .filter(piece => piece.href)
    .map(({ text, href }) => (text === href ? text : `${text} → ${href}`));

describe('piecesOf', () => {
  it.each([
    'She closed the door at 9 p.m.',
    'It cost 3.50',
    'Born 12.10.1923',
    'J.K.',
    'She said no.And left.Then',
    'example.org',
    'anna@annaberg.com',
    'https://',
    'https://.',
    'He shouted www.never',
  ])('finds no address in "%s"', text => {
    expect(piecesOf(text)).toEqual([{ text }]);
  });

  it('cuts a sentence around its addresses', () => {
    expect(
      piecesOf('See https://a.org/x, then http://b.org/?q=1&r=2#top.')
    ).toEqual([
      { text: 'See ' },
      { text: 'https://a.org/x', href: 'https://a.org/x' },
      { text: ', then ' },
      { text: 'http://b.org/?q=1&r=2#top', href: 'http://b.org/?q=1&r=2#top' },
      { text: '.' },
    ]);
  });

  it('puts https:// before an address that begins with www', () => {
    expect(linksIn('Visit www.annaberg.com!')).toEqual([
      'www.annaberg.com → https://www.annaberg.com',
    ]);
    expect(linksIn('awww.annaberg.com')).toEqual([]);
  });

  it.each([
    ['(see https://a.org/x)', 'https://a.org/x'],
    ['[https://a.org/x]: here', 'https://a.org/x'],
    ['“https://a.org/x”', 'https://a.org/x'],
    ['„https://a.org/x“', 'https://a.org/x'],
    ['‘https://a.org/x’', 'https://a.org/x'],
    ["'https://a.org/x'...", 'https://a.org/x'],
    ['«https://a.org/x»', 'https://a.org/x'],
    ['<https://a.org/x>', 'https://a.org/x'],
    ['**https://a.org/x**', 'https://a.org/x'],
    ['「https://a.org/x」。', 'https://a.org/x'],
    ['https://a.org/it’s', 'https://a.org/it’s'],
    ['https://a.org/', 'https://a.org/'],
    ['HTTPS://A.org', 'HTTPS://A.org'],
    [
      'https://de.wikipedia.org/wiki/Hamburg_(Begriffsklärung).',
      'https://de.wikipedia.org/wiki/Hamburg_(Begriffsklärung)',
    ],
    [
      '(https://en.wikipedia.org/wiki/It_(novel)).',
      'https://en.wikipedia.org/wiki/It_(novel)',
    ],
  ])('takes the sentence off the address in %s', (text, address) => {
    expect(linksIn(text)).toEqual([address]);
    expect(
      piecesOf(text)
        .map(piece => piece.text)
        .join('')
    ).toBe(text);
  });

  it('is quick with a text that only looks like an address', () => {
    const text = 'https://a' + ')'.repeat(200_000);

    expect(linksIn(text)).toEqual(['https://a']);
  });
});

describe('mayHoldAddress', () => {
  it.each([
    ['see https://a.org', true],
    ['see WWW.a.org', true],
    ['9 p.m.', false],
  ])('answers for "%s": %s', (text, expected) => {
    expect(mayHoldAddress(text)).toBe(expected);
  });
});

describe('typedHref', () => {
  it.each([
    [' example.com/page ', 'https://example.com/page'],
    ['localhost.lan:8080', 'https://localhost.lan:8080'],
    ['anna@annaberg.com', 'mailto:anna@annaberg.com'],
    ['anna@home', 'anna@home'],
    ['http://a.org', 'http://a.org'],
    ['/about', '/about'],
    ['door', 'door'],
    [null, ''],
    [undefined, ''],
  ])('completes %o to "%s"', (typed, href) => {
    expect(typedHref(typed)).toBe(href);
  });
});

describe('where a stored link leads', () => {
  it.each([
    ['https://a.org/x', 'https://a.org/x'],
    [' HTTP://a.org ', 'HTTP://a.org'],
    ['www.a.org', 'https://www.a.org'],
    ['mailto:anna@a.org', 'mailto:anna@a.org'],
    ['tel:+4940123', 'tel:+4940123'],
  ])('completes "%s"', (href, target) => {
    expect(linkTarget(href)).toBe(target);
    expect(distantTarget(href)).toBe(target);
  });

  it.each(['#night', '/about', './b', '../b'])(
    'follows "%s" only beside the page',
    href => {
      expect(linkTarget(href)).toBe(href);
      expect(distantTarget(href)).toBeNull();
    }
  );

  it.each([
    'p.m.',
    'page.html',
    'javascript:alert(1)',
    'java\nscript:alert(1)',
    'data:text/html,a',
    'file:///C:/Users/anna/b.docx',
    'https:',
    '',
    null,
    undefined,
    7,
  ])('follows %o nowhere', href => {
    expect(linkTarget(href)).toBeNull();
    expect(distantTarget(href)).toBeNull();
  });
});
