import { inject, Injectable, InjectionToken } from '@angular/core';

import type { typesetWithAppFiles } from './typst-app-files';
import type { TypesetAnswer, TypesetRequest } from './typst-requests';
import {
  MAX_PDF_PAGES,
  type TypesetBook,
  TypesettingError,
  type TypstBook,
  type TypstFormat,
} from './typst-typesetter';

/** Where a book can be set. */
export interface TypesettingPlaces {
  /** Starts a worker for one book. */
  startWorker(): Worker;
  /** Sets it in the page, which stands still in the meantime. */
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
      typesetHere: async (book, format, appUrl) => {
        const app = await import('./typst-app-files');
        return app.typesetWithAppFiles(book, format, appUrl);
      },
    }),
  }
);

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
  typeset(
    book: TypstBook,
    format: 'pdf',
    signal: AbortSignal
  ): Promise<TypesetBook<Uint8Array>>;
  typeset(
    book: TypstBook,
    format: 'svg',
    signal: AbortSignal
  ): Promise<TypesetBook<string>>;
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
    const result = await this.places.typesetHere(book, format, request.appUrl);
    signal.throwIfAborted();
    return result;
  }

  private async typesetInWorker(
    request: TypesetRequest,
    signal: AbortSignal
  ): Promise<TypesetBook> {
    signal.throwIfAborted();
    const worker = this.places.startWorker();
    try {
      return await new Promise<TypesetBook>((resolve, reject) => {
        worker.onmessage = ({ data }: MessageEvent<TypesetAnswer>) => {
          if ('result' in data) resolve(data.result);
          else {
            reject(
              new TypesettingError(data.failure, data.message, data.pages)
            );
          }
        };
        worker.onerror = ({ message }) => {
          reject(new TypesettingError('engine', message));
        };
        signal.addEventListener('abort', () => reject(signal.reason as Error));
        worker.postMessage(request);
      });
    } finally {
      worker.terminate();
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
