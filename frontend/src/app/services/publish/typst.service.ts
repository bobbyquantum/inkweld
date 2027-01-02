import { inject, Injectable, InjectionToken } from '@angular/core';
import { untilAborted } from '@utils/until-aborted';

import type { TypesetRequest, typesetWithAppFiles } from './typst-app-files';
import type { BookOfPages, PagesRequest } from './typst-pages';
import { askWorker } from './typst-requests';
import {
  MAX_PDF_PAGES,
  type TypesetBook,
  TypesettingError,
  type TypstBook,
  type TypstFormat,
} from './typst-typesetter';

/** Where a book can be set, and its pages drawn. */
export interface TypesettingPlaces {
  /** Starts a worker that sets one book. */
  startWorker(): Worker;
  /** Starts one that draws the pages of a book. */
  startDrawing(): Worker;
  /** Sets a book in the page, which stands still in the meantime. */
  typesetHere: typeof typesetWithAppFiles;
}

/** The places of the app. A test puts its own there. */
export const TYPESETTING_PLACES = new InjectionToken<TypesettingPlaces>(
  'TypesettingPlaces',
  {
    providedIn: 'root',
    factory: () => ({
      startWorker: () =>
        new Worker(new URL('./typst.worker', import.meta.url), {
          type: 'module',
        }),
      startDrawing: () =>
        new Worker(new URL('./typst-pages.worker', import.meta.url), {
          type: 'module',
        }),
      typesetHere: async (request, signal) => {
        const app = await import('./typst-app-files');
        return app.typesetWithAppFiles(request, signal);
      },
    }),
  }
);

/** A book that is open to be looked at. */
export interface OpenBook extends BookOfPages {
  /** Draws a page as SVG. The first one is 0. */
  draw(page: number): Promise<string>;
  /** Frees the memory. Nothing can be drawn any more, what is asked for is refused. */
  close(): void;
}

/**
 * Typesets books beside the page, so that the page can be used in the meantime.
 *
 * Every book has a worker of its own, which ends with it. So nothing of a book
 * is left for the next one, neither its memory nor a crash, and a book that
 * nobody waits for any more stops at once.
 */
@Injectable({ providedIn: 'root' })
export class TypstService {
  private readonly places = inject(TYPESETTING_PLACES);

  /**
   * @param signal Stops the work. The promise is then rejected with its reason.
   * @throws TypesettingError if there is no book.
   */
  async typeset(
    book: TypstBook,
    format: TypstFormat,
    signal: AbortSignal
  ): Promise<TypesetBook> {
    const request: TypesetRequest = { book, format, appUrl: document.baseURI };
    try {
      return await this.typesetInWorker(request, signal);
    } catch (error) {
      if (!fitsInThePage(error)) throw error;
    }
    return untilAborted(() => this.places.typesetHere(request, signal), signal);
  }

  private async typesetInWorker(
    request: TypesetRequest,
    signal: AbortSignal
  ): Promise<TypesetBook> {
    signal.throwIfAborted();
    const worker = this.places.startWorker();
    try {
      return await askWorker(worker, request, signal);
    } finally {
      worker.terminate();
    }
  }

  /**
   * Typesets a book to look at. The drawings of all its pages together would
   * need gigabytes, so each one is made when it is asked for. The worker that
   * does it needs far less memory than the one that sets the book, and stays
   * until the book is closed.
   *
   * @param signal Stops the work. The promise is then rejected with its reason.
   * @throws TypesettingError if there is no book.
   */
  async open(book: TypstBook, signal: AbortSignal): Promise<OpenBook> {
    const { content: file } = await this.typeset(book, 'pages', signal);
    const worker = this.places.startDrawing();
    const closed = new AbortController();
    const close = () => {
      closed.abort();
      worker.terminate();
    };
    try {
      const request: PagesRequest = { file, appUrl: document.baseURI };
      const pages = await askWorker<BookOfPages>(worker, request, signal, file);
      return {
        ...pages,
        draw: page => askWorker(worker, { page }, closed.signal),
        close,
      };
    } catch (error) {
      close();
      throw error;
    }
  }
}

/**
 * Whether a book had too many pages for the worker, but not for the page. In
 * Chromium a worker has room for the calls of about 1,150 pages.
 */
function fitsInThePage(error: unknown): boolean {
  return (
    error instanceof TypesettingError &&
    error.failure === 'pages' &&
    error.pages! <= MAX_PDF_PAGES
  );
}
