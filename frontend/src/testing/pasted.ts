import { createClipboardPlugin } from '@components/editor-clipboard/clipboard-plugin';
import { extendedSchema } from '@components/element-ref/extended-schema';
import { type Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';

/** What an empty chapter holds after this was pasted into it. */
export function pasted(html: string, text = ''): Node {
  const view = new EditorView(null, {
    state: EditorState.create({
      schema: extendedSchema,
      plugins: [createClipboardPlugin()],
    }),
  });
  const contents = new Map([
    ['text/html', html],
    ['text/plain', text],
  ]);
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.assign(event, {
    clipboardData: { getData: (type: string) => contents.get(type) ?? '' },
  });
  view.dom.dispatchEvent(event);
  const { doc } = view.state;
  view.destroy();
  return doc;
}

/** The links of a document as "text → address". */
export function linksOf(doc: Node): string[] {
  const links: string[] = [];
  doc.descendants(node => {
    const link = node.marks.find(mark => mark.type.name === 'link');
    if (link) links.push(`${node.text} → ${link.attrs['href']}`);
  });
  return links;
}
