import * as Y from 'yjs';

import { proseTabFragmentNames } from './prose-tabs';

/*
 * Counting the words of a document, with the same result as the status bar of
 * the app's editor (`frontend/src/app/utils/word-count.ts`): whoever has seen
 * it go up by ten looks for ten more words in the statistics.
 */

/** Words in plain text: whatever stands between white space. */
export function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** The words of a document: its own text and that of its prose tabs. */
export function countDocumentWords(doc: Y.Doc): number {
  return ['prosemirror', ...proseTabFragmentNames(doc)]
    .map((name) => countWords(textOf(doc.getXmlFragment(name))))
    .reduce((sum, words) => sum + words, 0);
}

/** What a text reads as, with a space around every block. */
function textOf(node: Y.XmlFragment): string {
  return node.toArray().map(textOfChild).join('');
}

function textOfChild(child: Y.XmlElement | Y.XmlText | Y.XmlHook): string {
  if (child instanceof Y.XmlText) {
    // Not toString(): it writes a link or a comment as a tag, and then the
    // words of its address or of its message count as written ones.
    const runs = child.toDelta() as { insert?: unknown }[];
    return runs.map(({ insert }) => (typeof insert === 'string' ? insert : '')).join('');
  }
  if (!(child instanceof Y.XmlElement)) return '';
  switch (child.nodeName) {
    case 'hard_break':
      return ' ';
    case 'image':
      return '';
    case 'elementRef': {
      const name: unknown = child.getAttribute('displayText');
      return typeof name === 'string' ? name : '';
    }
    default:
      return ` ${textOf(child)} `;
  }
}
