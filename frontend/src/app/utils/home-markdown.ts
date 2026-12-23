import { Marked } from 'marked';

import { escapeHtml } from './fuzzy-match';

/** Links a home page may hold. Anything else is shown as plain text. */
const SAFE_LINK = /^(?:https?:\/\/|mailto:)/i;

const homeMarkdown = new Marked({
  async: false,
  breaks: true,
  gfm: true,
  renderer: {
    // HTML is shown as typed rather than half-working after sanitizing.
    html: ({ text }) => escapeHtml(text),
    // An image address would load from any site for every reader; the image
    // block shows the project's own media instead.
    image: ({ text }) => escapeHtml(text),
    link({ href, tokens }) {
      const label = this.parser.parseInline(tokens);
      return SAFE_LINK.test(href)
        ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`
        : label;
    },
  },
});

/**
 * Render a home page text block. The result still goes through Angular's
 * `[innerHTML]` sanitizer.
 */
export function renderHomeMarkdown(markdown: string): string {
  try {
    return homeMarkdown.parse(markdown) as string;
  } catch {
    // Absurdly deep nesting overflows the parser's stack. One such text must
    // not take the whole page down for everyone.
    return `<p>${escapeHtml(markdown)}</p>`;
  }
}
