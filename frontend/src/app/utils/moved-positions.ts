import { type Transaction } from 'prosemirror-state';
import { type Mappable, type MapResult } from 'prosemirror-transform';

/**
 * Where positions are after a transaction.
 *
 * What somebody else has written, or what Undo takes back, comes as a new text
 * in place of the whole old one, and no position can be mapped through that.
 * Then the first and the last difference between the two say what has moved.
 */
export class MovedPositions implements Mappable {
  /**
   * @param tr The transaction
   * @param side Which side of what is inserted right there a position goes to
   *   if nobody says otherwise: 1 behind it, -1 in front of it
   */
  constructor(
    private readonly tr: Transaction,
    private readonly side: 1 | -1 = 1
  ) {}

  map(position: number, side: number = this.side): number {
    return this.mapResult(position, side).pos;
  }

  mapResult(position: number, side: number = this.side): MapResult {
    const { before, doc, mapping } = this.tr;
    const result = mapping.mapResult(position, side);
    if (!result.deleted) return result;
    const start = before.content.findDiffStart(doc.content);
    const end = before.content.findDiffEnd(doc.content);
    if (start === null || !end) return unmoved(position);
    // "aa" in place of "a" differs from both ends, and those overlap.
    const overlap = Math.max(0, start - Math.min(end.a, end.b));
    const isInFront = side < 0 ? position <= start : position < start;
    if (isInFront) return unmoved(position);
    if (position < end.a + overlap) return gone(start);
    return unmoved(position + end.b - end.a);
  }
}

const unmoved = (pos: number) => ({ pos, deleted: false }) as MapResult;
const gone = (pos: number) => ({ pos, deleted: true }) as MapResult;
