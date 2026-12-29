/**
 * Text without styles, such as a title, a name or a typed dedication, as HTML
 * for a web page and an e-book. `around` is the direction of the book: a text
 * that runs the other way says so.
 */
import { type TextDirection } from '@utils/text-direction';

import { dirAttribute, isolatedHtml, ownDirection } from './direction-markup';
import { escapeXml } from './epub-utils';

/** A text that stands on its own beside others, such as a title or a name. */
export function textHtml(text: string, around: TextDirection): string {
  return isolatedHtml(escapeXml(text), ownDirection(text, around));
}

/** Typed text as paragraphs of the book. Single line breaks are kept. */
export function paragraphsHtml(text: string, around: TextDirection): string {
  return text
    .replaceAll('\r\n', '\n')
    .split(/\n\s*\n/)
    .map(paragraph => paragraph.trim())
    .filter(Boolean)
    .map(paragraph => {
      const lines = paragraph.split('\n').map(escapeXml).join('<br />');
      const dir = dirAttribute(ownDirection(paragraph, around));
      return `<p class="ink-doc-paragraph"${dir}>${lines}</p>`;
    })
    .join('\n');
}
