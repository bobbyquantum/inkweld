import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { typesetWithAppFiles } from './typst-app-files';
import { typstFonts } from './typst-fonts';
import type { TypstBook } from './typst-typesetter';

const APP = 'https://inkweld.test/app/';

const RULES = `#set page(width: 10cm, height: 10cm)
#set text(font: ${typstFonts('Lato')})
`;

const book = (text: string, pictures: TypstBook['pictures'] = new Map()) => ({
  rules: RULES,
  text,
  pictures,
});

/** Typst itself, out of the installed packages, with real fonts. */
describe('typesetWithAppFiles', () => {
  /** What the app's server sends, by its path. */
  let files: Map<string, Uint8Array<ArrayBuffer>>;
  let requested: string[];

  beforeEach(() => {
    files = appFiles();
    requested = [];
    vi.stubGlobal('fetch', (address: string | URL) => {
      const path = String(address).replace(APP, '');
      requested.push(path);
      const file = files.get(path);
      return Promise.resolve(
        file
          ? new Response(file, {
              headers: {
                'content-type': path.startsWith('assets/wasm/')
                  ? 'application/wasm'
                  : 'font/ttf',
              },
            })
          : new Response('Not found', { status: 404 })
      );
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('says so if the program can not be had', async () => {
    files.delete(moduleOf('web-compiler').address);

    await expect(
      typesetWithAppFiles(book('Hello'), 'pdf', APP)
    ).rejects.toMatchObject({ failure: 'engine' });
  });

  it('makes a PDF with the pictures of the book', async () => {
    const picture =
      '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>';

    const { content, ...rest } = await typesetWithAppFiles(
      book(
        '= Hello\n#image("/images/img-1.svg")',
        new Map([['/images/img-1.svg', new TextEncoder().encode(picture)]])
      ),
      'pdf',
      APP
    );

    expect(String.fromCharCode(...(content.slice(0, 5) as Uint8Array))).toBe(
      '%PDF-'
    );
    expect(rest).toEqual({ missingFonts: [], missingSigns: [] });
    // Nothing from another server, such as Typst's own fonts
    expect(new Set(requested)).toEqual(
      new Set([
        moduleOf('web-compiler').address,
        'assets/fonts/lato-400-normal.ttf',
        'assets/fonts/lato-400-italic.ttf',
        'assets/fonts/lato-700-normal.ttf',
        'assets/fonts/lato-700-italic.ttf',
      ])
    );
  });

  it('draws the pages of a preview', async () => {
    const { content } = await typesetWithAppFiles(
      book('Hello #pagebreak() again'),
      'svg',
      APP
    );

    const drawing = new DOMParser().parseFromString(
      content as string,
      'text/html'
    );
    const pages = drawing.querySelectorAll('.typst-page');
    expect(Array.from(pages, page => page.textContent?.trim())).toEqual([
      'Hello',
      'again',
    ]);
  });

  it('names the font whose file is damaged, and the one that is not there', async () => {
    files.set('assets/fonts/lato-400-italic.ttf', new Uint8Array([1, 2, 3]));

    const { missingFonts } = await typesetWithAppFiles(
      book('Dvo\u0159\u00e1k'),
      'pdf',
      APP
    );

    expect(missingFonts.slice(0, 2)).toEqual(['Lato', 'Carlito']);
  });

  it('says what is wrong with the markup', async () => {
    await expect(
      typesetWithAppFiles(book('#nothing'), 'pdf', APP)
    ).rejects.toMatchObject({
      failure: 'markup',
      message: expect.stringContaining('unknown variable: nothing') as string,
    });
  });
});

/** A WebAssembly file of Typst, and its address in the app. */
function moduleOf(name: 'web-compiler' | 'renderer') {
  const folder = `node_modules/@myriaddreamin/typst-ts-${name}`;
  const file = `typst_ts_${name.replace('-', '_')}_bg.wasm`;
  const { version } = JSON.parse(
    readFileSync(`${folder}/package.json`, 'utf8')
  ) as { version: string };
  return {
    address: `assets/wasm/${file}?v=${version}`,
    bytes: readFileSync(`${folder}/pkg/${file}`),
  };
}

/** The files that the build puts into the app's folder of assets. */
function appFiles(): Map<string, Uint8Array<ArrayBuffer>> {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const name of ['web-compiler', 'renderer'] as const) {
    const { address, bytes } = moduleOf(name);
    files.set(address, bytes);
  }

  // The fonts of the app are downloaded, so they may not be there. The ones
  // that the server draws canvases with are part of the repository.
  const pack = readFileSync('../backend/assets/canvas-fonts.pack.bin');
  const start = 4 + pack.readUInt32LE(0);
  const fonts = JSON.parse(pack.toString('utf8', 4, start)) as {
    family: string;
    bold: boolean;
    italic: boolean;
    offset: number;
    length: number;
  }[];
  for (const { family, bold, italic, offset, length } of fonts) {
    if (family !== 'Lato') continue;
    const face = `${bold ? 700 : 400}-${italic ? 'italic' : 'normal'}`;
    files.set(
      `assets/fonts/lato-${face}.ttf`,
      pack.subarray(start + offset, start + offset + length)
    );
  }
  return files;
}
