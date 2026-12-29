import {
  createDefaultPublishStyles,
  type PublishStyles,
} from '@models/publish-style';
import { describe, expect, it } from 'vitest';

import { styleRules } from '../../../testing/style-rules';
import { entryRules } from './css-entries';
import { type CssTarget, ebook, webPage } from './css-style';
import { PublishStyleResolverService } from './publish-style-resolver.service';

const resolver = new PublishStyleResolverService();

type Change = (entry: PublishStyles['worldbuilding']) => void;

function cssFor(
  targetOf: (styles: PublishStyles) => CssTarget,
  change: Change = () => undefined
): string[] {
  const styles = createDefaultPublishStyles();
  change(styles.worldbuilding);
  return entryRules(
    resolver.resolveWorldbuildingEntry(styles, undefined),
    targetOf(styles)
  );
}

const webCss = (change?: Change) =>
  cssFor(styles => webPage(resolver.resolveBaseText(styles)), change);
const ebookCss = (change?: Change, direction: 'ltr' | 'rtl' = 'ltr') =>
  cssFor(styles => ebook(resolver.resolveBaseText(styles), direction), change);

const both = [
  ['on a web page', webCss],
  ['in an e-book', ebookCss],
] as const;

describe('entryRules', () => {
  it.each(both)(
    'has the description in italics %s, as in the PDF',
    (_, css) => {
      expect(styleRules(css())('.ink-wb-entry-description')).toMatch(
        /font-style: italic; text-align: .*start;/
      );
    }
  );

  it('begins the lines of a description that runs the other way on its own side', () => {
    const turned = '.ink-wb-entry-description[dir="rtl"]';
    expect(styleRules(ebookCss())(turned)).toBe(
      'text-align: right; text-align: start;'
    );
    expect(styleRules(webCss())(turned)).toBe('');
  });

  it.each([
    ['.ink-wb-section-title', 'sectionTitle'],
    ['.ink-wb-entry-title', 'entryTitle'],
    ['.ink-wb-tab-heading', 'tabHeading'],
  ] as const)('makes %s no larger than its style says', (selector, title) => {
    // Without these, a browser would show it as it shows a heading.
    const plain: Change = entry => {
      entry[title] = { fontSize: 11, weight: 'normal' };
    };
    const heading = 'font-weight: 400; font-style: normal;';
    expect(styleRules(webCss(plain))(selector)).toContain(
      `font-size: 11pt; ${heading}`
    );
    expect(styleRules(ebookCss(plain))(selector)).toContain(
      `font-size: 1em; ${heading}`
    );
  });

  it('leaves the room around titles and entries that a PDF has', () => {
    const web = styleRules(webCss());
    expect(web('.ink-wb-section-title')).toContain(
      'margin-top: 24pt; margin-bottom: 12pt;'
    );
    expect(web('.ink-wb-entry')).toBe('margin-top: 18pt; margin-bottom: 12pt;');
    expect(web('.ink-wb-tab-heading')).toContain(
      'margin-top: 12pt; margin-bottom: 4pt;'
    );
    // The same as parts of the size of each: 22, 11 and 12 points.
    const book = styleRules(ebookCss());
    expect(book('.ink-wb-section-title')).toContain(
      'margin-top: 1.091em; margin-bottom: 0.545em;'
    );
    expect(book('.ink-wb-entry')).toBe(
      'margin-top: 1.636em; margin-bottom: 1.091em;'
    );
    expect(book('.ink-wb-tab-heading')).toContain(
      'margin-top: 1em; margin-bottom: 0.333em;'
    );
  });

  it.each(both)('gives labels their own style %s', (_, css) => {
    const of = styleRules(
      css(entry => {
        entry.fieldLabel = { weight: 'bold', color: '#225566' };
      })
    );
    expect(of('.ink-wb-field-label')).toMatch(
      /font-weight: 700;.*color: #225566;/
    );
  });

  it.each(both)('has the lines of a value begin at the start %s', (_, css) => {
    const of = styleRules(css());
    expect(of('.ink-wb-field-value')).toContain('text-align: start;');
    expect(of('.ink-wb-field-value')).not.toContain('text-indent');
  });

  it.each(both)('keeps the lines that somebody has typed %s', (_, css) => {
    const of = styleRules(css());
    const typed = '.ink-wb-field-type-textarea .ink-wb-field-value';
    expect(of(typed)).toBe('white-space: pre-line;');
    // Its paragraphs are elements already, and so are the ends of its lines.
    expect(of(`${typed} .ink-wb-long`)).toBe('white-space: normal;');
  });

  describe('the line under a title', () => {
    const blue: Change = entry => {
      entry.entryTitle = { ...entry.entryTitle, color: '#225566' };
      entry.entryBox = { ...entry.entryBox, borderWidth: 1 };
    };
    const none: Change = entry => {
      entry.entryBox = { ...entry.entryBox, borderWidth: 0 };
    };

    it('has the colour of the title, and is no box around the entry', () => {
      const line = 'border-bottom: 1.5pt solid #225566;';
      const web = styleRules(webCss(blue));
      expect(web('.ink-wb-entry-header')).toContain(line);
      expect(web('.ink-wb-entry')).not.toContain('border');
      const book = styleRules(ebookCss(blue));
      expect(book('.ink-wb-entry-title')).toContain(line);
      expect(book('.ink-wb-entry')).not.toContain('border');
    });

    it('shows at night too if the title is black', () => {
      expect(styleRules(ebookCss())('.ink-wb-entry-title')).toMatch(
        /border-bottom: [\d.]+pt solid;/
      );
    });

    it('can be seen on paper, however thin the plan has it', () => {
      const css = webCss(entry => {
        entry.entryBox = { ...entry.entryBox, borderWidth: 0.1 };
      });
      expect(styleRules(css)('.ink-wb-entry-header')).toContain(
        'border-bottom: 0.75pt solid'
      );
    });

    it('is not there if the plan has no border', () => {
      expect(webCss(none).join('\n')).not.toContain('border-bottom');
      expect(ebookCss(none).join('\n')).not.toContain('border-bottom');
    });
  });

  describe('in an e-book', () => {
    it('puts a value below its label, over the whole width', () => {
      const of = styleRules(ebookCss());
      // A browser moves the value of a list of descriptions in by 40 pixels.
      expect(of('.ink-wb-field-value')).toContain('margin: 0;');
      expect(of('.ink-wb-field')).toBe('margin: 0 0 0.5em;');
      expect(of('.ink-wb-fields')).toBe('margin: 0;');
    });

    it('knows no columns, no flexible boxes and no variables', () => {
      expect(ebookCss().join('\n')).not.toMatch(/grid|flex|var\(|@media|span/);
    });

    it('has the picture in the middle, with room beside it', () => {
      expect(styleRules(ebookCss())('.ink-wb-entry-image')).toBe(
        'display: block; max-width: 60%; height: auto; margin: 0.75em auto;'
      );
    });

    it.each([
      ['ltr', 'left'],
      ['rtl', 'right'],
    ] as const)(
      'moves lists in on the side of a book that is %s',
      (direction, start) => {
        expect(
          styleRules(ebookCss(undefined, direction))('.ink-wb-long ul')
        ).toContain(`padding-${start}: 1.2em;`);
      }
    );
  });

  describe('on a web page', () => {
    it('puts fields on the twelve columns of their schema', () => {
      const of = styleRules(webCss());
      expect(of('.ink-wb-fields')).toContain(
        'grid-template-columns: repeat(12, minmax(0, 1fr));'
      );
      for (const width of [1, 4, 6, 12]) {
        expect(of(`.ink-wb-span-${width}`)).toBe(
          `grid-column-end: span ${width};`
        );
      }
      expect(webCss()).toContain(
        '@media (max-width: 600px) { .ink-wb-field { grid-column: span 12 !important; } }'
      );
    });

    it('keeps the width of a field that begins a row', () => {
      // The short form `grid-column: span 6` says where the field begins, too.
      // Where that is taken back, the field is one column wide.
      const css = webCss();
      expect(styleRules(css)('.ink-wb-row-start')).toBe(
        'grid-column-start: 1;'
      );
      const short = css.filter(rule => rule.includes('grid-column:'));
      expect(short).toEqual([expect.stringContaining('@media')]);
    });

    it('gives an entry with a background room at its sides, in every layout', () => {
      const css = webCss(entry => {
        entry.entryBox = {
          ...entry.entryBox,
          paddingTop: 10,
          paddingLeft: 20,
          borderRadius: 6,
        };
      });
      const panel = css.findIndex(rule => rule.startsWith('.ink-wb-has-bg {'));
      expect(css[panel]).toContain('padding: 10pt 20pt; border-radius: 6pt;');
      // Of two rules that count the same, the later one holds.
      for (const layout of ['compact', 'appendix', 'detail']) {
        const at = css.findIndex(rule =>
          rule.includes(`.ink-wb-layout-${layout}`)
        );
        expect(at).toBeGreaterThanOrEqual(0);
        expect(at).toBeLessThan(panel);
      }
    });
  });
});
