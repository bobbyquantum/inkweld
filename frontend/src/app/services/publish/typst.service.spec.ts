import { TestBed } from '@angular/core/testing';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

import { TYPESETTING_PLACES, TypstService } from './typst.service';
import type { typesetWithAppFiles } from './typst-app-files';
import { answerRequests } from './typst-requests';
import {
  type TypesetBook,
  TypesettingError,
  type TypstBook,
} from './typst-typesetter';

const BOOK: TypstBook = {
  rules: '#set page()\n',
  text: 'Hello',
  language: 'en',
  pictures: new Map([['/cover', new Uint8Array([1, 2])]]),
};

const typeset = (content: string | Uint8Array): TypesetBook => ({
  content,
  missingFonts: ['Lato'],
  missingSigns: ['⎺'],
});

/** A book as it can be compared: an array from a worker is of another class. */
const plain = ({ pictures, ...text }: TypstBook) => ({
  ...text,
  pictures: Array.from(pictures, ([path, file]) => [path, ...file]),
});

describe('TypstService', () => {
  let inWorker: Mock<typeof typesetWithAppFiles>;
  let inPage: Mock<typeof typesetWithAppFiles>;
  let service: TypstService;
  let workers: Worker[];

  /** A worker without a thread of its own, behind a real connection. */
  function startWorker(): Worker {
    const { port1, port2 } = new MessageChannel();
    answerRequests(port2, inWorker);
    const worker = Object.assign(port1, {
      onerror: null,
      terminate: vi.fn(() => port1.close()),
    }) as unknown as Worker;
    workers.push(worker);
    return worker;
  }

  beforeEach(() => {
    // Without another word from a test, a book takes for ever.
    inWorker = vi.fn(() => new Promise(() => undefined));
    inPage = vi.fn();
    workers = [];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: TYPESETTING_PLACES,
          useValue: { startWorker, typesetHere: inPage },
        },
      ],
    });
    service = TestBed.inject(TypstService);
  });

  afterEach(() => {
    for (const worker of workers) expect(worker.terminate).toHaveBeenCalled();
  });

  it('has a book set by a worker of its own', async () => {
    const file = new Uint8Array([37, 80]);
    inWorker.mockResolvedValueOnce(typeset(file));
    inWorker.mockResolvedValueOnce(typeset('<svg/>'));
    const { signal } = new AbortController();

    const { content, ...rest } = await service.typeset(BOOK, 'pdf', signal);
    const drawing = await service.typeset(BOOK, 'svg', signal);

    expect([...content]).toEqual([37, 80]);
    // It has moved to the page. A copy of a large book would need twice the room.
    expect(file).toHaveLength(0);
    expect(rest).toEqual({ missingFonts: ['Lato'], missingSigns: ['⎺'] });
    expect(drawing).toEqual(typeset('<svg/>'));
    expect(
      inWorker.mock.calls.map(([book, ...more]) => [plain(book), ...more])
    ).toEqual([
      [plain(BOOK), 'pdf', document.baseURI],
      [plain(BOOK), 'svg', document.baseURI],
    ]);
    expect(workers).toHaveLength(2);
    expect(inPage).not.toHaveBeenCalled();
  });

  it.each([
    [
      new TypesettingError('markup', 'unknown font', 3),
      ['markup', 'unknown font', 3],
    ],
    [new TypeError('broken'), ['engine', 'TypeError: broken', undefined]],
  ])('says why there is no book (%s)', async (error, expected) => {
    inWorker.mockRejectedValueOnce(error);

    const failure = await service
      .typeset(BOOK, 'pdf', new AbortController().signal)
      .catch((reason: unknown) => reason as TypesettingError);

    expect(failure).toBeInstanceOf(TypesettingError);
    const { failure: kind, message, pages } = failure as TypesettingError;
    expect([kind, message, pages]).toEqual(expected);
    expect(inPage).not.toHaveBeenCalled();
  });

  it('says that the program is missing if the worker does not start', async () => {
    const book = service.typeset(BOOK, 'pdf', new AbortController().signal);
    workers[0].onerror!(new ErrorEvent('error', { message: 'no such file' }));

    await expect(book).rejects.toMatchObject({
      failure: 'engine',
      message: 'no such file',
    });
  });

  it('stops at once when nobody waits for the book any more', async () => {
    const { signal, abort } = abortable();
    const book = service.typeset(BOOK, 'pdf', signal);
    const reason = new Error('Cancelled');
    abort(reason);

    await expect(book).rejects.toBe(reason);
    await expect(service.typeset(BOOK, 'pdf', signal)).rejects.toBe(reason);
    expect(workers).toHaveLength(1);
  });

  describe('with more pages than a worker can write', () => {
    const tooLong = (pages: number) =>
      new TypesettingError('pages', 'Maximum call stack size exceeded', pages);

    it('sets the book in the page, which has more room', async () => {
      inWorker.mockRejectedValueOnce(tooLong(1900));
      const file = typeset(new Uint8Array([37]));
      inPage.mockResolvedValueOnce(file);

      expect(
        await service.typeset(BOOK, 'pdf', new AbortController().signal)
      ).toBe(file);
      expect(inPage.mock.calls).toEqual([[BOOK, 'pdf', document.baseURI]]);
    });

    it('does not try what is too long for the page as well', async () => {
      inWorker.mockRejectedValueOnce(tooLong(1901));

      await expect(
        service.typeset(BOOK, 'pdf', new AbortController().signal)
      ).rejects.toMatchObject({ failure: 'pages', pages: 1901 });
      expect(inPage).not.toHaveBeenCalled();
    });

    it('gives no book if it was cancelled in the meantime', async () => {
      const { signal, abort } = abortable();
      inWorker.mockRejectedValueOnce(tooLong(1200));
      inPage.mockImplementationOnce(() => {
        abort(new Error('Cancelled'));
        return Promise.resolve(typeset(new Uint8Array([37])));
      });

      await expect(service.typeset(BOOK, 'pdf', signal)).rejects.toThrow(
        'Cancelled'
      );
    });
  });
});

function abortable() {
  const controller = new AbortController();
  return {
    signal: controller.signal,
    abort: (reason: Error) => controller.abort(reason),
  };
}
