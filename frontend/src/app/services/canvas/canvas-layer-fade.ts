import Konva from 'konva';

/**
 * Fade a layer as one picture, so that its objects still hide what lies below
 * them on it. Konva's `opacity` would fade each object by itself instead.
 */
export function fadeLayer(layer: Konva.Layer, opacity: number): void {
  layer.getNativeCanvasElement().style.opacity = String(opacity);
}

/**
 * Get a layer ready for being drawn into an image, where the style of its
 * canvas doesn't count: for that time its objects are in a group that fades
 * as one picture. Returns what puts them back.
 */
export function fadeForImage(layer: Konva.Layer): () => void {
  const { opacity } = layer.getNativeCanvasElement().style;
  if (opacity === '' || opacity === '1') return () => undefined;

  const objects = [...layer.getChildren()];
  const group = new Konva.Group({ isolated: true, opacity: Number(opacity) });
  layer.removeChildren();
  objects.forEach(object => group.add(object));
  layer.add(group);
  return () => {
    group.removeChildren();
    group.destroy();
    objects.forEach(object => layer.add(object));
  };
}
