import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

import { prefetchUpdate } from './update-download';

const manifest = {
  assetGroups: [
    {
      urls: [
        '/index.html',
        '/ngsw-worker.js',
        '/main-ABCDEFGH.js',
        '/chunk-B-VFl7AV.js',
        '/chunk--1N5ZbGL.js',
        '/styles-PI5DZHJJ.css',
      ],
    },
    { urls: ['/assets/i18n/en/app.json', '/media/font-ABCDEFGH.woff2'] },
  ],
};

describe('prefetchUpdate', () => {
  let fetchMock: Mock<
    (url: string | URL, init?: RequestInit) => Promise<Response>
  >;
  let cached: string[];
  let abort: AbortController;

  const fetched = () => fetchMock.mock.calls.slice(1).map(([url]) => url);

  beforeEach(() => {
    cached = [];
    abort = new AbortController();
    fetchMock = vi.fn((url: string | URL) =>
      Promise.resolve(
        url instanceof URL ? Response.json(manifest) : new Response('code')
      )
    );
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('caches', {
      match: (url: string) =>
        Promise.resolve(cached.includes(url) ? new Response('') : undefined),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('fetches only the code the browser does not have yet', async () => {
    cached = ['/styles-PI5DZHJJ.css'];
    const progress = vi.fn();
    await prefetchUpdate(abort.signal, progress);

    expect(fetched()).toEqual([
      '/main-ABCDEFGH.js',
      '/chunk-B-VFl7AV.js',
      '/chunk--1N5ZbGL.js',
    ]);
    expect(progress.mock.calls).toEqual([
      [1, 4],
      [2, 4],
      [3, 4],
      [4, 4],
    ]);
  });

  it('goes past the service worker of the running version', async () => {
    await prefetchUpdate(abort.signal, vi.fn());
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.headers).toHaveProperty('ngsw-bypass');
    }
  });

  it('leaves a file that fails to the service worker', async () => {
    fetchMock.mockImplementation((url: string | URL) => {
      if (url instanceof URL) return Promise.resolve(Response.json(manifest));
      return url.startsWith('/main')
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve(new Response('code'));
    });
    const progress = vi.fn();
    await prefetchUpdate(abort.signal, progress);
    expect(progress).toHaveBeenLastCalledWith(3, 4);
  });

  it('starts no more files once it is stopped', async () => {
    await prefetchUpdate(abort.signal, () => abort.abort());
    expect(fetched()).toEqual([]);
  });

  it.each([null, {}, { assetGroups: [null, { urls: [1] }] }])(
    'makes do with an unexpected manifest: %j',
    async value => {
      fetchMock.mockResolvedValue(Response.json(value));
      await prefetchUpdate(abort.signal, vi.fn());
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it('does nothing without a manifest', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 503 }));
    const progress = vi.fn();
    await prefetchUpdate(abort.signal, progress);
    expect(progress).not.toHaveBeenCalled();
  });
});
