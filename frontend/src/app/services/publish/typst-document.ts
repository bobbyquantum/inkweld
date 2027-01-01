import { ELEMENT_REF_NODE_NAME } from '@inkweld/prosemirror/schema';
import { type TextDirection } from '@utils/text-direction';
import { distantTarget } from '@utils/web-addresses';

import { isolatedTypst } from './direction-markup';
import {
  blocksOf,
  type DocumentMark,
  type DocumentNode,
  mergeTextRuns,
} from './document-node';
import { type PdfImageAsset } from './pdf-image-assets';
import { canonicalMarkName, styledTypst } from './publish-marks-helper';
import {
  fitsInLine,
  type PictureSide,
  typstLinePicture,
  typstPicture,
} from './typst-picture';
import { escapeTypst, typstString } from './typst-text';

/** The picture of an address, once Typst has it. */
export type PictureLookup = (src: string) => PdfImageAsset | undefined;

/** What the writers of the blocks need besides the block. */
interface Surroundings {
  pictures: PictureLookup;
  inTable: boolean;
  /** What to add to the level of a heading for its place in the book. */
  outlineShift: number;
  /** The direction of the block. */
  direction: TextDirection;
}

type Alignment = PictureSide | 'justify';

/** The indent of one step, as on a web page. */
const INDENT_STEP_EM = 2;
const MAX_INDENT = 8;

const MAX_HEADING = 6;

/** Merges beyond this many columns or rows are a broken document. */
const MAX_SPAN = 64;

/**
 * How a paragraph is set apart from the style of the book. `start`, which
 * pasted paragraphs may have, is the book's own.
 */
const ALIGNMENTS = new Map<unknown, Alignment>([
  ['left', 'left'],
  ['center', 'center'],
  ['right', 'right'],
  ['end', 'right'],
  ['justify', 'justify'],
]);

/** The styles that a book prints. Colours and comments are left out. */
const PRINTED_STYLES = new Set([
  'bold',
  'italic',
  'underline',
  'strike',
  'code',
  'subscript',
  'superscript',
]);

const LINE_BREAK = String.raw` \ `;

/** With one at the end of a link, Typst 0.14 can't write the PDF. */
const SOFT_HYPHEN = '\u00AD';

type BlockWriter = (node: DocumentNode, around: Surroundings) => string;

const WRITERS = new Map<string | undefined, BlockWriter>([
  ['paragraph', paragraph],
  ['heading', heading],
  ['blockquote', blockquote],
  ['bullet_list', bulletList],
  ['ordered_list', orderedList],
  ['code_block', codeBlock],
  ['horizontal_rule', () => '#doc-rule()'],
  ['table', table],
]);

/**
 * A document as Typst markup. The markup calls the functions that
 * `PublishTypstEmitterService` writes at the beginning of a book.
 *
 * @param content ProseMirror JSON, as `DocumentService.getDocumentContent`
 *   returns it.
 * @param pictures Pictures that could not be loaded are left out.
 * @param outlineShift Takes the level of a heading, by which it looks, to its
 *   level in the book, by which a screen reader finds it: below the title of
 *   the chapter, unless the heading is that title.
 * @param direction That of the book. A block that differs from what is around
 *   it says so itself.
 */
export function typstDocument(
  content: unknown,
  pictures: PictureLookup,
  outlineShift = 1,
  direction: TextDirection = 'ltr'
): string {
  const around = { pictures, inTable: false, outlineShift, direction };
  return blocks(blocksOf(content), around);
}

/** Neighbours that are set off from what is around them in the same way. */
interface Run {
  indent: number;
  direction: TextDirection;
  markup: string;
}

/**
 * Blocks below each other. Empty lines between them become one gap, which
 * vanishes where a page ends. Neighbours with the same indent and direction are
 * set off together, so that paragraphs in a row keep their first-line indent.
 */
function blocks(nodes: readonly DocumentNode[], around: Surroundings): string {
  const runs: Run[] = [];
  let emptyLines = 0;
  for (const node of nodes) {
    emptyLines += countEmptyLines(node);
    const direction = node.dir ?? around.direction;
    const markup = block(node, { ...around, direction });
    if (!markup) continue;
    if (emptyLines > 0) {
      const gap = `#empty-lines(${emptyLines})`;
      runs.push({ indent: 0, direction: around.direction, markup: gap });
      emptyLines = 0;
    }
    const indent = indentOf(node);
    const last = runs.at(-1);
    if (last?.indent === indent && last.direction === direction) {
      last.markup += `\n\n${markup}`;
    } else {
      runs.push({ indent, direction, markup });
    }
  }
  return runs.map(run => setOff(run, around.direction)).join('\n\n');
}

function setOff(
  { indent, direction, markup }: Run,
  around: TextDirection
): string {
  const side = direction === 'rtl' ? 'right' : 'left';
  const text =
    indent > 0
      ? `#pad(${side}: ${indent * INDENT_STEP_EM}em)[${markup}]`
      : markup;
  return direction === around ? text : `#turned(${direction})[${text}]`;
}

function block(node: DocumentNode, around: Surroundings): string {
  const write = WRITERS.get(node.type);
  if (write) return write(node, around);
  // Of a kind of block that is not known here, print what it holds.
  const content = node.content ?? [];
  return content.some(isInline)
    ? paragraph(node, around)
    : blocks(content, around);
}

function indentOf(node: DocumentNode): number {
  const indent = Math.trunc(Number(node.attrs?.['indent']));
  return indent > 0 ? Math.min(indent, MAX_INDENT) : 0;
}

function alignmentOf(node: DocumentNode): Alignment | undefined {
  return ALIGNMENTS.get(node.attrs?.['align']);
}

// ── Paragraphs and headings ──────────────────────────────────────────────

/**
 * A paragraph. A picture that is too large for a line of text stands on its
 * own between the text before and the text behind it.
 */
function paragraph(node: DocumentNode, around: Surroundings): string {
  const inline = inlineOf(node, around);
  const isPicture = inline.every(
    child => child.type !== 'text' || isBlank(child)
  );
  const alignment = alignmentOf(node) ?? (isPicture ? 'center' : undefined);
  return piecesOf(inline, around)
    .map(piece =>
      Array.isArray(piece)
        ? alignedText(linesOf(piece, node, around), alignment, around)
        : pictureOf(piece, around, alignment)
    )
    .join('\n\n');
}

function alignedText(
  markup: string,
  alignment: Alignment | undefined,
  { direction }: Surroundings
): string {
  if (!alignment) return markup;
  if (alignment === 'justify') return `#par(justify: true)[${markup}]`;
  const begins = direction === 'rtl' ? ', begins: right' : '';
  return `#doc-aligned(${alignment}${begins})[${markup}]`;
}

function pictureOf(
  node: DocumentNode,
  around: Surroundings,
  alignment: Alignment | undefined
): string {
  const asset = assetOf(node, around);
  if (!asset) return '';
  return typstPicture(asset, node.attrs, {
    side: alignment === 'justify' ? undefined : alignment,
    // The cell is as wide as the picture, unless the table has no room.
    share: around.inTable ? '100%' : undefined,
  });
}

/** A heading, and below it the large pictures that stand in it. */
function heading(node: DocumentNode, around: Surroundings): string {
  const level = headingLevel(node.attrs?.['level']);
  const inBook = headingLevel(level + around.outlineShift);
  const alignment = alignmentOf(node);
  const args = [
    ...(alignment && alignment !== 'justify' ? [`side: ${alignment}`] : []),
    ...(inBook === Math.min(level + 1, MAX_HEADING)
      ? []
      : [`level: ${inBook}`]),
  ];
  const lines: string[] = [];
  const pictures: string[] = [];
  for (const piece of piecesOf(inlineOf(node, around), around)) {
    if (Array.isArray(piece)) lines.push(linesOf(piece, node, around));
    else pictures.push(pictureOf(piece, around, alignment));
  }
  const text = lines.join(LINE_BREAK);
  const given = args.length > 0 ? `(${args.join(', ')})` : '';
  return [
    ...(text ? [`#doc-heading-${level}${given}[${text}]`] : []),
    ...pictures,
  ].join('\n\n');
}

function headingLevel(level: unknown): number {
  return Math.min(MAX_HEADING, Math.max(1, Math.trunc(Number(level)) || 1));
}

// ── What stands in a line ────────────────────────────────────────────────

function isInline(node: DocumentNode): boolean {
  return (
    node.type === 'text' ||
    node.type === 'hard_break' ||
    node.type === 'image' ||
    node.type === ELEMENT_REF_NODE_NAME
  );
}

/** A no-break space is no blank: a line that holds one keeps its height. */
function isBlank(node: DocumentNode): boolean {
  return node.type === 'text' && /^[ \t\r\n]*$/.test(node.text ?? '');
}

function isGap(node: DocumentNode): boolean {
  return node.type === 'hard_break' || isBlank(node);
}

/** The lines of a paragraph that holds nothing but line breaks. */
function countEmptyLines(node: DocumentNode): number {
  const content = node.content ?? [];
  if (node.type !== 'paragraph' || !content.every(isGap)) return 0;
  return content.filter(child => child.type === 'hard_break').length;
}

function assetOf(
  node: DocumentNode,
  around: Surroundings
): PdfImageAsset | undefined {
  const src = node.type === 'image' ? node.attrs?.['src'] : undefined;
  return typeof src === 'string' ? around.pictures(src) : undefined;
}

/**
 * What a paragraph or a heading prints, as texts, line breaks and pictures.
 * Texts that differ only in what is not printed, such as a comment, are joined:
 * Typst reads some signs by what stands beside them.
 */
function inlineOf(node: DocumentNode, around: Surroundings): DocumentNode[] {
  return mergeTextRuns(
    (node.content ?? []).flatMap(child => printed(child, around))
  );
}

function printed(node: DocumentNode, around: Surroundings): DocumentNode[] {
  switch (node.type) {
    case 'hard_break':
      return [node];
    case 'image':
      return assetOf(node, around) ? [node] : [];
    case 'text':
      return printedText(node.text, node.marks);
    case ELEMENT_REF_NODE_NAME:
      return printedText(node.attrs?.['displayText'], node.marks);
    default:
      return (node.content ?? []).flatMap(child => printed(child, around));
  }
}

function printedText(
  text: unknown,
  marks: readonly DocumentMark[] = []
): DocumentNode[] {
  if (typeof text !== 'string') return [];
  return [{ type: 'text', text, marks: marks.flatMap(printedMark) }];
}

function printedMark({ type, attrs }: DocumentMark): DocumentMark[] {
  if (type === 'link') {
    // A place beside the page isn't part of the book: only the text stays.
    const href = distantTarget(attrs?.['href']);
    return href ? [{ type, attrs: { href } }] : [];
  }
  const name = canonicalMarkName(type);
  return PRINTED_STYLES.has(name) ? [{ type: name }] : [];
}

/** The lines of text, and between them the pictures too large for a line. */
function piecesOf(
  inline: readonly DocumentNode[],
  around: Surroundings
): (DocumentNode | DocumentNode[])[] {
  const isAlone = inline.filter(node => !isBlank(node)).length === 1;
  const pieces: (DocumentNode | DocumentNode[])[] = [];
  let line: DocumentNode[] = [];
  const endLine = () => {
    if (!line.every(isGap)) pieces.push(line);
    line = [];
  };
  for (const node of inline) {
    const asset = assetOf(node, around);
    if (asset && (isAlone || !fitsInLine(asset, node.attrs))) {
      endLine();
      pieces.push(node);
    } else if (line.length > 0 || pieces.length === 0 || !isGap(node)) {
      line.push(node);
    }
  }
  endLine();
  return pieces;
}

/** What stands in the lines of a block. */
function linesOf(
  nodes: readonly DocumentNode[],
  { textDir }: DocumentNode,
  around: Surroundings
): string {
  const lines = [''];
  for (const node of nodes) {
    if (node.type === 'hard_break') {
      lines.push('');
      continue;
    }
    const asset = assetOf(node, around);
    const markup = asset ? typstLinePicture(asset, node.attrs) : textOf(node);
    lines[lines.length - 1] += markup;
  }
  // The end of a line ends its direction too
  return lines
    .map(line => (line ? isolatedTypst(line, textDir) : line))
    .join(LINE_BREAK);
}

function textOf({ text = '', marks = [] }: DocumentNode): string {
  const link = marks.find(mark => mark.type === 'link');
  const letters = link ? text.replaceAll(SOFT_HYPHEN, '') : text;
  const isCode = marks.some(mark => mark.type === 'code');
  // Escapes would be printed in code, so it is handed over as a string.
  let markup = isCode ? `#raw(${typstString(letters)});` : escapeTypst(letters);
  for (const { type } of marks) markup = styledTypst(markup, type);
  return link
    ? `#link(${typstString(link.attrs?.['href'] as string)})[${markup}];`
    : markup;
}

// ── Other blocks ─────────────────────────────────────────────────────────

function blockquote(node: DocumentNode, around: Surroundings): string {
  const inner = blocks(node.content ?? [], around);
  if (!inner) return '';
  const begins = around.direction === 'rtl' ? '(begins: right)' : '';
  return `#doc-blockquote${begins}[${inner}]`;
}

function bulletList(node: DocumentNode, around: Surroundings): string {
  return `#list(${listItems(node, around).join(', ')})`;
}

function orderedList(node: DocumentNode, around: Surroundings): string {
  const order = Math.trunc(Number(node.attrs?.['order'] ?? 1));
  const start = order >= 0 && order !== 1 ? [`start: ${order}`] : [];
  return `#enum(${[...start, ...listItems(node, around)].join(', ')})`;
}

function listItems(node: DocumentNode, around: Surroundings): string[] {
  return (node.content ?? []).map(
    item => `[${blocks(item.content ?? [], around)}]`
  );
}

function codeBlock(node: DocumentNode): string {
  const code = (node.content ?? []).map(child => child.text ?? '').join('');
  return `#doc-code-block(${typstString(code)})`;
}

/**
 * A table. Typst takes the cells one after the other and puts each in the next
 * free place, so a row that is too short gets empty cells at its end.
 */
function table(node: DocumentNode, around: Surroundings): string {
  const { columns, rows } = placeCells(
    (node.content ?? []).map(row => row.content ?? [])
  );
  if (columns === 0) return '';
  const cells = rows.map(({ cells: placed, used }) => [
    ...placed.map(cell => cellMarkup(cell, { ...around, inTable: true })),
    ...Array.from({ length: columns - used }, () => '[]'),
  ]);
  const split = headRows(rows);
  // The comma after each makes a list of a single one.
  const head = cells
    .slice(0, split)
    .flat()
    .map(cell => `${cell},`);
  return `#doc-table(\n  ${[
    `${columns}`,
    ...(split > 0 ? [`head: (\n    ${head.join('\n    ')}\n  )`] : []),
    ...cells.slice(split).flat(),
  ].join(',\n  ')},\n)`;
}

/**
 * How many rows make the head of a table: those at the top that hold nothing
 * but header cells, unless one of these reaches into the rows below. A table
 * with no other rows has no head.
 */
function headRows(rows: readonly TableRow[]): number {
  const isHeader = ({ node }: PlacedCell) => node.type === 'table_header';
  let count = rows.findIndex(
    ({ cells, used }) => used === 0 || !cells.every(isHeader)
  );
  const isCutOff = (head: number) =>
    rows
      .slice(0, head)
      .some(({ cells }, row) =>
        cells.some(({ rowspan }) => row + rowspan > head)
      );
  while (count > 0 && isCutOff(count)) count--;
  return Math.max(count, 0);
}

interface PlacedCell {
  node: DocumentNode;
  colspan: number;
  rowspan: number;
}

interface TableRow {
  cells: PlacedCell[];
  /** Columns that its cells take, and those of the rows above it. */
  used: number;
}

/**
 * Give every cell the room that is free where it stands: two cells in one
 * place, or one below the last row, would stop the whole book.
 */
function placeCells(rows: readonly DocumentNode[][]): {
  columns: number;
  rows: TableRow[];
} {
  const placed = rows.map((): TableRow => ({ cells: [], used: 0 }));
  // The first row, for every column, that no cell above it reaches into.
  const freeFrom: number[] = [];
  const isFree = (column: number, row: number) =>
    (freeFrom[column] ?? 0) <= row;

  for (const [row, cells] of rows.entries()) {
    let column = 0;
    for (const node of cells) {
      while (!isFree(column, row)) column++;
      const wanted = spanOf(node, 'colspan');
      let colspan = 1;
      while (colspan < wanted && isFree(column + colspan, row)) colspan++;
      const rowspan = Math.min(spanOf(node, 'rowspan'), rows.length - row);
      placed[row].cells.push({ node, colspan, rowspan });
      for (const below of placed.slice(row, row + rowspan)) {
        below.used += colspan;
      }
      freeFrom.splice(
        column,
        colspan,
        ...Array.from({ length: colspan }, () => row + rowspan)
      );
      column += colspan;
    }
  }
  return { columns: freeFrom.length, rows: placed };
}

function spanOf(cell: DocumentNode, name: 'colspan' | 'rowspan'): number {
  const span = Math.trunc(Number(cell.attrs?.[name]));
  return span > 1 ? Math.min(span, MAX_SPAN) : 1;
}

function cellMarkup(
  { node, colspan, rowspan }: PlacedCell,
  around: Surroundings
): string {
  const text = blocks(node.content ?? [], around);
  const isHeader = node.type === 'table_header' && text !== '';
  const body = isHeader ? `[#strong[${text}]]` : `[${text}]`;
  const alignment = alignmentOf(node);
  const args = [
    ...(colspan > 1 ? [`colspan: ${colspan}`] : []),
    ...(rowspan > 1 ? [`rowspan: ${rowspan}`] : []),
    ...(alignment && alignment !== 'justify' ? [`align: ${alignment}`] : []),
  ];
  return args.length > 0 ? `table.cell(${args.join(', ')})${body}` : body;
}
