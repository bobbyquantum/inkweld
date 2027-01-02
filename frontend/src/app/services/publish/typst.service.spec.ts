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

import {
  TYPESETTING_PLACES,
  type TypesettingPlaces,
  TypstService,
} from './typst.service';
import type { TypesetRequest, typesetWithAppFiles } from './typst-app-files';
import type { BookOfPages, PagesRequest } from './typst-pages';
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

const typeset = (...content: number[]): TypesetBook => ({
  content: new Uint8Array(content),
  missingFonts: ['Lato'],
  missingSigns: ['⎺'],
});

/** What was asked, to compare it: an array in a worker is of another class. */
const plain = ({
  book: { pictures, ...text },
  ...request
}: TypesetRequest) => ({
  ...request,
  ...text,
  pictures: Array.from(pictures, ([path, file]) => [path, ...file]),
});

describe('TypstService', () => {
  let inWorker: Mock<typeof typesetWithAppFiles>;
  let inPage: Mock<typeof typesetWithAppFiles>;
  let drawing: Mock<(request: PagesRequest) => Promise<BookOfPages | string>>;
  let service: TypstService;
  let workers: Worker[];

  /** A worker without a thread of its own, behind a real connection. */
  function start(answer: (connection: MessagePort) => void): Worker {
    const { port1, port2 } = new MessageChannel();
    answer(port2);
    const worker = Object.assign(new EventTarget(), {
      postMessage: vi.fn(port1.postMessage.bind(port1)),
      terminate: vi.fn(() => port1.close()),
    }) as unknown as Worker;
    workers.push(worker);
    return worker;
  }

  beforeEach(() => {
    // Without another word from a test, everything takes for ever.
    inWorker = vi.fn(() => new Promise(() => undefined));
    inPage = vi.fn();
    drawing = vi.fn(() => new Promise(() => undefined));
    workers = [];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: TYPESETTING_PLACES,
          useValue: {
            startWorker: () =>
              start(to =>
                answerRequests(to, inWorker, ({ content }) => content)
              ),
            startDrawing: () => start(to => answerRequests(to, drawing)),
            typesetHere: inPage,
          } satisfies TypesettingPlaces,
        },
      ],
    });
    service = TestBed.inject(TypstService);
  });

  afterEach(() => {
    for (const worker of workers) expect(worker.terminate).toHaveBeenCalled();
  });

  it('has a book set by a worker of its own', async () => {
    const result = typeset(37, 80);
    inWorker.mockResolvedValueOnce(result);
    inWorker.mockResolvedValueOnce(typeset(1));
    const { signal } = new AbortController();

    const { content, ...rest } = await service.typeset(BOOK, 'pdf', signal);
    const pages = await service.typeset(BOOK, 'pages', signal);

    expect([...content]).toEqual([37, 80]);
    // It has moved to the page. A copy of a large book would need twice the room.
    expect(result.content).toHaveLength(0);
    expect(rest).toEqual({ missingFonts: ['Lato'], missingSigns: ['⎺'] });
    expect([...pages.content]).toEqual([1]);
    const request = { book: BOOK, appUrl: document.baseURI };
    expect(inWorker.mock.calls.map(([asked]) => plain(asked))).toEqual([
      plain({ ...request, format: 'pdf' }),
      plain({ ...request, format: 'pages' }),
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
    breakDown(workers[0], 'no such file');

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
      const file = typeset(37);
      inPage.mockResolvedValueOnce(file);
      const { signal } = new AbortController();

      expect(await service.typeset(BOOK, 'pdf', signal)).toBe(file);
      expect(inPage).toHaveBeenCalledExactlyOnceWith(
        { book: BOOK, format: 'pdf', appUrl: document.baseURI },
        signal
      );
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
        return Promise.resolve(typeset(37));
      });

      await expect(service.typeset(BOOK, 'pdf', signal)).rejects.toThrow(
        'Cancelled'
      );
    });

    it('does not wait for the page once it is cancelled', async () => {
      const { signal, abort } = abortable();
      inWorker.mockRejectedValueOnce(tooLong(1200));
      inPage.mockReturnValueOnce(new Promise(() => undefined));
      const book = service.typeset(BOOK, 'pdf', signal);
      await vi.waitFor(() => expect(inPage).toHaveBeenCalled());
      const reason = new Error('Cancelled');

      abort(reason);

      await expect(book).rejects.toBe(reason);
    });
  });

  describe('a book to look at', () => {
    const PAGES: BookOfPages = {
      sizes: [
        { width: 300, height: 400 },
        { width: 300, height: 400 },
      ],
      letters: '<defs></defs>',
    };

    it('stays with a second worker, which draws its pages', async () => {
      const file = typeset(1, 2);
      inWorker.mockResolvedValueOnce(file);
      drawing.mockImplementation(request =>
        Promise.resolve('page' in request ? `page ${request.page}` : PAGES)
      );

      const { sizes, letters, draw, close } = await service.open(
        BOOK,
        new AbortController().signal
      );

      expect({ sizes, letters }).toEqual(PAGES);
      expect(await Promise.all([draw(1), draw(0)])).toEqual([
        'page 1',
        'page 0',
      ]);
      expect(inWorker.mock.lastCall![0].format).toBe('pages');
      const [asked] = drawing.mock.calls[0];
      expect('file' in asked && [[...asked.file], asked.appUrl]).toEqual([
        [1, 2],
        document.baseURI,
      ]);
      // The page kept no copy of it
      const [sent] = vi.mocked(workers[1].postMessage).mock.calls[0];
      expect((sent as { file: Uint8Array }).file).toHaveLength(0);
      expect(workers.map(isRunning)).toEqual([false, true]);

      close();
      expect(workers.map(isRunning)).toEqual([false, false]);
      await expect(draw(0)).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('gives up on a page when it is closed or the worker breaks down', async () => {
      inWorker.mockResolvedValue(typeset(1));
      drawing.mockResolvedValueOnce(PAGES);
      const { draw, close } = await service.open(
        BOOK,
        new AbortController().signal
      );

      const broken = draw(0);
      breakDown(workers[1], 'out of memory');
      await expect(broken).rejects.toMatchObject({ message: 'out of memory' });

      const closed = draw(1);
      close();
      await expect(closed).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('is not left open when it can not be read', async () => {
      inWorker.mockResolvedValueOnce(typeset(1));
      drawing.mockRejectedValueOnce(new Error('no such file'));

      await expect(
        service.open(BOOK, new AbortController().signal)
      ).rejects.toMatchObject({
        failure: 'engine',
        message: 'Error: no such file',
      });
      expect(workers).toHaveLength(2);
    });

    it('is not left open when nobody waits for it any more', async () => {
      const { signal, abort } = abortable();
      inWorker.mockResolvedValueOnce(typeset(1));
      const book = service.open(BOOK, signal);
      await vi.waitFor(() => expect(drawing).toHaveBeenCalled());
      const reason = new Error('Cancelled');

      abort(reason);

      await expect(book).rejects.toBe(reason);
      expect(workers).toHaveLength(2);
    });
  });
});

function breakDown(worker: Worker, message: string): void {
  worker.dispatchEvent(new ErrorEvent('error', { message }));
}

function isRunning({ terminate }: Worker): boolean {
  return (terminate as Mock).mock.calls.length === 0;
}

function abortable() {
  const controller = new AbortController();
  return {
    signal: controller.signal,
    abort: (reason: Error) => controller.abort(reason),
  };
}
