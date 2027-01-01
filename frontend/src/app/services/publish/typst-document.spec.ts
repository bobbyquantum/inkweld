import { describe, expect, it } from 'vitest';

import { type DocumentNode } from './document-node';
import { type PdfImageAsset } from './pdf-image-assets';
import { typstDocument } from './typst-document';

type Inline = DocumentNode | string;

const node = (
  type: string,
  content: Inline[] = [],
  attrs?: Record<string, unknown>
): DocumentNode => ({
  type,
  attrs,
  content: content.map(child =>
    typeof child === 'string' ? { type: 'text', text: child } : child
  ),
});
const p = (...content: Inline[]) => node('paragraph', content);
const styled = (text: string, ...types: string[]): DocumentNode => ({
  type: 'text',
  text,
  marks: types.map(type => ({ type })),
});
const linked = (text: string, href: string, ...types: string[]) => ({
  type: 'text',
  text,
  marks: [{ type: 'link', attrs: { href } }, ...types.map(type => ({ type }))],
});
const image = (src: string, attrs = {}) => node('image', [], { src, ...attrs });
const mention = (displayText?: unknown, ...types: string[]) => ({
  type: 'elementRef',
  attrs: { elementId: 'e1', displayText },
  marks: types.map(type => ({ type })),
});
const br = node('hard_break');

const PICTURES = new Map<string, PdfImageAsset>([
  ['media:wood', { path: '/i/wood.jpg', width: 800, height: 800 }],
  ['media:icon', { path: '/i/icon.png', width: 24, height: 24 }],
]);
const WOOD = '#doc-picture("/i/wood.jpg", width: 600pt, most: 70%)';
const ICON = '#box(image("/i/icon.png", width: 18pt));';

const typst = (...content: DocumentNode[]) =>
  typstDocument(content, src => PICTURES.get(src));

describe('typstDocument', () => {
  it('takes a document or the list of its blocks', () => {
    const blocks = [p('One'), p('Two')];
    expect(typst(...blocks)).toBe('One\n\nTwo');
    expect(typstDocument(node('doc', blocks), () => undefined)).toBe(
      'One\n\nTwo'
    );
    expect(typstDocument(null, () => undefined)).toBe('');
  });

  describe('text', () => {
    it.each<[string, Inline[], string]>([
      ['a date at the start', ['12. March 1945'], String.raw`12\. March 1945`],
      ['line breaks', ['Roses', br, 'violets'], String.raw`Roses \ violets`],
      ['an empty line in it', ['a', br, br, 'b'], String.raw`a \  \ b`],
      [
        'a word that is partly italic',
        [styled('re', 'em'), 'write'],
        '#emph[re];write',
      ],
      [
        'a bracket behind a style',
        [styled('Titanic', 'strong'), '(1912)'],
        '#strong[Titanic];(1912)',
      ],
      [
        'every style that a book has',
        ['s', 'u', 'sup', 'sub'].map(type => styled(type, type)),
        '#strike[s];#underline[u];#super[sup];#sub[sub];',
      ],
      [
        'several styles',
        [styled('both', 'em', 'strong')],
        '#strong[#emph[both];];',
      ],
      [
        'code as it is, with its other styles',
        [styled('a/b "c"', 'code', 'strong')],
        String.raw`#strong[#raw("a/b \"c\"");];`,
      ],
      ['a mention', ['by ', mention('Ada'), "'s oar"], "by Ada's oar"],
      ['a mention in bold', [mention('Ada', 'strong')], '#strong[Ada];'],
      ['a mention without a name', ['by ', mention(), mention(5)], 'by '],
    ])('prints %s', (_, content, markup) => {
      expect(typst(p(...content))).toBe(markup);
    });

    it('joins texts that differ only in what is not printed', () => {
      expect(
        typst(
          p('was', styled('-', 'comment'), '? ', styled('19', 'text_color')),
          p(styled('12', 'auto_review'), '. March')
        )
      ).toBe(String.raw`was\-? 19` + '\n\n' + String.raw`12\. March`);
    });

    it.each([
      [
        'a web address',
        linked('here', 'https://a.org/"b"'),
        String.raw`#link("https://a.org/\"b\"")[here];`,
      ],
      [
        'one in bold',
        linked('here', 'https://a.org', 'strong'),
        '#link("https://a.org")[#strong[here];];',
      ],
      ['a script', linked('here', 'javascript:alert(1)'), 'here'],
      ['a place in the project', linked('here', '/ann/novel'), 'here'],
    ])('keeps a link only to %s', (_, link, markup) => {
      expect(typst(p(link, '(x)'))).toBe(`${markup}(x)`);
    });

    it('leaves places to divide a word out of a link', () => {
      const words = 'Donau\u00ADdampf\u00AD';
      expect(typst(p(linked(words, 'https://a.org'), words))).toBe(
        `#link("https://a.org")[Donaudampf];${words}`
      );
    });
  });

  describe('paragraphs', () => {
    it.each([
      ['left', '#doc-aligned(left)[Text]'],
      ['center', '#doc-aligned(center)[Text]'],
      ['right', '#doc-aligned(right)[Text]'],
      ['end', '#doc-aligned(right)[Text]'],
      ['justify', '#par(justify: true)[Text]'],
      ['start', 'Text'],
      [null, 'Text'],
      ['center)[]#panic("x")', 'Text'],
    ])('aligned %s', (align, markup) => {
      expect(typst(node('paragraph', ['Text'], { align }))).toBe(markup);
    });

    it('sets neighbours with the same indent off together', () => {
      const indented = (text: string, indent: unknown) =>
        node('paragraph', [text], { indent });
      expect(
        typst(
          indented('a', 0),
          indented('b', 1),
          indented('c', 1),
          indented('d', 3),
          indented('e', 99),
          indented('f', 'x')
        )
      ).toBe(
        'a\n\n#pad(left: 2em)[b\n\nc]\n\n#pad(left: 6em)[d]\n\n' +
          '#pad(left: 16em)[e]\n\nf'
      );
    });

    it('makes one gap of the empty lines between two blocks', () => {
      expect(typst(p('a'), p(br), p(br, ' ', br), p('b'), p('c'))).toBe(
        'a\n\n#empty-lines(3)\n\nb\n\nc'
      );
    });

    it('prints no gap and no block for paragraphs without anything', () => {
      const heading = node('heading', [br]);
      expect(typst(p('a'), p(), p(' '), heading, p('b'), p(br))).toBe('a\n\nb');
    });

    it('keeps the height of a line that holds a no-break space', () => {
      expect(typst(p('a'), p('\u00A0'), p('b'))).toBe('a\n\n\u00A0\n\nb');
    });
  });

  describe('texts that run the other way', () => {
    const rtl = (block: DocumentNode, attrs = {}): DocumentNode => ({
      ...block,
      attrs,
      dir: 'rtl',
    });
    const ltr = (block: DocumentNode, attrs = {}): DocumentNode => ({
      ...block,
      attrs,
      dir: 'ltr',
    });
    /** The markup of a document in a book that runs from right to left. */
    const inRtlBook = (...content: DocumentNode[]) =>
      typstDocument(content, src => PICTURES.get(src), 1, 'rtl');

    it('are turned together where they are neighbours', () => {
      expect(typst(p('a'), rtl(p('ב')), rtl(p('ג')), p('d'), rtl(p('ה')))).toBe(
        'a\n\n#turned(rtl)[ב\n\nג]\n\nd\n\n#turned(rtl)[ה]'
      );
      expect(inRtlBook(p('א'), ltr(p('b')))).toBe('א\n\n#turned(ltr)[b]');
    });

    it('leave the empty lines between them to the book', () => {
      expect(typst(rtl(p('א')), p(br), rtl(p('ב')))).toBe(
        '#turned(rtl)[א]\n\n#empty-lines(1)\n\n#turned(rtl)[ב]'
      );
    });

    it('are indented on the side where their lines begin', () => {
      const indent = { indent: 1 };

      expect(typst(rtl(p('א'), indent))).toBe(
        '#turned(rtl)[#pad(right: 2em)[א]]'
      );
      expect(inRtlBook(node('paragraph', ['א'], indent))).toBe(
        '#pad(right: 2em)[א]'
      );
      expect(inRtlBook(ltr(p('b'), indent))).toBe(
        '#turned(ltr)[#pad(left: 2em)[b]]'
      );
    });

    it('say where their lines begin when they are aligned', () => {
      const align = { align: 'left' };

      expect(typst(rtl(p('א'), align))).toBe(
        '#turned(rtl)[#doc-aligned(left, begins: right)[א]]'
      );
      expect(inRtlBook(ltr(p('b'), align))).toBe(
        '#turned(ltr)[#doc-aligned(left)[b]]'
      );
    });

    it('bring what they hold along', () => {
      const quotation = node('blockquote', [
        p('א'),
        node('paragraph', ['ב'], { indent: 1 }),
        ltr(p('c')),
      ]);

      expect(typst(rtl(quotation))).toBe(
        '#turned(rtl)[#doc-blockquote(begins: right)[א\n\n#pad(right: 2em)[ב]\n\n' +
          '#turned(ltr)[c]]]'
      );
    });

    it('stay in their place in a heading or a list, line by line', () => {
      const content = ['א!', br, br, styled('ב', 'em'), ' (1)'];
      const lines = String.raw`${'\u2067'}א!${'\u2069'} \  \ ${'\u2067'}#emph[ב]; (1)${'\u2069'}`;
      const line = (type: string): DocumentNode => ({
        ...node(type, content),
        textDir: 'rtl',
      });

      expect(typst(line('heading'))).toBe(`#doc-heading-1[${lines}]`);
      expect(
        typst(node('bullet_list', [node('list_item', [line('paragraph')])]))
      ).toBe(`#list([${lines}])`);
      expect(typst({ ...p('b.'), textDir: 'ltr' })).toBe('\u2066b.\u2069');
    });
  });

  describe('headings', () => {
    it.each([
      [1, 1, '#doc-heading-1[A]'],
      [6, 1, '#doc-heading-6[A]'],
      // The heading that a chapter begins with is its title.
      [1, 0, '#doc-heading-1(level: 1)[A]'],
      [2, -1, '#doc-heading-2(level: 1)[A]'],
      [4, -1, '#doc-heading-4(level: 3)[A]'],
      // There are six levels, as on a web page.
      [1, -2, '#doc-heading-1(level: 1)[A]'],
      [5, 3, '#doc-heading-5[A]'],
    ])(
      'of level %s stand %s levels lower among those of the book',
      (level, shift, expected) => {
        const heading = node('heading', ['A'], { level });

        expect(typstDocument([heading], () => undefined, shift)).toBe(expected);
      }
    );

    it('say both how they are aligned and where they stand', () => {
      const heading = node('heading', ['A'], { level: 1, align: 'right' });

      expect(typstDocument([heading], () => undefined, 0)).toBe(
        '#doc-heading-1(side: right, level: 1)[A]'
      );
    });

    it.each<[string, DocumentNode, string]>([
      ['a level', node('heading', ['A'], { level: 2 }), '#doc-heading-2[A]'],
      ['no level', node('heading', ['A']), '#doc-heading-1[A]'],
      [
        'a deep level',
        node('heading', ['A'], { level: 9 }),
        '#doc-heading-6[A]',
      ],
      [
        'a side',
        node('heading', ['A'], { level: 1, align: 'center' }),
        '#doc-heading-1(side: center)[A]',
      ],
      [
        'justified lines',
        node('heading', ['A'], { level: 1, align: 'justify' }),
        '#doc-heading-1[A]',
      ],
      [
        'styles and a line break',
        node('heading', ['Part ', styled('One', 'em'), br, '2. Night']),
        String.raw`#doc-heading-1[Part #emph[One]; \ 2\. Night]`,
      ],
      [
        'a large picture, which stands below it',
        node('heading', ['The ', image('media:wood'), 'wood']),
        String.raw`#doc-heading-1[The  \ wood]` + `\n\n${WOOD}`,
      ],
      ['only a picture', node('heading', [image('media:wood')]), WOOD],
      ['nothing', node('heading', [' ']), ''],
    ])('with %s', (_, heading, markup) => {
      expect(typst(heading)).toBe(markup);
    });
  });

  describe('pictures', () => {
    it.each<[string, Inline[], string]>([
      ['alone', [image('media:wood')], WOOD],
      [
        'a small one alone',
        [' ', image('media:icon')],
        '#doc-picture("/i/icon.png", width: 18pt, most: 70%)',
      ],
      [
        'a small one in the text',
        ['Her seal ', image('media:icon'), '(in wax)'],
        `Her seal ${ICON}(in wax)`,
      ],
      [
        'two small ones',
        [image('media:icon'), ' ', image('media:icon')],
        `#doc-aligned(center)[${ICON} ${ICON}]`,
      ],
      [
        'a large one in the text',
        ['Before ', image('media:wood'), ' behind it'],
        `Before \n\n${WOOD}\n\n behind it`,
      ],
      [
        'line breaks around a large one',
        ['Before', br, image('media:wood'), br, ' ', br, 'behind'],
        String.raw`Before \ ` + `\n\n${WOOD}\n\nbehind`,
      ],
      ['one that is not there', ['Before', image('media:gone')], 'Before'],
      ['only one that is not there', [image('media:gone')], ''],
    ])('%s', (_, content, markup) => {
      expect(typst(p(...content))).toBe(markup);
    });

    it('stand on the side of their paragraph, else in the middle', () => {
      const aligned = (align: string, ...content: Inline[]) =>
        typst(node('paragraph', content, { align }));

      expect(aligned('right', image('media:wood'))).toBe(
        WOOD.replace(')', ', side: right)')
      );
      expect(aligned('justify', image('media:wood'))).toBe(WOOD);
      expect(aligned('left', 'By her: ', image('media:wood'))).toBe(
        `#doc-aligned(left)[By her: ]\n\n${WOOD.replace(')', ', side: left)')}`
      );
    });
  });

  describe('other blocks', () => {
    const item = (...content: DocumentNode[]) => node('list_item', content);

    it.each<[string, DocumentNode, string]>([
      [
        'a quotation with paragraphs',
        node('blockquote', [p('a'), p(br), p('b')]),
        '#doc-blockquote[a\n\n#empty-lines(1)\n\nb]',
      ],
      ['an empty quotation', node('blockquote', [p()]), ''],
      [
        'an indented quotation',
        node('blockquote', [p('a')], { indent: 1 }),
        '#pad(left: 2em)[#doc-blockquote[a]]',
      ],
      [
        'a list in a list',
        node('bullet_list', [
          item(p('a'), node('bullet_list', [item(p('b'))])),
          item(p('c'), p('d')),
          item(p()),
        ]),
        '#list([a\n\n#list([b])], [c\n\nd], [])',
      ],
      [
        'a numbered list',
        node('ordered_list', [item(p('a')), item(p('b'))], { order: 1 }),
        '#enum([a], [b])',
      ],
      [
        'a numbered list that begins later',
        node('ordered_list', [item(p('a'))], { order: 3 }),
        '#enum(start: 3, [a])',
      ],
      [
        'code with its lines',
        node('code_block', ['let a = "b";\n', '  // *c*'], { language: 'js' }),
        '#doc-code-block("let a = \\"b\\";\n  // *c*")',
      ],
      ['a rule', node('horizontal_rule'), '#doc-rule()'],
      [
        'a block that is not known here',
        node('stage', [node('scene', ['Night. ', styled('Rain', 'em')])]),
        'Night. #emph[Rain];',
      ],
    ])('prints %s', (_, block, markup) => {
      expect(typst(block)).toBe(markup);
    });
  });

  describe('tables', () => {
    const cell = (
      content: Inline | DocumentNode[],
      attrs?: Record<string, unknown>
    ) =>
      node(
        'table_cell',
        Array.isArray(content) ? content : [p(content)],
        attrs
      );
    const header = (text: string, attrs?: Record<string, unknown>) =>
      node('table_header', [p(text)], attrs);
    const table = (...rows: DocumentNode[][]) =>
      typst(
        node(
          'table',
          rows.map(cells => node('table_row', cells))
        )
      );
    /** The cells of a table, one below the other, and before them its width. */
    const grid = (columns: number, ...cells: string[]) =>
      `#doc-table(\n  ${[columns, ...cells].join(',\n  ')},\n)`;
    /** The cells that come again on every page. */
    const head = (...cells: string[]) =>
      `head: (${cells.map(cell => `\n    ${cell},`).join('')}\n  )`;

    it('prints the names of the columns in bold', () => {
      expect(
        table([header('Name'), header('')], [cell('Ada'), cell('41')])
      ).toBe(grid(2, head('[#strong[Name]]', '[]'), '[Ada]', '[41]'));
    });

    it('takes every row of names at the top for the head', () => {
      expect(
        table(
          [header('Name', { rowspan: 2 }), header('Home', { colspan: 2 })],
          [header('Town'), header('Street')],
          [header('Ada'), cell('London'), cell('Mews')]
        )
      ).toBe(
        grid(
          3,
          head(
            'table.cell(rowspan: 2)[#strong[Name]]',
            'table.cell(colspan: 2)[#strong[Home]]',
            '[#strong[Town]]',
            '[#strong[Street]]'
          ),
          '[#strong[Ada]]',
          '[London]',
          '[Mews]'
        )
      );
    });

    it.each<[string, DocumentNode[][]]>([
      ['a column of names', [[header('Name'), cell('Ada')]]],
      ['nothing but names', [[header('Ada')], [header('Ben')]]],
      ['a row without cells', [[], [cell('a')]]],
      [
        'a name that stands beside the rows below',
        [[header('A', { rowspan: 2 }), header('B')], [cell('c')], [cell('d')]],
      ],
    ])('makes no head of %s', (_, rows) => {
      expect(table(...rows)).not.toContain('head:');
    });

    it('prints every row of a table that holds nothing but names', () => {
      expect(table([header('Ada')], [header('Ben')])).toBe(
        grid(1, '[#strong[Ada]]', '[#strong[Ben]]')
      );
    });

    it('ends the head above a name that reaches into the rows below', () => {
      expect(
        table(
          [header('A'), header('B')],
          [header('C', { rowspan: 2 }), header('D')],
          [cell('e')]
        )
      ).toContain(head('[#strong[A]]', '[#strong[B]]'));
    });

    it('keeps paragraphs, lists and the side of a cell', () => {
      const list = node('bullet_list', [node('list_item', [p('b')])]);
      expect(
        table([
          cell([p('a'), list], { align: 'right' }),
          cell('c', { align: 'start' }),
          cell('d', { align: 'justify' }),
        ])
      ).toBe(
        grid(3, 'table.cell(align: right)[a\n\n#list([b])]', '[c]', '[d]')
      );
    });

    it('keeps cells that are merged across columns and rows', () => {
      expect(
        table(
          [header('A', { rowspan: 2 }), header('B', { colspan: 2 })],
          [cell('c'), cell('d')],
          [cell('e'), cell('f', { colspan: 2, rowspan: 2, align: 'center' })],
          [cell('g')]
        )
      ).toBe(
        grid(
          3,
          'table.cell(rowspan: 2)[#strong[A]]',
          'table.cell(colspan: 2)[#strong[B]]',
          '[c]',
          '[d]',
          '[e]',
          'table.cell(colspan: 2, rowspan: 2, align: center)[f]',
          '[g]'
        )
      );
    });

    it('fills a row that is too short', () => {
      expect(table([cell('a'), cell('b')], [cell('c')], [], [cell('d')])).toBe(
        grid(2, '[a]', '[b]', '[c]', '[]', '[]', '[]', '[d]', '[]')
      );
    });

    it('puts a cell beside the one that reaches down from above', () => {
      expect(
        table(
          [cell('a', { rowspan: 2 }), cell('b')],
          [cell('c', { colspan: 2 })]
        )
      ).toBe(
        grid(
          3,
          'table.cell(rowspan: 2)[a]',
          '[b]',
          '[]',
          'table.cell(colspan: 2)[c]'
        )
      );
    });

    it('never puts two cells in one place, nor one below the last row', () => {
      expect(
        table(
          [cell('a'), cell('b', { rowspan: 9 }), cell('c')],
          [cell('d', { colspan: 3 }), cell('e')]
        )
      ).toBe(grid(3, '[a]', 'table.cell(rowspan: 2)[b]', '[c]', '[d]', '[e]'));
    });

    it('takes a merge across thousands of columns for a broken table', () => {
      expect(table([cell('a', { colspan: 10_000 })])).toBe(
        grid(64, 'table.cell(colspan: 64)[a]')
      );
    });

    it('gives a picture the room of its cell', () => {
      expect(table([cell(image('media:wood'))])).toBe(
        grid(1, `[${WOOD.replace('70%', '100%')}]`)
      );
    });

    it('prints nothing for a table without cells', () => {
      expect(table()).toBe('');
      expect(table([], [])).toBe('');
    });
  });
});
