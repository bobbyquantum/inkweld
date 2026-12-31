// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { linksOf, pasted } from '../../../testing/pasted';
import { cleanPastedHtml } from './pasted-html';

/** Two scenes with an empty line between them. */
const SCENES = 'doc(paragraph("She slept."), paragraph, paragraph("Morning."))';

describe('cleanPastedHtml', () => {
  it.each([
    [
      'a mail program',
      '<div>She slept.</div><div><br></div><div>Morning.</div>',
    ],
    [
      'a page with boxes in boxes',
      '<div><div>She slept.</div></div><div><div><span><br></span></div></div><div>Morning.</div>',
    ],
    [
      'Google Docs',
      '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-0f3a"><p dir="ltr"><span>She slept.</span></p><br /><p dir="ltr"><span>Morning.</span></p></b><br class="Apple-interchange-newline">',
    ],
    [
      'LibreOffice',
      '<p style="margin-bottom: 0cm">She slept.</p>\n<p style="margin-bottom: 0cm"><br/>\n\n</p>\n<p style="margin-bottom: 0cm">Morning.</p>\n',
    ],
    [
      'TextEdit',
      '<p class="p1">She slept.</p>\n<p class="p2"><br></p>\n<p class="p1">Morning.</p>\n',
    ],
    [
      'Word for the web',
      '<div><p><span>She slept.</span><span class="EOP SCXW1">&nbsp;</span></p></div><div><p><span class="EOP SCXW1">&nbsp;</span></p></div><div><p><span>Morning.</span><span class="EOP SCXW1">&nbsp;</span></p></div>',
    ],
    [
      'a page that ends its lines with a line break',
      '<div>She slept.<br></div><div><br></div><div>Morning.<br></div>',
    ],
    [
      'a paragraph that ends with two line breaks',
      '<p>She slept.<br><br></p><p>Morning.</p>',
    ],
    [
      'a paragraph that begins with a line break',
      '<p>She slept.</p><p><br>Morning.</p>',
    ],
  ])('keeps the empty line between two scenes from %s', (_, html) => {
    expect(pasted(html).toString()).toBe(SCENES);
  });

  it.each([
    [
      'several empty lines',
      '<div>a</div><div><br></div><div><br></div><div>b</div>',
      'doc(paragraph("a"), paragraph, paragraph, paragraph("b"))',
    ],
    [
      'line breaks inside a text',
      '<div>The rain<br>has no home<br><br>nor have I</div>',
      'doc(paragraph("The rain", hard_break, "has no home", hard_break, hard_break, "nor have I"))',
    ],
    [
      'a paragraph of two line breaks',
      '<p>a</p><p><br><br></p><p>b</p>',
      'doc(paragraph("a"), paragraph, paragraph, paragraph("b"))',
    ],
    [
      'an empty line that holds a space',
      '<div>a</div><div>&nbsp;<br></div><div>b</div>',
      'doc(paragraph("a"), paragraph("\u00a0"), paragraph("b"))',
    ],
    [
      'an empty line after a box in an inline element',
      '<span><div>a</div></span><br><div>b</div>',
      'doc(paragraph("a"), paragraph, paragraph("b"))',
    ],
    [
      'an empty line after an empty box',
      'a<div></div><br>b',
      'doc(paragraph("a"), paragraph, paragraph("b"))',
    ],
    [
      'an empty line below bold words',
      '<p><b>Night<br><br></b></p><p>b</p>',
      'doc(paragraph(strong("Night")), paragraph, paragraph("b"))',
    ],
    [
      'a line break before bold words',
      '<p>The rain<b><br>has no home</b></p>',
      'doc(paragraph("The rain", hard_break, strong("has no home")))',
    ],
    [
      'a line break behind bold words',
      '<p><b>The rain<br></b>has no home</p>',
      'doc(paragraph(strong("The rain"), hard_break, "has no home"))',
    ],
    [
      'a line break at the end of a heading',
      '<h2>Night<br></h2><p>b</p>',
      'doc(heading("Night"), paragraph("b"))',
    ],
    [
      'an empty line below a heading',
      '<h2>Night<br><br></h2><p>b</p>',
      'doc(heading("Night"), paragraph, paragraph("b"))',
    ],
    [
      'an empty line above a heading',
      '<h2><br>Night</h2>',
      'doc(paragraph, heading("Night"))',
    ],
    [
      'a line break behind a picture',
      '<p><img src="https://a.org/b.png"><br></p>',
      'doc(paragraph(image))',
    ],
    [
      "a line break before a browser's own mark",
      '<!--StartFragment--><p>a<br><!--EndFragment--></p>',
      'doc(paragraph("a"))',
    ],
    [
      'a line break between the points of a list',
      '<ul><li>a<br></li><br><li>b</li></ul>',
      'doc(bullet_list(list_item(paragraph("a")), list_item(paragraph("b"))))',
    ],
    [
      'line breaks in a table',
      '<table><tr><td>a<br></td><td><br></td><td>b<br>c</td></tr></table>',
      'doc(table(table_row(table_cell(paragraph("a")), table_cell(paragraph), table_cell(paragraph("b", hard_break, "c")))))',
    ],
    [
      'line breaks in a block of code',
      '<pre><br>a<br><br>b</pre>',
      String.raw`doc(code_block("\na\n\nb"))`,
    ],
  ])('reads %s', (_, html, chapter) => {
    expect(pasted(html).toString()).toBe(chapter);
  });

  it.each([
    'white-space: pre-wrap',
    'white-space: break-spaces',
    'white-space: pre-line',
    // The longhand, which a page can use in a style of its own.
    'white-space-collapse: preserve',
    'white-space-collapse: break-spaces',
  ])('keeps the lines of a message with %s', style => {
    const html = `<span style="font-size: 14px; ${style}; display: inline !important;">The rain\nhas no home\n\nnor have I</span>`;

    expect(pasted(html).toString()).toBe(
      'doc(paragraph("The rain", hard_break, "has no home", hard_break, hard_break, "nor have I"))'
    );
  });

  it('reads a text file that is open in the browser as a chapter', () => {
    const html =
      '<pre style="color: rgb(0, 0, 0); overflow-wrap: break-word; white-space: pre-wrap;">She closed the door at 9 p.m.\n  Then she slept.\n\nMorning.</pre><br class="Apple-interchange-newline">';

    expect(pasted(html).toString()).toBe(
      'doc(paragraph("She closed the door at 9 p.m."), paragraph("  Then she slept."), paragraph, paragraph("Morning."))'
    );
  });

  it.each([
    ['', 'white-space: pre-wrap;', ''],
    [
      'whose lines never wrap',
      'overflow-wrap: break-word; white-space: pre;',
      '',
    ],
    [
      'beside other text',
      'overflow-wrap: break-word; white-space: pre-wrap;',
      '<p>So:</p>',
    ],
  ])('leaves a block of code %s as it is', (_, style, before) => {
    const html = `${before}<pre style="${style}">see https://b.co</pre>`;
    const chapter = pasted(html);

    expect(chapter.lastChild?.toString()).toBe(
      'code_block("see https://b.co")'
    );
    expect(() => chapter.check()).not.toThrow();
  });

  it('leaves a block of code alone that a page made of several parts', () => {
    const html =
      '<pre style="overflow-wrap: break-word; white-space: pre-wrap;"><code>let a = b.co</code></pre>';

    expect(pasted(html).toString()).toBe('doc(code_block("let a = b.co"))');
  });

  it('leaves out what the page did not show', () => {
    const html =
      '<p>a<span style="color: red; DISPLAY : none"> secret</span></p><p style="display: block">b</p>';

    expect(pasted(html).toString()).toBe('doc(paragraph("a"), paragraph("b"))');
  });

  it('keeps what only seems to be hidden', () => {
    const html =
      '<p style="display: none; display: block">a</p><p style="margin: 0 /* display: none */">b</p>';

    expect(pasted(html).toString()).toBe('doc(paragraph("a"), paragraph("b"))');
  });

  it('leaves out a tracked deletion, and strikes out other deleted text', () => {
    const html =
      '<p>The <del cite="mailto:anna@a.org">black</del><del datetime="2026-12-20">red</del><ins>grey</ins> <del>old</del> cat</p>';

    expect(pasted(html).toString()).toBe(
      'doc(paragraph("The grey ", s("old"), " cat"))'
    );
  });

  describe('links', () => {
    it('keeps where a link leads, whatever its text looks like', () => {
      const html =
        '<p><a href="https://www.a.org/books/42">https://a.org</a> <a href="mailto:anna@b.com">anna@b.com</a> <a href="www.c.org/x">c</a></p>';

      expect(linksOf(pasted(html))).toEqual([
        'https://a.org → https://www.a.org/books/42',
        'anna@b.com → mailto:anna@b.com',
        'c → https://www.c.org/x',
      ]);
    });

    it('keeps only the text of a link that leads nowhere', () => {
      const html =
        '<p><a href="#_ftn1">[1]</a> <a href="file:///C:/Users/anna/b.docx">b</a> <a href="page.html">c</a> <a href="javascript:alert(1)">d</a></p>';

      expect(pasted(html).toString()).toBe('doc(paragraph("[1] b c d"))');
    });

    it('links the web addresses in the text, and no other words', () => {
      const html =
        '<p>It was 9 p.m.</p><p>It cost 3.50</p><p>See <b>https://a.org/x</b>, or www.b.org.</p><p><code>https://c.org</code></p>';

      expect(linksOf(pasted(html))).toEqual([
        'https://a.org/x → https://a.org/x',
        'www.b.org → https://www.b.org',
      ]);
    });
  });

  it.each([
    [
      'was copied in this editor',
      '<p data-pm-slice="1 1 []">See https://a.org<br></p><p><br></p>',
    ],
    ['is a part of a table', '<tr><td>See https://a.org</td></tr>'],
    ['needs no change', '<!--StartFragment--><p>a<b>b</b></p>'],
  ])('does not touch what %s', (_, html) => {
    expect(cleanPastedHtml(html)).toBe(html);
  });
});
