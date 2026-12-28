import { describe, expect, it } from 'vitest';

import { isCssColor, isOpaqueColor, plainColor } from '../src/color';

describe('isCssColor', () => {
  it.each([
    'red',
    'RebeccaPurple',
    ' transparent ',
    '#fff',
    '#FFF8',
    '#336699',
    '#33669980',
    'rgb(51,102,153)',
    'RGBA(51, 102, 153, 0.5)',
    'rgb(51 102 153 / 50%)',
    'rgb( 20% 40%  60%/.5 )',
    'rgb(51 none 153)',
    'hsl(210, 50%, 40%)',
    'hsla(210deg 50% 40% / 0.5)',
    'hsl(0.5turn 50 40)',
    'hwb(210 20% 40%)',
    'lab(50% 40 -60)',
    'lch(60 50 120)',
    'oklab(0.7 0.1 -0.05)',
    'oklch(70% 0.15 200)',
  ])('takes %j', (text) => {
    expect(isCssColor(text)).toBe(true);
  });

  it.each([
    '',
    'none',
    'lightred',
    'constructor',
    'currentcolor',
    'inherit',
    'ffffff',
    '#fffff',
    '#ffff00000',
    '#002395 0%',
    '30%',
    'url(#a)',
    'rgb()',
    'rgb(1 2)',
    'rgb(1 2 3 4)',
    'rgb(1 2 3 / 4 / 5)',
    'rgb(1, 2 3)',
    'rgb(1%, 2, 3)',
    'rgb(none, 2, 3)',
    'rgb(1px 2 3)',
    'rgb(1.2.3 2 3)',
    'rgb(1 2 3',
    'hsl(210, 50, 40)',
    'hsl(20% 50% 40%)',
    'hwb(210, 20%, 40%)',
    'constructor(1 2 3)',
    'rgb(calc(1) 2 3)',
    'color-mix(in srgb, red, blue)',
    `rgb(${'9'.repeat(400)} 2 3)`,
    `lab(${'9'.repeat(300)} 2 3)`,
  ])('refuses %j', (text) => {
    expect(isCssColor(text)).toBe(false);
  });
});

describe('plainColor', () => {
  // The right side is what Chromium draws for the left one.
  it.each([
    ['rgb(300 -20 127.6)', '#ff0080'],
    ['rgb(20% 40% 60%)', '#336699'],
    ['rgb(none 128 0)', '#008000'],
    ['hsl(210, 50%, 40%)', '#336699'],
    ['hsl(-150 50 40)', '#336699'],
    ['hsl(200grad 100% 25%)', '#008080'],
    ['hsl(0.5turn 100% 25%)', '#008080'],
    ['hsl(3.66519rad 50% 40%)', '#336699'],
    ['hwb(210 20% 40%)', '#336699'],
    ['hwb(210 80% 80%)', '#808080'],
    ['lab(50 40 -60)', '#8c5edf'],
    ['lab(50% 32% -48%)', '#8c5edf'],
    ['lab(5 0 0)', '#111111'],
    ['lch(60 50 120)', '#769c3e'],
    ['lch(60% 33.3333% 120deg)', '#769c3e'],
    ['oklab(0.7 0.1 -0.05)', '#c883bc'],
    ['oklab(70% 25% -12.5%)', '#c883bc'],
    ['oklch(0.7 0.15 200)', '#00b9c3'],
    ['oklch(0.9 0.4 150)', '#00ff00'],
    ['rebeccapurple', '#663399'],
  ])('writes %s as %s', (color, plain) => {
    expect(plainColor(color)).toBe(plain);
  });

  it.each([
    ['rgb(255 0 0 / 50%)', 'rgba(255, 0, 0, 0.5)'],
    ['rgba(255, 0, 0, .25)', 'rgba(255, 0, 0, 0.25)'],
    ['oklch(0.7 0.15 200 / 0)', 'rgba(0, 185, 195, 0)'],
    ['rgb(1 2 3 / 200%)', '#010203'],
    ['hsl(0 100% 50% / none)', 'rgba(255, 0, 0, 0)'],
  ])('keeps how far %s is see-through', (color, plain) => {
    expect(plainColor(color)).toBe(plain);
  });

  it.each(['#FFF', '#33669980', 'DarkSlateGrey', 'transparent', 'no colour'])(
    'leaves %j as it is',
    (text) => {
      expect(plainColor(text)).toBe(text);
    },
  );
});

describe('isOpaqueColor', () => {
  it.each([
    'red',
    '#fff',
    '#FFFF',
    '#336699',
    '#336699ff',
    'rgb(1, 2, 3)',
    'rgba(1, 2, 3, 1)',
    'hsl(210 50% 40% / 100%)',
  ])('is true of %j', (text) => {
    expect(isOpaqueColor(text)).toBe(true);
  });

  it.each([
    'transparent',
    '#fff8',
    '#33669980',
    '#3366990f',
    'rgba(1, 2, 3, 0.99)',
    'hsl(210 50% 40% / 0)',
    '',
    'no colour',
  ])('is false of %j', (text) => {
    expect(isOpaqueColor(text)).toBe(false);
  });
});
