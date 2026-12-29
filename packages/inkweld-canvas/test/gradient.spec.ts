import { describe, expect, it } from 'vitest';

import {
  canvasGradientBox,
  isGradientFill,
  linearGradientLine,
  parseCssGradient,
  readCssGradient,
  svgEsc,
} from '../src/gradient';

describe('svgEsc', () => {
  it('should escape multiple special characters at once', () => {
    expect(svgEsc('<a & "b" \'c\'>')).toBe(
      '&lt;a &amp; &quot;b&quot; &#39;c&#39;&gt;',
    );
  });

  it('should return plain strings unchanged', () => {
    expect(svgEsc('hello world')).toBe('hello world');
  });

  it('should handle empty string', () => {
    expect(svgEsc('')).toBe('');
  });

  it.each([
    ['the soft line break of a slide', 'Long\u000BRoad'],
    ['a page break', 'Long\u000CRoad'],
    ['the hyphen of a PDF', 'Long\u0002Road'],
    ['a character that is none', 'Long\uFFFERoad'],
    ['half a character', 'Long\uD83DRoad'],
  ])('writes %s as a space, as XML does not allow it', (_, text) => {
    expect(svgEsc(text)).toBe('Long Road');
  });

  it.each([
    'tab\t, line\n and return\r',
    'soft\u00ADhyphen',
    'Zoë 她 가 \uFFFD',
    '😀 👩‍👩‍👧‍👦',
  ])('keeps what XML does allow: %j', (text) => {
    expect(svgEsc(text)).toBe(text);
  });
});

describe('gradient fills', () => {
  it('detects gradient strings', () => {
    expect(isGradientFill('linear-gradient(90deg, #f00, #00f)')).toBe(true);
    expect(isGradientFill('radial-gradient(circle, #f00, #00f)')).toBe(true);
    expect(isGradientFill('#ff0000')).toBe(false);
    expect(isGradientFill(undefined)).toBe(false);
  });

  it('parses angle and positioned stops', () => {
    const parsed = parseCssGradient(
      'linear-gradient(45deg, #ff0000 0%, rgba(0, 0, 255, 0.5) 100%)',
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.type).toBe('linear');
    expect(parsed!.angle).toBe(45);
    expect(parsed!.stops).toEqual([
      { offset: 0, color: '#ff0000' },
      { offset: 1, color: 'rgba(0, 0, 255, 0.5)' },
    ]);
  });

  it('distributes stops without explicit positions evenly', () => {
    const parsed = parseCssGradient('linear-gradient(#f00, #0f0, #00f)');
    expect(parsed!.stops.map((s) => s.offset)).toEqual([0, 0.5, 1]);
    // No angle prefix defaults to "to bottom".
    expect(parsed!.angle).toBe(180);
  });

  it('parses radial gradients and skips shape prefixes', () => {
    const parsed = parseCssGradient(
      'radial-gradient(circle at center, #fff 0%, #000 100%)',
    );
    expect(parsed!.type).toBe('radial');
    expect(parsed!.stops).toHaveLength(2);
  });

  it.each<[string, number]>([
    ['to top', 0],
    ['to right', 90],
    ['to bottom', 180],
    ['to left', 270],
    ['to top right', 45],
    ['to right top', 45],
    ['to bottom right', 135],
    ['to right bottom', 135],
    ['to bottom left', 225],
    ['to left bottom', 225],
    ['to top left', 315],
    ['to left top', 315],
    ['TO  Right', 90],
  ])('reads "%s" as %d degrees', (direction, angle) => {
    expect(
      parseCssGradient(`linear-gradient(${direction}, #fff, #000)`),
    ).toMatchObject({
      angle,
      stops: [{ color: '#fff' }, { color: '#000' }],
    });
  });

  it('points down for a direction it cannot read, as for none', () => {
    const parsed = parseCssGradient('linear-gradient(to nowhere, #fff, #000)');
    expect(parsed?.angle).toBe(180);
    expect(parsed?.stops).toHaveLength(2);
  });

  it('is null for what is no gradient, or has no colour', () => {
    expect(parseCssGradient('#fff')).toBeNull();
    expect(parseCssGradient('linear-gradient()')).toBeNull();
    expect(parseCssGradient('linear-gradient(90deg)')).toBeNull();
    expect(parseCssGradient('linear-gradient(#ffff00000, 30%)')).toBeNull();
  });

  /** Colours and positions in %, as in `#fff 0, #000 100`. */
  const stopsOf = (fill: string): string | undefined =>
    parseCssGradient(fill)
      ?.stops.map(({ color, offset }) => `${color} ${Math.round(offset * 100)}`)
      .join(', ');

  it('reads a stop with two positions as two, for the stripes of a flag', () => {
    expect(
      stopsOf(
        'linear-gradient(90deg, #002395 0% 25%, rgb(255, 255, 255) 25% 75%, #ed2939 75% 100%)',
      ),
    ).toBe(
      '#002395 0, #002395 25, #ffffff 25, #ffffff 75, #ed2939 75, #ed2939 100',
    );
  });

  it.each([
    ['one colour', 'linear-gradient(red)', 'red 0, red 100'],
    [
      'a position without a unit',
      'linear-gradient(red 0, blue 50%)',
      'red 0, blue 50',
    ],
    [
      'stops in a wrong order',
      'linear-gradient(red 50%, blue 25%, tan)',
      'red 50, blue 50, tan 100',
    ],
    [
      'stops between others',
      'linear-gradient(red 20%, blue, tan, gold 80%)',
      'red 20, blue 40, tan 60, gold 80',
    ],
    [
      'positions outside',
      'linear-gradient(red -20%, blue 120%)',
      'red 0, blue 100',
    ],
    [
      'a newer notation',
      'linear-gradient(rgb(255 0 0 / 50%) 10%, blue)',
      'rgba(255, 0, 0, 0.5) 10, blue 100',
    ],
  ])('places %s as CSS does', (_, fill, stops) => {
    expect(stopsOf(fill)).toBe(stops);
  });

  it.each([
    ['0.25turn', 90],
    ['100grad', 90],
    ['3.141592653589793rad', 180],
    ['-45DEG', -45],
    ['+.5turn', 180],
    ['0', 0],
  ])('turns by an angle of %s', (angle, degrees) => {
    const gradient = parseCssGradient(`linear-gradient(${angle}, #fff, #000)`);
    expect(gradient?.angle).toBeCloseTo(degrees);
    expect(gradient?.stops).toHaveLength(2);
  });

  it.each([
    ['a hint', '#fff, 30%, #000', ['30%'], '#fff 0, #000 100'],
    [
      'a garbled colour',
      '#fff, #ffff00000 50%, #000',
      ['#ffff00000 50%'],
      '#fff 0, #000 100',
    ],
    ['all colours but one', 'none, #123', ['none'], '#123 0, #123 100'],
    ['a length', '#fff 10px, #000', ['#fff 10px'], '#fff 0, #000 100'],
    [
      'a third position',
      '#fff 0% 10% 20%, #000',
      ['#fff 0% 10% 20%'],
      '#fff 0, #fff 10, #000 100',
    ],
    [
      'a way of mixing',
      'in oklch, #fff, #000',
      ['in oklch'],
      '#fff 0, #000 100',
    ],
    [
      'a direction',
      'to nowhere, #fff, #000',
      ['to nowhere'],
      '#fff 0, #000 100',
    ],
  ])('does without %s, and says so', (_, body, unread, stops) => {
    const fill = `linear-gradient(${body})`;
    expect(readCssGradient(fill).unread).toEqual(unread);
    expect(stopsOf(fill)).toBe(stops);
  });

  it.each([
    'linear-gradient(to top left, red 0% 50%, hsl(0.5turn 50% 50%) 50%, tan)',
    'radial-gradient(circle at 30% 30%, #fff, #000)',
    'radial-gradient(closest-side, #fff, #000)',
  ])('reads all of %s', (fill) => {
    expect(readCssGradient(fill).unread).toEqual([]);
  });

  it('runs a diagonal line from bottom left to top right', () => {
    const { start, end } = linearGradientLine(45, 200, 100, { x: 200, y: 150 });
    expect(start.x).toBeCloseTo(125);
    expect(start.y).toBeCloseTo(225);
    expect(end.x).toBeCloseTo(275);
    expect(end.y).toBeCloseTo(75);
  });

  it('finds the box of a polygon too long to spread into arguments', () => {
    const count = 500_000;
    const points = Array.from({ length: count }, (_, i) =>
      i % 2 ? i % 7 : i % 11,
    );
    expect(
      canvasGradientBox({ shapeType: 'polygon', width: 0, height: 0, points }),
    ).toEqual({ width: 10, height: 6, center: { x: 5, y: 3 } });
  });

  it('computes the gradient line across a box', () => {
    // 90deg = to the right: horizontal line through the center.
    const { start, end } = linearGradientLine(90, 100, 50, { x: 50, y: 25 });
    expect(start.x).toBeCloseTo(0);
    expect(start.y).toBeCloseTo(25);
    expect(end.x).toBeCloseTo(100);
    expect(end.y).toBeCloseTo(25);
  });
});
