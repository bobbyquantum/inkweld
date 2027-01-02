import { describe, expect, it } from 'vitest';

import { cssColor, cssGradient, cssNumber } from './css-values';

describe('values for a style sheet', () => {
  it.each([
    [1.5, 1.5],
    [0, 0],
    [Number.NaN, undefined],
    [Number.POSITIVE_INFINITY, undefined],
    ['1; color: red', undefined],
    [undefined, undefined],
  ])('takes the number %o as %o', (value, number) => {
    expect(cssNumber(value)).toBe(number);
  });

  it.each([
    '#abc',
    '#AABBCCDD',
    'rgba(1, 2, 3, 0.5)',
    'rgb(255 0 0 / 50%)',
    'hsl(120 50% 50%)',
    'Tomato',
    'lightgoldenrodyellow',
  ])('knows the colour %s', color => {
    expect(cssColor(` ${color} `)).toBe(color);
  });

  it.each([
    'red; color: blue',
    'url(evil)',
    'expression(1)',
    'rgb(1,2,3);}',
    '#ggg',
    '',
    42,
    null,
  ])('sees no colour in %o', value => {
    expect(cssColor(value)).toBeUndefined();
  });

  it.each([
    'linear-gradient(90deg, #fff 0%, rgb(0, 0, 0) 100%)',
    'repeating-radial-gradient(circle, red, blue 10px)',
    'conic-gradient(from 45deg, red, blue)',
  ])('knows the gradient %s', gradient => {
    expect(cssGradient(` ${gradient} `)).toBe(gradient);
  });

  it.each([
    'linear-gradient(red, blue); color: red',
    'linear-gradient(red, url(evil))',
    'linear-gradient(red, "blue")',
    'red',
    null,
  ])('sees no gradient in %o', value => {
    expect(cssGradient(value)).toBeUndefined();
  });
});
