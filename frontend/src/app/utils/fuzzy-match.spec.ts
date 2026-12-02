import { describe, expect, it } from 'vitest';

import { escapeHtml, fuzzyMatch, highlightMatches } from './fuzzy-match';

describe('fuzzyMatch', () => {
  it('matches characters in order and reports their positions', () => {
    expect(fuzzyMatch('Toggle zen mode', 'tzm')?.positions).toEqual([0, 7, 11]);
  });

  it('returns null when characters are out of order', () => {
    expect(fuzzyMatch('Introduction', 'rtni')).toBeNull();
  });

  it('scores exact matches above prefix matches above scattered ones', () => {
    const exact = fuzzyMatch('Theme', 'theme')!.score;
    const prefix = fuzzyMatch('Theme: dark', 'theme')!.score;
    const scattered = fuzzyMatch('The modern era', 'theme')!.score;
    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(scattered);
  });

  it('prefers word-boundary matches', () => {
    const boundary = fuzzyMatch('New folder', 'f')!.score;
    const inner = fuzzyMatch('Unfolded', 'f')!.score;
    expect(boundary).toBeGreaterThan(inner);
  });
});

describe('highlightMatches', () => {
  it('wraps consecutive matches in one mark', () => {
    expect(highlightMatches('Hello', [0, 1, 4])).toBe(
      '<mark>He</mark>ll<mark>o</mark>'
    );
  });

  it('escapes HTML in the text', () => {
    expect(highlightMatches('<b>', [1])).toBe('&lt;<mark>b</mark>&gt;');
  });

  it('returns escaped text when nothing matched', () => {
    expect(highlightMatches('a & b', [])).toBe('a &amp; b');
  });
});

describe('escapeHtml', () => {
  it('escapes quotes too', () => {
    expect(escapeHtml(`"it's"`)).toBe('&quot;it&#039;s&quot;');
  });
});
