import { describe, expect, it } from 'bun:test';
import { aspectRatioOf, nearestAspectRatio, parseAspectRatioSize } from '../src/utils/aspect-ratio';

describe('parseAspectRatioSize', () => {
  it.each([
    ['16:9@4K', { ratio: '16:9', resolution: '4K' }],
    ['1:1@512sq', { ratio: '1:1', resolution: '512sq' }],
    ['2.35:1@2k', { ratio: '2.35:1', resolution: '2k' }],
    ['16:9', { ratio: '16:9' }],
  ])('reads %s', (size, parsed) => {
    expect(parseAspectRatioSize(size)).toEqual(parsed);
  });

  it.each(['1024x1024', 'auto', '16:9@'])('says that %s is no aspect ratio', (size) => {
    expect(parseAspectRatioSize(size)).toBeNull();
  });
});

describe('nearestAspectRatio', () => {
  it.each([
    [1024, 1024, '1:1'],
    [1600, 2560, '2:3'],
    [1792, 1024, '16:9'],
    [1024, 1792, '9:16'],
    [1536, 1024, '3:2'],
    [864, 1184, '3:4'],
    [3440, 1440, '21:9'],
  ])('names the shape of %i x %i', (width, height, ratio) => {
    expect(nearestAspectRatio(width, height)).toBe(ratio);
  });
});

describe('aspectRatioOf', () => {
  it.each([
    ['1920x1080', '16:9'],
    ['4:5', '4:5'],
    ['16:9@2K', '16:9'],
    ['auto', undefined],
    ['', undefined],
  ])('gives "%s" the shape %s', (size, ratio) => {
    expect(aspectRatioOf(size)).toBe(ratio);
  });
});
