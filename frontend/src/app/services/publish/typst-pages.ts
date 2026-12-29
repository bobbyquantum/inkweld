import {
  createTypstRenderer,
  type RenderSession,
} from '@myriaddreamin/typst.ts/renderer';
import { version } from '@myriaddreamin/typst-ts-renderer/package.json';

/** The part of Typst that draws. Its address names its version, like the other one's. */
const RENDERER = `assets/wasm/typst_ts_renderer_bg.wasm?v=${version}`;

/** How large a page is, in points of the print. */
export interface PageSize {
  width: number;
  height: number;
}

/** What is the same for the whole book. */
export interface BookOfPages {
  sizes: PageSize[];
  /** The shapes of all its letters, for an SVG that stands beside the pages. */
  letters: string;
}

/** What the page asks of the worker that draws: first a book, then its pages. */
export type PagesRequest =
  | {
      /** The book in the format `pages` of `typst-typesetter.ts`. */
      file: Uint8Array;
      /** The address of the app, to which that of the program is relative. */
      appUrl: string;
    }
  | { page: number };

/** Keeps a book open, and draws the pages that are asked for. */
export function pageDrawer(): (
  request: PagesRequest
) => Promise<BookOfPages | string> {
  let pages: Pages;
  return async request => {
    if ('page' in request) return pages.draw(request.page);
    pages = await openBook(request.file, new URL(RENDERER, request.appUrl));
    return { sizes: pages.sizes, letters: pages.letters };
  };
}

async function openBook(file: Uint8Array, program: URL): Promise<Pages> {
  const renderer = createTypstRenderer();
  await renderer.init({ getModule: () => program });
  return new Promise((resolve, reject) => {
    renderer
      .runWithSession({ format: 'vector', artifactContent: file }, book => {
        resolve(new Pages(book));
        // The book is closed when this ends, so it never does.
        return new Promise(() => undefined);
      })
      .catch(reject);
  });
}

/** Where in the book to look. Its pages stand one below the other. */
interface Window {
  top: number;
  bottom: number;
}

const BESIDE_THE_BOOK: Window = { top: -2, bottom: -1 };

class Pages implements BookOfPages {
  readonly sizes: PageSize[];
  readonly letters: string;

  constructor(private readonly book: RenderSession) {
    this.sizes = book
      .retrievePagesInfo()
      .map(({ width, height }) => ({ width, height }));
    this.letters = definitions(this.look(BESIDE_THE_BOOK), 'glyph');
  }

  draw(page: number): string {
    const { width, height } = this.sizes[page];
    const top = this.sizes
      .slice(0, page)
      .reduce((sum, above) => sum + above.height, 0);

    // What has been in the window before, the program doesn't draw again.
    this.look(BESIDE_THE_BOOK);
    const answer = this.look({ top: top + 1, bottom: top + height - 1 });
    // It has a group for every page of the book, but only this one is filled.
    const drawing = answer.split(/(?=<g class="typst-page")/)[page + 1];
    return (
      `<svg viewBox="0 0 ${width} ${height}">` +
      definitions(answer, 'clip-path') +
      drawing
        .replace(/ transform="[^"]*"/, '')
        .replace(/<\/svg>$/, '')
        .replaceAll(LINK_TO_PAGE, 'href="#" data-page="$1"') +
      '</svg>'
    );
  }

  private look({ top, bottom }: Window): string {
    return this.book.renderSvgDiff({
      window: { lo: { x: 0, y: top }, hi: { x: 1, y: bottom } },
    });
  }
}

/** Such links call a function that belongs to a web page of Typst's own. */
const LINK_TO_PAGE =
  /xlink:href="#" onclick="handleTypstLocation\(this, (\d+),[^"]*"/g;

function definitions(answer: string, kind: 'glyph' | 'clip-path'): string {
  const end = '</defs>';
  const start = answer.indexOf(`<defs class="${kind}">`);
  return answer.slice(start, answer.indexOf(end, start) + end.length);
}
