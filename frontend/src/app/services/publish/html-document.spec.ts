import { describe, expect, it } from 'vitest';

import {
  br,
  cell,
  header,
  image,
  type Inline,
  item,
  linked,
  mention,
  node,
  p,
  styled,
  table,
} from '../../../testing/document-nodes';
import { type DocumentNode } from './document-node';
import { type HtmlBook, htmlDocument } from './html-document';

const PICTURES = new Map([['media:wood', 'wood.jpg']]);
const WOOD = '<img class="ink-doc-image" src="wood.jpg" alt="" />';

const bookOf = (
  kind: HtmlBook['kind'],
  elements: Record<string, string> = {}
): HtmlBook => ({
  kind,
  picture: src => PICTURES.get(src),
  element: id => elements[id],
  anchor: (level, text) => `h${level} "${text}"`,
});

const web = (...content: DocumentNode[]) =>
  htmlDocument(content, bookOf('web'));
const ebook = (...content: DocumentNode[]) =>
  htmlDocument(content, bookOf('ebook'));

/** A paragraph of a book, around what stands in it. */
const paragraph = (inner: string, more = '') =>
  `<p class="ink-doc-paragraph${more}">${inner}</p>`;

const colored = (
  type: 'text_color' | 'text_background_color',
  value: unknown
): DocumentNode => {
  const name = type === 'text_color' ? 'color' : 'backgroundColor';
  return { ...styled('lit'), marks: [{ type, attrs: { [name]: value } }] };
};

describe('htmlDocument', () => {
  it('takes a document or the list of its blocks', () => {
    const blocks = [p('One'), p('Two')];
    const html = paragraph('One') + paragraph('Two');

    expect(ebook(...blocks)).toBe(html);
    expect(htmlDocument(node('doc', blocks), bookOf('ebook'))).toBe(html);
    expect(htmlDocument(null, bookOf('ebook'))).toBe('');
  });

  describe('text', () => {
    it.each<[string, Inline[], string]>([
      [
        'signs that HTML keeps for itself',
        ['<script>"a" & \'b\'</script>'],
        '&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;',
      ],
      ['line breaks', ['Roses', br, 'violets'], 'Roses<br />violets'],
      [
        'a line break within a style',
        [
          styled('a', 'em'),
          { ...br, marks: [{ type: 'em' }] },
          styled('b', 'em'),
        ],
        '<em class="ink-mark-italic">a<br />b</em>',
      ],
      [
        'every style that a book has',
        ['em', 'strong', 'code', 'u', 's', 'sup', 'sub'].map(type =>
          styled(type, type)
        ),
        '<em class="ink-mark-italic">em</em>' +
          '<strong class="ink-mark-bold">strong</strong>' +
          '<code class="ink-mark-code">code</code>' +
          '<u class="ink-mark-underline">u</u>' +
          '<s class="ink-mark-strike">s</s>' +
          '<sup class="ink-mark-superscript">sup</sup>' +
          '<sub class="ink-mark-subscript">sub</sub>',
      ],
      ['a style that is not known here', [styled('a', 'blinking')], 'a'],
      ['a mention', ['by ', mention('Ada <3')], 'by Ada &lt;3'],
      [
        'a mention in bold',
        [mention('Ada', 'strong')],
        '<strong class="ink-mark-bold">Ada</strong>',
      ],
      [
        'a mention without a name',
        ['by ', mention(), mention(5), mention('', 'strong')],
        'by ',
      ],
      [
        'what stands in something that is not known here',
        ['a', node('footnote', [styled('b', 'em')])],
        'a<em class="ink-mark-italic">b</em>',
      ],
    ])('prints %s', (_, content, inner) => {
      expect(ebook(p(...content))).toBe(paragraph(inner));
    });

    it('puts styles around each other as the editor does', () => {
      const both =
        '<em class="ink-mark-italic"><strong class="ink-mark-bold">both</strong></em>';

      expect(ebook(p(styled('both', 'strong', 'em')))).toBe(paragraph(both));
      expect(ebook(p(styled('both', 'em', 'strong')))).toBe(paragraph(both));
    });

    it('writes a style once around neighbours that have it', () => {
      expect(
        ebook(
          p(
            styled('No, ', 'em'),
            styled('never', 'strong', 'em'),
            styled('!', 'em', 'comment'),
            styled(' He', 'comment'),
            ' left.'
          )
        )
      ).toBe(
        paragraph(
          '<em class="ink-mark-italic">No, <strong class="ink-mark-bold">never</strong>!</em> He left.'
        )
      );
    });

    it.each([
      ['#FF0000', '#FF0000'],
      [' rgb(255, 255, 0) ', 'rgb(255, 255, 0)'],
    ])('keeps the colour %s', (value, color) => {
      expect(
        ebook(
          p(
            colored('text_color', value),
            colored('text_background_color', value)
          )
        )
      ).toBe(
        paragraph(
          `<span class="ink-mark-color" style="color: ${color};">lit</span>` +
            `<span class="ink-mark-highlight" style="background-color: ${color};">lit</span>`
        )
      );
    });

    it.each(['red; background: url(x)', '', undefined, 7])(
      'leaves out %o, which is no colour',
      value => {
        expect(ebook(p(colored('text_color', value)))).toBe(paragraph('lit'));
      }
    );
  });

  describe('links', () => {
    const text = p(
      linked('site', 'www.a.org/?a&b'),
      ', ',
      linked('mail', 'mailto:a@a.org'),
      ', ',
      linked('above', '#top'),
      ', ',
      linked('9 p.m.', 'p.m.'),
      ', ',
      linked('run', 'javascript:alert(1)')
    );

    it('lead from a web page to other pages, and to a place on it', () => {
      expect(web(text)).toBe(
        paragraph(
          '<a class="ink-mark-link" href="https://www.a.org/?a&amp;b" rel="noopener noreferrer" target="_blank">site</a>, ' +
            '<a class="ink-mark-link" href="mailto:a@a.org">mail</a>, ' +
            '<a class="ink-mark-link" href="#top">above</a>, 9 p.m., run'
        )
      );
    });

    it('lead out of an e-book, but to no place beside it', () => {
      expect(ebook(text)).toBe(
        paragraph(
          '<a class="ink-mark-link" href="https://www.a.org/?a&amp;b">site</a>, ' +
            '<a class="ink-mark-link" href="mailto:a@a.org">mail</a>, above, 9 p.m., run'
        )
      );
    });

    it('stay in one piece when a word in them has a style of its own', () => {
      expect(
        ebook(
          p(
            linked('the ', 'https://a.org'),
            linked('whole', 'https://a.org', 'em'),
            linked(' story', 'https://a.org'),
            linked('!', 'https://b.org')
          )
        )
      ).toBe(
        paragraph(
          '<a class="ink-mark-link" href="https://a.org">the <em class="ink-mark-italic">whole</em> story</a>' +
            '<a class="ink-mark-link" href="https://b.org">!</a>'
        )
      );
    });

    it('lead from a mention to the element, if the book has it', () => {
      const linkedMention = {
        ...mention('Ada & Bo'),
        marks: [
          { type: 'em' },
          { type: 'link', attrs: { href: 'https://a.org' } },
        ],
      };
      const book = bookOf('ebook', { e1: 'ada.html?a&b' });

      expect(htmlDocument([p(linkedMention)], book)).toBe(
        paragraph(
          '<em class="ink-mark-italic"><a class="ink-mark-link ink-element-ref" href="ada.html?a&amp;b">Ada &amp; Bo</a></em>'
        )
      );
      expect(ebook(p(linkedMention))).toBe(
        paragraph(
          '<a class="ink-mark-link" href="https://a.org"><em class="ink-mark-italic">Ada &amp; Bo</em></a>'
        )
      );
    });
  });

  describe('paragraphs', () => {
    it.each<[Record<string, unknown>, string]>([
      [{ align: 'center' }, ' ink-doc-align-center'],
      [
        { align: 'justify', indent: 2 },
        ' ink-doc-align-justify ink-doc-indent-2',
      ],
      [{ align: 'start', indent: 0 }, ''],
      [{ indent: 40 }, ' ink-doc-indent-8'],
      [{ align: 'left; color: red', indent: '1;' }, ''],
    ])('with %o', (attrs, classes) => {
      expect(ebook(node('paragraph', ['a'], attrs))).toBe(
        paragraph('a', classes)
      );
    });

    it('keep the empty line between two scenes, and no others', () => {
      expect(ebook(p(), p('Night.'), p(), p('Morning.'), p(' '), p())).toBe(
        paragraph('Night.') + paragraph('<br />') + paragraph('Morning.')
      );
    });

    it('are made of what stands on its own', () => {
      expect(ebook(styled('a', 'em'), node('scene', ['b ', styled('c')]))).toBe(
        paragraph('<em class="ink-mark-italic">a</em>') + paragraph('b c')
      );
      expect(ebook(node('stage', [node('scene', [p('Night.')])]))).toBe(
        paragraph('Night.')
      );
    });
  });

  it('says which way a text runs that differs from the book', () => {
    const turned: DocumentNode = { ...p('א'), dir: 'rtl' };
    const inside: DocumentNode = { ...p('ב!', br, 'ג'), textDir: 'rtl' };

    expect(ebook(turned)).toBe('<p class="ink-doc-paragraph" dir="rtl">א</p>');
    expect(ebook(node('bullet_list', [item(inside)]))).toBe(
      '<ul class="ink-doc-bullet-list"><li class="ink-doc-list-item">' +
        paragraph('<span dir="rtl">ב!<br />ג</span>') +
        '</li></ul>'
    );
  });

  it.each<[string, DocumentNode, string]>([
    ['heading', node('heading', ['א'], { level: 2 }), 'h2'],
    ['quotation', node('blockquote', [p('א')]), 'blockquote'],
    ['list', node('bullet_list', [item(p('א'))]), 'ul'],
    ['numbered list', node('ordered_list', [item(p('א'))]), 'ol'],
    ['piece of code', node('code_block', ['א']), 'pre'],
    ['table', table([cell('א')]), 'table'],
  ])('turns a %s that runs the other way', (_, block, name) => {
    const first = new RegExp(`^<${name} [^>]*dir="rtl">`);

    expect(ebook({ ...block, dir: 'rtl' })).toMatch(first);
    expect(ebook(block)).not.toContain('dir=');
  });

  it('turns an item of a list and a cell of a table on its own', () => {
    const turned = (block: DocumentNode): DocumentNode => ({
      ...block,
      dir: 'rtl',
    });

    expect(ebook(node('bullet_list', [turned(item(p('א')))]))).toContain(
      '<ul class="ink-doc-bullet-list"><li class="ink-doc-list-item" dir="rtl">'
    );
    expect(ebook(table([turned(cell('א')), turned(header('ב'))]))).toMatch(
      /<td [^>]*dir="rtl">.*<th [^>]*dir="rtl">/
    );
  });

  it('moves a quotation that runs the other way in from its own side', () => {
    const quotation = node('blockquote', [p('א')], { indent: 1 });
    expect(ebook({ ...quotation, dir: 'rtl' })).toBe(
      '<div class="ink-doc-indent-1" dir="rtl">' +
        `<blockquote class="ink-doc-blockquote" dir="rtl">${paragraph('א')}</blockquote></div>`
    );
  });

  describe('headings', () => {
    it.each<[string, DocumentNode, string]>([
      [
        'an anchor',
        node('heading', ['The ', mention('Ada'), br, styled('Two', 'em')], {
          level: 2,
        }),
        '<h2 class="ink-doc-heading-2" id="h2 &quot;The Ada Two&quot;">The Ada<br /><em class="ink-mark-italic">Two</em></h2>',
      ],
      [
        'a side and an indent',
        node('heading', ['A'], { level: 3, align: 'right', indent: 1 }),
        '<h3 class="ink-doc-heading-3 ink-doc-align-right ink-doc-indent-1" id="h3 &quot;A&quot;">A</h3>',
      ],
      [
        'a level that there is not',
        node('heading', ['A'], { level: 9 }),
        '<h6 class="ink-doc-heading-6" id="h6 &quot;A&quot;">A</h6>',
      ],
      ['nothing in it', node('heading', [' ']), ''],
    ])('with %s', (_, block, html) => {
      expect(ebook(block)).toBe(html);
    });
  });

  describe('pictures', () => {
    it.each<[string, Inline[], string]>([
      ['alone', [image('media:wood')], paragraph(WOOD, ' ink-doc-pictures')],
      [
        'below each other',
        [image('media:wood'), br, ' ', image('media:wood')],
        paragraph(`${WOOD}<br /> ${WOOD}`, ' ink-doc-pictures'),
      ],
      [
        'in a line of text',
        ['The ', image('media:wood')],
        paragraph(`The ${WOOD}`),
      ],
    ])('stand %s', (_, content, html) => {
      expect(ebook(p(...content))).toBe(html);
    });

    it('stand on the side of their paragraph', () => {
      const right = node('paragraph', [image('media:wood')], {
        align: 'right',
      });
      expect(ebook(right)).toBe(
        paragraph(WOOD, ' ink-doc-pictures ink-doc-align-right')
      );
    });

    it('have the width that their writer gave them, and their texts', () => {
      const picture = image('media:wood', {
        alt: 'A "wood"',
        title: 'North & south',
        width: '296.6px',
      });
      const html =
        '<img class="ink-doc-image" src="wood.jpg" alt="A &quot;wood&quot;" title="North &amp; south" width="297"';

      expect(ebook(picture)).toBe(paragraph(`${html} />`, ' ink-doc-pictures'));
      expect(web(picture)).toBe(
        paragraph(`${html} loading="lazy" />`, ' ink-doc-pictures')
      );
    });

    it.each([
      [image('media:gone', { alt: 'A <map>' }), ': A &lt;map&gt;'],
      [image('javascript:alert(1)'), ''],
      [node('image'), ''],
    ])('leave a note where they are missing', (picture, name) => {
      expect(ebook(p('The ', picture))).toBe(
        paragraph(
          `The <span class="ink-doc-image-missing">[Image unavailable${name}]</span>`
        )
      );
    });
  });

  describe('other blocks', () => {
    const line = (inner: string) =>
      `<li class="ink-doc-list-item">${inner}</li>`;

    it.each<[string, DocumentNode, string]>([
      [
        'a quotation',
        node('blockquote', [p('a'), p('b')]),
        `<blockquote class="ink-doc-blockquote">${paragraph('a')}${paragraph('b')}</blockquote>`,
      ],
      ['an empty quotation', node('blockquote', [p()]), ''],
      [
        // Both indents add up: that of the style, and that of the writer.
        'an indented quotation',
        node('blockquote', [p('a')], { indent: 1 }),
        `<div class="ink-doc-indent-1"><blockquote class="ink-doc-blockquote">${paragraph('a')}</blockquote></div>`,
      ],
      [
        'a list in a list',
        node('bullet_list', [
          item(p('a'), node('bullet_list', [item(p('b'))])),
          item(p()),
        ]),
        '<ul class="ink-doc-bullet-list">' +
          line(
            `${paragraph('a')}<ul class="ink-doc-bullet-list">${line(paragraph('b'))}</ul>`
          ) +
          line('') +
          '</ul>',
      ],
      [
        'a numbered list',
        node('ordered_list', [item(p('a'))], { order: 1 }),
        `<ol class="ink-doc-ordered-list">${line(paragraph('a'))}</ol>`,
      ],
      [
        'a numbered list that begins later',
        node('ordered_list', [item(p('a'))], { order: 4 }),
        `<ol class="ink-doc-ordered-list" start="4">${line(paragraph('a'))}</ol>`,
      ],
      ['a list without items', node('bullet_list'), ''],
      [
        'code with its lines',
        node('code_block', ['a < b;\n', '  // "c"']),
        '<pre class="ink-doc-code-block"><code>a &lt; b;\n  // &quot;c&quot;</code></pre>',
      ],
      ['no code', node('code_block', ['\n']), ''],
      [
        'a rule',
        node('horizontal_rule'),
        '<hr class="ink-doc-horizontal-rule" />',
      ],
    ])('prints %s', (_, block, html) => {
      expect(ebook(block)).toBe(html);
    });
  });

  describe('tables', () => {
    const row = (...cells: string[]) =>
      `<tr class="ink-doc-table-row">${cells.join('')}</tr>`;
    const th = (inner: string, more = '') =>
      `<th class="ink-doc-table-header"${more}>${paragraph(inner)}</th>`;
    const td = (inner: string, more = '') =>
      `<td class="ink-doc-table-cell"${more}>${paragraph(inner)}</td>`;
    const ages = table(
      [header('Name'), header('Age')],
      [cell('Ada'), cell('41')]
    );
    const html =
      `<table class="ink-doc-table"><thead>${row(th('Name'), th('Age'))}</thead>` +
      `<tbody>${row(td('Ada'), td('41'))}</tbody></table>`;

    it('have a head and a body', () => {
      expect(ebook(ages)).toBe(html);
    });

    it('can be moved sideways on a web page', () => {
      expect(web(ages)).toBe(`<div class="ink-doc-table-box">${html}</div>`);
    });

    it('keep cells that are merged across columns and rows', () => {
      expect(
        ebook(
          table(
            [header('A', { rowspan: 2 }), header('B', { colspan: 2 })],
            [cell('c'), cell('d')]
          )
        )
      ).toBe(
        '<table class="ink-doc-table"><tbody>' +
          row(th('A', ' rowspan="2"'), th('B', ' colspan="2"')) +
          row(td('c'), td('d')) +
          '</tbody></table>'
      );
    });

    it('keep the side of a cell, and all that stands in it', () => {
      const list = node('bullet_list', [item(p('b'))]);

      expect(
        ebook(
          table([
            cell([p('a'), list], { align: 'right' }),
            cell('c', { align: 'justify; color: red' }),
          ])
        )
      ).toBe(
        '<table class="ink-doc-table"><tbody>' +
          row(
            `<td class="ink-doc-table-cell ink-doc-align-right">${paragraph('a')}${ebook(list)}</td>`,
            td('c')
          ) +
          '</tbody></table>'
      );
    });

    it('are left out when they have no cells', () => {
      expect(web(table(), table([], []))).toBe('');
    });
  });
});
