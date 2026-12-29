// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { pasted } from '../../../testing/pasted';

/** What Word puts around everything that it copies. */
const fromWord = (body: string) =>
  pasted(
    `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal {margin:0cm;}</style></head><body lang=EN-GB><!--StartFragment-->${body}<!--EndFragment--></body></html>`
  );

const normal = (text: string) =>
  `<p class=MsoNormal><span lang=EN-GB>${text}<o:p></o:p></span></p>\n`;

/** A paragraph with a bullet or a number, as Word types it in front. */
const listed = (
  mark: string,
  text: string,
  { level = 1, list = 'l0', override = 'lfo1', tag = 'p' } = {}
) =>
  `<${tag} class=MsoListParagraph style='text-indent:-18.0pt;mso-list:${list} level${level} ${override}'><![if !supportLists]><span style='mso-bidi-font-family:Aptos'><span style='mso-list:Ignore'>${mark}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>${text}<o:p></o:p></${tag}>\n`;

/** An item of a list with one paragraph in it. */
const item = (text: string, inner = '') =>
  `list_item(paragraph("${text}")${inner && `, ${inner}`})`;

describe('cleanOfficeHtml', () => {
  it('leaves out the comments of an editor', () => {
    const chapter = fromWord(
      `<p class=MsoNormal>She closed <a style='mso-comment-reference:AB_1;mso-comment-date:20261220T1000'>the door</a><span class=MsoCommentReference><span style='font-size:8.0pt'><![if !supportAnnotations]><a class=msocomanchor id="_anchor_1" href="#_msocom_1" name="_msoanchor_1">[AB1]</a><![endif]><span style='mso-special-character:comment'>&nbsp;</span></span></span>.</p>
      <div style='mso-element:comment-list'><hr class=msocomoff align=left size=1 width="33%"><div style='mso-element:comment'><p class=MsoCommentText><a href="#_msoanchor_1">[AB1]</a>Too short?</p></div></div>`
    );

    expect(chapter.toString()).toBe('doc(paragraph("She closed the door."))');
  });

  it('leaves out hidden text', () => {
    const chapter = fromWord(
      normal("a<span style='mso-hide:all'> secret</span>")
    );

    expect(chapter.toString()).toBe('doc(paragraph("a"))');
  });

  it('keeps a page break and an empty line as empty lines', () => {
    const chapter = fromWord(
      `${normal('She slept.')}<span lang=EN-GB style='font-size:12.0pt'><br clear=all style='mso-special-character:line-break;page-break-before:always'>\n</span>\n${normal('Morning.')}${normal('&nbsp;')}${normal('Evening.')}`
    );

    expect(chapter.toString()).toBe(
      'doc(paragraph("She slept."), paragraph, paragraph("Morning."), paragraph("\u00a0"), paragraph("Evening."))'
    );
  });

  it('reads a tab as a space, and takes it off the first line', () => {
    const tab =
      "<span style='mso-tab-count:1'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span>";

    expect(fromWord(normal(`${tab}She${tab}slept.`)).toString()).toBe(
      'doc(paragraph("She slept."))'
    );
  });

  it.each(['footnote', 'endnote'])(
    'keeps a %s, without the line above it',
    kind => {
      const chapter = fromWord(
        `<p class=MsoNormal>She slept.<a href="#_ftn1" name="_ftnref1"><span style='mso-special-character:footnote'>[1]</span></a></p>
        <div style='mso-element:${kind}-list'><br clear=all><hr align=left size=1 width="33%"><div style='mso-element:${kind}' id=ftn1><p class=MsoFootnoteText><a href="#_ftnref1" name="_ftn1">[1]</a> For a year.</p></div></div>`
      );

      expect(chapter.toString()).toBe(
        'doc(paragraph("She slept.[1]"), paragraph("[1] For a year."))'
      );
    }
  );

  describe('lists', () => {
    it('builds them from typed bullets', () => {
      const chapter = fromWord(
        `${normal('She packed:')}${listed('·', 'a map')}${listed('·', 'a lamp')}${normal('Then she left.')}`
      );

      expect(chapter.toString()).toBe(
        `doc(paragraph("She packed:"), bullet_list(${item('a map')}, ${item('a lamp')}), paragraph("Then she left."))`
      );
    });

    it('puts a deeper list into the item above it', () => {
      const chapter = fromWord(
        [
          listed('1.', 'a'),
          listed('a.', 'b', { level: 2 }),
          listed('i.', 'c', { level: 3 }),
          listed('b.', 'd', { level: 2 }),
          listed('2.', 'e'),
        ].join('')
      );

      expect(chapter.toString()).toBe(
        `doc(ordered_list(${item('a', `ordered_list(${item('b', `ordered_list(${item('c')})`)}, ${item('d')})`)}, ${item('e')}))`
      );
    });

    it('begins another one where Word does', () => {
      const chapter = fromWord(
        `${listed('·', 'a')}${listed('·', 'b', { override: 'lfo2' })}`
      );

      expect(chapter.toString()).toBe(
        `doc(bullet_list(${item('a')}), bullet_list(${item('b')}))`
      );
    });

    it('goes on with a list below a paragraph between its items', () => {
      const chapter = fromWord(
        `${listed('1.', 'a')}${normal('b')}${listed('2.', 'c')}`
      );

      expect(chapter.toString()).toBe(
        `doc(ordered_list(${item('a')}), paragraph("b"), ordered_list(${item('c')}))`
      );
      expect(chapter.lastChild?.attrs['order']).toBe(2);
    });

    it.each([
      ['3.', 3],
      ['3)', 3],
      ['(c)', 3],
      ['C.', 3],
      ['1.3', 3],
      ['i.', 1],
      ['iii.', 3],
      ['v.', 5],
      ['XIV.', 14],
      ['ab.', 1],
      ['1.', 1],
    ])('counts on from "%s"', (mark, start) => {
      const list = fromWord(listed(mark, 'a')).firstChild!;

      expect(list.type.name).toBe('ordered_list');
      expect(list.attrs['order']).toBe(start);
      expect(list.textContent).toBe('a');
    });

    it('keeps the number of a heading as text', () => {
      const chapter = fromWord(
        `${listed('1', 'Night', { tag: 'h1' })}${listed('1.1', 'Rain', { tag: 'h2', level: 2 })}`
      );

      expect(chapter.toString()).toBe(
        'doc(heading("1 Night"), heading("1.1 Rain"))'
      );
    });

    it('keeps words that are typed in front as text', () => {
      const chapter = fromWord(listed('Chapter 1', 'Night'));

      expect(chapter.toString()).toBe('doc(paragraph("Chapter 1 Night"))');
    });

    it('leaves a list alone that Word wrote as one', () => {
      const chapter = fromWord(
        "<ul type=disc><li class=MsoNormal style='mso-list:l0 level1 lfo1'><p style='mso-list:l0 level1 lfo1'>a</p></li></ul>"
      );

      expect(chapter.toString()).toBe(`doc(bullet_list(${item('a')}))`);
    });
  });
});
