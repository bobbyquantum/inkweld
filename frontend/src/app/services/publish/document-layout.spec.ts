import { describe, expect, it } from 'vitest';

import {
  alignmentOf,
  chosenWidth,
  headingLevel,
  indentOf,
  listStartOf,
} from './document-layout';

const node = (attrs?: Record<string, unknown>) => ({
  type: 'paragraph',
  attrs,
});

describe('how a block is laid out', () => {
  it.each([
    ['left', 'left'],
    ['center', 'center'],
    ['right', 'right'],
    ['end', 'right'],
    ['justify', 'justify'],
    ['start', undefined],
    [null, undefined],
    ['left; color: red', undefined],
  ])('takes the side %o as %o', (align, side) => {
    expect(alignmentOf(node({ align }))).toBe(side);
  });

  it.each([
    [1, 1],
    ['3', 3],
    [2.9, 2],
    [40, 8],
    [0, 0],
    [-1, 0],
    ['1; color: red', 0],
    [undefined, 0],
  ])('takes the indent %o as %i steps', (indent, steps) => {
    expect(indentOf(node({ indent }))).toBe(steps);
  });

  it.each([
    [1, 1],
    [6, 6],
    [9, 6],
    [0, 1],
    [undefined, 1],
    ['x', 1],
  ])('takes the level %o as %i', (level, heading) => {
    expect(headingLevel(level)).toBe(heading);
  });

  it.each([
    [1, undefined],
    [4, 4],
    [0, 0],
    [-2, undefined],
    ['x', undefined],
    [undefined, undefined],
  ])('begins a list with the number %o at %o', (order, start) => {
    expect(listStartOf(node({ order }))).toBe(start);
  });

  it('reads a block without any attributes', () => {
    expect(alignmentOf(node())).toBeUndefined();
    expect(indentOf(node())).toBe(0);
    expect(listStartOf(node())).toBeUndefined();
  });

  it.each([
    [320, 320],
    ['320', 320],
    [' 297px ', 297],
    ['296.6px', 296.6],
    ['50%', undefined],
    ['20em', undefined],
    ['0', undefined],
    [null, undefined],
  ])('takes the width %o as %o pixels', (width, pixels) => {
    expect(chosenWidth(width)).toBe(pixels);
  });
});
