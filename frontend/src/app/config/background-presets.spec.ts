import { describe, expect, it } from 'vitest';

import {
  BACKGROUND_PRESETS,
  findBackgroundPreset,
  sceneForImage,
} from './background-presets';

describe('background presets', () => {
  it('have unique ids', () => {
    const ids = BACKGROUND_PRESETS.map(preset => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('paint a still frame of the same file as the scene', () => {
    const animated = BACKGROUND_PRESETS.filter(preset => preset.scene);
    expect(animated).not.toHaveLength(0);
    for (const preset of animated) {
      expect(preset.image).toBe(`url('${preset.scene}#still')`);
    }
  });

  it('find the scene of a background image', () => {
    const foundry = findBackgroundPreset('foundry');
    expect(sceneForImage(foundry?.image ?? '')).toBe(
      'assets/backgrounds/foundry.svg'
    );
    expect(sceneForImage("url('home_background.png')")).toBeNull();
    expect(sceneForImage('none')).toBeNull();
  });
});
