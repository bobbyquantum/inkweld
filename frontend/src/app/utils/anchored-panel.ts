const MARGIN = 8;

/**
 * Fixed-position style that puts a panel below `anchor`, or above it when
 * there is no room, and keeps it inside the window.
 */
export function anchoredPanelStyle(
  anchor: DOMRect,
  size: { width: number; maxHeight: number }
): Record<string, string> {
  const width = Math.min(size.width, globalThis.innerWidth - 2 * MARGIN);
  const left = Math.max(
    MARGIN,
    Math.min(anchor.left, globalThis.innerWidth - width - MARGIN)
  );
  const below = globalThis.innerHeight - anchor.bottom - 2 * MARGIN;
  const above = anchor.top - 2 * MARGIN;
  const opensBelow = below >= size.maxHeight || below >= above;
  const room = Math.max(opensBelow ? below : above, 0);
  return {
    left: `${left}px`,
    width: `${width}px`,
    'max-height': `${Math.min(size.maxHeight, room)}px`,
    ...(opensBelow
      ? { top: `${anchor.bottom + MARGIN}px` }
      : { bottom: `${globalThis.innerHeight - anchor.top + MARGIN}px` }),
  };
}
