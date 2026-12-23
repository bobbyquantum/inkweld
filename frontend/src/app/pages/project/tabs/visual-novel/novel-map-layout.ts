/**
 * Where everything goes on the story map. Each chapter is a lane; inside it
 * passages stand in columns, by how many steps they are from its opening.
 */
import {
  END_NODE_ID,
  type StoryGraph,
  type StoryLink,
  type StoryNode,
} from '@inkweld/visual-novel';

export const CARD_WIDTH = 212;
export const CARD_HEIGHT = 104;
export const ENDING_HEIGHT = 40;
const COLUMN_GAP = 76;
const ROW_GAP = 18;
const LANE_HEAD = 52;
const LANE_GAP = 26;
const PADDING = 20;

export interface MapCard {
  /** Of the story node, or made up for an ending. */
  id: string;
  /** Absent for an ending. */
  node?: StoryNode;
  /** An ending's name; may be empty. */
  ending?: string;
  /** It goes back to the choices that led to it. */
  returns: boolean;
  x: number;
  y: number;
  height: number;
}

export interface MapLane {
  chapterId: string;
  top: number;
  height: number;
  cards: MapCard[];
}

export interface MapLink {
  id: string;
  from: string;
  to: string;
  path: string;
  kind: StoryLink['kind'];
  conditional: boolean;
  label: string;
}

export interface NovelMap {
  width: number;
  height: number;
  lanes: MapLane[];
  links: MapLink[];
}

function endingId(chapterId: string, label: string): string {
  return `${chapterId}${END_NODE_ID}${label}`;
}

/** The links with an ending of its own for each name in each chapter. */
function withEndings(graph: StoryGraph): StoryLink[] {
  const chapterOf = new Map(graph.nodes.map(n => [n.id, n.chapterId]));
  return graph.links.map(link =>
    link.to === END_NODE_ID
      ? {
          ...link,
          to: endingId(chapterOf.get(link.from) ?? '', endingName(link)),
        }
      : link
  );
}

/** Only jumps name an ending; a choice's label is what the reader picks. */
function endingName(link: StoryLink): string {
  return link.kind === 'choice' ? '' : link.label;
}

/** Distance of each card from the first one, or from wherever it is entered. */
function depthsOf(ids: string[], links: StoryLink[]): Map<string, number> {
  const here = new Set(ids);
  const depths = new Map<string, number>();
  for (const root of ids) {
    if (depths.has(root)) continue;
    depths.set(root, 0);
    const queue = [root];
    // The queue grows while it is read.
    for (const id of queue) {
      const depth = depths.get(id)! + 1;
      for (const { from, to } of links) {
        if (from !== id || !here.has(to) || depths.has(to)) continue;
        depths.set(to, depth);
        queue.push(to);
      }
    }
  }
  return depths;
}

function average(numbers: number[]): number {
  return numbers.length > 0
    ? numbers.reduce((sum, n) => sum + n, 0) / numbers.length
    : Number.POSITIVE_INFINITY;
}

/** Cards by column, each near the ones that lead to it. */
function columnsOf(
  ids: string[],
  depths: Map<string, number>,
  links: StoryLink[]
): string[][] {
  const columns: string[][] = [];
  for (const id of ids) {
    const depth = depths.get(id)!;
    columns[depth] ??= [];
    columns[depth].push(id);
  }
  for (let depth = 1; depth < columns.length; depth++) {
    const before = columns[depth - 1];
    const place = new Map(
      columns[depth].map(id => {
        const parents = links
          .filter(link => link.to === id)
          .map(link => before.indexOf(link.from))
          .filter(row => row !== -1);
        return [id, average(parents)];
      })
    );
    columns[depth].sort((a, b) => {
      const [first, second] = [place.get(a)!, place.get(b)!];
      return first === second ? 0 : first - second;
    });
  }
  return columns;
}

function heightOf(cards: { height: number }[]): number {
  return cards.reduce(
    (sum, card, i) => sum + card.height + (i > 0 ? ROW_GAP : 0),
    0
  );
}

/**
 * Lines the reader follows back and forth say no more than the way there.
 * Of two jumps, the one listed first is the way there.
 */
function isWayBack(link: StoryLink, links: StoryLink[]): boolean {
  return (
    link.kind === 'return' ||
    (link.kind === 'jump' &&
      links.some(
        (l, index) =>
          l.from === link.to &&
          l.to === link.from &&
          (l.kind === 'choice' || index < links.indexOf(link))
      ))
  );
}

function layOutLane(
  chapterId: string,
  nodes: StoryNode[],
  links: StoryLink[],
  top: number
): MapLane {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const endings = new Map(
    links
      .filter(link => byId.has(link.from) && !byId.has(link.to))
      .filter(link => link.to.startsWith(`${chapterId}${END_NODE_ID}`))
      .map(link => [link.to, endingName(link)])
  );
  const ids = [...byId.keys(), ...endings.keys()];
  const columns = columnsOf(ids, depthsOf(ids, links), links).map(column =>
    column.map(id => ({
      id,
      height: endings.has(id) ? ENDING_HEIGHT : CARD_HEIGHT,
    }))
  );
  const height = Math.max(CARD_HEIGHT, ...columns.map(heightOf));
  const cards = columns.flatMap((column, index) => {
    let y = top + LANE_HEAD + (height - heightOf(column)) / 2;
    return column.map(({ id, height: cardHeight }): MapCard => {
      const node = byId.get(id);
      const leaving = links.filter(link => link.from === id);
      const card: MapCard = {
        id,
        ...(node ? { node } : { ending: endings.get(id) ?? '' }),
        returns:
          !!node?.passageId &&
          (leaving.length === 0 || leaving.some(l => isWayBack(l, links))),
        x: PADDING + index * (CARD_WIDTH + COLUMN_GAP),
        y,
        height: cardHeight,
      };
      y += cardHeight + ROW_GAP;
      return card;
    });
  });
  return { chapterId, top, height: LANE_HEAD + height + PADDING, cards };
}

/** Where lines meet a card from above or below. An ending is less wide. */
function middleOf(card: MapCard): number {
  return card.x + (card.node ? CARD_WIDTH : ENDING_HEIGHT) / 2;
}

/** A curve from one card to another. */
function pathBetween(from: MapCard, to: MapCard, sameLane: boolean): string {
  const start = { x: from.x + CARD_WIDTH, y: from.y + from.height / 2 };
  const end = { x: to.x, y: to.y + to.height / 2 };
  if (sameLane && end.x > start.x) {
    const reach = (end.x - start.x) / 2;
    return `M${start.x} ${start.y}C${start.x + reach} ${start.y} ${end.x - reach} ${end.y} ${end.x} ${end.y}`;
  }
  if (sameLane && end.x === from.x) {
    // Up or down a column: around the left side, clear of the cards between.
    const side = from.x - COLUMN_GAP / 2;
    return `M${from.x} ${start.y}C${side} ${start.y} ${side} ${end.y} ${end.x} ${end.y}`;
  }
  const [x1, x2] = [middleOf(from), middleOf(to)];
  if (sameLane) {
    // Back: around underneath.
    const [y1, y2] = [from.y + from.height, to.y + to.height];
    const low = Math.max(y1, y2) + ROW_GAP + 14;
    return `M${x1} ${y1}C${x1} ${low} ${x2} ${low} ${x2} ${y2}`;
  }
  const down = to.y > from.y;
  const [y1, y2] = down
    ? [from.y + from.height, to.y]
    : [from.y, to.y + to.height];
  const bend = Math.max(40, Math.abs(y2 - y1) / 2) * (down ? 1 : -1);
  return `M${x1} ${y1}C${x1} ${y1 + bend} ${x2} ${y2 - bend} ${x2} ${y2}`;
}

/** Lay out a story. `chapterIds` are all its chapters, also missing ones. */
export function layOutNovel(
  chapterIds: readonly string[],
  graph: StoryGraph
): NovelMap {
  // In the order of the story, so that the way on comes before the way back.
  const order = new Map(graph.nodes.map(({ id }, index) => [id, index]));
  const links = withEndings(graph).sort(
    (a, b) => (order.get(a.from) ?? 0) - (order.get(b.from) ?? 0)
  );
  const lanes: MapLane[] = [];
  let top = PADDING;
  for (const chapterId of chapterIds) {
    const nodes = graph.nodes.filter(node => node.chapterId === chapterId);
    const lane = layOutLane(chapterId, nodes, links, top);
    lanes.push(lane);
    top += lane.height + LANE_GAP;
  }
  const placed = new Map(
    lanes.flatMap(lane => lane.cards.map(card => [card.id, { card, lane }]))
  );
  const drawn = links
    .filter(link => !isWayBack(link, links))
    .flatMap((link, index): MapLink[] => {
      const from = placed.get(link.from);
      const to = placed.get(link.to);
      if (!from || !to || from === to) return [];
      return [
        {
          id: `${index}`,
          from: link.from,
          to: link.to,
          path: pathBetween(from.card, to.card, from.lane === to.lane),
          kind: link.kind,
          conditional: link.conditional,
          label: link.label,
        },
      ];
    });
  const right = Math.max(
    CARD_WIDTH,
    ...[...placed.values()].map(({ card }) => card.x + CARD_WIDTH)
  );
  return { width: right + PADDING, height: top, lanes, links: drawn };
}
