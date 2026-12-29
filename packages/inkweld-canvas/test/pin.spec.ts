import { describe, expect, it } from 'vitest';

import type { CanvasPin } from '../src/model';
import { canvasPinLabel } from '../src/pin';

const pin: CanvasPin = {
  id: 'p',
  layerId: 'l',
  type: 'pin',
  x: 100,
  y: 200,
  rotation: 30,
  scaleX: 2,
  scaleY: 2,
  visible: true,
  locked: false,
  label: 'Old Harbour',
  icon: 'place',
  color: '#fdd835',
};

describe('canvasPinLabel', () => {
  it('goes under the marker, turned and scaled only with the pin itself', () => {
    expect(canvasPinLabel(pin)).toMatchObject({
      type: 'text',
      text: 'Old Harbour',
      x: 0,
      y: 14,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      align: 'center',
    });
  });

  it('is dark with a light edge, so it can be read on any map', () => {
    expect(canvasPinLabel(pin)).toMatchObject({
      fill: '#212121',
      stroke: '#ffffff',
      strokeWidth: 3,
    });
  });

  it('leaves out the spaces around a name', () => {
    expect(canvasPinLabel({ ...pin, label: ' Town ' })?.text).toBe('Town');
  });

  it.each([
    ['an empty name', ''],
    ['only spaces', '   '],
    ['no name in an old canvas', undefined as unknown as string],
  ])('is nothing for %s', (_, label) => {
    expect(canvasPinLabel({ ...pin, label })).toBeNull();
  });
});
