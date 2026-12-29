import { describe, expect, it } from 'vitest';

import { cssSafe, type EntryBook, fieldsHtml } from './html-entry';
import { type RenderedWorldbuildingField } from './worldbuilding-publish-renderer.service';

const field = (
  displayValue: string,
  more: Partial<RenderedWorldbuildingField> = {}
): RenderedWorldbuildingField => ({
  key: 'notes',
  label: 'Notes',
  rawValue: displayValue,
  displayValue,
  type: 'text',
  ...more,
});

const PLACES: Record<string, string> = { tom: 'tom.html?a&b' };

/** The markup of the fields, without the list around them. */
const fields = (
  list: RenderedWorldbuildingField[],
  direction: EntryBook['direction'] = 'ltr'
) => {
  const book: EntryBook = { direction, element: id => PLACES[id] };
  const [begin, ...items] = fieldsHtml(list, book).split('\n');
  expect(begin).toBe('<dl class="ink-wb-fields">');
  expect(items.pop()).toBe('</dl>');
  return items;
};

/** What a book shows as the value of a field. */
const valueOf = (
  only: RenderedWorldbuildingField,
  direction?: EntryBook['direction']
) =>
  /<dd class="ink-wb-field-value">(.*)<\/dd>/.exec(
    fields([only], direction)[0]
  )?.[1];

describe('fieldsHtml', () => {
  it('writes a label and a value for each field', () => {
    expect(
      fields([
        field('Ranger', { label: 'Role & rank' }),
        field('<87>', { type: 'number"x' }),
      ])
    ).toEqual([
      '<div class="ink-wb-field ink-wb-field-type-text">' +
        '<dt class="ink-wb-field-label">Role &amp; rank</dt>' +
        '<dd class="ink-wb-field-value">Ranger</dd></div>',
      '<div class="ink-wb-field ink-wb-field-type-number-x">' +
        '<dt class="ink-wb-field-label">Notes</dt>' +
        '<dd class="ink-wb-field-value">&lt;87&gt;</dd></div>',
    ]);
  });

  it('gives each its columns, and begins a row where the next has no room', () => {
    const classes = (...spans: unknown[]) =>
      fields(spans.map(span => field('1', { span: span as number }))).map(
        html => /field-type-text ?([^"]*)"/.exec(html)?.[1]
      );

    expect(classes(8, 6, 12)).toEqual([
      'ink-wb-span-8',
      'ink-wb-span-6 ink-wb-row-start',
      'ink-wb-span-12',
    ]);
    expect(classes(undefined, 0, -3, 13, 2.5, '4" x="').join('')).toBe('');
  });

  it('writes a long text as paragraphs and lists', () => {
    const notes = 'Amphibious. Breathes air and water.\n- wet\n- cold\nThe end';

    expect(valueOf(field(notes, { type: 'textarea' }))).toBe(
      '<div class="ink-wb-long"><p><strong><em>Amphibious.</em></strong> Breathes air and water.</p>' +
        '<ul><li>wet</li><li>cold</li></ul><p>The end</p></div>'
    );
  });

  it('reads nothing into the text of a field for a few words', () => {
    const html = fields([field('- wet\n- cold')]).join('\n');
    expect(html).toContain('<dd class="ink-wb-field-value">- wet\n- cold</dd>');
  });

  it('writes the name at the beginning of a line as it is', () => {
    expect(
      valueOf(field("Sailor's Curse. Bad luck\nYes", { type: 'textarea' }))
    ).toContain(
      '<p><strong><em>Sailor&#39;s Curse.</em></strong> Bad luck</p>'
    );
  });

  it('leads to the elements that the book holds', () => {
    const links = [
      { id: 'tom', name: 'Tom & Co' },
      { id: 'ann', name: 'Ann' },
    ];
    expect(valueOf(field('Tom & Co, Ann', { links }))).toBe(
      '<a class="ink-mark-link ink-element-ref" href="tom.html?a&amp;b">Tom &amp; Co</a>, Ann'
    );
  });

  it('turns what is written against the book', () => {
    const [html] = fields([field('Ada!', { label: 'שם' })], 'rtl');
    expect(html).toContain('<dt class="ink-wb-field-label">שם</dt>');
    expect(html).toContain('<span dir="ltr">Ada!</span>');

    expect(
      valueOf(field('Ada.\n- Ben\n- תום', { type: 'textarea' }), 'rtl')
    ).toBe(
      '<div class="ink-wb-long"><p dir="ltr">Ada.</p>' +
        '<ul><li><span dir="ltr">Ben</span></li><li>תום</li></ul></div>'
    );
    // The name at the beginning counts too.
    expect(valueOf(field('Salt Walker. ים\nתום', { type: 'textarea' }))).toBe(
      '<div class="ink-wb-long"><p><strong><em>Salt Walker.</em></strong> ים</p>' +
        '<p dir="rtl">תום</p></div>'
    );
  });
});

describe('cssSafe', () => {
  it('leaves nothing that ends a class or an id', () => {
    expect(cssSafe('el_1-a" onclick="x')).toBe('el_1-a--onclick--x');
  });
});
