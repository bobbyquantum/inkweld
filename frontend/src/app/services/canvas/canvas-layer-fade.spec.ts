import Konva from 'konva';
import { beforeEach, describe, expect, it } from 'vitest';

import { installCanvas2dStub } from '../../../testing/canvas-2d-stub';
import { fadeForImage, fadeLayer } from './canvas-layer-fade';

installCanvas2dStub();

describe('canvas-layer-fade', () => {
  let layer: Konva.Layer;
  const objects = () => layer.getChildren().map(node => node.id());

  beforeEach(() => {
    layer = new Konva.Layer();
    layer.add(new Konva.Rect({ id: 'sea' }), new Konva.Rect({ id: 'island' }));
  });

  it('fades the canvas of a layer, and no object by itself', () => {
    fadeLayer(layer, 0.4);
    expect(layer.getNativeCanvasElement().style.opacity).toBe('0.4');
    expect(layer.getChildren()[0].getAbsoluteOpacity()).toBe(1);
  });

  it('has a faded layer drawn into an image as one group', () => {
    fadeLayer(layer, 0.4);
    const putBack = fadeForImage(layer);

    const [group, ...others] = layer.getChildren() as Konva.Group[];
    expect(others).toEqual([]);
    expect(group.isolated()).toBe(true);
    expect(group.opacity()).toBe(0.4);
    expect(group.getChildren().map(node => node.id())).toEqual([
      'sea',
      'island',
    ]);

    putBack();
    expect(objects()).toEqual(['sea', 'island']);
    expect(layer.getChildren()[1].getLayer()).toBe(layer);
  });

  it.each([
    ['is not faded', () => fadeLayer(layer, 1)],
    ['was never given an opacity', () => {}],
  ])('leaves a layer as it is that %s', (_label, prepare) => {
    prepare();
    const putBack = fadeForImage(layer);
    expect(objects()).toEqual(['sea', 'island']);
    putBack();
    expect(objects()).toEqual(['sea', 'island']);
  });
});
