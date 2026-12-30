import { createHistoryPlugin } from '@components/editor-history';
import { extendedSchema } from '@components/element-ref/extended-schema';
import { type Node } from 'prosemirror-model';
import { EditorState, type Plugin, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { onTestFinished } from 'vitest';
import { prosemirrorToYXmlFragment, ySyncPlugin } from 'y-prosemirror';
import * as Y from 'yjs';

/** A chapter as one window has it open, with the real Yjs and ProseMirror. */
export class OpenChapter {
  readonly doc: Y.Doc;

  constructor(readonly text = new Y.Doc().getXmlFragment('prosemirror')) {
    this.doc = text.doc!;
  }

  /** A chapter with these blocks, which nobody has written just now. */
  static with(...blocks: Node[]): OpenChapter {
    const chapter = new OpenChapter();
    const text = extendedSchema.node('doc', null, blocks);
    prosemirrorToYXmlFragment(text, chapter.text);
    return chapter;
  }

  /** An editor for it. There can be several, such as the one of zen mode. */
  openEditor(...plugins: Plugin[]): EditorView {
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({
        schema: extendedSchema,
        plugins: [
          createHistoryPlugin(this.text),
          ySyncPlugin(this.text),
          ...plugins,
        ],
      }),
      // jsdom can't say where a cursor is on the page.
      handleScrollToSelection: () => true,
    });
    onTestFinished(() => view.destroy());
    return view;
  }

  /** The same chapter in a co-author's window. Each hears of all changes. */
  shareWithCoAuthor(): OpenChapter {
    const other = new OpenChapter();
    const bring = (from: Y.Doc, to: Y.Doc) => {
      Y.applyUpdate(to, Y.encodeStateAsUpdate(from));
      from.on('update', (update: Uint8Array, origin: unknown) => {
        if (origin !== to) Y.applyUpdate(to, update, from);
      });
    };
    bring(this.doc, other.doc);
    bring(other.doc, this.doc);
    return other;
  }
}

/** A paragraph of the real schema. */
export function paragraph(...content: (string | Node)[]): Node {
  return extendedSchema.node(
    'paragraph',
    null,
    content.map(part =>
      typeof part === 'string' ? extendedSchema.text(part) : part
    )
  );
}

/** What stands in each block of the text. */
export function linesIn(view: EditorView): string[] {
  const lines: string[] = [];
  view.state.doc.descendants(node => {
    if (node.isTextblock) lines.push(node.textContent);
  });
  return lines;
}

/** Put the cursor directly behind the first of these words. */
export function clickAfter(view: EditorView, words: string): void {
  const { doc, tr } = view.state;
  const position = placeAfter(doc, words);
  view.dispatch(tr.setSelection(TextSelection.create(doc, position)));
}

/** Select the first of these words. */
export function selectWords(view: EditorView, words: string): void {
  const { doc, tr } = view.state;
  const end = placeAfter(doc, words);
  view.dispatch(
    tr.setSelection(TextSelection.create(doc, end - words.length, end))
  );
}

/** Type at the cursor, letter by letter. */
export function type(view: EditorView, words: string): void {
  for (const letter of words) {
    view.dispatch(view.state.tr.insertText(letter));
  }
}

function placeAfter(doc: Node, words: string): number {
  let place: number | undefined;
  doc.descendants((node, position) => {
    const start = node.text?.indexOf(words) ?? -1;
    if (start >= 0) place ??= position + start + words.length;
  });
  if (place === undefined) throw new Error(`"${words}" isn't in the text`);
  return place;
}
