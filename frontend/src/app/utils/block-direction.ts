import {
  countDirections,
  directionAmong,
  type DirectionCount,
  sumDirections,
  type TextDirection,
} from './text-direction';

/** Blocks that hold other blocks. Every other one is a line or a paragraph. */
const CONTAINERS = new Set<string | undefined>([
  'blockquote',
  'bullet_list',
  'ordered_list',
  'list_item',
  'speech',
  'table',
  'table_row',
  'table_cell',
  'table_header',
]);

/** Containers in which every line begins on the same side. */
const ROWS_OF_LINES = new Set<string | undefined>([
  'list_item',
  'table_cell',
  'table_header',
]);

/**
 * What is one of a row stays on the side of the others, whatever its words: a
 * heading, what somebody says in a conversation, and a line in a list or in a
 * table.
 */
const ONE_OF_A_ROW = new Set<string | undefined>([
  ...ROWS_OF_LINES,
  'heading',
  'speech',
  'table_row',
]);

/** How to read the blocks of a document: as JSON, or those of an editor. */
export interface BlockReader<T> {
  typeOf(block: T): string | undefined;
  /** The blocks that a container holds. */
  contentOf(container: T): readonly T[];
  /** The text of a line or a paragraph. */
  textOf(line: T): string;
}

export interface Surroundings {
  /** The direction by which a block is judged: that of its neighbours. */
  among: TextDirection;
  /** Whether it is a line in a list or in a table. */
  inRow: boolean;
}

export interface BlockDirection {
  /** Where the block begins: `rtl` on the right. */
  side: TextDirection;
  /** The direction of its words. Those of a heading may run against its side. */
  words: TextDirection;
  /** What is around the blocks in it, if it is one that holds any. */
  inside?: Surroundings;
}

/**
 * Which way the blocks of a document run: by the same rules in the editor and
 * in everything that is made of its text.
 *
 * It counts each block only once, though those around it need its words too.
 */
export class BlockDirections<T extends object> {
  private readonly counts = new WeakMap<T, DirectionCount>();

  constructor(private readonly read: BlockReader<T>) {}

  countAll(blocks: readonly T[]): DirectionCount {
    return sumDirections(blocks.map(block => this.count(block)));
  }

  of(block: T, { among, inRow }: Surroundings): BlockDirection {
    const type = this.read.typeOf(block);
    const isContainer = CONTAINERS.has(type);
    const isCode = type === 'code_block';
    const words = directionAmong(this.count(block), isCode ? 'ltr' : among);
    const staysInRow =
      ONE_OF_A_ROW.has(type) || (inRow && !isContainer && !isCode);
    const side = staysInRow ? among : words;
    if (!isContainer) return { side, words };
    return {
      side,
      words: side,
      inside: { among: side, inRow: ROWS_OF_LINES.has(type) },
    };
  }

  private count(block: T): DirectionCount {
    const known = this.counts.get(block);
    if (known) return known;
    const count = CONTAINERS.has(this.read.typeOf(block))
      ? this.countAll(this.read.contentOf(block))
      : countDirections(this.read.textOf(block));
    this.counts.set(block, count);
    return count;
  }
}
