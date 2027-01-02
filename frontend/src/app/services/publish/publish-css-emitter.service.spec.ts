import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  createDefaultPublishStyles,
  type PublishStyles,
} from '@models/publish-style';
import { beforeEach, describe, expect, it } from 'vitest';

import { PublishCssEmitterService } from './publish-css-emitter.service';

describe('PublishCssEmitterService page columns', () => {
  let service: PublishCssEmitterService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), PublishCssEmitterService],
    });
    service = TestBed.inject(PublishCssEmitterService);
  });

  function html(modify?: (s: PublishStyles) => void): string {
    const styles = createDefaultPublishStyles();
    modify?.(styles);
    return service.emitHtmlStylesheet(styles);
  }

  it('emits no column rules for a single-column page', () => {
    const css = html();
    expect(css).not.toContain('column-count');
    expect(css).not.toContain('.ink-columns');
  });

  it('treats a plan saved without columns as one column', () => {
    const css = html(s => {
      delete s.page.columns;
      delete s.page.columnGap;
    });
    expect(css).not.toContain('column-count');
  });

  it('emits column-count, the gap and a narrow-screen fallback for two columns', () => {
    const css = html(s => {
      s.page.columns = 2;
      s.page.columnGap = 0.4;
    });
    expect(css).toContain(
      '.ink-columns { column-count: 2; column-gap: 0.4in; }'
    );
    expect(css).toMatch(
      /@media \(max-width: 700px\) \{ \.ink-columns \{ column-count: 1;/
    );
  });

  it('uses the default gap when none is set', () => {
    const css = html(s => {
      s.page.columns = 2;
      delete s.page.columnGap;
    });
    expect(css).toContain('column-gap: 0.25in');
  });

  it('spans headings and front matter and keeps worldbuilding entries whole', () => {
    const css = html(s => {
      s.page.columns = 2;
    });
    expect(css).toMatch(
      /\.ink-columns \.title-page[^{]*\.ink-columns \.ink-toc[^{]*\.ink-columns \.ink-chapter-title[^{]*\{ column-span: all; \}/
    );
    expect(css).toMatch(
      /\.ink-columns \.ink-wb-entry[^{]*\{ break-inside: avoid; \}/
    );
    expect(css).toContain(
      '.ink-columns .ink-wb-field { grid-column: span 12 !important; }'
    );
  });

  it('never emits column rules into the EPUB stylesheet', () => {
    const styles = createDefaultPublishStyles();
    styles.page.columns = 2;
    const css = service.emitEpubStylesheet(styles, 'ltr');
    expect(css).not.toContain('column-count');
    expect(css).not.toContain('.ink-columns');
  });
});

describe('PublishCssEmitterService page and entries', () => {
  let service: PublishCssEmitterService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), PublishCssEmitterService],
    });
    service = TestBed.inject(PublishCssEmitterService);
  });

  it('declares a light page so a dark-mode reader keeps the text readable', () => {
    const css = service.emitHtmlStylesheet(createDefaultPublishStyles());
    expect(css).toContain(':root { color-scheme: light; }');
    expect(css).toContain('html { background: #ffffff; }');
    expect(
      service.emitEpubStylesheet(createDefaultPublishStyles(), 'ltr')
    ).not.toContain('color-scheme');
  });

  it('rules entry titles instead of boxing entries', () => {
    const styles = createDefaultPublishStyles();
    styles.worldbuilding.entryTitle = {
      ...styles.worldbuilding.entryTitle,
      color: '#225566',
    };
    const css = service.emitHtmlStylesheet(styles);
    const entryRule = /\.ink-wb-entry \{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(entryRule).not.toContain('border');
    expect(css).toContain('border-bottom: 0.75pt solid #225566;');
  });

  it('sets entry text flush rather than indented and justified', () => {
    expect(service.emitHtmlStylesheet(createDefaultPublishStyles())).toContain(
      '.ink-wb-entry-description, .ink-wb-long p, .ink-wb-long li { text-indent: 0; text-align: start; }'
    );
  });

  it('starts a row for a run of fields in a way the span rules cannot undo', () => {
    expect(service.emitHtmlStylesheet(createDefaultPublishStyles())).toContain(
      '.ink-wb-field.ink-wb-row-start { grid-column-start: 1; }'
    );
  });

  it('draws no title rule when the entry border is off', () => {
    const styles = createDefaultPublishStyles();
    styles.worldbuilding.entryBox = {
      ...styles.worldbuilding.entryBox,
      borderWidth: 0,
    };
    expect(service.emitHtmlStylesheet(styles)).not.toContain(
      '.ink-wb-entry-header { border-bottom'
    );
  });
});

describe('PublishCssEmitterService sides', () => {
  let service: PublishCssEmitterService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), PublishCssEmitterService],
    });
    service = TestBed.inject(PublishCssEmitterService);
  });

  function plan(): PublishStyles {
    const styles = createDefaultPublishStyles();
    styles.nodes.heading2 = { text: { align: 'left' } };
    styles.nodes.heading3 = { text: { align: 'right' } };
    styles.nodes.blockquote = { box: { marginLeft: 24, marginRight: 18 } };
    styles.nodes.codeBlock = { box: { paddingLeft: 7, paddingRight: 5 } };
    styles.structure.toc = { ...styles.structure.toc, indentPerLevel: 2 };
    return styles;
  }

  /** The declarations of all rules for exactly this selector. */
  function declarations(css: string, selector: string): string {
    return css
      .split('\n')
      .filter(line => line.split(' {')[0].split(', ').includes(selector))
      .map(line => line.slice(line.indexOf('{ ') + 2, line.lastIndexOf(' }')))
      .join(' ');
  }

  it('follow each text of a web page, whichever way it is written', () => {
    const css = service.emitHtmlStylesheet(plan());
    const of = (selector: string) => declarations(css, selector);

    expect(of('h2')).toContain('text-align: start;');
    expect(of('h3')).toContain('text-align: right;');
    expect(of('.ink-doc-blockquote')).toContain(
      'margin-inline-start: 24pt; margin-inline-end: 18pt;'
    );
    expect(of('.ink-doc-code-block')).toContain(
      'padding-inline-start: 7pt; padding-inline-end: 5pt;'
    );
    expect(of('.ink-toc-entry[data-level="2"]')).toBe(
      'padding-inline-start: 2em;'
    );
    expect(of('.ink-doc-indent-2')).toBe('margin-inline-start: 4em;');
    expect(of('.ink-doc-table-header')).toContain('text-align: start;');
    expect(css).not.toMatch(/(?:margin|padding)-(?:left|right): \d/);
    expect(css).not.toContain('[dir=');
  });

  it.each([
    ['ltr', 'left', 'right'],
    ['rtl', 'right', 'left'],
  ] as const)(
    'are those of the book in an e-book that is %s',
    (direction, start, end) => {
      const css = service.emitEpubStylesheet(plan(), direction);
      const of = (selector: string) => declarations(css, selector);

      // Old e-readers know no `start`, and go by the declaration before it.
      expect(of('h2')).toContain(`text-align: ${start}; text-align: start;`);
      expect(of('h3')).toContain('text-align: right;');
      expect(of('.ink-doc-blockquote')).toContain(
        `margin-${start}: 24pt; margin-${end}: 18pt;`
      );
      expect(of('.ink-doc-code-block')).toContain(
        `padding-${start}: 7pt; padding-${end}: 5pt;`
      );
      expect(of('.ink-toc-entry[data-level="3"]')).toBe(
        `padding-${start}: 4em;`
      );
      expect(of('.ink-doc-indent-2')).toBe(`margin-${start}: 4em;`);
      expect(css).not.toContain('-inline-');
    }
  );

  it.each([
    ['ltr', 'left', 'right', 'rtl'],
    ['rtl', 'right', 'left', 'ltr'],
  ] as const)(
    'change places where a block of an e-book that is %s runs the other way',
    (direction, start, end, other) => {
      const styles = plan();
      styles.nodes.bulletList = { box: { marginLeft: 18 } };
      styles.nodes.paragraph = { box: { marginLeft: 9, marginRight: 9 } };
      const css = service.emitEpubStylesheet(styles, direction);
      const turned = (selector: string) =>
        declarations(css, `${selector}[dir="${other}"]`);

      // The side that an e-reader indents is set back.
      expect(turned('.ink-doc-indent-2')).toBe(
        `margin-${start}: 0; margin-${end}: 4em;`
      );
      expect(turned('ul')).toBe(`margin-${start}: 0pt; margin-${end}: 18pt;`);
      // The blank space beside the line of a quotation moves with it.
      expect(turned('.ink-doc-blockquote')).toBe(
        `margin-${start}: 18pt; margin-${end}: 24pt; ` +
          `padding-${start}: 0pt; padding-${end}: 12pt;`
      );
      expect(turned('.ink-doc-code-block')).toBe(
        `padding-${start}: 5pt; padding-${end}: 7pt;`
      );
      expect(turned('p')).toBe('');
      // What only stands in such a block can be the one that turns back.
      expect(css).not.toContain(`[dir="${other}"] .ink-`);
    }
  );

  it.each(['ltr', 'rtl'] as const)(
    'stay where the writer put a line of a book that is %s',
    direction => {
      const styles = createDefaultPublishStyles();
      for (const css of [
        service.emitHtmlStylesheet(styles),
        service.emitEpubStylesheet(styles, direction),
      ]) {
        expect(css).toContain('.ink-doc-align-left { text-align: left; }');
        expect(css).toContain('.ink-doc-align-right { text-align: right; }');
      }
    }
  );
});

describe('PublishCssEmitterService untrusted plan values', () => {
  let service: PublishCssEmitterService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), PublishCssEmitterService],
    });
    service = TestBed.inject(PublishCssEmitterService);
  });

  const breakout = 'red}</style><script>alert(1)</script><style>';

  it('drops style values that are not of their type', () => {
    const styles = createDefaultPublishStyles();
    const loose = styles.baseText as unknown as Record<string, unknown>;
    loose['color'] = breakout;
    loose['style'] = breakout;
    loose['align'] = breakout;
    loose['fontSize'] = breakout;
    const css = service.emitHtmlStylesheet(styles);
    expect(css).not.toContain('</style>');
    expect(css).not.toContain('alert(1)');
  });

  it('keeps hex, named and rgb colours', () => {
    const styles = createDefaultPublishStyles();
    styles.baseText.color = 'rgb(10, 20, 30)';
    expect(service.emitHtmlStylesheet(styles)).toContain('rgb(10, 20, 30)');
    styles.baseText.color = 'hsl(-30, 100%, 50%)';
    expect(service.emitHtmlStylesheet(styles)).toContain('hsl(-30, 100%, 50%)');
    styles.baseText.color = 'navy';
    expect(service.emitHtmlStylesheet(styles)).toContain('color: navy;');
  });
});
