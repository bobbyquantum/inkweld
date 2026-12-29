import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  createDefaultPublishStyles,
  type PublishStyles,
} from '@models/publish-style';
import { beforeEach, describe, expect, it } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { PublishTypstEmitterService } from './publish-typst-emitter.service';

/**
 * Unit tests for the Typst preamble emitter. The preamble is concatenated
 * into a generated Typst source by the PDF generator; tests assert the
 * critical branch behaviours (page sizes, color validation, alignment +
 * uppercase wrapping, weight + font fallback, pagebreak flag) by string
 * matching on the emitted preamble.
 */
describe('PublishTypstEmitterService', () => {
  let service: PublishTypstEmitterService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [provideZonelessChangeDetection(), PublishTypstEmitterService],
    });
    service = TestBed.inject(PublishTypstEmitterService);
  });

  function emit(modify?: (s: PublishStyles) => void): string {
    const styles = createDefaultPublishStyles();
    modify?.(styles);
    return service.emitPreamble(styles);
  }

  it('emits a preamble even when styles is null/undefined', () => {
    const a = service.emitPreamble(null);
    const b = service.emitPreamble(undefined);
    expect(a).toContain('#set page(');
    expect(a).toContain('#set text(');
    expect(b).toContain('#set page(');
  });

  describe('keeping titles with their content', () => {
    it('keeps headings and entry titles with what follows them', () => {
      const out = emit();
      expect(out).toMatch(
        /#let doc-heading-1\(side: left, body\) = block\(sticky: true,/
      );
      expect(out).toMatch(/#let wb-tab[\s\S]*block\(sticky: true, above: 8pt/);
      expect(out).toMatch(
        /#let wb-entry[\s\S]*#block\(sticky: true, below: 6pt\)/
      );
    });

    it('defines the 12-column field grid used by worldbuilding entries', () => {
      const out = emit();
      expect(out).toContain(
        '#let wb-fields(..cells) = grid(columns: (1fr,) * 12, column-gutter: 8pt, row-gutter: 6pt, ..cells)'
      );
      expect(out).toMatch(
        /#let wb-cell\(label, value\) = block\(breakable: false\)\[#block\(below: 2pt\)/
      );
    });

    it('does not indent paragraphs inside a field value', () => {
      expect(emit()).toContain(
        '#set par(first-line-indent: 0pt, spacing: 0.7em);#value'
      );
    });

    it('lists chapters and entries in the outline without showing a second title', () => {
      const out = emit();
      expect(out).toContain(
        '#let outline-entry(level, body) = place(hide(heading(level: level, outlined: true, bookmarked: true, body)))'
      );
      expect(out).toMatch(/#let chapter-title[\s\S]*#outline-entry\(1, body\)/);
      expect(out).toMatch(
        /#let wb-entry[\s\S]*#block\(sticky: true, below: 6pt\)\[#outline-entry\(2, title\)/
      );
    });
  });

  describe('page size handling', () => {
    it('emits paper:"us-letter" for us-letter', () => {
      const out = emit(s => {
        s.page.size = 'us-letter';
      });
      expect(out).toContain('paper: "us-letter"');
      const pageSetup = out.slice(0, out.indexOf(')') + 1);
      expect(pageSetup).not.toContain('width:');
    });

    it('emits explicit width/height for us-trade (custom)', () => {
      const out = emit(s => {
        s.page.size = 'us-trade';
      });
      expect(out).toContain('width: 6in');
      expect(out).toContain('height: 9in');
      expect(out).not.toContain('paper:');
    });

    it('emits explicit width/height for pocket (custom)', () => {
      const out = emit(s => {
        s.page.size = 'pocket';
      });
      expect(out).toContain('width: 4.25in');
      expect(out).toContain('height: 6.87in');
    });

    it('uses iso-b5 for b5', () => {
      const out = emit(s => {
        s.page.size = 'b5';
      });
      expect(out).toContain('paper: "iso-b5"');
    });

    it('falls back to us-letter for an unknown page size', () => {
      const out = emit(s => {
        (s.page as { size: string }).size = 'unknown';
      });
      expect(out).toContain('paper: "us-letter"');
    });
  });

  describe('page columns', () => {
    it('emits no column setting for a single-column page (the default)', () => {
      const out = emit();
      expect(out).not.toContain('columns: 2');
      expect(out).not.toContain('#set columns(');
      expect(out).not.toContain('scope: "parent"');
    });

    it('treats a plan saved without columns as one column', () => {
      const out = emit(s => {
        delete s.page.columns;
        delete s.page.columnGap;
      });
      expect(out).not.toContain('columns: 2');
      expect(out).not.toContain('#set columns(');
    });

    it('ignores unsupported column counts', () => {
      const out = emit(s => {
        (s.page as { columns?: number }).columns = 3;
      });
      expect(out).not.toContain('columns: 2');
    });

    it('sets two page columns and the gutter when columns is 2', () => {
      const out = emit(s => {
        s.page.columns = 2;
        s.page.columnGap = 0.3;
      });
      expect(out).toMatch(/numbering: [^\n]*,\n {2}columns: 2,\n\)/);
      expect(out).toContain('#set columns(gutter: 0.3in)');
    });

    it('uses the default gutter when the gap is missing or invalid', () => {
      const missing = emit(s => {
        s.page.columns = 2;
        delete s.page.columnGap;
      });
      expect(missing).toContain('#set columns(gutter: 0.25in)');
      const invalid = emit(s => {
        s.page.columns = 2;
        s.page.columnGap = -1;
      });
      expect(invalid).toContain('#set columns(gutter: 0.25in)');
    });

    it('spans a page-breaking chapter title across both columns', () => {
      const out = emit(s => {
        s.page.columns = 2;
        s.structure.chapterTitle.pageBreakBefore = true;
      });
      expect(out).toMatch(
        /#let chapter-title[\s\S]*place\(top, float: true, scope: "parent"/
      );
    });

    it('keeps a chapter title in the flow when it does not start a page', () => {
      const out = emit(s => {
        s.page.columns = 2;
        s.structure.chapterTitle.pageBreakBefore = false;
      });
      const chapter = out.slice(out.indexOf('#let chapter-title'));
      expect(
        chapter.slice(0, chapter.indexOf('#let scene-break'))
      ).not.toContain('place(');
    });

    it('spans a page-opening worldbuilding section title across both columns', () => {
      const out = emit(s => {
        s.page.columns = 2;
      });
      expect(out).toMatch(
        /#let wb-section-title\(body, float: false\) = if float \{ place\(top, float: true, scope: "parent"/
      );
    });

    it('keeps any other worldbuilding section title in the flow', () => {
      // A parent-scope float is lifted to the top of the current page, so a
      // folder title after a chapter's opening would land above the
      // chapter's text. Only `float: true` (after a page break) floats.
      const out = emit(s => {
        s.page.columns = 2;
      });
      const line = out
        .split('\n')
        .find(l => l.startsWith('#let wb-section-title'))!;
      const flow = line.slice(line.indexOf('} else {'));
      expect(flow).toMatch(/^\} else \{ block\(sticky: true/);
      expect(flow).not.toContain('place(');
    });

    it('accepts the float argument in one column too, and never floats', () => {
      const line = emit()
        .split('\n')
        .find(l => l.startsWith('#let wb-section-title'))!;
      expect(line).toMatch(
        /^#let wb-section-title\(body, float: false\) = block\(sticky: true/
      );
      expect(line).not.toContain('place(top');
    });
  });

  describe('page numbering', () => {
    it('emits numbering: none', () => {
      const out = emit(s => {
        s.page.pageNumbers = 'none';
      });
      expect(out).toContain('numbering: none');
    });

    it('emits numbering: "i" for roman', () => {
      const out = emit(s => {
        s.page.pageNumbers = 'roman';
      });
      expect(out).toContain('numbering: "i"');
    });

    it('emits numbering: "1" for numeric', () => {
      const out = emit(s => {
        s.page.pageNumbers = 'numeric';
      });
      expect(out).toContain('numbering: "1"');
    });
  });

  describe('text setup + line height -> leading conversion', () => {
    it('subtracts 1 from line-height to get leading (clamped at 0)', () => {
      const doubled = emit(s => {
        s.baseText.lineHeight = 2;
      });
      expect(doubled).toContain('leading: 1.00em');

      const tight = emit(s => {
        s.baseText.lineHeight = 0.8;
      });
      expect(tight).toContain('leading: 0.00em');

      const oneFive = emit(s => {
        s.baseText.lineHeight = 1.5;
      });
      expect(oneFive).toContain('leading: 0.50em');
    });

    it('emits justify:true only when align is justify', () => {
      const j = emit(s => {
        s.baseText.align = 'justify';
      });
      expect(j).toContain('justify: true');

      const left = emit(s => {
        s.baseText.align = 'left';
      });
      expect(left).not.toContain('justify: true');
    });
  });

  describe('text of a chapter', () => {
    it.each([
      ...[1, 2, 3, 4, 5, 6].map(level => `doc-heading-${level}`),
      'doc-aligned',
      'doc-blockquote',
      'doc-code-block',
      'doc-picture',
      'empty-lines',
    ])('defines %s, which the document writer calls', name => {
      expect(emit()).toContain(`#let ${name}(`);
    });

    it('leaves quotes to the typography of the book', () => {
      expect(emit()).toContain('#set smartquote(enabled: false)');
    });

    it('stretches no lines in headings and tables', () => {
      const out = emit(s => {
        s.baseText.align = 'justify';
      });
      expect(out).toMatch(/#let doc-heading-2\(.*par\(justify: false,/);
      expect(out).toContain('#show table: set par(justify: false,');
    });

    it('sets a heading to the side and in the capitals of its style', () => {
      const out = emit(s => {
        s.nodes.heading1 = {
          text: { align: 'center', transform: 'uppercase' },
        };
      });
      expect(out).toMatch(
        /#let doc-heading-1\(side: center, body\) = .*width: 100%.*upper\(text\(/
      );
      expect(out).toMatch(/#let doc-heading-2\(side: left, body\) = /);
      expect(out).not.toMatch(/#let doc-heading-2\(.*upper\(/);
    });
  });

  describe('color sanitization (typstColor)', () => {
    it('accepts #RGB / #RRGGBB / #RRGGBBAA', () => {
      const out = emit(s => {
        s.baseText.color = '#abcdef';
      });
      expect(out).toContain('rgb("#abcdef")');

      const short = emit(s => {
        s.baseText.color = '#fff';
      });
      expect(short).toContain('rgb("#fff")');

      const alpha = emit(s => {
        s.baseText.color = '#11223344';
      });
      expect(alpha).toContain('rgb("#11223344")');
    });

    it('replaces invalid colors with the safe fallback', () => {
      const named = emit(s => {
        s.baseText.color = 'red';
      });
      expect(named).not.toContain('rgb("red")');
      expect(named).toContain('rgb("#111111")');

      const fnExpr = emit(s => {
        s.baseText.color = 'rgb(255,0,0)';
      });
      expect(fnExpr).toContain('rgb("#111111")');

      const hostile = emit(s => {
        s.baseText.color = '#"); danger //';
      });
      expect(hostile).toContain('rgb("#111111")');
      expect(hostile).not.toContain('danger');
    });
  });

  describe('font fallback (typstFontList)', () => {
    it('emits the resolved typst family for a known token', () => {
      const out = emit(s => {
        s.baseText.font = 'serifBook';
      });
      expect(out).toContain('font: ("EB Garamond",)');
    });

    it('uses the serifClassic fallback when token is unset on baseText', () => {
      const out = emit(s => {
        s.baseText.font = undefined;
      });
      expect(out).toContain('font: ("Source Serif 4",)');
    });
  });

  describe('chapter title alignment + uppercase wrapping (wrapAlignTransform)', () => {
    it('wraps title in upper(...) when transform is uppercase', () => {
      const out = emit(s => {
        s.structure.chapterTitle.text.transform = 'uppercase';
        s.structure.chapterTitle.text.align = 'left';
      });
      expect(out).toContain('upper(');
      // Left alignment must NOT introduce an align(...) wrapper.
      expect(out).not.toMatch(/align\(left\)/);
    });

    it('combines align(right) + upper for right-aligned uppercase chapters', () => {
      const out = emit(s => {
        s.structure.chapterTitle.text.align = 'right';
        s.structure.chapterTitle.text.transform = 'uppercase';
      });
      expect(out).toContain('align(right)');
      expect(out).toContain('upper(');
      // The call inside align's content block must be a code expression,
      // or Typst prints "upper([...])" as text.
      expect(out).toMatch(/align\(right\)\[#upper\(\[#text\(/);
    });

    it('embeds an un-transformed aligned title as code', () => {
      const out = emit(s => {
        s.structure.chapterTitle.text.align = 'center';
        s.structure.chapterTitle.text.transform = undefined;
      });
      expect(out).toMatch(/align\(center\)\[#\[#text\(/);
    });

    it('handles uppercase + non-left alignment on the number prefix', () => {
      const out = emit(s => {
        s.structure.chapterTitle.numberPrefix = {
          align: 'center',
          transform: 'uppercase',
        };
      });
      expect(out).toMatch(/align\(center\)\[#upper\(/);
    });

    it('handles plain (no-uppercase, non-left) number prefix alignment', () => {
      const out = emit(s => {
        s.structure.chapterTitle.numberPrefix = {
          align: 'right',
          transform: 'none',
        };
      });
      // align(right)[ wraps the inner [#text(...)[...]]; no upper(...) wrapper.
      expect(out).toMatch(/align\(right\)\[\[#text\(/);
      expect(out).not.toMatch(/upper\(\[#text\([^)]*\)\[#num/);
    });
  });

  describe('chapter pageBreakBefore', () => {
    it('inserts pagebreak(weak: true) when enabled', () => {
      const out = emit(s => {
        s.structure.chapterTitle.pageBreakBefore = true;
      });
      expect(out).toContain('pagebreak(weak: true)');
    });

    it('omits pagebreak when disabled', () => {
      const out = emit(s => {
        s.structure.chapterTitle.pageBreakBefore = false;
      });
      expect(out).not.toContain('pagebreak(weak: true)');
    });
  });

  describe('text style emission (typstTextArgs / typstWeight)', () => {
    it('emits weight bold/light/medium/semibold and "regular" for normal', () => {
      const bold = emit(s => {
        s.baseText.weight = 'bold';
        s.nodes.heading1 = { text: { weight: 'bold' } };
      });
      expect(bold).toContain('weight: "bold"');

      const light = emit(s => {
        s.nodes.heading2 = { text: { weight: 'light' } };
      });
      expect(light).toContain('weight: "light"');

      const med = emit(s => {
        s.nodes.heading3 = { text: { weight: 'medium' } };
      });
      expect(med).toContain('weight: "medium"');

      const semi = emit(s => {
        s.nodes.heading4 = { text: { weight: 'semibold' } };
      });
      expect(semi).toContain('weight: "semibold"');

      const norm = emit(s => {
        s.nodes.heading5 = { text: { weight: 'normal' } };
      });
      expect(norm).toContain('weight: "regular"');
    });

    it('emits style "italic" only for italic', () => {
      const it = emit(s => {
        s.nodes.heading1 = { text: { style: 'italic' } };
      });
      expect(it).toContain('style: "italic"');

      const norm = emit(s => {
        s.nodes.heading2 = { text: { style: 'normal' } };
      });
      // normal style suppresses the explicit style: arg
      expect(norm).not.toContain('style: "normal"');
    });

    it('emits tracking when transform is uppercase (letterspacing hint)', () => {
      const out = emit(s => {
        s.nodes.heading1 = { text: { transform: 'uppercase' } };
      });
      expect(out).toContain('tracking: 0.05em');
    });
  });

  describe('worldbuilding helpers', () => {
    it('does not box entries in print', () => {
      const out = emit();
      const entry = out.slice(
        out.indexOf('#let wb-entry('),
        out.indexOf('#let wb-tab')
      );
      expect(entry).toContain(
        '#let wb-entry(title, body, fill: none, bg-image: none) = {'
      );
      // A panel (fill or image) is padded; a plain entry is not boxed.
      expect(entry).toContain('inset: if panel { pad } else { 0pt }');
      expect(entry).not.toContain('stroke:');
    });

    it('sets an image background behind the entry under a light veil', () => {
      const out = emit();
      expect(out).toContain(
        'place(image(bg-image, width: size.width, height: h, fit: "cover"))'
      );
      expect(out).toContain('fill: white.transparentize(22%)');
    });

    it('drops the image from an entry too long for a page', () => {
      expect(emit()).toContain('if h > size.height { return inner }');
    });

    it('draws no rule under entry titles when borderWidth is zero/unset', () => {
      const out = emit(s => {
        s.worldbuilding.entryBox = {
          ...s.worldbuilding.entryBox,
          borderWidth: 0,
        };
      });
      const entry = out.slice(out.indexOf('#let wb-entry'));
      expect(entry.slice(0, entry.indexOf('#let wb-tab'))).not.toContain(
        '#line('
      );
    });

    it('rules entry titles in the title colour, scaled from the border width', () => {
      const out = emit(s => {
        s.worldbuilding.entryBox = {
          ...s.worldbuilding.entryBox,
          borderWidth: 2,
        };
        s.worldbuilding.entryTitle = {
          ...s.worldbuilding.entryTitle,
          color: '#aabbcc',
        };
      });
      expect(out).toContain(
        '#line(length: 100%, stroke: 3pt + rgb("#aabbcc"))'
      );
    });

    it('falls back to a safe colour for the title rule', () => {
      const out = emit(s => {
        s.worldbuilding.entryBox = {
          ...s.worldbuilding.entryBox,
          borderWidth: 0.5,
        };
        s.worldbuilding.entryTitle = {
          ...s.worldbuilding.entryTitle,
          color: 'javascript:bad',
        };
      });
      expect(out).toContain(
        '#line(length: 100%, stroke: 0.75pt + rgb("#111111"))'
      );
    });
  });
});
