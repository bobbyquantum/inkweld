import type { OpenBook } from '@services/publish/typst.service';
import type {
  TypesetBook,
  TypstBook,
  TypstFormat,
} from '@services/publish/typst-typesetter';
import { vi } from 'vitest';

/**
 * Stands in for the `TypstService` in tests of what goes into a PDF. It keeps
 * the books that it was given, and makes a tiny file of each.
 */
export function createTypstMock() {
  const typeset = vi.fn(
    (
      _book: TypstBook,
      _format: TypstFormat,
      _signal: AbortSignal
    ): Promise<TypesetBook> =>
      Promise.resolve({
        content: new Uint8Array([1, 2, 3]),
        missingFonts: [],
        missingSigns: [],
      })
  );
  return {
    typeset,
    async open(book: TypstBook, signal: AbortSignal): Promise<OpenBook> {
      await typeset(book, 'pages', signal);
      return createOpenBook(1);
    },
    /** The newest book. */
    book(): TypstBook {
      const call = typeset.mock.lastCall;
      if (!call) throw new Error('No book was typeset');
      return call[0];
    },
  };
}

/** A book with this many pages. On each of them stands its number. */
export function createOpenBook(pages: number) {
  return {
    sizes: Array.from({ length: pages }, () => ({ width: 300, height: 400 })),
    letters: '<defs class="glyph"></defs>',
    draw: vi.fn<OpenBook['draw']>(page =>
      Promise.resolve(
        `<svg viewBox="0 0 300 400"><text x="20" y="40">${page + 1}</text></svg>`
      )
    ),
    close: vi.fn<OpenBook['close']>(),
  } satisfies OpenBook;
}
