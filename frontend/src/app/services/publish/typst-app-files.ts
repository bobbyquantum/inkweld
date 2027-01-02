import { version } from '@myriaddreamin/typst-ts-web-compiler/package.json';

import { startTypst } from './typst-engine';
import { FontFiles } from './typst-font-files';
import {
  type TypesetBook,
  typesetBook,
  type TypstBook,
  type TypstFormat,
} from './typst-typesetter';

/**
 * The WebAssembly file of Typst. A browser may keep it for a year, and it only
 * fits the code that was made with it, so the address names the version.
 */
const PROGRAM = `assets/wasm/typst_ts_web_compiler_bg.wasm?v=${version}`;

export interface TypesetRequest {
  book: TypstBook;
  format: TypstFormat;
  /** The address of the app, to which those of its files are relative. */
  appUrl: string;
}

/**
 * Sets a book with the program and the fonts that come with the app.
 *
 * @param signal Stops it until the program has the book. A worker needs none:
 * it is ended.
 */
export function typesetWithAppFiles(
  { book, format, appUrl }: TypesetRequest,
  signal?: AbortSignal
): Promise<TypesetBook> {
  const addressOf = (path: string) => new URL(path, appUrl).href;
  const fonts = new FontFiles(addressOf('assets/fonts/'));
  return typesetBook(book, format, {
    engine: startTypst(addressOf(PROGRAM)),
    loadFile: name => fonts.load(name),
    signal,
  });
}
