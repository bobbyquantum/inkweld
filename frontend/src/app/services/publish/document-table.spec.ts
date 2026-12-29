import { describe, expect, it } from 'vitest';

import { cell, header, table } from '../../../testing/document-nodes';
import { type DocumentNode, plainTextOf } from './document-node';
import { placeTable } from './document-table';

/** Each row as its cells: `a` for one, `a 2x1` for one across two columns. */
const placed = (...rows: DocumentNode[][]) => {
  const { columns, rows: found, headRows } = placeTable(table(...rows));
  const cells = found.map(row =>
    row.cells.map(({ node, colspan, rowspan }) =>
      colspan * rowspan > 1
        ? `${plainTextOf(node)} ${colspan}x${rowspan}`
        : plainTextOf(node)
    )
  );
  return { columns, cells, headRows, used: found.map(({ used }) => used) };
};

describe('placeTable', () => {
  it('gives every cell its place', () => {
    expect(
      placed(
        [header('A', { rowspan: 2 }), header('B', { colspan: 2 })],
        [header('C'), header('D')],
        [cell('e'), cell('f')]
      )
    ).toEqual({
      columns: 3,
      cells: [
        ['A 1x2', 'B 2x1'],
        ['C', 'D'],
        ['e', 'f'],
      ],
      headRows: 2,
      used: [3, 3, 2],
    });
  });

  it('begins a row beside the cell that reaches into it', () => {
    const { columns, used } = placed(
      [cell('a', { rowspan: 2 }), cell('b')],
      [cell('c'), cell('d')]
    );
    expect(columns).toBe(3);
    expect(used).toEqual([2, 3]);
  });

  it('never puts two cells in one place, nor one below the last row', () => {
    const { columns, cells } = placed(
      [cell('a'), cell('b', { rowspan: 9 }), cell('c')],
      [cell('d', { colspan: 3 }), cell('e')]
    );
    expect(cells).toEqual([
      ['a', 'b 1x2', 'c'],
      ['d', 'e'],
    ]);
    expect(columns).toBe(3);
  });

  it.each<[string, unknown]>([
    ['thousands of columns', 10_000],
    ['less than one', -3],
    ['a text', 'many'],
  ])('sees a merge across %s as a broken one', (_, colspan) => {
    const { columns } = placed([cell('a', { colspan })]);
    expect(columns).toBe(colspan === 10_000 ? 64 : 1);
  });

  it.each<[string, DocumentNode[][], number]>([
    ['names above the rows', [[header('A')], [cell('b')]], 1],
    ['a column of names', [[header('A'), cell('b')]], 0],
    ['nothing but names', [[header('A')], [header('B')]], 0],
    ['a row without cells', [[], [cell('a')]], 0],
    [
      'a name that reaches into the rows below',
      [
        [header('A'), header('B')],
        [header('C', { rowspan: 2 }), header('D')],
        [cell('e')],
      ],
      1,
    ],
  ])('finds the head of a table with %s', (_, rows, headRows) => {
    expect(placed(...rows).headRows).toBe(headRows);
  });

  it('sees nothing in a table without cells', () => {
    expect(placed()).toEqual({ columns: 0, cells: [], headRows: 0, used: [] });
    expect(placed([], [])).toMatchObject({ columns: 0, headRows: 0 });
  });
});
