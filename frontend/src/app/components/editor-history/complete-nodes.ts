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

/** The table that this is, or of which it is a row. */
function tableOf(element: Y.XmlElement): Y.XmlElement | null {
  if (element.nodeName === 'table') return element;
  return element.nodeName === 'table_row'
    ? (element.parent as Y.XmlElement)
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

/** How many columns each row of a table fills. */
function columnsIn(rows: readonly Y.XmlElement[]): number[] {
  const columns = rows.map(() => 0);
  rows.forEach((row, first) => {
    for (const cell of row.toArray() as Y.XmlElement[]) {
      const end = first + Number(cell.getAttribute('rowspan') ?? 1);
      for (let i = first; i < Math.min(end, rows.length); i++) {
        columns[i] += Number(cell.getAttribute('colspan') ?? 1);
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
