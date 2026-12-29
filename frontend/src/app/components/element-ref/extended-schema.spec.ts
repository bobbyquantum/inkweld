import {
  describeWrongChildren,
  MARK_NAMES,
  NODE_CHILDREN,
} from '@inkweld/prosemirror/xml';
import {
  type ContentMatch,
  DOMParser,
  DOMSerializer,
  type MarkType,
  type NodeType,
} from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { fixTables, TableMap } from 'prosemirror-tables';
import { describe, expect, it } from 'vitest';
import { yXmlFragmentToProseMirrorRootNode } from 'y-prosemirror';
import * as Y from 'yjs';

import {
  buildInkweldSchema,
  extendedSchema,
  ngxEditorSchema,
} from './extended-schema';

describe('extended-schema', () => {
  describe('buildInkweldSchema', () => {
    it('should include the elementRef node type', () => {
      const schema = buildInkweldSchema();
      expect(schema.nodes['elementRef']).toBeDefined();
    });

    it('should include standard nodes from ngx-editor', () => {
      const schema = buildInkweldSchema();
      expect(schema.nodes['doc']).toBeDefined();
      expect(schema.nodes['paragraph']).toBeDefined();
      expect(schema.nodes['text']).toBeDefined();
    });

    it('should include standard marks from ngx-editor', () => {
      const schema = buildInkweldSchema();
      expect(schema.marks['strong']).toBeDefined();
      expect(schema.marks['em']).toBeDefined();
      expect(schema.marks['link']).toBeDefined();
    });

    it('should read the line ends of text that keeps them as line breaks', () => {
      const text = document.createElement('div');
      text.innerHTML = '<p style="white-space: pre-line">a\nb</p>';

      expect(DOMParser.fromSchema(extendedSchema).parse(text).toString()).toBe(
        'doc(paragraph("a", hard_break, "b"))'
      );
    });
  });

  // The check of an assistant's text restates the schema, for the server.
  it('should agree with the check of the text from assistants', () => {
    const { nodes, marks, topNodeType } = buildInkweldSchema();
    const types = Object.values(nodes);
    const sorted = (names: Iterable<string>) => [...names].sort();

    expect(topNodeType.name).toBe('doc');
    expect(sorted(Object.keys(NODE_CHILDREN))).toEqual(
      sorted(types.map(type => type.name))
    );
    expect(sorted(MARK_NAMES)).toEqual(sorted(Object.keys(marks)));

    // Every row of up to three nodes inside every node.
    const rows: NodeType[][] = [[]];
    for (const row of rows) {
      if (row.length < 3) rows.push(...types.map(type => [...row, type]));
    }
    const differences: string[] = [];
    for (const parent of types) {
      for (const row of rows) {
        let match: ContentMatch | null = parent.contentMatch;
        for (const child of row) match = match?.matchType(child) ?? null;
        const emptyDocument = parent === topNodeType && row.length === 0;
        const accepted = emptyDocument || !!match?.validEnd;
        const names = row.map(type => type.name);
        if ((describeWrongChildren(parent.name, names) === null) !== accepted)
          differences.push(`${parent.name}: ${names.join(' ')}`);
      }
    }
    expect(differences).toEqual([]);

    // What the check says about attributes and marks by name.
    const needsAttrs = (type: NodeType | MarkType) =>
      Object.values(type.spec.attrs ?? {}).some(
        attr => !Object.hasOwn(attr, 'default')
      );
    expect(types.filter(needsAttrs).map(t => t.name)).toEqual(['image']);
    expect(
      Object.values(marks)
        .filter(needsAttrs)
        .map(m => m.name)
    ).toEqual(['link']);
    expect(
      types
        .filter(t => t.inlineContent && !t.allowsMarkType(marks['strong']))
        .map(t => t.name)
    ).toEqual(['code_block']);
  });

  const element = (
    name: string,
    attrs: Record<string, unknown>,
    children: (Y.XmlElement | Y.XmlText)[]
  ) => {
    const node = new Y.XmlElement(name);
    for (const [key, value] of Object.entries(attrs)) {
      node.setAttribute(key, value as string);
    }
    node.insert(0, children);
    return node;
  };
  const paragraph = (text: string, marks = {}) => {
    const content = new Y.XmlText();
    content.insert(0, text, marks);
    return element('paragraph', {}, [content]);
  };

  // y-prosemirror deletes a node from the document when the schema refuses it.
  it('should keep lists, tables and comments whose attributes are text', () => {
    const fragment = new Y.Doc().getXmlFragment('prosemirror');
    fragment.insert(0, [
      element('ordered_list', { order: '3' }, [
        element('list_item', {}, [paragraph('third')]),
      ]),
      element('table', {}, [
        element('table_row', {}, [
          element('table_cell', { colspan: '2', rowspan: '1' }, [
            paragraph('wide'),
          ]),
        ]),
      ]),
      paragraph('noted', {
        comment: { commentId: 'c1', resolved: 'false', localOnly: 'false' },
      }),
    ]);

    const doc = yXmlFragmentToProseMirrorRootNode(fragment, extendedSchema);

    expect(fragment).toHaveLength(3);
    expect(doc.child(0).attrs['order']).toBe(3);
    expect(doc.child(1).firstChild?.firstChild?.attrs['colspan']).toBe(2);
    expect(doc.child(1).textContent).toBe('wide');
    expect(doc.child(2).firstChild?.marks[0].attrs).toMatchObject({
      resolved: false,
      localOnly: false,
    });
  });

  // Earlier versions stored `colspan="100%"` of a web page as no number.
  it('should not let a table grow whose cell was stored without a span', () => {
    const row = (cells: string[], attrs = {}) =>
      element(
        'table_row',
        {},
        cells.map(text => element('table_cell', attrs, [paragraph(text)]))
      );
    const fragment = new Y.Doc().getXmlFragment('prosemirror');
    fragment.insert(0, [
      element('table', {}, [
        row(['a', 'b', 'c']),
        row(['all'], { colspan: null }),
        row(['d', 'e', 'f'], { colspan: Number.NaN }),
      ]),
    ]);

    const opened = EditorState.create({
      doc: yXmlFragmentToProseMirrorRootNode(fragment, extendedSchema),
    });
    const filled = opened.apply(fixTables(opened)!);

    expect(TableMap.get(filled.doc.child(0)).width).toBe(3);
    expect(filled.doc.textContent).toBe('abcalldef');
    expect(fixTables(filled)).toBeUndefined();
  });

  // The editor shows a blank page when a node can't be drawn.
  it('should draw a mention whose text was stored as a list', () => {
    const paragraph = new Y.XmlElement('paragraph');
    const mention = new Y.XmlElement('elementRef');
    mention.setAttribute('elementId', 'e1');
    mention.setAttribute('displayText', [1] as unknown as string);
    paragraph.insert(0, [mention]);
    const fragment = new Y.Doc().getXmlFragment('prosemirror');
    fragment.insert(0, [paragraph]);

    const doc = yXmlFragmentToProseMirrorRootNode(fragment, extendedSchema);
    const page = document.createElement('div');
    page.append(
      DOMSerializer.fromSchema(extendedSchema).serializeFragment(doc.content)
    );

    expect(page.textContent).toBe('[1]');
  });

  describe('table nodes', () => {
    const schema = buildInkweldSchema();

    it('should include the prosemirror-tables node types', () => {
      expect(schema.nodes['table']).toBeDefined();
      expect(schema.nodes['table_row']).toBeDefined();
      expect(schema.nodes['table_cell']).toBeDefined();
      expect(schema.nodes['table_header']).toBeDefined();
    });

    it('should restrict cell content to paragraphs', () => {
      // `block+` would allow nested tables, headings and lists, none of which
      // the publish pipeline can render sensibly.
      expect(schema.nodes['table_cell'].spec.content).toBe('paragraph+');
      expect(schema.nodes['table_header'].spec.content).toBe('paragraph+');
    });

    it('should put tables in the block group so they nest under doc', () => {
      expect(schema.nodes['table'].spec.group).toContain('block');
    });

    it('should declare the align attribute on cells, defaulting to null', () => {
      for (const name of ['table_cell', 'table_header']) {
        const attrs = schema.nodes[name].spec.attrs!;
        expect(attrs['align']).toBeDefined();
        expect(attrs['align'].default).toBeNull();
      }
    });

    describe('cell attributes', () => {
      // prosemirror-tables folds `cellAttributes` into the generated
      // parseDOM/toDOM rather than exposing the callbacks on the attr spec,
      // so alignment is verified through an actual DOM round trip.
      const parser = DOMParser.fromSchema(schema);
      const serializer = DOMSerializer.fromSchema(schema);

      /** Parse a <table> fragment and return the first cell's attrs. */
      function parseCellAttrs(cellHtml: string): Record<string, unknown> {
        const host = document.createElement('div');
        host.innerHTML = `<table><tbody><tr>${cellHtml}</tr></tbody></table>`;
        const doc = parser.parse(host);

        let attrs: Record<string, unknown> | null = null;
        doc.descendants(node => {
          if (attrs) return false;
          if (
            node.type.name === 'table_cell' ||
            node.type.name === 'table_header'
          ) {
            attrs = node.attrs;
            return false;
          }
          return true;
        });
        expect(attrs).not.toBeNull();
        return attrs!;
      }

      /** Serialize a cell with the given align attr and return its outerHTML. */
      function serializeCell(align: unknown): string {
        const cell = schema.nodes['table_cell'].create(
          { align },
          schema.nodes['paragraph'].create()
        );
        const dom = serializer.serializeNode(cell) as HTMLElement;
        return dom.outerHTML;
      }

      it('should read alignment from an inline text-align style', () => {
        expect(
          parseCellAttrs('<td style="text-align: center">x</td>')['align']
        ).toBe('center');
      });

      it('should fall back to the legacy align attribute', () => {
        expect(parseCellAttrs('<td align="right">x</td>')['align']).toBe(
          'right'
        );
      });

      it('should leave align null when the cell has no alignment', () => {
        expect(parseCellAttrs('<td>x</td>')['align']).toBeNull();
      });

      it.each([
        ['2', 2],
        ['100%', 1],
        ['0', 1],
        ['999999999', 1000],
      ])('should read a span of "%s" as %i', (span, expected) => {
        const attrs = parseCellAttrs(
          `<td colspan="${span}" rowspan="${span}">x</td>`
        );
        expect([attrs['colspan'], attrs['rowspan']]).toEqual([
          expected,
          expected,
        ]);
      });

      it('should write a text-align style for known values', () => {
        expect(serializeCell('center')).toContain('text-align: center');
      });

      it.each([[null], ['justify'], ['center; color: red']])(
        'should not emit a style for the unsupported align value %p',
        value => {
          expect(serializeCell(value)).not.toContain('text-align');
        }
      );

      it('should not let an align value inject extra declarations', () => {
        expect(serializeCell('center; color: red')).not.toContain('color: red');
      });
    });
  });

  describe('link mark spec', () => {
    const schema = buildInkweldSchema();
    const linkMarkType = schema.marks['link'];

    describe('toDOM', () => {
      it('should render href, target and rel attributes', () => {
        const mark = linkMarkType.create({
          href: 'https://example.com',
          target: '_blank',
          rel: 'noopener noreferrer',
          title: null,
        });
        const dom = linkMarkType.spec.toDOM!(mark, false) as [
          string,
          Record<string, unknown>,
          number,
        ];
        expect(dom[0]).toBe('a');
        expect(dom[1]['href']).toBe('https://example.com');
        expect(dom[1]['target']).toBe('_blank');
        expect(dom[1]['rel']).toBe('noopener noreferrer');
      });

      it('should render null target and rel when not set', () => {
        const mark = linkMarkType.create({
          href: 'https://example.com',
          target: null,
          rel: null,
          title: null,
        });
        const dom = linkMarkType.spec.toDOM!(mark, false) as [
          string,
          Record<string, unknown>,
          number,
        ];
        expect(dom[1]['target']).toBeNull();
        expect(dom[1]['rel']).toBeNull();
      });

      it('should enforce noopener noreferrer for target="_blank" even when rel is absent', () => {
        const mark = linkMarkType.create({
          href: 'https://example.com',
          target: '_blank',
          rel: null,
          title: null,
        });
        const dom = linkMarkType.spec.toDOM!(mark, false) as [
          string,
          Record<string, unknown>,
          number,
        ];
        expect(dom[1]['rel']).toContain('noopener');
        expect(dom[1]['rel']).toContain('noreferrer');
      });

      it('should merge noopener noreferrer with an existing partial rel on target="_blank"', () => {
        const mark = linkMarkType.create({
          href: 'https://example.com',
          target: '_blank',
          rel: 'nofollow',
          title: null,
        });
        const dom = linkMarkType.spec.toDOM!(mark, false) as [
          string,
          Record<string, unknown>,
          number,
        ];
        const rel = dom[1]['rel'] as string;
        expect(rel).toContain('nofollow');
        expect(rel).toContain('noopener');
        expect(rel).toContain('noreferrer');
      });

      it('should not duplicate noopener noreferrer when already present', () => {
        const mark = linkMarkType.create({
          href: 'https://example.com',
          target: '_blank',
          rel: 'noopener noreferrer',
          title: null,
        });
        const dom = linkMarkType.spec.toDOM!(mark, false) as [
          string,
          Record<string, unknown>,
          number,
        ];
        const rel = dom[1]['rel'] as string;
        expect(rel.split(' ').filter(t => t === 'noopener')).toHaveLength(1);
        expect(rel.split(' ').filter(t => t === 'noreferrer')).toHaveLength(1);
      });
    });

    describe('parseDOM / getAttrs', () => {
      it('should parse href, target and rel from an anchor element', () => {
        const el = document.createElement('a');
        el.setAttribute('href', 'https://example.com');
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
        el.setAttribute('title', 'Example');

        const parseDOMRule = linkMarkType.spec.parseDOM![0] as {
          getAttrs: (el: HTMLElement) => Record<string, string | null>;
        };
        const attrs = parseDOMRule.getAttrs(el);
        expect(attrs['href']).toBe('https://example.com');
        expect(attrs['target']).toBe('_blank');
        expect(attrs['rel']).toBe('noopener noreferrer');
        expect(attrs['title']).toBe('Example');
      });

      it('should return null for absent optional attributes', () => {
        const el = document.createElement('a');
        el.setAttribute('href', 'https://example.com');

        const parseDOMRule = linkMarkType.spec.parseDOM![0] as {
          getAttrs: (el: HTMLElement) => Record<string, string | null>;
        };
        const attrs = parseDOMRule.getAttrs(el);
        expect(attrs['target']).toBeNull();
        expect(attrs['rel']).toBeNull();
        expect(attrs['title']).toBeNull();
      });
    });
  });

  describe('extendedSchema', () => {
    it('should have elementRef node available', () => {
      expect(extendedSchema.nodes['elementRef']).toBeDefined();
    });
  });

  describe('ngxEditorSchema re-export', () => {
    it('should not include elementRef in the original schema', () => {
      // The original schema should NOT have our custom elementRef node
      expect(ngxEditorSchema.nodes['elementRef']).toBeUndefined();
    });
  });
});
