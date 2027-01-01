import { describe, expect, it, vi } from 'vitest';

import { fontFilesOf, typstFonts } from './typst-fonts';
import {
  typesetBook,
  TypesettingError,
  type TypstBook,
  type TypstEngine,
} from './typst-typesetter';

const BOOK: TypstBook = {
  rules: `#set text(font: ${typstFonts('Lato')})\n`,
  text: 'Dvořák',
  pictures: new Map([['/images/img-1.png', new Uint8Array([7])]]),
};

const LATIN = [0x20, 0x100 - 0x20];
const EUROPEAN = [0x20, 0x250 - 0x20];

/** An engine and a server with fonts. A font file holds its own name here. */
function setUp({
  lacks = () => false,
  has = () => EUROPEAN,
}: {
  /** Whether the server doesn't have the file. */
  lacks?: (file: string) => boolean;
  /** What a font has, or null if the file is no font. */
  has?: (file: string) => readonly number[] | null;
} = {}) {
  const engine = {
    addFont: vi.fn<TypstEngine['addFont']>(file =>
      Promise.resolve(has(new TextDecoder().decode(file)))
    ),
    addPicture: vi.fn<TypstEngine['addPicture']>(),
    typeset: vi.fn<TypstEngine['typeset']>(() =>
      Promise.resolve(new Uint8Array([1]))
    ),
  };
  const loadFile = vi.fn((name: string) =>
    Promise.resolve(lacks(name) ? null : new TextEncoder().encode(name))
  );
  return {
    engine,
    loadFile,
    tools: { engine: Promise.resolve(engine), loadFile },
  };
}

describe('typesetBook', () => {
  it('sets a book with its pictures and the fonts of its rules', async () => {
    const { engine, loadFile, tools } = setUp();

    const book = await typesetBook(BOOK, 'pdf', tools);

    expect(book).toEqual({
      content: new Uint8Array([1]),
      missingFonts: [],
      missingSigns: [],
    });
    expect(loadFile.mock.calls.flat()).toEqual(fontFilesOf('Lato'));
    expect(engine.addFont).toHaveBeenCalledTimes(4);
    expect(engine.addPicture.mock.calls).toEqual([
      ['/images/img-1.png', new Uint8Array([7])],
    ]);
    const [[markup, format]] = engine.typeset.mock.calls;
    expect(format).toBe('pdf');
    expect(markup).toMatch(/^#let stand-ins = [^]*#let fonts\(name\) = /);
    expect(markup.endsWith(BOOK.rules + BOOK.text)).toBe(true);
    expect(engine.addPicture).toHaveBeenCalledBefore(engine.typeset);
  });

  it('takes another font for a sign that one of the faces lacks', async () => {
    const { engine, tools } = setUp({
      has: file => (file === 'lato-700-italic.ttf' ? LATIN : EUROPEAN),
    });

    const { missingSigns } = await typesetBook(BOOK, 'pages', tools);

    expect(missingSigns).toEqual([]);
    expect(engine.typeset.mock.calls[0][0]).toContain('"Lato": "Carlito"');
  });

  it('names the signs that no font has', async () => {
    const { tools } = setUp({ has: () => LATIN });

    expect(await typesetBook(BOOK, 'pdf', tools)).toMatchObject({
      missingFonts: [],
      missingSigns: ['ř'],
    });
  });

  it.each([
    ['can not be loaded', { lacks: isBold }],
    ['is not a font', { has: file => (isBold(file) ? null : LATIN) }],
  ] satisfies [string, Parameters<typeof setUp>[0]][])(
    'names a font if one of its files %s, and no signs, which it may have',
    async (_, server) => {
      const { engine, tools } = setUp({ has: () => LATIN, ...server });

      const book = await typesetBook(BOOK, 'pdf', tools);

      expect(book.missingFonts).toContain('Lato');
      expect(book.missingSigns).toEqual([]);
      expect(engine.typeset).toHaveBeenCalledOnce();
    }
  );

  it('makes no book without a single font', async () => {
    const { engine, tools } = setUp({ lacks: () => true });

    await expect(typesetBook(BOOK, 'pdf', tools)).rejects.toMatchObject({
      failure: 'fonts',
    });
    expect(engine.typeset).not.toHaveBeenCalled();
  });

  it('loads and sets nothing more once it is cancelled', async () => {
    const { engine, loadFile, tools } = setUp({ has: () => LATIN });
    const waiting = new AbortController();
    const reason = new Error('Cancelled');
    engine.addFont.mockImplementationOnce(() => {
      waiting.abort(reason);
      return Promise.resolve(LATIN);
    });

    await expect(
      typesetBook(BOOK, 'pdf', { ...tools, signal: waiting.signal })
    ).rejects.toBe(reason);

    // The files of the first font were on their way, those of others stay there.
    expect(loadFile.mock.calls.flat()).toEqual(fontFilesOf('Lato'));
    expect(engine.addPicture).not.toHaveBeenCalled();
    expect(engine.typeset).not.toHaveBeenCalled();
  });

  it('sets nothing if it is cancelled while its last font arrives', async () => {
    const { engine, tools } = setUp();
    const waiting = new AbortController();
    const reason = new Error('Cancelled');
    engine.addFont.mockImplementation(() => {
      waiting.abort(reason);
      return Promise.resolve(EUROPEAN);
    });

    await expect(
      typesetBook(BOOK, 'pdf', { ...tools, signal: waiting.signal })
    ).rejects.toBe(reason);

    expect(engine.addPicture).not.toHaveBeenCalled();
    expect(engine.typeset).not.toHaveBeenCalled();
  });

  it('passes on that the program could not be loaded', async () => {
    const { loadFile } = setUp();
    const failure = new TypesettingError('engine', 'offline');

    await expect(
      typesetBook(BOOK, 'pdf', { engine: Promise.reject(failure), loadFile })
    ).rejects.toBe(failure);
  });
});

function isBold(file: string): boolean {
  return file.includes('-700-');
}
