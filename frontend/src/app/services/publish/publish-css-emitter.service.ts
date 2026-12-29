import { inject, Injectable } from '@angular/core';
import { type PublishStyles } from '@models/publish-style';
import { type TextDirection } from '@utils/text-direction';

import { documentRules } from './css-document';
import { entryRules } from './css-entries';
import { pageRules } from './css-pages';
import {
  bookDeclarations,
  cssRule,
  type CssTarget,
  ebook,
  webPage,
} from './css-style';
import { PublishStyleResolverService } from './publish-style-resolver.service';

/**
 * Writes the style sheet of a web page, a website and an e-book from the styles
 * of a plan. What the styles call the left side is the one where a line begins:
 * in a book that is written from right to left, that is the right one.
 *
 * The page has the style of the text, and a rule for an element says only what
 * is different there. So a word is bold because the table, the quotation or the
 * title around it is, and in an e-book the size, the font and the colours that
 * a reader has chosen reach every line.
 */
@Injectable({ providedIn: 'root' })
export class PublishCssEmitterService {
  private readonly resolver = inject(PublishStyleResolverService);

  /** The style sheet of a single page, and the first part of a website's. */
  emitHtmlStylesheet(styles: PublishStyles | undefined | null): string {
    const target = webPage(this.resolver.resolveBaseText(styles));
    return styleSheet([
      ...WEB_PAGE_RULES,
      cssRule(
        'body',
        bookDeclarations(target),
        'max-width: 800px; margin: 0 auto; padding: 2rem; overflow-wrap: break-word;'
      ),
      ...this.bookRules(styles, target),
      ...this.columnRules(styles),
    ]);
  }

  /**
   * The style sheet of an e-book: only what the programs of e-readers can be
   * trusted with. They have no grid, no flexible boxes and no variables, and
   * some of them drop a whole rule for one word that they don't know.
   */
  emitEpubStylesheet(
    styles: PublishStyles | undefined | null,
    direction: TextDirection
  ): string {
    const target = ebook(this.resolver.resolveBaseText(styles), direction);
    return styleSheet([
      cssRule(
        'body',
        bookDeclarations(target),
        'word-wrap: break-word; overflow-wrap: break-word;'
      ),
      ...EBOOK_RULES,
      ...this.bookRules(styles, target),
    ]);
  }

  private bookRules(
    styles: PublishStyles | undefined | null,
    target: CssTarget
  ): string[] {
    const { resolver } = this;
    return [
      ...documentRules(
        {
          node: key => resolver.resolveNode(styles, key),
          mark: key => resolver.resolveMark(styles, key),
        },
        target
      ),
      ...pageRules(
        {
          chapterTitle: resolver.resolveChapterTitle(styles),
          sceneBreak: resolver.resolveSceneBreak(styles),
          contents: resolver.resolveToc(styles),
          frontmatter: resolver.resolveFrontmatter(styles),
          backmatter: resolver.resolveBackmatter(styles),
        },
        target
      ),
      ...entryRules(
        resolver.resolveWorldbuildingEntry(styles, undefined),
        target
      ),
    ];
  }

  /**
   * Two columns, for a single web page only: `.ink-columns` is the wrapper that
   * its generator puts around the content. The pages before the book, the
   * contents and the titles of chapters span both; an entry, a picture and a
   * table aren't split. Below 700 pixels there is one column.
   */
  private columnRules(styles: PublishStyles | undefined | null): string[] {
    const { columns, columnGap } = this.resolver.resolvePage(styles);
    if (columns !== 2) return [];
    const inColumns = (names: readonly string[]) =>
      names.map(name => `.ink-columns .${name}`);
    return [
      `.ink-columns { column-count: 2; column-gap: ${columnGap}in; }`,
      cssRule(inColumns(ACROSS_COLUMNS), 'column-span: all;'),
      cssRule(inColumns(KEPT_WHOLE), 'break-inside: avoid;'),
      '.ink-columns .ink-wb-field { grid-column: span 12 !important; }',
      '@media (max-width: 700px) { .ink-columns { column-count: 1; column-gap: normal; } }',
    ];
  }
}

/** Rules of one line each, without those that have nothing to say. */
function styleSheet(rules: readonly string[]): string {
  return rules.filter(Boolean).join('\n');
}

/**
 * A published page is designed light: it says so, and paints itself, so that a
 * browser's dark mode can't leave dark text on a dark ground.
 */
const WEB_PAGE_RULES = [
  '*, *::before, *::after { box-sizing: border-box; }',
  ':root { color-scheme: light; }',
  'html { margin: 0; padding: 0; background: #ffffff; }',
  'body { overflow-x: clip; }',
  'p { margin: 0; }',
  'img { max-width: 100%; height: auto; }',
  '.cover-page { width: 100vw; margin-left: calc(50% - 50vw); margin-right: calc(50% - 50vw); break-after: page; }',
  '.cover-page .cover-image-full { display: block; width: 100%; max-width: none; height: 100vh; object-fit: cover; }',
];

const EBOOK_RULES = [
  'p { margin: 0; }',
  'img { max-width: 100%; height: auto; }',
  'h1, h2, h3, h4, h5, h6 { page-break-after: avoid; page-break-inside: avoid; }',
  'table, tr, img { page-break-inside: avoid; }',
];

const ACROSS_COLUMNS = [
  'title-page',
  'copyright',
  'ink-frontmatter-dedication',
  'ink-frontmatter-epigraph',
  'ink-toc',
  'ink-chapter-title',
  'ink-wb-section-title',
  'ink-page-break',
  'ink-chapter-break',
];

const KEPT_WHOLE = [
  'ink-wb-entry',
  'ink-doc-pictures',
  'ink-doc-table-box',
  'ink-doc-code-block',
];
