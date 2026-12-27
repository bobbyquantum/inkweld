import { describe, expect, it } from 'vitest';

import {
  BACKGROUND_PRESETS,
  findBackgroundPreset,
  findPresetByImage,
} from './background-presets';

describe('background presets', () => {
  it('have unique ids', () => {
    const ids = BACKGROUND_PRESETS.map(preset => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('paint still frames of the same files as the scene', () => {
    const animated = BACKGROUND_PRESETS.filter(preset => preset.scene);
    expect(animated).not.toHaveLength(0);
    for (const preset of animated) {
      expect(preset.image).toBe(`url('${preset.scene?.wide}#still')`);
      expect(preset.tallImage).toBe(`url('${preset.scene?.tall}#still')`);
    }
  });

  it('are found by their background image', () => {
    const foundry = findBackgroundPreset('foundry');
    expect(findPresetByImage(foundry?.image ?? '')).toBe(foundry);
    expect(
      findPresetByImage('url("https://example.com/a.png")')
    ).toBeUndefined();
  });
});
