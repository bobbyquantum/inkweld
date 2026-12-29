import type { CanvasPin, CanvasText } from './model';

/**
 * The name of a pin as a text under its marker, for the canvas and an SVG to
 * draw the same. Null for a pin without one. Its place is seen from the pin,
 * and `x` is its middle, not its left edge.
 */
export function canvasPinLabel(pin: CanvasPin): CanvasText | null {
  // A canvas from an archive can hold a pin that never got one
  const text = (pin.label ?? '').trim();
  if (!text) return null;
  return {
    id: pin.id,
    layerId: pin.layerId,
    type: 'text',
    x: 0,
    y: 14,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    visible: true,
    locked: false,
    text,
    fontSize: 12,
    // What any viewer has, so there is nothing to load or to install
    fontFamily: 'sans-serif',
    fontStyle: 'normal',
    // Readable on any map, whatever the colour of the pin
    fill: '#212121',
    stroke: '#ffffff',
    strokeWidth: 3,
    width: 0,
    align: 'center',
  };
}
