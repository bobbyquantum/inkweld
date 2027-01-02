import {
  type BookText,
  chooseFonts,
  coverageOf,
  fontFilesOf,
  type LoadFamily,
} from './typst-fonts';

/**
 * What a book becomes: a PDF file, or a file of its pages, from which
 * `typst-pages.ts` draws them one by one.
 */
export type TypstFormat = 'pdf' | 'pages';

/** A book as Typst markup: its rules and functions, then its text. */
export interface TypstBook extends BookText {
  /** Its pictures, by the path that the markup has for them. */
  pictures: ReadonlyMap<string, Uint8Array>;
}

export interface TypesetBook {
  content: Uint8Array;
  /** Families that could not be loaded, or not completely. */
  missingFonts: string[];
  /** Signs that no font has. They are printed as empty boxes. */
  missingSigns: string[];
}

/**
 * How many pages a PDF can have. The part of Typst that writes it calls itself
 * once for every page, and there is room for a little more than this many calls.
 * A browser can have less room, mostly in a worker.
 */
export const MAX_PDF_PAGES = 1900;

/** Why there is no book. */
export type TypesettingFailure =
  /** The program that sets it could not be loaded. */
  | 'engine'
  /** Not a single font could be loaded. */
  | 'fonts'
  /** It has more pages than can be written into one PDF here. */
  | 'pages'
  /** It is too large in another way: the memory ran out. */
  | 'size'
  /** There is a mistake in the markup. */
  | 'markup';

export class TypesettingError extends Error {
  constructor(
    readonly failure: TypesettingFailure,
    message: string,
    /** How many pages the book has, if it got that far. */
    readonly pages?: number
  ) {
    super(message);
    this.name = 'TypesettingError';
  }
}

/** The program that sets a book. */
export interface TypstEngine {
  /**
   * Takes a font file in. Gives the list in which Typst says what the font has
   * (see {@link coverageOf}), or null if it is not a font.
   */
  addFont(file: Uint8Array): Promise<readonly number[] | null>;
  addPicture(path: string, file: Uint8Array): void;
  typeset(markup: string, format: TypstFormat): Promise<Uint8Array>;
}

export interface TypesetterTools {
  engine: Promise<TypstEngine>;
  /** Loads a font file. Gives null if it can't be had. */
  loadFile(name: string): Promise<Uint8Array | null>;
  /** Stops it between two steps. Nothing can stop the engine itself. */
  signal?: AbortSignal;
}

/** Sets a book, in the fonts that it needs. */
export async function typesetBook(
  book: TypstBook,
  format: TypstFormat,
  { engine, loadFile, signal }: TypesetterTools
): Promise<TypesetBook> {
  const missingFonts: string[] = [];
  let hasFonts = false;

  const loadFamily: LoadFamily = async name => {
    signal?.throwIfAborted();
    const names = fontFilesOf(name);
    const [typst, ...files] = await Promise.all([
      engine,
      ...names.map(file => loadFile(file)),
    ]);
    const faces = await Promise.all(
      files.filter(file => file !== null).map(file => typst.addFont(file))
    );
    const loaded = faces.filter(face => face !== null).map(coverageOf);
    if (loaded.length < names.length) missingFonts.push(name);
    if (loaded.length === 0) return null;
    hasFonts = true;
    return { has: codePoint => loaded.every(has => has(codePoint)) };
  };

  const { rules, missing } = await chooseFonts(book, loadFamily);
  if (!hasFonts) throw new TypesettingError('fonts', 'No font could be loaded');

  const typst = await engine;
  signal?.throwIfAborted();
  book.pictures.forEach((file, path) => typst.addPicture(path, file));
  const content = await typst.typeset(rules + book.rules + book.text, format);
  return {
    content,
    missingFonts,
    // A font that didn't arrive may have them.
    missingSigns: missingFonts.length > 0 ? [] : missing,
  };
}
