import { describe, expect, it } from 'bun:test';
import * as Y from 'yjs';
import { countDocumentWords } from '../src/mcp/tools/mutation.tools';

function write(doc: Y.Doc, fragment: string, ...paragraphs: string[]): void {
  doc.getXmlFragment(fragment).push(
    paragraphs.map((text) => {
      const paragraph = new Y.XmlElement('paragraph');
      paragraph.push([new Y.XmlText(text)]);
      return paragraph;
    })
  );
}

describe('countDocumentWords', () => {
  it('counts the text of a document', () => {
    const doc = new Y.Doc();
    expect(countDocumentWords(doc)).toBe(0);
    write(doc, 'prosemirror', 'The tide turned.', 'Nobody saw.');
    expect(countDocumentWords(doc)).toBe(5);
  });

  it('counts the text of prose tabs, also when only received', () => {
    const doc = new Y.Doc();
    doc.getMap('worldbuilding').set('name', 'Elena of the Lamp');
    write(doc, 'prose:backstory', 'Raised by the sea.');
    write(doc, 'prose:old%20notes', 'Two words');
    expect(countDocumentWords(doc)).toBe(6);

    const received = new Y.Doc();
    Y.applyUpdate(received, Y.encodeStateAsUpdate(doc));
    expect(countDocumentWords(received)).toBe(6);
  });
});
