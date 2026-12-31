import { describe, expect, it } from 'bun:test';
import * as Y from 'yjs';
import { countXmlWords } from '@inkweld/prosemirror/xml';
import { countDocumentWords, countWords } from '../src/utils/document-words';
import { yjsFragmentToXml } from '../src/utils/xml-utils';

/** A block that holds these parts: text, text with marks, or other nodes. */
function block(name: string, ...parts: (string | [string, object] | Y.XmlElement)[]): Y.XmlElement {
  const element = new Y.XmlElement(name);
  element.push(
    parts.map((part) => {
      if (part instanceof Y.XmlElement) return part;
      const text = new Y.XmlText();
      if (typeof part === 'string') text.insert(0, part);
      else text.insert(0, ...part);
      return text;
    })
  );
  return element;
}

function inline(name: string, attributes: Record<string, string>): Y.XmlElement {
  const element = new Y.XmlElement(name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function write(doc: Y.Doc, fragment: string, ...paragraphs: string[]): void {
  doc.getXmlFragment(fragment).push(paragraphs.map((text) => block('paragraph', text)));
}

function wordsIn(...blocks: Y.XmlElement[]): number {
  const doc = new Y.Doc();
  doc.getXmlFragment('prosemirror').push(blocks);
  return countDocumentWords(doc);
}

describe('countWords', () => {
  it.each([
    ['', 0],
    [' \n\t ', 0],
    ['one', 1],
    ['  The tide\n\nturned.\t', 3],
    ['a well-known "fact"', 3],
  ])('finds the words of %j', (text, words) => {
    expect(countWords(text)).toBe(words);
  });
});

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

  // What a mark holds, such as the messages of a comment, isn't in the text.
  it.each([
    ['a comment', { comment: { commentId: 'c1', preview: 'Is this the same door as before?' } }],
    ['a link', { link: { href: 'https://example.com/a door', title: 'Three more words' } }],
    ['a suggestion', { auto_review: { message: 'Better: the ancient door', category: 'style' } }],
    ['bold letters', { strong: {} }],
  ])('counts a sentence with %s like any other', (_what, marks) => {
    expect(wordsIn(block('paragraph', 'The ', ['old door', marks], ' creaked.'))).toBe(4);
    // At the beginning of the paragraph too
    expect(wordsIn(block('paragraph', ['The old', marks], ' door creaked.'))).toBe(4);
  });

  it('counts a word once that is half bold', () => {
    const text = new Y.XmlText('unbelievable');
    text.format(0, 2, { strong: {} });
    const paragraph = new Y.XmlElement('paragraph');
    paragraph.push([text]);
    expect(wordsIn(paragraph)).toBe(1);
  });

  it('leaves out what stands in a text without being text', () => {
    const text = new Y.XmlText('The door creaked.');
    text.insertEmbed(4, { image: 'an old door' });
    const paragraph = new Y.XmlElement('paragraph');
    paragraph.push([text]);
    expect(wordsIn(paragraph)).toBe(3);
  });

  it('counts the name that a mention shows', () => {
    const mira = inline('elementRef', { elementId: 'char-1', displayText: 'Mira of Kell' });
    expect(wordsIn(block('paragraph', 'She saw ', mira, '.'))).toBe(5);
    expect(wordsIn(block('paragraph', 'She saw ', inline('elementRef', {})))).toBe(2);
  });

  it('parts two words at a line break, but not at a picture', () => {
    const picture = inline('image', { src: 'media:map', alt: 'A map of the coast' });
    expect(wordsIn(block('paragraph', 'one', inline('hard_break', {}), 'two'))).toBe(2);
    expect(wordsIn(block('paragraph', 'some', picture, 'thing'))).toBe(1);
  });

  it('parts the words of lists, tables and conversations', () => {
    const item = (text: string) => block('list_item', block('paragraph', text));
    const cell = (text: string) => block('table_cell', block('paragraph', text));
    expect(
      wordsIn(
        block('heading', 'Chapter'),
        block('bullet_list', item('one'), item('two')),
        block('table', block('table_row', cell('three'), cell('four'))),
        block('speech', block('parenthetical', 'quietly'), block('dialogue', 'Come in.')),
        inline('horizontal_rule', {})
      )
    ).toBe(8);
    // As another program may have written it
    expect(wordsIn(block('list_item', 'five', block('paragraph', 'six'), 'seven'))).toBe(3);
  });

  it('finds as many words as an assistant is told that there are', () => {
    const doc = new Y.Doc();
    const mira = inline('elementRef', { elementId: 'char-1', displayText: 'Mira of Kell' });
    const link = { link: { href: 'https://example.com/a door', title: 'Three more words' } };
    doc
      .getXmlFragment('prosemirror')
      .push([
        block('heading', 'The return of ', mira),
        block('paragraph', ['The old', link], ' door', inline('hard_break', {}), 'creaked.'),
        block('bullet_list', block('list_item', block('paragraph', 'one'))),
        block('speech', block('parenthetical', 'quietly'), block('dialogue', 'Come in.')),
      ]);
    expect(countDocumentWords(doc)).toBe(14);
    expect(countXmlWords(yjsFragmentToXml(doc.getXmlFragment('prosemirror')))).toBe(14);
  });
});
