import { version as rendererVersion } from '@myriaddreamin/typst-ts-renderer/package.json';
import { version as compilerVersion } from '@myriaddreamin/typst-ts-web-compiler/package.json';

import { startTypst } from './typst-engine';
import { FontFiles } from './typst-font-files';
import {
  type TypesetBook,
  typesetBook,
  type TypstBook,
  type TypstFormat,
} from './typst-typesetter';

/**
 * The WebAssembly files of Typst. A browser may keep them for a year, and they
 * only fit the code that was made with them, so the addresses name the version.
 */
const COMPILER = `assets/wasm/typst_ts_web_compiler_bg.wasm?v=${compilerVersion}`;
const RENDERER = `assets/wasm/typst_ts_renderer_bg.wasm?v=${rendererVersion}`;

/**
 * Sets a book with the program and the fonts that come with the app.
 *
 * @param appUrl The address of the app, to which those of its files are relative.
 */
export function typesetWithAppFiles(
  book: TypstBook,
  format: TypstFormat,
  appUrl: string
): Promise<TypesetBook> {
  const addressOf = (path: string) => new URL(path, appUrl).href;
  const fonts = new FontFiles(addressOf('assets/fonts/'));
  return typesetBook(book, format, {
    engine: startTypst({
      compiler: addressOf(COMPILER),
      renderer: addressOf(RENDERER),
    }),
    loadFile: name => fonts.load(name),
  });
}
