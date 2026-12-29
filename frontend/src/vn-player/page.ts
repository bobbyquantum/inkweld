/**
 * The self-contained page a novel is exported as: story, pictures, styles
 * and player in one HTML file that works from a disk, without a network.
 */
import { inkOn, type Story } from '@inkweld/visual-novel';

import { playerStyles } from './themes';
import { type PlayerStrings } from './types';

/** Ids of the data the player's entry point reads. */
export const STORY_ELEMENT_ID = 'novel-story';
export const SETUP_ELEMENT_ID = 'novel-setup';

export interface PageSetup {
  lang: string;
  strings: PlayerStrings;
  /** Image references of the story → data URIs. */
  images: Record<string, string>;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** JSON that can't end the script element it stands in. */
function embeddable(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', String.raw`\u003c`)
    .replaceAll('\u2028', String.raw`\u2028`)
    .replaceAll('\u2029', String.raw`\u2029`);
}

/** What the page brings along, see `scripts/build-novel-player.ts`. */
export interface PageParts {
  /** The bundled player. */
  script: string;
  /** `@font-face` rules with the typefaces of the story's design in them. */
  fonts: string;
}

export function novelPage(
  story: Story,
  setup: PageSetup,
  { script, fonts }: PageParts
): string {
  const author = story.author
    ? `\n<meta name="author" content="${escapeHtml(story.author)}">`
    : '';
  const description = story.subtitle
    ? `\n<meta name="description" content="${escapeHtml(story.subtitle)}">`
    : '';
  const { pageColor, theme } = story.look;
  const ink = inkOn(pageColor);
  // A script element ends at the first closing tag, even inside a string.
  const safeScript = script.replaceAll(/<\/(script)/gi, String.raw`<\/$1`);
  return `<!doctype html>
<html lang="${escapeHtml(setup.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="generator" content="Inkweld">${author}${description}
<meta name="theme-color" content="${pageColor}">
<title>${escapeHtml(story.title)}</title>
<style>
html, body { height: 100%; margin: 0; background: ${pageColor}; }
#novel { height: 100vh; height: 100dvh; }
${fonts}
${playerStyles(theme)}</style>
</head>
<body>
<div id="novel"></div>
<noscript>
<style>#novel { display: none; } p { margin: 3em auto; padding: 0 1.5em; max-width: 34em; color: ${ink}; font: 1.1em/1.5 system-ui, sans-serif; }</style>
<p><strong>${escapeHtml(story.title)}</strong></p>
<p>${escapeHtml(setup.strings.needsBrowser)}</p>
</noscript>
<script type="application/json" id="${STORY_ELEMENT_ID}">${embeddable(story)}</script>
<script type="application/json" id="${SETUP_ELEMENT_ID}">${embeddable(setup)}</script>
<script>${safeScript}</script>
</body>
</html>
`;
}
