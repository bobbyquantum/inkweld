import type Konva from 'konva';

/** Pull a handle of a selection with the mouse, in steps of 5 pixels. */
export function pullHandle(
  transformer: Konva.Transformer,
  handle: string,
  x: number,
  y = 0,
  altKey = false
): void {
  const anchor = transformer.findOne<Konva.Rect>(`.${handle}`)!;
  const from = anchor.getAbsolutePosition();
  const mouse = (type: string, share: number) =>
    new MouseEvent(type, {
      clientX: from.x + x * share,
      clientY: from.y + y * share,
      altKey,
    });
  const down = mouse('mousedown', 0);
  transformer.getStage()!.setPointersPositions(down);
  anchor.fire('mousedown', { evt: down });
  const steps = Math.ceil(Math.hypot(x, y) / 5);
  for (let i = 1; i <= steps; i++) {
    globalThis.dispatchEvent(mouse('mousemove', i / steps));
  }
  globalThis.dispatchEvent(mouse('mouseup', 1));
}
