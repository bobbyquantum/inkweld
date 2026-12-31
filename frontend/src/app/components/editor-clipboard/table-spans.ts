interface PlacedCell {
  cell: HTMLTableCellElement;
  /** Its first column, and the first one behind it. */
  from: number;
  end: number;
  rows: number;
}

/**
 * Give the cells of a table the spans that the browser shows. Web pages write
 * `colspan="100%"` or `colspan="99"` for a cell across the whole table. The
 * browser reads a hundred columns there, but one in which no cell begins has
 * no width. The editor would add an empty cell for each of them.
 */
export function fitSpans(table: HTMLTableElement): void {
  const cells = placeCells(table);
  const columns = [...new Set(cells.map(({ from }) => from))];
  for (const { cell, from, end, rows } of cells) {
    const shown = columns.filter(column => column >= from && column < end);
    writeSpan(cell, 'colspan', shown.length);
    writeSpan(cell, 'rowspan', rows);
  }
}

function placeCells(table: HTMLTableElement): PlacedCell[] {
  const cells: PlacedCell[] = [];
  /** For each column, the first row that is free again. */
  const freeFrom: number[] = [];
  for (const [y, row] of [...table.rows].entries()) {
    let from = 0;
    for (const cell of row.cells) {
      while (freeFrom[from] > y) from++;
      const end = from + cell.colSpan;
      const rows = rowsOf(cell, row);
      for (let column = from; column < end; column++) {
        freeFrom[column] = y + rows;
      }
      cells.push({ cell, from, end, rows });
      from = end;
    }
  }
  return cells;
}

/** How many rows a cell takes: none beyond its part of the table, 0 means all. */
function rowsOf(cell: HTMLTableCellElement, row: HTMLTableRowElement): number {
  const { rows } = row.parentElement as HTMLTableSectionElement;
  const left = rows.length - row.sectionRowIndex;
  return Math.min(cell.rowSpan || left, left);
}

function writeSpan(
  cell: HTMLTableCellElement,
  name: 'colspan' | 'rowspan',
  span: number
): void {
  if (cell.hasAttribute(name)) cell.setAttribute(name, `${span}`);
}
