import { describe, expect, it } from 'vitest';

import {
  CANVAS_CONFIG_META_KEY,
  canvasIdsInMetadata,
  canvasMetadataKey,
  parseCanvasId,
  tabCanvasId,
} from '../src';

describe('canvas ids', () => {
  it('names a canvas element by its own id', () => {
    expect(parseCanvasId('el-1')).toEqual({ elementId: 'el-1', tabKey: null });
    expect(canvasMetadataKey('el-1')).toBe(CANVAS_CONFIG_META_KEY);
  });

  it('never changes the stored format of a tab canvas', () => {
    expect(tabCanvasId('el-1', 'family tree')).toBe('el-1#family%20tree');
    expect(canvasMetadataKey('el-1#family%20tree')).toBe(
      'canvasConfig#family%20tree',
    );
  });

  it.each(['map', 'a#b', 'a:b/c', '100%', 'Стая', ' '])(
    'reads back the tab key %j',
    (tabKey) => {
      expect(parseCanvasId(tabCanvasId('el-1', tabKey))).toEqual({
        elementId: 'el-1',
        tabKey,
      });
    },
  );

  it('keeps a key that was not encoded properly', () => {
    expect(parseCanvasId('el-1#50%').tabKey).toBe('50%');
  });

  it('lists every canvas in an element’s metadata', () => {
    const map = tabCanvasId('el-1', 'map');
    expect(
      canvasIdsInMetadata('el-1', {
        icon: 'star',
        [CANVAS_CONFIG_META_KEY]: '{}',
        [canvasMetadataKey(map)]: '{}',
        canvasConfigOther: '{}',
        'canvasConfig#empty': '',
      }),
    ).toEqual(['el-1', map]);
    expect(canvasIdsInMetadata('el-1', undefined)).toEqual([]);
  });
});
