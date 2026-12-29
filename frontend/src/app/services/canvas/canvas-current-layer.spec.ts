import type { CanvasLayer } from '@models/canvas.model';
import { describe, expect, it } from 'vitest';

import { currentLayerId } from './canvas-current-layer';

const layer = (id: string, state: Partial<CanvasLayer> = {}): CanvasLayer => ({
  id,
  name: id,
  visible: true,
  locked: false,
  opacity: 1,
  order: 0,
  ...state,
});

const map = layer('map', { locked: true });
const [rivers, roads, towns] = ['rivers', 'roads', 'towns'].map(id =>
  layer(id)
);
const fresh = layer('fresh');

describe('currentLayerId', () => {
  it('opens a canvas on the lowest layer that can be drawn on', () => {
    const ice = layer('ice', { visible: false });
    expect(currentLayerId([rivers, roads])).toBe('rivers');
    expect(currentLayerId([map, ice, roads])).toBe('roads');
    expect(currentLayerId([map, ice])).toBe('map');
    expect(currentLayerId([])).toBe('');
  });

  it('keeps the chosen layer, wherever it goes and whatever becomes of it', () => {
    const former = { source: [map, rivers, towns], value: 'towns' };
    expect(currentLayerId([map, towns], former)).toBe('towns');
    expect(
      currentLayerId([layer('towns', { locked: true }), rivers], former)
    ).toBe('towns');
  });

  it.each([
    ['the next one below', 'towns', [map, rivers, roads], 'roads'],
    ['the next one below that is left', 'towns', [map, rivers], 'rivers'],
    ['the one above, not the locked', 'rivers', [map, roads, towns], 'roads'],
    ['the locked one when that is all', 'towns', [map], 'map'],
    ['a new one, not the locked', 'towns', [map, fresh], 'fresh'],
  ])('is followed by %s', (_, value, layers, expected) => {
    const source = [map, rivers, roads, towns];
    expect(currentLayerId(layers, { source, value })).toBe(expected);
  });

  it('starts afresh on another canvas', () => {
    const former = { source: [rivers, roads], value: 'roads' };
    expect(currentLayerId([map, fresh, towns], former)).toBe('fresh');
  });
});
