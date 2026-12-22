/**
 * Packs events into rows so that nothing on a track overlaps, whatever the
 * zoom. Events that don't fit in the rows a track may have are gathered into
 * clusters ("+12") that zoom in when clicked.
 */

export interface LayoutItem {
  readonly id: string;
  /** Left edge of the event, in pixels. */
  readonly x: number;
  /** Length of the event itself, in pixels; 0 for a moment. */
  readonly length: number;
  /** Width its label needs, in pixels. */
  readonly labelWidth: number;
}

export interface PlacedItem {
  readonly id: string;
  readonly lane: number;
  /** Whether the label fits inside the event's own bar. */
  readonly labelInside: boolean;
}

export interface EventCluster {
  /** Stable key: the first event in the cluster. */
  readonly id: string;
  readonly ids: readonly string[];
  readonly x: number;
}

export interface TrackLayout {
  readonly placed: readonly PlacedItem[];
  readonly clusters: readonly EventCluster[];
  /** Rows used, counting the row of clusters when there is one. */
  readonly laneCount: number;
}

/** Space between two events in the same row, in pixels. */
const GAP = 8;
/** Room one cluster chip takes, in pixels. */
export const CLUSTER_WIDTH = 52;

/**
 * Place each item in the first row where it (and its label) fits. Rows
 * depend only on distances between items, so panning never reshuffles them.
 */
export function layoutTrack(
  items: readonly LayoutItem[],
  maxLanes: number
): TrackLayout {
  const order = [...items].sort(
    (a, b) => a.x - b.x || b.length - a.length || compareIds(a.id, b.id)
  );
  const laneEnds: number[] = [];
  const placed: PlacedItem[] = [];
  const clusters: { id: string; ids: string[]; x: number }[] = [];
  for (const item of order) {
    const labelInside = item.length >= item.labelWidth;
    const right =
      item.x + (labelInside ? item.length : item.length + item.labelWidth);
    let lane = laneEnds.findIndex(end => end + GAP <= item.x);
    if (lane === -1 && laneEnds.length < maxLanes) lane = laneEnds.length;
    if (lane >= 0) {
      laneEnds[lane] = right;
      placed.push({ id: item.id, lane, labelInside });
      continue;
    }
    const open = clusters.at(-1);
    if (open && item.x < open.x + CLUSTER_WIDTH + GAP) open.ids.push(item.id);
    else clusters.push({ id: item.id, ids: [item.id], x: item.x });
  }
  return {
    placed,
    clusters,
    laneCount: laneEnds.length + (clusters.length > 0 ? 1 : 0),
  };
}

function compareIds(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Rows for spans (eras) that may overlap: the first row that is free. */
export function stackSpans(
  spans: readonly { id: string; start: bigint; end: bigint }[]
): Map<string, number> {
  const laneEnds: bigint[] = [];
  const lanes = new Map<string, number>();
  const order = [...spans].sort((a, b) => {
    if (a.start !== b.start) return a.start < b.start ? -1 : 1;
    return a.end > b.end ? -1 : 1;
  });
  for (const span of order) {
    let lane = laneEnds.findIndex(end => end <= span.start);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = span.end;
    lanes.set(span.id, lane);
  }
  return lanes;
}
