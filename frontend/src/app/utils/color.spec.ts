import { describe, expect, it, vi } from 'vitest';

import {
  adjustHex,
  changeGradientColors,
  contrastRatio,
  contrastText,
  cssColorToHex,
  mixHex,
  normalizeHex,
} from './color';

describe('color utils', () => {
  describe('normalizeHex', () => {
    it('should normalise a 6-digit hex', () => {
      expect(normalizeHex('#4FD8EB')).toBe('#4fd8eb');
      expect(normalizeHex('4fd8eb')).toBe('#4fd8eb');
    });

    it('should expand a 3-digit hex', () => {
      expect(normalizeHex('#fff')).toBe('#ffffff');
      expect(normalizeHex('abc')).toBe('#aabbcc');
    });

    it('should return null for invalid input', () => {
      expect(normalizeHex('red')).toBeNull();
      expect(normalizeHex('#12345')).toBeNull();
      expect(normalizeHex('')).toBeNull();
    });
  });

  describe('adjustHex', () => {
    it('should lighten a colour with a positive amount', () => {
      expect(adjustHex('#ff0000', 0.25)).toBe('#ff4040');
    });

    it('should darken a colour with a negative amount', () => {
      expect(adjustHex('#ff0000', -0.25)).toBe('#bf0000');
    });

    it('should clamp to white when lightening fully', () => {
      expect(adjustHex('#ff0000', 1)).toBe('#ffffff');
    });

    it('should clamp to black when darkening fully', () => {
      expect(adjustHex('#ff0000', -1)).toBe('#000000');
    });

    it('should return null for invalid input', () => {
      expect(adjustHex('nope', 0.25)).toBeNull();
    });
  });

  describe('mixHex', () => {
    it.each([
      [0, '#102030'],
      [0.25, '#1c2438'],
      [0.5, '#282840'],
      [1, '#403050'],
    ])('gives the colour at %s of the way', (share, color) => {
      expect(mixHex('#102030', '#403050', share)).toBe(color);
    });
  });

  describe('changeGradientColors', () => {
    const lighter = (colors: readonly string[]) =>
      colors.map(color => adjustHex(color, 0.25) ?? '');

    it('changes every hex stop', () => {
      expect(
        changeGradientColors('linear-gradient(#ff0000, #0000ff)', lighter)
      ).toBe('linear-gradient(#ff4040, #4040ff)');
    });

    it('shows the change all stops in their order', () => {
      const turned = (colors: readonly string[]) => [...colors].reverse();

      expect(
        changeGradientColors(
          'linear-gradient(90deg, #fff 0%, #00ff00 30%, #000 100%)',
          turned
        )
      ).toBe('linear-gradient(90deg, #000 0%, #00ff00 30%, #fff 100%)');
    });

    it('leaves non-hex colours untouched', () => {
      expect(
        changeGradientColors('linear-gradient(rgb(255,0,0), #0000ff)', lighter)
      ).toBe('linear-gradient(rgb(255,0,0), #4040ff)');
    });

    it('returns the input unchanged for a non-gradient', () => {
      expect(changeGradientColors('#ff0000', lighter)).toBe('#ff0000');
    });
  });

  it.each([
    ['#000000', '#ffffff', 21],
    ['#ffffff', '#767676', 4.54],
    ['#767676', '#ffffff', 4.54],
    ['#ff0000', '#ff0000', 1],
  ])('tells how much %s and %s differ', (one, other, ratio) => {
    expect(contrastRatio(one, other)).toBeCloseTo(ratio, 2);
  });
});

describe('contrastText', () => {
  it.each([
    ['#FFD700', '#000000'],
    ['#fff', '#000000'],
    ['#228B22', '#000000'],
    ['#1E90FF', '#000000'],
    ['#DC143C', '#ffffff'],
    ['#000', '#ffffff'],
    ['not a colour', '#000000'],
  ])('reads on %s as %s', (background, text) => {
    expect(contrastText(background)).toBe(text);
  });
});

describe('cssColorToHex', () => {
  it('reads what the browser makes of a colour', () => {
    // As a canvas does: it ignores a value it can't read
    const known: Record<string, string> = {
      '#000000': '#000000',
      '#ffffff': '#ffffff',
      black: '#000000',
      'rgb(0 0 128 / 50%)': 'rgba(0, 0, 128, 0.5)',
    };
    let fill = '#000000';
    const context = {
      get fillStyle() {
        return fill;
      },
      set fillStyle(value: string) {
        fill = known[value] ?? fill;
      },
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as never
    );

    expect(cssColorToHex('#ABC')).toBe('#aabbcc');
    expect(cssColorToHex('black')).toBe('#000000');
    expect(cssColorToHex('rgb(0 0 128 / 50%)')).toBe('#000080');
    expect(cssColorToHex('not a colour')).toBeNull();
    expect(contrastText('black')).toBe('#ffffff');
  });
});
