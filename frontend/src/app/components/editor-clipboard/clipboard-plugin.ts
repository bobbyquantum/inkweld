import { Plugin } from 'prosemirror-state';

import { cleanPastedHtml } from './pasted-html';
import { parsePastedText } from './pasted-text';

/** Reads text that was copied in another program, as the writer saw it there. */
export function createClipboardPlugin(): Plugin {
  return new Plugin({
    props: {
      clipboardTextParser: parsePastedText,
      transformPastedHTML: cleanPastedHtml,
    },
  });
}
