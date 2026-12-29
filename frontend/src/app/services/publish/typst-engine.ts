import {
  createTypstCompiler,
  createTypstFontBuilder,
  type TypstCompiler,
  type TypstFontBuilder,
} from '@myriaddreamin/typst.ts/compiler';
import { disableDefaultFontAssets } from '@myriaddreamin/typst.ts/dist/esm/options.init.mjs';

import {
  MAX_PDF_PAGES,
  TypesettingError,
  type TypstEngine,
  type TypstFormat,
} from './typst-typesetter';

const MAIN_FILE = '/book.typ';

/** Tells the number of the page that it stands on, and prints nothing. */
const PAGE_COUNT = '\n#context [#metadata(here().page()) <page-count>]';

/**
 * Typst itself. It is a program of 28 MB, whose memory never shrinks, and after
 * a crash it can't be used again. So it runs in a worker of its own for every
 * book (`TypstService`).
 *
 * @param program The address of its WebAssembly file.
 */
export async function startTypst(program: string): Promise<TypstEngine> {
  const compiler = createTypstCompiler();
  const fonts = createTypstFontBuilder();
  try {
    await compiler.init({
      getModule: () => program,
      // Its own fonts would come from another server.
      beforeBuild: [disableDefaultFontAssets()],
    });
    await fonts.init({ getModule: () => program });
  } catch (error) {
    throw new TypesettingError('engine', String(error));
  }
  return new Typst(compiler, fonts);
}

class Typst implements TypstEngine {
  constructor(
    private readonly compiler: TypstCompiler,
    private readonly fonts: TypstFontBuilder
  ) {}

  async addFont(file: Uint8Array): Promise<readonly number[] | null> {
    const { info } = (await this.fonts.getFontInfo(file)) as {
      info: { coverage: number[] }[];
    };
    if (info.length === 0) return null;
    await this.fonts.addFontData(file);
    return info[0].coverage;
  }

  addPicture(path: string, file: Uint8Array): void {
    this.compiler.mapShadow(path, file);
  }

  async typeset(markup: string, format: TypstFormat): Promise<Uint8Array> {
    await this.fonts.build(fonts => {
      this.compiler.setFonts(fonts);
      return Promise.resolve();
    });
    this.compiler.addSource(MAIN_FILE, markup + PAGE_COUNT);
    return this.compile(format === 'pdf' ? 'pdf' : 'vector');
  }

  /**
   * Lays the book out and writes it. Laying it out is what takes most of the
   * time, but it is the writer of a PDF that a long book is too much for.
   */
  private async compile(format: 'pdf' | 'vector'): Promise<Uint8Array> {
    let pages: number | undefined;
    try {
      return await this.compiler.runWithWorld(
        { mainFilePath: MAIN_FILE },
        async world => {
          const layout = await world.compile();
          stopOnMistake(layout.diagnostics);
          [pages] = await world.query<number[]>({
            selector: '<page-count>',
            field: 'value',
          });
          const written = await world[format]();
          if (!written.result) stopOnMistake(written.diagnostics);
          return written.result!;
        }
      );
    } catch (error) {
      if (error instanceof TypesettingError) throw error;
      throw crash(error, pages);
    }
  }
}

/**
 * Why the program broke off. If it has laid the pages out, their number can be
 * the reason: a browser that has no more room for calls says so, and the room
 * that the program itself has can end first.
 */
export function crash(
  error: unknown,
  pages: number | undefined
): TypesettingError {
  const message = String(error);
  const tooManyPages =
    pages !== undefined &&
    (pages > MAX_PDF_PAGES || /call stack|recursion/.test(message));
  return new TypesettingError(tooManyPages ? 'pages' : 'size', message, pages);
}

function stopOnMistake(
  messages: { severity: string; message: string }[] = []
): void {
  const mistake = messages.find(({ severity }) => severity === 'error');
  if (mistake) throw new TypesettingError('markup', mistake.message);
}
