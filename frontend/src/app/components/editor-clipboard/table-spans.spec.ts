import { type Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { fixTables } from 'prosemirror-tables';
import { describe, expect, it } from 'vitest';

import { pasted } from '../../../testing/pasted';

/** A row for each line, a cell for each word: `text`, `text:2` or `text:2x3`. */
function tableOf(rows: string): string {
  const cells = (row: string) =>
    row.replace(
      /([^\s:]+)(?::([^\sx]*))?(?:x(\S+))?/g,
      (_, text: string, columns?: string, height?: string) =>
        `<td${columns ? ` colspan="${columns}"` : ''}` +
        `${height ? ` rowspan="${height}"` : ''}>${text}</td>`
    );
  const html = rows.split('/').map(row => `<tr>${cells(row.trim())}</tr>`);
  return `<table>${html.join('')}</table>`;
}

/** The same for the table of a chapter. */
function rowsOf(doc: Node): string {
  const { children } = doc.child(0);
  return children
    .map(row =>
      row.children
        .map(({ textContent, attrs }) => {
          const { colspan, rowspan } = attrs as Record<string, number>;
          const height = rowspan > 1 ? `x${rowspan}` : '';
          const span = colspan > 1 || height ? `:${colspan}${height}` : '';
          return `${textContent}${span}`;
        })
        .join(' ')
    )
    .join(' / ');
}

describe('the spans of a pasted table', () => {
  it.each([
    ['a cell across "100%"', 'a b c / d:100% / e f g', 'a b c / d:3 / e f g'],
    ['a cell across more than all', 'a:99 / b c', 'a:2 / b c'],
    ['a cell that begins later', 'a b c / d e:50', 'a b c / d e:2'],
    ['a column that no cell begins in', 'a:2 b / c:2 d', 'a b / c d'],
    ['a cell of the usual size', 'a:2 b:2 / c d e f', 'a:2 b:2 / c d e f'],
    ['a cell above two others', 'a:1x2 b / c / d e', 'a:1x2 b / c / d e'],
    ['a cell to the last row', 'a:1x0 b / c / d', 'a:1x3 b / c / d'],
    ['a cell beyond the last row', 'a:1x9 b / c', 'a:1x2 b / c'],
    ['a cell beside a higher one', 'a:1x2 b c / d:100%', 'a:1x2 b c / d:2'],
    ['words for a number', 'a:all b / c:0 d', 'a b / c d'],
  ])('are those that the browser shows: %s', (_, html, expected) => {
    const doc = pasted(tableOf(html));

    expect(rowsOf(doc)).toBe(expected);
    // Otherwise the editor adds cells, again each time the chapter is opened
    expect(fixTables(EditorState.create({ doc }))).toBeUndefined();
  });

  it('end with the part of the table', () => {
    const doc = pasted(
      '<table><thead><tr><th rowspan="5">a</th><th>b</th></tr></thead>' +
        '<tbody><tr><td>c</td><td>d</td></tr></tbody></table>'
    );

    expect(rowsOf(doc)).toBe('a b / c d');
  });
});
