import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { typesetWithAppFiles } from './typst-app-files';
import { typstFonts } from './typst-fonts';
import { type BookOfPages, pageDrawer } from './typst-pages';
import type { TypstFormat } from './typst-typesetter';

const APP = 'https://inkweld.test/app/';

const RULES = `#set page(width: 10cm, height: 10cm)
#set text(font: ${typstFonts('Lato')})
`;

const PICTURE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>';

/** Sets a text in which the picture can stand. */
const typeset = (text: string, format: TypstFormat = 'pdf') =>
  typesetWithAppFiles({
    book: {
      rules: RULES,
      text,
      pictures: new Map([
        ['/images/img-1.svg', new TextEncoder().encode(PICTURE)],
      ]),
    },
    format,
    appUrl: APP,
  });

/** Typst itself, out of the installed packages, with real fonts. */
describe('Typst', () => {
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

    await expect(typeset('Hello')).rejects.toMatchObject({
      failure: 'engine',
    });
  });

  it('makes a PDF with the pictures of the book', async () => {
    const { content, ...rest } = await typeset(
      '= Hello\n#image("/images/img-1.svg")'
    );

    expect(String.fromCharCode(...content.slice(0, 5))).toBe('%PDF-');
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

  it('names the font whose file is damaged, and the one that is not there', async () => {
    files.set('assets/fonts/lato-400-italic.ttf', new Uint8Array([1, 2, 3]));

    const { missingFonts } = await typeset('Dvo\u0159\u00e1k');

    expect(missingFonts.slice(0, 2)).toEqual(['Lato', 'Carlito']);
  });

  it('says what is wrong with the markup', async () => {
    await expect(typeset('#nothing')).rejects.toMatchObject({
      failure: 'markup',
      message: expect.stringContaining('unknown variable: nothing') as string,
    });
  });

  describe('drawing pages', () => {
    /** Sets a text, and opens it to look at its pages. */
    async function open(text: string) {
      const { content } = await typeset(text, 'pages');
      const ask = pageDrawer();
      const book = (await ask({ file: content, appUrl: APP })) as BookOfPages;
      const draw = (page: number) => ask({ page }) as Promise<string>;
      return { ...book, draw };
    }

    const parse = (svg: string) => {
      const { body } = new DOMParser().parseFromString(svg, 'text/html');
      return body.firstElementChild!;
    };
    const idsIn = (svg: string) =>
      Array.from(parse(svg).querySelectorAll('[id]'), ({ id }) => id);

    it('gives the size of every page, and draws the ones that are asked for', async () => {
      const { sizes, draw } = await open(
        'Hello <b>\n#page(width: 20cm)[wide]\nagain'
      );

      expect(sizes.map(({ width, height }) => [width, height])).toEqual([
        [closeTo(283.5), closeTo(283.5)],
        [closeTo(567), closeTo(283.5)],
        [closeTo(283.5), closeTo(283.5)],
      ]);
      const wide = parse(await draw(1));
      expect(wide.tagName).toBe('svg');
      expect(wide.getAttribute('viewBox')).toMatch(/^0 0 566\.9\d* 283\.4/);
      expect(wide.textContent).toBe('wide');
      expect(wide.querySelector('.typst-page')!.hasAttribute('transform')).toBe(
        false
      );
      expect(parse(await draw(2)).textContent).toBe('again');
      expect(parse(await draw(0)).textContent).toContain('Hello');
    });

    it('draws a page completely, whatever was drawn before', async () => {
      const { draw } = await open(
        '#set page(header: [The same line])\nOne #pagebreak() Two'
      );

      const first = await draw(0);
      const second = await draw(1);

      expect(parse(first).textContent).toBe('The same lineOne');
      expect(parse(second).textContent).toBe('The same lineTwo');
      const place = (svg: string) =>
        svg.replaceAll(/ data-[a-z-]+="[^"]*"/g, '');
      expect(place(await draw(0))).toBe(place(first));
      expect(place(await draw(1))).toBe(place(second));
    });

    it('gives the shapes of all letters with the book', async () => {
      const { letters, draw } = await open('abc #pagebreak() xyz');

      const shapes = idsIn(`<svg>${letters}</svg>`);
      const used = async (page: number) =>
        Array.from(parse(await draw(page)).querySelectorAll('use'), use =>
          use.getAttribute('href')!.slice(1)
        );
      expect(shapes).toHaveLength(6);
      expect(shapes).toEqual(
        expect.arrayContaining([...(await used(0)), ...(await used(1))])
      );
    });

    it('gives a page the clipped boxes and the gradients that stand on it', async () => {
      const { draw } = await open(
        '#let box = block(clip: true, radius: 9pt, fill: gradient.linear(red, blue))[' +
          '#image("/images/img-1.svg", width: 4cm)]\n' +
          '#box #pagebreak() #box #pagebreak() Nothing'
      );

      for (const svg of [await draw(0), await draw(1), await draw(0)]) {
        const needed = Array.from(
          svg.matchAll(/url\(#([^)]+)\)/g),
          ([, id]) => id
        );
        expect(needed.length).toBeGreaterThan(1);
        expect(idsIn(svg)).toEqual(expect.arrayContaining(needed));
        expect(svg).toContain('<image ');
      }
      expect(idsIn(await draw(2))).toEqual([]);
    });

    it('names the page that a link leads to', async () => {
      const { draw } = await open(
        '#link(<end>)[to the end] #link("https://example.com/?a=1&b=2")[away]\n' +
          '#pagebreak() The end <end>'
      );

      const [inside, outside] = parse(await draw(0)).querySelectorAll('a');
      expect(inside.getAttribute('data-page')).toBe('2');
      expect(inside.getAttribute('href')).toBe('#');
      expect(inside.hasAttribute('onclick')).toBe(false);
      expect(outside.getAttribute('xlink:href')).toBe(
        'https://example.com/?a=1&b=2'
      );
      expect(outside.getAttribute('target')).toBe('_blank');
    });

    it('takes a text for a text', async () => {
      const text = '<img src=x onerror="alert(1)"> &amp; </svg><script>';

      const { draw } = await open(`#${JSON.stringify(text)}`);

      const svg = parse(await draw(0));
      expect(svg.textContent).toBe(text);
      expect(svg.querySelector('img, script')).toBeNull();
      expect(svg.nextSibling).toBeNull();
    });

    it.each([
      [
        'the program can not be had',
        () => files.delete(moduleOf('renderer').address),
        [1],
      ],
      ['the file is broken', () => undefined, [1, 2, 3]],
    ])('says so if %s', async (_, prepare, file) => {
      prepare();

      await expect(
        pageDrawer()({ file: new Uint8Array(file), appUrl: APP })
      ).rejects.toThrow();
    });
  });
});

const closeTo = (points: number) => expect.closeTo(points, 0) as number;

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
