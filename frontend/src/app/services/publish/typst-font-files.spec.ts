import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FontFiles } from './typst-font-files';

const FOLDER = 'https://inkweld.test/app/assets/fonts/';

describe('FontFiles', () => {
  const fetchMock = vi.fn<typeof fetch>();
  let fonts: FontFiles;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', fetchMock.mockReset());
    fonts = new FontFiles(FOLDER);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('loads a file out of the folder', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(new Uint8Array([1, 2]), {
        headers: { 'content-type': 'font/ttf' },
      })
    );

    expect(await fonts.load('lato-400-normal.ttf')).toEqual(
      new Uint8Array([1, 2])
    );
    expect(fetchMock.mock.calls[0][0]).toEqual(
      new URL(`${FOLDER}lato-400-normal.ttf`)
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each<[string, () => Response | Error]>([
    ['there is no connection', () => new TypeError('Failed to fetch')],
    ['the server lacks it', () => new Response('No', { status: 404 })],
    [
      "the server sends the app's page in its place",
      () =>
        new Response('<!doctype html>', {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
    ],
    [
      'the connection breaks off',
      () =>
        new Response(
          new ReadableStream({
            pull: controller => controller.error(new TypeError('reset')),
          })
        ),
    ],
  ])('gives nothing if %s', async (_, answer) => {
    fetchMock.mockImplementationOnce(() => {
      const response = answer();
      return response instanceof Error
        ? Promise.reject(response)
        : Promise.resolve(response);
    });

    expect(await fonts.load('lato-400-normal.ttf')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  describe('on a slow connection', () => {
    type Send = (pieces: ReadableStreamDefaultController<Uint8Array>) => void;

    /** Sends a file in pieces, until the browser gives up on it. */
    const serve = (send: Send) =>
      fetchMock.mockImplementationOnce((_, init) => {
        init?.signal?.throwIfAborted();
        const body = new ReadableStream<Uint8Array>({
          start: pieces => {
            init?.signal?.addEventListener('abort', () =>
              pieces.error(new DOMException('Aborted', 'AbortError'))
            );
            send(pieces);
          },
        });
        return Promise.resolve(new Response(body));
      });
    const after = (seconds: number, run: () => void) =>
      setTimeout(run, seconds * 1000);
    const sizes = (...names: string[]) =>
      Promise.all(
        names.map(async name => (await fonts.load(name))?.length ?? null)
      );

    it('waits for the fonts as long as any of them makes progress', async () => {
      serve(pieces => {
        for (const second of [8, 16, 24]) {
          after(second, () => pieces.enqueue(new Uint8Array([second])));
        }
        after(25, () => pieces.close());
      });
      // This one gets its turn when the first is done.
      serve(pieces => {
        after(30, () => pieces.enqueue(new Uint8Array([1])));
        after(31, () => pieces.close());
      });

      const loaded = sizes('a.ttf', 'b.ttf');
      await vi.advanceTimersByTimeAsync(40_000);

      expect(await loaded).toEqual([3, 1]);
    });

    it.each([
      ['no server answers', false],
      ['one server answers and the other does not', true],
    ])('goes on after a while if %s', async (_, answers) => {
      if (answers) serve(pieces => pieces.close());
      fetchMock.mockImplementation(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('Aborted', 'AbortError'))
            );
          })
      );

      const loaded = sizes('a.ttf', 'b.ttf');
      await vi.advanceTimersByTimeAsync(11_000);

      expect(await loaded).toEqual([answers ? 0 : null, null]);
    });

    it('goes on without the rest once nothing arrives any more', async () => {
      serve(pieces => pieces.enqueue(new Uint8Array([1])));
      serve(() => undefined);

      const loaded = sizes('a.ttf', 'b.ttf');
      await vi.advanceTimersByTimeAsync(9_000);
      const done = vi.fn();
      void loaded.then(done);
      expect(done).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2_000);

      expect(await loaded).toEqual([null, null]);
      serve(pieces => pieces.close());
      expect(await sizes('c.ttf')).toEqual([null]);
    });
  });
});
