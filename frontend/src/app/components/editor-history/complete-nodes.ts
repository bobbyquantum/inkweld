import { type Node, type Schema } from 'prosemirror-model';
import * as Y from 'yjs';

/**
 * Put in what a step has taken away from nodes that stay in the text.
 *
 * A list item or a table cell that the writer has added stays when somebody
 * else has written in it. But what stands beside that goes: the first paragraph
 * of the list item, the other cells of the row or of the column. The binding
 * would then delete the list item with everything in it, because the schema
 * refuses it, and the table would show its cells in the wrong columns.
 */
export function completeNodes(
  transaction: Y.Transaction,
  schema: Schema
): void {
  const types: unknown[] = [...transaction.changed.keys()];
  const elements = types.filter(isElement);
  elements.forEach(element => addWhatIsRequired(element, schema));
  const tables = new Set(elements.map(tableOf));
  tables.forEach(table => table && evenOut(table, transaction, schema));
}

function isElement(type: unknown): type is Y.XmlElement {
  return type instanceof Y.XmlElement;
}

/** The table that this is, or of which it is a row or a cell. */
function tableOf(element: Y.XmlElement): Y.XmlElement | null {
  if (element.nodeName === 'table') return element;
  return element.nodeName.startsWith('table_')
    ? tableOf(element.parent as Y.XmlElement)
    : null;
}

/** Give each row of a table as many columns as the longest one has, or one. */
function evenOut(
  table: Y.XmlElement,
  { beforeState, deleteSet }: Y.Transaction,
  { nodes }: Schema
): void {
  const deletions = Y.mergeDeleteSets([deleteSet]);
  const rows = table.toArray() as Y.XmlElement[];
  const columns = columnsIn(rows);
  const most = Math.max(1, ...columns);
  const isNew = ({ id }: Y.Item) =>
    id.clock >= (beforeState.get(id.client) ?? 0);
  const isGone = (item: Y.Item) =>
    !isNew(item) && Y.isDeleted(deletions, item.id);
  keepSpans(rows, columns, most, isGone);
  // Where the step has put cells into rows that stood there before.
  const added = rows
    .filter(row => !isNew(row._item!))
    .flatMap(row => cellsIn(row, isNew).map(({ place }) => place));
  rows.forEach((row, i) => {
    const deleted = cellsIn(row, isGone);
    const last = row.get(row.length - 1) as Y.XmlElement | undefined;
    const name = last?.nodeName ?? 'table_cell';
    const others = [...new Set(added)].map(place => ({ place, name }));
    const missing = [...deleted, ...others].slice(0, most - columns[i]);
    while (missing.length < most - columns[i]) {
      missing.push({ place: row.length + missing.length, name });
    }
    for (const { place, name } of missing) {
      const cell = nodes[name].createAndFill();
      if (cell) row.insert(Math.min(place, row.length), [elementOf(cell)]);
    }
  });
}

/**
 * Let a joined cell stay as large as it was before the step where a row or a
 * column stays beside it. An empty cell in its place would move the others.
 */
function keepSpans(
  rows: readonly Y.XmlElement[],
  columns: number[],
  most: number,
  isGone: (item: Y.Item) => boolean
): void {
  const widen = (from: number, to: number, by: number) => {
    const isFree =
      to <= rows.length &&
      columns.slice(from, to).every(count => count + by <= most);
    for (let i = from; isFree && i < to; i++) columns[i] += by;
    return isFree;
  };
  rows.forEach((row, first) => {
    for (const cell of row.toArray() as Y.XmlElement[]) {
      const width = spanOf(cell, 'colspan');
      const height = spanOf(cell, 'rowspan');
      const oldWidth = Number(valueBefore(cell, 'colspan', isGone) ?? 1);
      const oldHeight = Number(valueBefore(cell, 'rowspan', isGone) ?? 1);
      const isWider =
        oldWidth > width && widen(first, first + height, oldWidth - width);
      if (isWider) {
        restore(cell, 'colspan', isGone);
        restore(cell, 'colwidth', isGone);
      }
      const isHigher =
        oldHeight > height &&
        widen(first + height, first + oldHeight, isWider ? oldWidth : width);
      if (isHigher) restore(cell, 'rowspan', isGone);
    }
  });
}

/** The value of an attribute that the step has replaced or taken away. */
function valueBefore(
  cell: Y.XmlElement,
  name: string,
  isGone: (item: Y.Item) => boolean
): unknown {
  let item = cell._map.get(name) ?? null;
  while (item && !isGone(item)) item = item.left;
  return item?.content.getContent()[0];
}

function restore(
  cell: Y.XmlElement,
  name: string,
  isGone: (item: Y.Item) => boolean
): void {
  const value = valueBefore(cell, name, isGone);
  if (value !== undefined) cell.setAttribute(name, value as string);
}

function spanOf(cell: Y.XmlElement, name: 'colspan' | 'rowspan'): number {
  return Number(cell.getAttribute(name) ?? 1);
}

/** How many columns each row of a table fills. */
function columnsIn(rows: readonly Y.XmlElement[]): number[] {
  const columns = rows.map(() => 0);
  rows.forEach((row, first) => {
    for (const cell of row.toArray() as Y.XmlElement[]) {
      const end = first + spanOf(cell, 'rowspan');
      for (let i = first; i < Math.min(end, rows.length); i++) {
        columns[i] += spanOf(cell, 'colspan');
      }
    }
  });
  return columns;
}

/**
 * Some cells of a row with their places. Those that are deleted count as if
 * they still stood there.
 */
function cellsIn(row: Y.XmlElement, isWanted: (item: Y.Item) => boolean) {
  const cells: { place: number; name: string }[] = [];
  let place = 0;
  for (let item = row._start; item; item = item.right) {
    const { type } = item.content as Y.ContentType;
    const isMatch = isWanted(item);
    if (isMatch) cells.push({ place, name: (type as Y.XmlElement).nodeName });
    if (isMatch || !item.deleted) place++;
  }
  return cells;
}

/** For example the first paragraph of a list item. */
function addWhatIsRequired(element: Y.XmlElement, { nodes }: Schema): void {
  const type = nodes[element.nodeName];
  if (type.inlineContent) return;
  const inside = element.toArray() as Y.XmlElement[];
  const children = inside.map(({ nodeName }) => nodes[nodeName].create());
  type.createAndFill(null, children)?.forEach((node, _offset, index) => {
    if (!children.includes(node)) element.insert(index, [elementOf(node)]);
  });
}

function elementOf(node: Node): Y.XmlElement {
  const element = new Y.XmlElement(node.type.name);
  element.push(node.children.map(elementOf));
  return element;
}
