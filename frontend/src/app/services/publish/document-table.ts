import { type DocumentNode } from './document-node';

/** Merges beyond this many columns or rows are a broken document. */
const MAX_SPAN = 64;

/** A cell, and the room that it takes. */
export interface PlacedCell {
  node: DocumentNode;
  colspan: number;
  rowspan: number;
}

export interface TableRow {
  cells: PlacedCell[];
  /** Columns that its cells take, and those of the rows above it. */
  used: number;
}

export interface PlacedTable {
  columns: number;
  rows: TableRow[];
  /**
   * How many rows make its head: those at the top that hold nothing but header
   * cells, unless one of these reaches into the rows below. A table with no
   * other rows has no head.
   */
  headRows: number;
}

/**
 * Give every cell of a table the room that is free where it stands. Two cells
 * in one place, or one below the last row, would stop a whole book in Typst.
 */
export function placeTable(table: DocumentNode): PlacedTable {
  const wanted = (table.content ?? []).map(row => row.content ?? []);
  const rows = wanted.map((): TableRow => ({ cells: [], used: 0 }));
  // The first row, for every column, that no cell above it reaches into.
  const freeFrom: number[] = [];
  const isFree = (column: number, row: number) =>
    (freeFrom[column] ?? 0) <= row;

  for (const [row, cells] of wanted.entries()) {
    let column = 0;
    for (const node of cells) {
      while (!isFree(column, row)) column++;
      const span = spanOf(node, 'colspan');
      let colspan = 1;
      while (colspan < span && isFree(column + colspan, row)) colspan++;
      const rowspan = Math.min(spanOf(node, 'rowspan'), rows.length - row);
      rows[row].cells.push({ node, colspan, rowspan });
      for (const below of rows.slice(row, row + rowspan)) {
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
  return { columns: freeFrom.length, rows, headRows: countHeadRows(rows) };
}

function spanOf(cell: DocumentNode, name: 'colspan' | 'rowspan'): number {
  const span = Math.trunc(Number(cell.attrs?.[name]));
  return span > 1 ? Math.min(span, MAX_SPAN) : 1;
}

function countHeadRows(rows: readonly TableRow[]): number {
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
