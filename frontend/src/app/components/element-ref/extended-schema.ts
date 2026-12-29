/**
 * Extended ProseMirror Schema for Inkweld — frontend factory.
 *
 * Composes ngx-editor's base schema with the Inkweld-specific extensions
 * (`elementRef`, `comment`, secure `link`) defined in the shared package
 * `@inkweld/prosemirror/schema`. Keeping the ngx-editor coupling here
 * means the shared package stays editor-library-free.
 *
 * IMPORTANT — `new Schema(...)` is constructed HERE, not in the shared
 * package. The shared package returns specs only; the frontend uses its
 * own copy of `prosemirror-model` to build the Schema. This guarantees
 * a single Schema/Node/Mark constructor across the bundle. Constructing
 * the Schema inside the shared package would cause the bundler to pull
 * in a SECOND copy of `prosemirror-model`, breaking class-identity
 * checks in y-prosemirror, ngx-editor, and `EditorView` — typing into
 * the editor would silently produce no output. See PR #1068.
 */
import { marks, nodes } from '@bobbyquantum/ngx-editor/schema';
import { createExtendedSchemaSpec } from '@inkweld/prosemirror/schema';
import { typedMarkAttrs, typedNodeAttrs } from '@inkweld/prosemirror/xml';
import {
  type Attrs,
  type Fragment,
  type Mark,
  type MarkType,
  type Node as ProseMirrorNode,
  type NodeType,
  Schema,
} from 'prosemirror-model';
import { tableNodes } from 'prosemirror-tables';

/** The most columns and rows that a cell takes, as in browsers. */
const MAX_SPANS = { colspan: 1000, rowspan: 65_534 };

/**
 * A cell's span. The library reads `colspan="100%"` as no number at all, and
 * then adds columns to the table each time the chapter is opened.
 */
function cellSpan(name: 'colspan' | 'rowspan') {
  return {
    default: 1,
    validate: 'number',
    getFromDOM(dom: HTMLElement) {
      const span = Number(dom.getAttribute(name));
      return Number.isInteger(span) && span > 0
        ? Math.min(span, MAX_SPANS[name])
        : 1;
    },
  };
}

/**
 * Table node specs from `prosemirror-tables`.
 *
 * `cellContent` is deliberately `'paragraph+'` rather than the library's
 * suggested `'block+'`. Allowing arbitrary blocks in a cell permits nested
 * tables, headings and lists, none of which the publish pipeline
 * (markdown / HTML / EPUB / Typst-PDF) can render sensibly. Restricting
 * cells to paragraphs keeps every export path total.
 *
 * `colwidth` is stored as an array (e.g. `[120, 240]`). It is the one
 * attribute that `typedNodeAttrs` reads as a list from the canonical XML.
 *
 * The extra `align` cell attribute carries GFM column alignment
 * (`| :--- | :---: | ---: |`). It lives on the cell rather than on the
 * paragraph inside it because alignment in a markdown table is a property
 * of the column, and because the publish pipeline does not currently read
 * ngx-editor's paragraph-level `align` attribute at all — riding on it
 * would silently drop alignment from every export.
 */
const inkweldTableNodes = tableNodes({
  tableGroup: 'block',
  cellContent: 'paragraph+',
  cellAttributes: {
    colspan: cellSpan('colspan'),
    rowspan: cellSpan('rowspan'),
    align: {
      default: null,
      getFromDOM(dom: HTMLElement) {
        return dom.style.textAlign || dom.getAttribute('align') || null;
      },
      setDOMAttr(value: unknown, attrs: Record<string, unknown>) {
        if (value === 'left' || value === 'center' || value === 'right') {
          attrs['style'] =
            `${(attrs['style'] as string) ?? ''}text-align: ${value};`;
        }
      },
    },
  },
});

/**
 * Reads numbers and booleans that a document stores as text, and text that it
 * stores as a list ("[1]"), as older versions did after a restore, an import or
 * an edit by an AI tool. y-prosemirror builds the document with these methods
 * and deletes any node they refuse, so without this, opening such a document
 * removes its numbered lists and tables, or shows a blank page.
 */
class InkweldSchema extends Schema {
  override node(
    type: string | NodeType,
    attrs: Attrs | null = null,
    content?: Fragment | ProseMirrorNode | readonly ProseMirrorNode[],
    marks?: readonly Mark[]
  ): ProseMirrorNode {
    const name = typeof type === 'string' ? type : type.name;
    return super.node(type, typedNodeAttrs(name, attrs), content, marks);
  }

  override mark(type: string | MarkType, attrs?: Attrs | null): Mark {
    const name = typeof type === 'string' ? type : type.name;
    return super.mark(type, typedMarkAttrs(name, attrs));
  }
}

/**
 * Build the Inkweld editor schema by merging ngx-editor's base specs with
 * the shared Inkweld extensions, then constructing a `Schema` with the
 * frontend's own copy of `prosemirror-model`.
 *
 * Table nodes are merged into the base set here rather than inside the
 * shared package: `tableNodes()` is a frontend-only concern (the backend
 * XML parser/serializer works off node *names*, not a `Schema`), and
 * keeping the call on this side of the boundary means the shared package
 * never gains a `prosemirror-tables` dependency.
 */
export function buildInkweldSchema(): Schema {
  const spec = createExtendedSchemaSpec({
    baseNodes: {
      ...nodes,
      // Line ends in text that keeps them, as chat programs and posts show it,
      // become line breaks. ProseMirror turns them into spaces otherwise.
      hard_break: { ...nodes.hard_break, linebreakReplacement: true },
      ...inkweldTableNodes,
    },
    baseMarks: marks,
  });
  return new InkweldSchema(spec);
}

/**
 * The extended schema instance for use throughout the application.
 * This should be used instead of ngx-editor's default schema when
 * element references are needed.
 */
export const extendedSchema = buildInkweldSchema();

/**
 * Re-export ngx-editor's plain schema for cases where Inkweld extensions
 * aren't needed.
 */
export { schema as ngxEditorSchema } from '@bobbyquantum/ngx-editor/schema';
