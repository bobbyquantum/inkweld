import { BlockDirections, type Surroundings } from '@utils/block-direction';
import {
  type DirectionCount,
  mainDirection,
  type TextDirection,
} from '@utils/text-direction';

import { type DocumentNode, plainTextOf } from './document-node';

function directionsOfNodes(): BlockDirections<DocumentNode> {
  return new BlockDirections({
    typeOf: node => node.type,
    contentOf: node => node.content ?? [],
    textOf: plainTextOf,
  });
}

/** How many words of a document are written in each direction. */
export function countWords(blocks: readonly DocumentNode[]): DirectionCount {
  return directionsOfNodes().countAll(blocks);
}

/**
 * Notes the direction of every block of a document that differs from that of
 * the book: a chapter, a quotation or a paragraph can run the other way. One
 * that turns back in such a surrounding says so, too.
 */
export function withDirections(
  blocks: readonly DocumentNode[],
  book: TextDirection
): DocumentNode[] {
  const directions = directionsOfNodes();
  const words = directions.countAll(blocks);
  if (book === 'ltr' && words.rtl === 0) return [...blocks];

  const directed = (
    node: DocumentNode,
    around: Surroundings,
    inherited: TextDirection
  ): DocumentNode => {
    const { side, words, inside } = directions.of(node, around);
    return {
      ...node,
      ...((side !== book || side !== inherited) && { dir: side }),
      ...(words !== side && { textDir: words }),
      ...(inside &&
        node.content && {
          content: node.content.map(child => directed(child, inside, side)),
        }),
    };
  };
  const around = { among: mainDirection(words, book), inRow: false };
  return blocks.map(block => directed(block, around, book));
}
