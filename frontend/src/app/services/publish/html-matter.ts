/**
 * The pages before and after a book as HTML, for a web page, a website and an
 * e-book. The rules for their classes stand in `css-pages.ts`.
 */
import {
  type BackmatterItem,
  type FrontmatterItem,
  type PublishMetadata,
  PublishPlanItemType,
} from '@models/publish-plan';
import { type TextDirection } from '@utils/text-direction';

import { escapeXml } from './epub-utils';
import { cssSafe } from './html-entry';
import { paragraphsHtml, textHtml } from './html-text';
import { copyrightLines, type MatterContent } from './matter-content';

/** What only some formats print on the title page. */
export interface TitlePageExtras {
  /** Where the picture of the cover is. */
  cover?: string | null;
  /** The series, and the place of the book in it. */
  series?: string;
  /** What the book is about, in one paragraph or more. */
  description?: string;
}

/** The title page. What the book's details leave out has no line. */
export function titlePageHtml(
  { title, subtitle, author }: PublishMetadata,
  direction: TextDirection,
  { cover, series, description }: TitlePageExtras = {}
): string {
  const line = (className: string, text: string | undefined) =>
    text ? [`<p class="${className}">${textHtml(text, direction)}</p>`] : [];
  return [
    '<section class="title-page">',
    ...(cover
      ? [`<img src="${escapeXml(cover)}" alt="Cover" class="cover-image" />`]
      : []),
    `<h1 class="title">${textHtml(title, direction)}</h1>`,
    ...line('subtitle', subtitle),
    ...line('author', author),
    ...line('series', series),
    ...(description
      ? [
          `<div class="description">${paragraphsHtml(description, direction)}</div>`,
        ]
      : []),
    '</section>',
  ].join('\n');
}

export function copyrightHtml(
  metadata: PublishMetadata,
  direction: TextDirection
): string {
  return [
    '<section class="copyright">',
    ...copyrightLines(metadata).map(
      line => `<p>${textHtml(line, direction)}</p>`
    ),
    '</section>',
  ].join('\n');
}

/** A page of typed text: a dedication, a foreword, a glossary. */
export function matterHtml(
  { type, contentType }: FrontmatterItem | BackmatterItem,
  { heading, text }: MatterContent,
  direction: TextDirection
): string {
  const part =
    type === PublishPlanItemType.Frontmatter
      ? 'ink-frontmatter'
      : 'ink-backmatter';
  return [
    `<section class="${part} ${part}-${cssSafe(contentType)}">`,
    ...(heading
      ? [`<h2 class="${part}-title">${textHtml(heading, direction)}</h2>`]
      : []),
    paragraphsHtml(text, direction),
    '</section>',
  ].join('\n');
}
