import { ELEMENT_REF_NODE_NAME } from '@inkweld/prosemirror/schema';
import { linkTarget, strictTarget } from '@utils/web-addresses';

import { cssColor } from './css-values';
import { dirAttribute, isolatedHtml } from './direction-markup';
import {
  alignmentOf,
  chosenWidth,
  headingLevel,
  indentOf,
  listStartOf,
} from './document-layout';
import {
  blocksOf,
  type DocumentMark,
  type DocumentNode,
  isBlank,
  isInline,
  isPrinted,
  plainTextOf,
} from './document-node';
import { type PlacedCell, placeTable, type TableRow } from './document-table';
import { keepEmptyLines } from './empty-lines';
import { escapeXml } from './epub-utils';
import {
  canonicalMarkName,
  htmlElementOf,
  type InlineElement,
} from './publish-marks-helper';

/** What a document becomes a part of, and what it has to ask there. */
export interface HtmlBook {
  /** A page of the web, or one in an e-book, which stands on its own. */
  kind: 'web' | 'ebook';
  /** Where a picture is, if it could be loaded. */
  picture: (src: string) => string | null | undefined;
  /** Where an element of the project is, if the book holds it. */
  element: (id: string) => string | null | undefined;
  /** Takes a heading into the outline of the book, and gives it its anchor. */
  anchor: (level: number, text: string) => string;
}

/**
 * What stands around what, from the outside to the inside, as in the editor. A
 * document has the marks of a text in any order.
 */
const MARKS_IN_ORDER = [
  'link',
  'italic',
  'bold',
  'code',
  'underline',
  'strike',
  'superscript',
  'subscript',
  'text_color',
  'text_background_color',
];

type BlockWriter = (node: DocumentNode, book: HtmlBook) => string;

const WRITERS = new Map<string | undefined, BlockWriter>([
  ['paragraph', paragraph],
  ['heading', heading],
  ['blockquote', blockquote],
  ['bullet_list', bulletList],
  ['ordered_list', orderedList],
  ['code_block', codeBlock],
  ['horizontal_rule', () => '<hr class="ink-doc-horizontal-rule" />'],
  ['table', table],
]);

/**
 * A document as HTML for a web page, a website and an e-book, for which every
 * element is closed as XML wants it.
 *
 * Only elements, classes and attributes that stand here can come out, and what
 * the document says about them is checked: everybody who works on a project can
 * write it.
 *
 * @param content ProseMirror JSON, as `DocumentService.getDocumentContent`
 *   returns it.
 */
export function htmlDocument(content: unknown, book: HtmlBook): string {
  return blocks(blocksOf(keepEmptyLines(content)), book);
}

function blocks(nodes: readonly DocumentNode[], book: HtmlBook): string {
  return nodes.map(node => block(node, book)).join('');
}

function block(node: DocumentNode, book: HtmlBook): string {
  const write = WRITERS.get(node.type);
  if (write) return write(node, book);
  if (isInline(node)) return paragraph({ content: [node] }, book);
  // Of a kind of block that is not known here, print what it holds.
  const content = node.content ?? [];
  return content.some(isInline) ? paragraph(node, book) : blocks(content, book);
}

function element(
  name: string,
  classes: readonly string[],
  attributes: string,
  inner: string
): string {
  return `<${name} class="${classes.join(' ')}"${attributes}>${inner}</${name}>`;
}

/** The classes of a block that its writer has set to a side, or moved in. */
function layoutOf(node: DocumentNode): string[] {
  const alignment = alignmentOf(node);
  const indent = indentOf(node);
  return [
    ...(alignment ? [`ink-doc-align-${alignment}`] : []),
    ...(indent > 0 ? [`ink-doc-indent-${indent}`] : []),
  ];
}

// ── Paragraphs and headings ──────────────────────────────────────────────

/** A paragraph. One that holds nothing but pictures is set like a picture. */
function paragraph(node: DocumentNode, book: HtmlBook): string {
  const content = node.content ?? [];
  if (content.every(isBlank)) return '';
  const isPicture =
    content.some(isImage) &&
    content.every(child => isImage(child) || isGap(child));
  const classes = [
    'ink-doc-paragraph',
    ...(isPicture ? ['ink-doc-pictures'] : []),
    ...layoutOf(node),
  ];
  return element('p', classes, dirAttribute(node.dir), textOf(node, book));
}

function heading(node: DocumentNode, book: HtmlBook): string {
  if (!isPrinted(node)) return '';
  const level = headingLevel(node.attrs?.['level']);
  const id = book.anchor(level, plainTextOf(node));
  return element(
    `h${level}`,
    [`ink-doc-heading-${level}`, ...layoutOf(node)],
    ` id="${escapeXml(id)}"${dirAttribute(node.dir)}`,
    textOf(node, book)
  );
}

/** What stands in the lines of a block, turned if its words run against it. */
function textOf(node: DocumentNode, book: HtmlBook): string {
  const pieces = (node.content ?? []).flatMap(child => piecesOf(child, book));
  return isolatedHtml(joined(pieces), node.textDir);
}

// ── What stands in a line ────────────────────────────────────────────────

function isImage(node: DocumentNode): boolean {
  return node.type === 'image';
}

function isGap(node: DocumentNode): boolean {
  return node.type === 'hard_break' || isBlank(node);
}

/** Something in a line, and what its marks put around it, outermost first. */
interface Piece {
  html: string;
  around: InlineElement[];
}

function piecesOf(node: DocumentNode, book: HtmlBook): Piece[] {
  const around = [...(node.marks ?? [])]
    .sort((one, other) => placeOf(one) - placeOf(other))
    .flatMap(mark => elementOf(mark, book));
  switch (node.type) {
    case 'text':
      return [{ html: escapeXml(node.text ?? ''), around }];
    case 'hard_break':
      return [{ html: '<br />', around }];
    case 'image':
      return [{ html: picture(node, book), around }];
    case ELEMENT_REF_NODE_NAME:
      return reference(node, around, book);
    default:
      return (node.content ?? []).flatMap(child => piecesOf(child, book));
  }
}

function placeOf({ type }: DocumentMark): number {
  return MARKS_IN_ORDER.indexOf(canonicalMarkName(type));
}

/** What a mark puts around a text: nothing if it isn't printed, as a comment. */
function elementOf(
  { type, attrs }: DocumentMark,
  book: HtmlBook
): InlineElement[] {
  switch (type) {
    case 'link':
      return linkTo(attrs?.['href'], book);
    case 'text_color':
      return colored('color', 'color', attrs?.['color']);
    case 'text_background_color':
      return colored(
        'highlight',
        'background-color',
        attrs?.['backgroundColor']
      );
    default: {
      const style = htmlElementOf(type);
      return style ? [style] : [];
    }
  }
}

function linkTo(href: unknown, { kind }: HtmlBook): InlineElement[] {
  // A place beside the page isn't part of an e-book: only the text stays.
  const target = kind === 'web' ? linkTarget(href) : strictTarget(href);
  if (!target) return [];
  // Another website opens beside the book, and learns nothing about it.
  const opensBeside = kind === 'web' && /^https?:/i.test(target);
  const beside = opensBeside
    ? ' rel="noopener noreferrer" target="_blank"'
    : '';
  const attributes = ` class="ink-mark-link" href="${escapeXml(target)}"${beside}`;
  return [{ name: 'a', attributes }];
}

function colored(
  name: string,
  property: string,
  value: unknown
): InlineElement[] {
  const color = cssColor(value);
  const attributes = ` class="ink-mark-${name}" style="${property}: ${color};"`;
  return color ? [{ name: 'span', attributes }] : [];
}

/** The name of an element, which leads to its page if the book has one. */
function reference(
  { attrs }: DocumentNode,
  around: InlineElement[],
  book: HtmlBook
): Piece[] {
  const name = attrs?.['displayText'];
  if (typeof name !== 'string' || !name) return [];
  const id = attrs?.['elementId'];
  const target = typeof id === 'string' && id ? book.element(id) : undefined;
  if (!target) return [{ html: escapeXml(name), around }];
  const html = `<a class="ink-mark-link ink-element-ref" href="${escapeXml(target)}">${escapeXml(name)}</a>`;
  // One link can't stand in another.
  return [{ html, around: around.filter(outer => outer.name !== 'a') }];
}

/** A picture, or a note in its place, so that the gap is seen. */
function picture({ attrs = {} }: DocumentNode, book: HtmlBook): string {
  const { src, alt, title } = attrs;
  const description = typeof alt === 'string' ? alt : '';
  const target = typeof src === 'string' ? book.picture(src) : undefined;
  if (!target) {
    const note = description
      ? `Image unavailable: ${description}`
      : 'Image unavailable';
    return `<span class="ink-doc-image-missing">[${escapeXml(note)}]</span>`;
  }
  const width = chosenWidth(attrs['width']);
  return [
    `<img class="ink-doc-image" src="${escapeXml(target)}" alt="${escapeXml(description)}"`,
    ...(typeof title === 'string' && title
      ? [`title="${escapeXml(title)}"`]
      : []),
    ...(width ? [`width="${Math.max(1, Math.round(width))}"`] : []),
    ...(book.kind === 'web' ? ['loading="lazy"'] : []),
    '/>',
  ].join(' ');
}

/**
 * The pieces of a line behind each other. What stands around two neighbours
 * stands around both together: a link with a bold word in it is one link, and a
 * word that somebody has commented on isn't cut out of its sentence.
 */
function joined(pieces: readonly Piece[]): string {
  let html = '';
  let open: InlineElement[] = [];
  for (const { html: inner, around } of pieces) {
    const differs = around.findIndex((outer, i) => !isSame(outer, open[i]));
    const kept = differs < 0 ? around.length : differs;
    html += closing(open.slice(kept)) + opening(around.slice(kept)) + inner;
    open = around;
  }
  return html + closing(open);
}

function isSame(one: InlineElement, other?: InlineElement): boolean {
  return one.name === other?.name && one.attributes === other.attributes;
}

function opening(elements: readonly InlineElement[]): string {
  return elements
    .map(({ name, attributes }) => `<${name}${attributes}>`)
    .join('');
}

function closing(elements: readonly InlineElement[]): string {
  return elements.reduceRight((html, { name }) => `${html}</${name}>`, '');
}

// ── Other blocks ─────────────────────────────────────────────────────────

/** A quotation. Its style moves it in, and the writer can move it further. */
function blockquote(node: DocumentNode, book: HtmlBook): string {
  const inner = blocks(node.content ?? [], book);
  if (!inner) return '';
  const dir = dirAttribute(node.dir);
  const quotation = element('blockquote', ['ink-doc-blockquote'], dir, inner);
  const indent = layoutOf(node);
  return indent.length > 0 ? element('div', indent, dir, quotation) : quotation;
}

function bulletList(node: DocumentNode, book: HtmlBook): string {
  return list('ul', 'ink-doc-bullet-list', '', node, book);
}

function orderedList(node: DocumentNode, book: HtmlBook): string {
  const start = listStartOf(node);
  const attribute = start === undefined ? '' : ` start="${start}"`;
  return list('ol', 'ink-doc-ordered-list', attribute, node, book);
}

function list(
  name: string,
  className: string,
  attributes: string,
  node: DocumentNode,
  book: HtmlBook
): string {
  const items = (node.content ?? []).map(item =>
    element(
      'li',
      ['ink-doc-list-item'],
      dirAttribute(item.dir),
      blocks(item.content ?? [], book)
    )
  );
  if (items.length === 0) return '';
  const given = attributes + dirAttribute(node.dir);
  return element(name, [className], given, items.join(''));
}

function codeBlock(node: DocumentNode): string {
  if (!isPrinted(node)) return '';
  const code = (node.content ?? []).map(({ text = '' }) => escapeXml(text));
  return element(
    'pre',
    ['ink-doc-code-block'],
    dirAttribute(node.dir),
    `<code>${code.join('')}</code>`
  );
}

/** A table. On a web page it gets a box in which it can be moved sideways. */
function table(node: DocumentNode, book: HtmlBook): string {
  const { columns, rows, headRows } = placeTable(node);
  if (columns === 0) return '';
  const html = element(
    'table',
    ['ink-doc-table'],
    dirAttribute(node.dir),
    rowGroup('thead', rows.slice(0, headRows), book) +
      rowGroup('tbody', rows.slice(headRows), book)
  );
  return book.kind === 'web'
    ? element('div', ['ink-doc-table-box'], '', html)
    : html;
}

function rowGroup(
  name: string,
  rows: readonly TableRow[],
  book: HtmlBook
): string {
  if (rows.length === 0) return '';
  const markup = rows.map(({ cells }) =>
    element(
      'tr',
      ['ink-doc-table-row'],
      '',
      cells.map(cell => tableCell(cell, book)).join('')
    )
  );
  return `<${name}>${markup.join('')}</${name}>`;
}

function tableCell(
  { node, colspan, rowspan }: PlacedCell,
  book: HtmlBook
): string {
  const isHeader = node.type === 'table_header';
  const attributes = [
    colspan > 1 ? ` colspan="${colspan}"` : '',
    rowspan > 1 ? ` rowspan="${rowspan}"` : '',
    dirAttribute(node.dir),
  ];
  return element(
    isHeader ? 'th' : 'td',
    [
      isHeader ? 'ink-doc-table-header' : 'ink-doc-table-cell',
      ...layoutOf(node),
    ],
    attributes.join(''),
    blocks(node.content ?? [], book)
  );
}
