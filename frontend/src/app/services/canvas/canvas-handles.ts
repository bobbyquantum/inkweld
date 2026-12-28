import type Konva from 'konva';

/** The handles at the corners, which keep the proportions. */
const CORNER_HANDLES = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

const ALL_HANDLES = [
  ...CORNER_HANDLES,
  'middle-left',
  'middle-right',
  'top-center',
  'bottom-center',
];

/** Turned by less than this (in radians) from upright counts as upright. */
const UPRIGHT = 1e-4;

/**
 * Whether the pointer may change an object. One that is locked or a backdrop
 * stays as it is, and so does everything on a locked or hidden layer.
 */
export function isChangeable(node: Konva.Node): boolean {
  const layer = node.getLayer();
  return (
    node.getAttr('inkMovable') === true &&
    layer?.visible() === true &&
    layer.getAttr('inkLocked') !== true
  );
}

/** Whether an object stands neither upright nor on one of its sides. */
function isTurned(node: Konva.Node): boolean {
  return Math.abs(Math.sin((node.rotation() * Math.PI) / 90)) > UPRIGHT;
}

/**
 * Show the handles that suit what is selected.
 *
 * What may not be changed only gets the frame, which tells where it is. To make
 * a turned object wider together with others, Konva has to slant it, and a
 * canvas stores no slant. Such a group is only pulled at its corners.
 */
export function fitHandles(transformer: Konva.Transformer): void {
  const nodes = transformer.nodes();
  const changeable = nodes.every(isChangeable);
  transformer.resizeEnabled(changeable);
  transformer.rotateEnabled(changeable);

  const handles =
    nodes.length > 1 && nodes.some(isTurned) ? CORNER_HANDLES : ALL_HANDLES;
  // Konva lays all of them out again whenever it is given a list.
  if (transformer.enabledAnchors() !== handles) {
    transformer.enabledAnchors(handles);
  }
}
