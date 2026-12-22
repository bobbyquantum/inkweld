import { describe, expect, it } from 'vitest';

import { readSettings, saveSetting } from './settings';
import { brokenStorage, memoryStorage } from './testing';

const KEY = 'inkweld-novel-settings';

describe('reader settings', () => {
  it("start from the author's layout and the reader's motion preference", () => {
    expect(readSettings(null, 'scroll', false)).toEqual({
      speed: 'normal',
      size: 'medium',
      layout: 'scroll',
      autoplay: false,
    });
    expect(readSettings(null, 'stage', true).speed).toBe('instant');
  });

  it('come back as they were saved, one at a time', () => {
    const storage = memoryStorage();
    saveSetting(storage, 'speed', 'slow');
    saveSetting(storage, 'size', 'large');
    expect(readSettings(storage, 'stage', true)).toMatchObject({
      speed: 'slow',
      size: 'large',
      layout: 'stage',
    });
    // The layout was never picked, so another novel's own still applies.
    expect(readSettings(storage, 'scroll', true).layout).toBe('scroll');
    saveSetting(storage, 'layout', 'stage');
    expect(readSettings(storage, 'scroll', true).layout).toBe('stage');
  });

  it('never start by playing by themselves', () => {
    const storage = memoryStorage({ [KEY]: '{"autoplay":true}' });
    expect(readSettings(storage, 'stage', false).autoplay).toBe(false);
  });

  it('fall back from values they do not know', () => {
    const storage = memoryStorage({
      [KEY]: '{"speed":"warp","size":3,"layout":null}',
    });
    expect(readSettings(storage, 'scroll', false)).toMatchObject({
      speed: 'normal',
      size: 'medium',
      layout: 'scroll',
    });
  });

  it('replace a stored value that cannot be read', () => {
    for (const text of ['{oops', '"text"', 'null']) {
      const storage = memoryStorage({ [KEY]: text });
      expect(readSettings(storage, 'stage', false).size).toBe('medium');
      saveSetting(storage, 'size', 'small');
      expect(storage.items.get(KEY)).toBe('{"size":"small"}');
    }
  });

  it('do without storage, or with one that throws', () => {
    for (const storage of [null, brokenStorage()]) {
      expect(() => saveSetting(storage, 'size', 'small')).not.toThrow();
      expect(readSettings(storage, 'stage', false).size).toBe('medium');
    }
  });
});
