import {
  createDefaultPublishStyles,
  type PublishStyles,
} from '@models/publish-style';
import { describe, expect, it } from 'vitest';

import { styleRules } from '../../../testing/style-rules';
import { pageRules } from './css-pages';
import { type CssTarget, ebook, webPage } from './css-style';
import { PublishStyleResolverService } from './publish-style-resolver.service';

const resolver = new PublishStyleResolverService();

type Change = (styles: PublishStyles) => void;

function rulesFor(
  targetOf: (styles: PublishStyles) => CssTarget,
  change: Change = () => undefined
): (selector: string) => string {
  const styles = createDefaultPublishStyles();
  styles.baseText.fontSize = 12;
  change(styles);
  return styleRules(
    pageRules(
      {
        chapterTitle: resolver.resolveChapterTitle(styles),
        sceneBreak: resolver.resolveSceneBreak(styles),
        contents: resolver.resolveToc(styles),
        frontmatter: resolver.resolveFrontmatter(styles),
        backmatter: resolver.resolveBackmatter(styles),
      },
      targetOf(styles)
    )
  );
}

const onWebPage = (change?: Change) =>
  rulesFor(styles => webPage(resolver.resolveBaseText(styles)), change);
const inEbook = (change?: Change, direction: 'ltr' | 'rtl' = 'ltr') =>
  rulesFor(
    styles => ebook(resolver.resolveBaseText(styles), direction),
    change
  );

const both = [
  ['on a web page', onWebPage],
  ['in an e-book', inEbook],
] as const;

describe('pageRules', () => {
  describe('the title of a chapter', () => {
    it('has its size and its room in the units of its medium', () => {
      expect(onWebPage()('.ink-chapter-title')).toMatch(
        /font-size: 24pt;.*margin-top: 48pt; margin-bottom: 24pt;/
      );
      expect(inEbook()('.ink-chapter-title')).toMatch(
        /font-size: 2em;.*margin-top: 2em; margin-bottom: 1em;/
      );
    });

    it.each(both)('is no larger than its style says %s', (_, rules) => {
      // Without these, a browser would show it as it shows a heading.
      const of = rules(styles => {
        styles.structure.chapterTitle.text = { fontSize: 12, weight: 'normal' };
      });
      expect(of('.ink-chapter-title')).toMatch(
        /^font-size: (?:12pt|1em); font-weight: 400; font-style: normal;/
      );
    });

    it.each([
      [true, 'page-break-before: always;'],
      [false, ''],
    ])('begins a page if the plan says %s', (pageBreakBefore, rule) => {
      const says = inEbook(styles => {
        styles.structure.chapterTitle.pageBreakBefore = pageBreakBefore;
      })('.ink-chapter-title');
      expect(/page-break-before: always;/.exec(says)?.[0] ?? '').toBe(rule);
    });
  });

  describe('the contents', () => {
    const entries = '.ink-toc-list';
    const nested = `${entries} ${entries}`;

    it.each(both)(
      'begin at the start of the line, whatever the text does %s',
      (_, rules) => {
        const says = rules()(entries);
        expect(says).toContain('list-style: none;');
        expect(says).toContain('text-align: start;');
        expect(says).not.toContain('text-indent');
      }
    );

    it('stand where the plan has put them', () => {
      const of = onWebPage(styles => {
        styles.structure.toc.entry = { align: 'center' };
      });
      expect(of(entries)).toContain('text-align: center;');
    });

    it('are as large on every level', () => {
      const small: Change = styles => {
        styles.structure.toc.entry = { fontSize: 9 };
      };
      const book = inEbook(small);
      expect(book(entries)).toContain('font-size: 0.75em;');
      expect(book(nested)).toContain('font-size: 1em;');
      const web = onWebPage(small);
      expect(web(entries)).toContain('font-size: 9pt;');
      expect(web(nested)).not.toContain('font-size');
    });

    it('move the entries of a folder in by what the plan says', () => {
      const change: Change = styles => {
        styles.structure.toc = { ...styles.structure.toc, indentPerLevel: 2 };
      };
      expect(onWebPage(change)(nested)).toContain('padding-inline-start: 2em;');
      expect(inEbook(change)(nested)).toContain('padding-left: 2em;');
      expect(inEbook(change, 'rtl')(nested)).toContain('padding-right: 2em;');
    });

    it.each(both)('do not look like links %s', (_, rules) => {
      expect(rules()('.ink-toc-entry a')).toBe(
        'color: inherit; text-decoration: none;'
      );
    });

    it('have a line under them where there is a mouse to point at them', () => {
      const pointedAt = '.ink-toc-entry a:hover';
      expect(onWebPage()(pointedAt)).toBe('text-decoration: underline;');
      expect(inEbook()(pointedAt)).toBe('');
    });
  });

  describe.each(both)('typed pages %s', (_, rules) => {
    it('have a title and room around them, before the book and after it', () => {
      const of = rules();
      for (const part of ['frontmatter', 'backmatter']) {
        expect(of(`.ink-${part}`)).toMatch(/margin-top: .*margin-bottom: /);
        expect(of(`.ink-${part}-title`)).toMatch(
          /font-size: .*font-weight: .*margin-top: .*margin-bottom: /
        );
      }
    });

    it('have the frame of their style around the whole page', () => {
      const of = rules(styles => {
        styles.structure.backmatter.box = {
          paddingTop: 12,
          background: '#eeeeee',
          borderWidth: 1,
        };
      });
      const frame =
        /padding-top: (?:12pt|1em); background: #eeeeee;.* border: /;
      expect(of('.ink-backmatter')).toMatch(frame);
      expect(of('.ink-backmatter-title')).not.toMatch(/padding|background/);
    });

    it.each(['dedication', 'epigraph'])(
      'are in italics in the middle for a %s',
      kind => {
        const of = rules();
        const page = `.ink-frontmatter-${kind}`;
        expect(of(page)).toContain('font-style: italic; text-align: center;');
        expect(of(`${page} .ink-doc-paragraph`)).toBe('text-indent: 0;');
      }
    );

    it('set the title page in the middle', () => {
      expect(rules()('.title-page')).toContain('text-align: center;');
    });

    it('keep the two lines of a long title together', () => {
      const of = rules();
      for (const line of ['title', 'subtitle', 'author']) {
        expect(of(`.title-page .${line}`)).toContain('line-height: 1.2;');
      }
    });

    it('leave room beside the cover, and above the name of a series', () => {
      const of = rules();
      expect(of('.title-page .cover-image')).toBe(
        'display: block; max-width: 60%; margin: 0 auto 2em;'
      );
      expect(of('.title-page .series')).toBe('margin: 1em 0 0;');
    });

    it('leave the lines about the rights at their start', () => {
      expect(rules()('.copyright')).toContain('text-align: start;');
    });

    it('have a text about the book in paragraphs of its own', () => {
      expect(rules()('.title-page .description .ink-doc-paragraph')).toBe(
        'margin: 0 0 1em; text-indent: 0;'
      );
    });
  });

  it('gives a title page the sizes of a PDF', () => {
    const web = onWebPage();
    expect(web('.title-page .title')).toContain('font-size: 28pt;');
    expect(web('.title-page .subtitle')).toContain('font-size: 18pt;');
    expect(web('.title-page .author')).toContain('font-size: 16pt;');
    const book = inEbook();
    expect(book('.title-page .title')).toContain('font-size: 2.333em;');
    expect(book('.title-page .subtitle')).toContain('font-size: 1.5em;');
    expect(book('.title-page .author')).toContain('font-size: 1.333em;');
  });

  it('puts the author three lines of the book below its title', () => {
    // 36 points, as a part of the 16 points of the name.
    expect(onWebPage()('.title-page .author')).toContain('margin: 2.25em 0 0;');
  });

  it.each(both)(
    'ends a page where the plan has a page break %s',
    (_, rules) => {
      expect(rules()('.ink-page-break')).toBe('page-break-after: always;');
    }
  );

  it('makes the room for a scene break that the plan asks for', () => {
    expect(onWebPage()('.ink-scene-break')).toContain(
      'text-align: center; margin-top: 18pt; margin-bottom: 18pt;'
    );
  });
});
