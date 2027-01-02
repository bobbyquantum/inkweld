import type { OpenBook } from '@services/publish/typst.service';

/** A paperback, in points. */
const SIZE = { width: 360, height: 540 };

const CHAPTERS = 11;

const line = (text: string, y: number, size = 12) =>
  `<text x="40" y="${y}" font-family="Literata" font-size="${size}" fill="#222">${text}</text>`;

/** An entry of the contents, with the area over it that can be pressed. */
const entry = (chapter: number) => {
  const y = 90 + chapter * 24;
  return (
    line(`Chapter ${chapter} … ${chapter + 1}`, y) +
    `<a href="#" data-page="${chapter + 1}">` +
    `<rect class="pseudo-link" x="40" y="${y - 14}" width="280" height="20"/></a>`
  );
};

const contents = () =>
  line('Contents', 70, 18) +
  Array.from({ length: CHAPTERS }, (_, i) => entry(i + 1)).join('');

const chapter = (page: number) =>
  line(`Chapter ${page}`, 70, 18) +
  line('The harbour lay quiet under a thin fog.', 110) +
  line(`${page + 1}`, 510, 10);

const drawPage = (page: number) =>
  `<svg viewBox="0 0 ${SIZE.width} ${SIZE.height}">` +
  `${page === 0 ? contents() : chapter(page)}</svg>`;

/**
 * A book that is open to look at its pages: the contents, and a page for each
 * chapter. The program that sets and draws books isn't served to stories.
 */
export const storyBook = (
  draw: OpenBook['draw'] = page => Promise.resolve(drawPage(page))
): OpenBook => ({
  sizes: Array.from({ length: CHAPTERS + 1 }, () => SIZE),
  letters: '',
  draw,
  close: () => undefined,
});
