/**
 * The rules for the pages and the titles of a book: its title page, its
 * contents, a foreword, the title of a chapter, the space between two scenes.
 */
import { type BoxStyle, type TextStyle } from '@models/publish-style';

import {
  boxDeclarations,
  cssLength,
  cssRule,
  type CssTarget,
  frameDeclarations,
  marginDeclarations,
  relativeLength,
  textDeclarations,
  titleDeclarations,
} from './css-style';
import { cssNumber } from './css-values';

interface MatterStyle {
  title: TextStyle;
  box: BoxStyle;
}

/** The styles of a plan, as `PublishStyleResolverService` resolves them. */
export interface PageStyles {
  chapterTitle: { text: TextStyle; box: BoxStyle; pageBreakBefore: boolean };
  sceneBreak: { text: TextStyle; box: BoxStyle };
  contents: { title: TextStyle; entry: TextStyle; indentPerLevel: number };
  frontmatter: MatterStyle;
  backmatter: MatterStyle;
}

export function pageRules(
  { chapterTitle, sceneBreak, frontmatter, backmatter, ...styles }: PageStyles,
  target: CssTarget
): string[] {
  return [
    cssRule(
      '.ink-chapter-title',
      titleDeclarations(chapterTitle.text, target),
      boxDeclarations(chapterTitle.box, target, chapterTitle.text),
      chapterTitle.pageBreakBefore ? 'page-break-before: always;' : ''
    ),
    cssRule(
      '.ink-scene-break',
      textDeclarations(sceneBreak.text, target),
      boxDeclarations(sceneBreak.box, target, sceneBreak.text)
    ),
    '.ink-page-break { page-break-after: always; }',
    ...contentsRules(styles.contents, frontmatter.box, target),
    ...matterRules('frontmatter', frontmatter, target),
    ...matterRules('backmatter', backmatter, target),
    ...titlePageRules(target),
  ];
}

/** The contents. A folder's entries stand further in than its name. */
function contentsRules(
  { title, entry, indentPerLevel }: PageStyles['contents'],
  box: BoxStyle,
  target: CssTarget
): string[] {
  const { kind, start } = target;
  const gap = cssLength(2, target);
  return [
    cssRule(
      '.ink-toc-title',
      titleDeclarations(title, target),
      marginDeclarations(box, target, title)
    ),
    cssRule(
      '.ink-toc-list',
      'margin: 0; padding: 0; list-style: none;',
      textDeclarations(entry, target)
    ),
    // A size that is a part of the one around it would count twice.
    cssRule(
      '.ink-toc-list .ink-toc-list',
      `padding-${start}: ${cssNumber(indentPerLevel) ?? 1.5}em;`,
      kind === 'web' ? '' : 'font-size: 1em;'
    ),
    `.ink-toc-entry, .ink-toc-folder { margin: ${gap} 0; }`,
    '.ink-toc-entry a { color: inherit; text-decoration: none; }',
    ...(kind === 'web'
      ? ['.ink-toc-entry a:hover { text-decoration: underline; }']
      : []),
  ];
}

/**
 * A page of typed text. It looks like the text of the book under a title of its
 * own; a dedication and an epigraph stand alone in the middle of their lines.
 */
function matterRules(
  part: 'frontmatter' | 'backmatter',
  { title, box }: MatterStyle,
  target: CssTarget
): string[] {
  return [
    // On a web page, the pages follow each other. This is what separates them.
    cssRule(
      `.ink-${part}`,
      marginDeclarations(box, target),
      frameDeclarations(box, target)
    ),
    cssRule(
      `.ink-${part}-title`,
      titleDeclarations(title, target),
      marginDeclarations(box, target, title)
    ),
  ];
}

/** The size of the text on a title page, in points, as in the PDF. */
const TITLE = { fontSize: 28 };
const SUBTITLE = { fontSize: 18 };
const AUTHOR = { fontSize: 16 };

/** Plans have no styles for these pages: they look as they do in a PDF. */
function titlePageRules(target: CssTarget): string[] {
  const { base, alignStart } = target;
  const alone = ['.ink-frontmatter-dedication', '.ink-frontmatter-epigraph'];
  const size = (style: { fontSize: number }) =>
    `font-size: ${cssLength(style.fontSize, target)};`;
  /** A distance as a part of the book's own size, whatever the size here. */
  const above = (lines: number, style: { fontSize: number }) =>
    `margin: ${relativeLength(lines * (cssNumber(base.fontSize) ?? 11), style)} 0 0;`;
  return [
    cssRule(
      alone,
      'margin-top: 4em; margin-bottom: 4em; font-style: italic; text-align: center;'
    ),
    cssRule(
      alone.map(page => `${page} .ink-doc-paragraph`),
      'text-indent: 0;'
    ),
    '.title-page { margin: 4em 0; text-align: center; }',
    '.title-page .title, .title-page .subtitle, .title-page .author { line-height: 1.2; }',
    '.title-page .cover-image { display: block; max-width: 60%; margin: 0 auto 2em; }',
    cssRule(
      '.title-page .title',
      'margin: 0;',
      size(TITLE),
      'font-weight: bold;'
    ),
    cssRule(
      '.title-page .subtitle',
      above(1, SUBTITLE),
      size(SUBTITLE),
      'font-style: italic;'
    ),
    cssRule('.title-page .author', above(3, AUTHOR), size(AUTHOR)),
    '.title-page .series { margin: 1em 0 0; }',
    '.title-page .description { max-width: 40em; margin: 2em auto 0; }',
    '.title-page .description .ink-doc-paragraph { margin: 0 0 1em; text-indent: 0; }',
    `.copyright { margin: 2em 0; font-size: 0.9em; ${alignStart} }`,
  ];
}
