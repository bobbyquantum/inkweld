import type { CanvasLayer } from '@models/canvas.model';

/**
 * The id of the layer that new artwork goes on, or '' on a canvas without one.
 *
 * It stays the one that was chosen for as long as that is there. When it goes
 * (deleted, here or by somebody else, or undone), the nearest layer below takes
 * over. A locked or hidden layer is passed over, because nothing can be drawn
 * on it. A canvas opens on the lowest layer that is neither.
 *
 * @param layers from the lowest to the highest
 * @param former the layers it was one of before, and its id
 */
export function currentLayerId(
  layers: readonly CanvasLayer[],
  former?: { source: readonly CanvasLayer[]; value: string }
): string {
  const { source: before, value: id } = former ?? { source: [], value: '' };
  if (layers.some(layer => layer.id === id)) return id;

  const at = before.findIndex(layer => layer.id === id);
  const present = new Map(layers.map(layer => [layer.id, layer]));
  const below = before
    .slice(0, Math.max(at, 0))
    .flatMap(layer => present.get(layer.id) ?? [])
    .reverse();
  const candidates = [...below, ...layers];
  const next =
    candidates.find(layer => layer.visible && !layer.locked) ?? candidates[0];
  return next?.id ?? '';
}
