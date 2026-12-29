import { type TextDirection } from '@utils/text-direction';

import { dirAttribute, ownDirection } from './direction-markup';
import { escapeXml } from './epub-utils';
import { textHtml } from './html-text';
import {
  type LongTextLine,
  packFieldRows,
  splitLongText,
} from './publish-entry-format';
import { type RenderedWorldbuildingField } from './worldbuilding-publish-renderer.service';

/** The columns of the grid in which a web page sets the fields. */
const COLUMNS = 12;

/** The book in which an entry stands. */
export interface EntryBook {
  direction: TextDirection;
  /** Where an element of the project is, if the book holds it. */
  element: (id: string) => string | null | undefined;
}

/**
 * The fields of a character, a place or another entry of the world: each as its
 * label and its value, in an element that a web page can place in its grid.
 */
export function fieldsHtml(
  fields: readonly RenderedWorldbuildingField[],
  book: EntryBook
): string {
  const spans = fields.map(field => spanOf(field) ?? COLUMNS);
  const gaps = packFieldRows(spans);
  const items = fields.map((field, i) => {
    // One of the full width begins a row anyway.
    const beginsRow = gaps[i] > 0 && spans[i] < COLUMNS;
    return fieldHtml(field, beginsRow, book);
  });
  return ['<dl class="ink-wb-fields">', ...items, '</dl>'].join('\n');
}

function fieldHtml(
  field: RenderedWorldbuildingField,
  beginsRow: boolean,
  book: EntryBook
): string {
  const span = spanOf(field);
  const classes = [
    'ink-wb-field',
    `ink-wb-field-type-${cssSafe(String(field.type))}`,
    ...(span ? [`ink-wb-span-${span}`] : []),
    ...(beginsRow ? ['ink-wb-row-start'] : []),
  ];
  return [
    `<div class="${classes.join(' ')}">`,
    `<dt class="ink-wb-field-label">${textHtml(field.label, book.direction)}</dt>`,
    `<dd class="ink-wb-field-value">${valueHtml(field, book)}</dd>`,
    '</div>',
  ].join('');
}

/** How many columns its schema gives a field, if it says so. */
function spanOf({ span }: RenderedWorldbuildingField): number | undefined {
  const columns = Number(span);
  return Number.isInteger(columns) && columns >= 1 && columns <= COLUMNS
    ? columns
    : undefined;
}

/** The names that a relationship leads to are links, if the book has them. */
function valueHtml(
  { type, displayValue, links = [] }: RenderedWorldbuildingField,
  { direction, element }: EntryBook
): string {
  if (links.length > 0) {
    return links
      .map(({ id, name }) => {
        const target = element(id);
        const text = textHtml(name, direction);
        return target
          ? `<a class="ink-mark-link ink-element-ref" href="${escapeXml(target)}">${text}</a>`
          : text;
      })
      .join(', ');
  }
  const lines = type === 'textarea' ? splitLongText(displayValue) : null;
  return lines ? longText(lines, direction) : textHtml(displayValue, direction);
}

/**
 * A text of several lines as paragraphs and lists. A name at the beginning of a
 * line, as in "Gaff Hook. Melee attack", stands out.
 */
function longText(
  lines: readonly LongTextLine[],
  direction: TextDirection
): string {
  const parts: string[] = [];
  let items: string[] = [];
  const endList = () => {
    if (items.length > 0) parts.push(`<ul>${items.join('')}</ul>`);
    items = [];
  };
  for (const line of lines) {
    if (line.kind === 'bullet') {
      items.push(`<li>${textHtml(line.text, direction)}</li>`);
      continue;
    }
    endList();
    const lead = line.lead
      ? `<strong><em>${escapeXml(line.lead)}</em></strong> `
      : '';
    const whole = `${line.lead ?? ''} ${line.text}`;
    const dir = dirAttribute(ownDirection(whole, direction));
    parts.push(`<p${dir}>${lead}${escapeXml(line.text)}</p>`);
  }
  endList();
  return `<div class="ink-wb-long">${parts.join('')}</div>`;
}

/** Something written in the project as a part of a class or an id. */
export function cssSafe(text: string): string {
  return text.replaceAll(/[^\w-]/g, '-');
}
