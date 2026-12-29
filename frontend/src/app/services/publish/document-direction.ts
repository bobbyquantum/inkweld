import { BlockDirections, type Surroundings } from '@utils/block-direction';
import { mainDirection, type TextDirection } from '@utils/text-direction';

import { type DocumentNode, plainTextOf } from './document-node';

/**
 * Notes the direction of every block of a document that differs from what it
 * gets from its surroundings. The book is one that runs from right to left, or
 * the other way: a chapter, a quotation or a paragraph in it can differ.
 */
export function withDirections(
  blocks: readonly DocumentNode[],
  book: TextDirection
): DocumentNode[] {
  const directions = new BlockDirections<DocumentNode>({
    typeOf: node => node.type,
    contentOf: node => node.content ?? [],
    textOf: plainTextOf,
  });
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
      ...(side !== inherited && { dir: side }),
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
