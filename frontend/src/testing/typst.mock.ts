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
      format: TypstFormat,
      _signal: AbortSignal
    ): Promise<TypesetBook> =>
      Promise.resolve({
        content: format === 'pdf' ? new Uint8Array([1, 2, 3]) : '<svg></svg>',
        missingFonts: [],
        missingSigns: [],
      })
  );
  return {
    typeset,
    /** The newest book. */
    book(): TypstBook {
      const call = typeset.mock.lastCall;
      if (!call) throw new Error('No book was typeset');
      return call[0];
    },
  };
}
