import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import {
  applyXmlToYjsFragment,
  parseXmlToAst,
  serializeYjsFragmentToXml,
  typedMarkAttrs,
  typedNodeAttrs,
} from '../src/xml';

describe('typedNodeAttrs', () => {
  it('turns the numbers of the attributes that hold one into numbers', () => {
    expect(typedNodeAttrs('ordered_list', { order: '3' })).toEqual({
      order: 3,
    });
    expect(
      typedNodeAttrs('table_cell', {
        colspan: '2',
        rowspan: '1',
        align: 'left',
      }),
    ).toEqual({
      colspan: 2,
      rowspan: 1,
      align: 'left',
    });
    expect(typedNodeAttrs('heading', { level: '2', indent: null })).toEqual({
      level: 2,
      indent: null,
    });
  });

  it('leaves out what is not a number, so that the default applies', () => {
    expect(typedNodeAttrs('ordered_list', { order: 'x' })).toEqual({});
    expect(typedNodeAttrs('ordered_list', { order: '' })).toEqual({});
    expect(typedNodeAttrs('ordered_list', { order: [3] })).toEqual({});
  });

  it.each([null, Number.NaN, '100%', '', 0, -1, 2.5])(
    'leaves out a span that takes no number of columns: %s',
    (span) => {
      const attrs = { colspan: span, rowspan: span };
      expect(typedNodeAttrs('table_cell', attrs)).toEqual({});
      expect(typedNodeAttrs('table_header', attrs)).toEqual({});
    },
  );

  it('lets a cell take no more columns and rows than a browser does', () => {
    const attrs = { colspan: 1e9, rowspan: 1e9 };
    expect(typedNodeAttrs('table_cell', attrs)).toEqual({
      colspan: 1000,
      rowspan: 65_534,
    });
  });

  it('leaves out column widths that are not a list of numbers', () => {
    expect(typedNodeAttrs('table_cell', { colwidth: [120, 80] })).toEqual({
      colwidth: [120, 80],
    });
    expect(typedNodeAttrs('table_cell', { colwidth: '[120,80]' })).toEqual({
      colwidth: [120, 80],
    });
    expect(typedNodeAttrs('table_cell', { colwidth: '120' })).toEqual({});
    expect(typedNodeAttrs('table_cell', { colwidth: '[120' })).toEqual({});
    expect(typedNodeAttrs('table_header', { colwidth: ['120'] })).toEqual({});
  });

  it('leaves other nodes and attributes alone', () => {
    expect(typedNodeAttrs('elementRef', { elementId: '123' })).toEqual({
      elementId: '123',
    });
    expect(typedNodeAttrs('constructor', { order: '3' })).toEqual({
      order: '3',
    });
    expect(typedNodeAttrs('ordered_list', null)).toBeNull();
  });
});

describe('typedMarkAttrs', () => {
  it('reads the flags and counts of a comment', () => {
    expect(
      typedMarkAttrs('comment', {
        commentId: '42',
        messageCount: '2',
        createdAt: '1798039850950',
        resolved: 'false',
        localOnly: 'true',
      }),
    ).toEqual({
      commentId: '42',
      messageCount: 2,
      createdAt: 1798039850950,
      resolved: false,
      localOnly: true,
    });
  });

  it('reads a comment under the name that y-prosemirror stores it by', () => {
    expect(typedMarkAttrs('comment--Ab1+/3d=', { resolved: 'false' })).toEqual({
      resolved: false,
    });
  });
});

describe('text that reads like a list', () => {
  const messages = '[{"id": "m1", "text": "Hm"}]';
  const xml =
    '<paragraph><elementRef elementId="1" displayText="[1, 2]"/>' +
    `<span data-mark="comment" messages="${messages.replaceAll('"', '&quot;')}">y</span></paragraph>`;

  it('stays the text it is', () => {
    expect(typedNodeAttrs('elementRef', { displayText: '[1, 2]' })).toEqual({
      displayText: '[1, 2]',
    });
    expect(typedMarkAttrs('comment', { messages })).toEqual({ messages });

    const doc = new Y.Doc();
    const fragment = doc.getXmlFragment('prosemirror');
    applyXmlToYjsFragment(Y, doc, fragment, xml);
    expect(serializeYjsFragmentToXml(Y, fragment)).toBe(xml);
  });

  it('is text again where an earlier version stored a list', () => {
    expect(typedNodeAttrs('elementRef', { displayText: [1, 2] })).toEqual({
      displayText: '[1,2]',
    });
    expect(typedNodeAttrs('speech', { speakerName: { a: 1 } })).toEqual({
      speakerName: '{"a":1}',
    });
    expect(
      typedMarkAttrs('comment', { messages: [{ id: 'm1', text: 'Hm' }] }),
    ).toEqual({ messages: '[{"id":"m1","text":"Hm"}]' });
  });
});

describe('typed attributes in XML', () => {
  const xml =
    '<ordered_list order="3"><list_item><paragraph>x</paragraph></list_item></ordered_list>' +
    '<paragraph><span data-mark="comment" commentId="c1" resolved="false">y</span></paragraph>';

  it('keeps their types in Yjs, and writes the same XML again', () => {
    const doc = new Y.Doc();
    const fragment = doc.getXmlFragment('prosemirror');
    applyXmlToYjsFragment(Y, doc, fragment, xml);

    const [list, paragraph] = fragment.toArray() as Y.XmlElement[];
    expect(list.getAttribute('order')).toBe(3);
    const [text] = paragraph.toArray() as Y.XmlText[];
    expect(text.toDelta()).toEqual([
      {
        insert: 'y',
        attributes: { comment: { commentId: 'c1', resolved: false } },
      },
    ]);
    expect(serializeYjsFragmentToXml(Y, fragment)).toBe(xml);
  });

  it('keeps their types in the parsed tree', () => {
    expect(parseXmlToAst(xml)[0]).toMatchObject({
      name: 'ordered_list',
      attrs: { order: 3 },
    });
  });
});
