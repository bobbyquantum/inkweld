/**
 * Short names for the nodes of a document, as
 * `DocumentService.getDocumentContent` returns them.
 */
import { type DocumentNode } from '@services/publish/document-node';

/** A string stands for a text without styles. */
export type Inline = DocumentNode | string;

export const node = (
  type: string,
  content: Inline[] = [],
  attrs?: Record<string, unknown>
): DocumentNode => ({
  type,
  attrs,
  content: content.map(child =>
    typeof child === 'string' ? { type: 'text', text: child } : child
  ),
});

/** A paragraph. */
export const p = (...content: Inline[]): DocumentNode =>
  node('paragraph', content);

export const br = node('hard_break');

/** A text with marks that have no values of their own. */
export const styled = (text: string, ...types: string[]): DocumentNode => ({
  type: 'text',
  text,
  marks: types.map(type => ({ type })),
});

export const linked = (
  text: string,
  href: string,
  ...types: string[]
): DocumentNode => ({
  type: 'text',
  text,
  marks: [{ type: 'link', attrs: { href } }, ...types.map(type => ({ type }))],
});

export const image = (src: string, attrs = {}): DocumentNode =>
  node('image', [], { src, ...attrs });

/** The name of the element `e1` in a text. */
export const mention = (
  displayText?: unknown,
  ...types: string[]
): DocumentNode => ({
  type: 'elementRef',
  attrs: { elementId: 'e1', displayText },
  marks: types.map(type => ({ type })),
});

export const item = (...content: DocumentNode[]): DocumentNode =>
  node('list_item', content);

/** A cell of a table with one line of text, or with these blocks. */
export const cell = (
  content: Inline | DocumentNode[],
  attrs?: Record<string, unknown>
): DocumentNode =>
  node('table_cell', Array.isArray(content) ? content : [p(content)], attrs);

/** A cell that names its column or its row. */
export const header = (
  content: Inline,
  attrs?: Record<string, unknown>
): DocumentNode => node('table_header', [p(content)], attrs);

export const table = (...rows: DocumentNode[][]): DocumentNode =>
  node(
    'table',
    rows.map(cells => node('table_row', cells))
  );
