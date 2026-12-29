/**
 * The test of a provider's address and key on the page AI Providers.
 */
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { testConnection, type ProviderSettings } from '../src/services/ai-connection-test';
import { PROVIDER_DEFINITIONS } from '../src/services/ai-provider-definitions';

const provider = (id: string) => {
  const found = PROVIDER_DEFINITIONS.find((definition) => definition.id === id);
  if (!found) throw new Error(`There is no provider ${id}`);
  return found;
};
const run = (id: string, settings: ProviderSettings) => testConnection(provider(id), settings);

const COMFY = { system: { comfyui_version: '0.9.0' }, devices: [] };

describe('AI provider connection test', () => {
  const servers: ReturnType<typeof Bun.serve>[] = [];
  const restore: (() => void)[] = [];

  afterEach(async () => {
    restore.splice(0).forEach((undo) => undo());
    await Promise.all(servers.splice(0).map((server) => server.stop(true)));
  });

  /** A server with these answers, and 404 for everything else. */
  function serve(answers: Record<string, (request: Request) => Response>): string {
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: (request) =>
        answers[new URL(request.url).pathname]?.(request) ?? new Response('', { status: 404 }),
    });
    servers.push(server);
    return `http://127.0.0.1:${server.port}`;
  }

  /** Every request gets this answer, and what was asked is kept. */
  function answerAll(answer: () => Response | Promise<Response>) {
    const spy = spyOn(globalThis, 'fetch').mockImplementation((() =>
      Promise.resolve().then(answer)) as unknown as typeof fetch);
    restore.push(() => spy.mockRestore());
    return () => {
      const [url, init] = spy.mock.calls[0];
      return { url: String(url), headers: new Headers(init?.headers) };
    };
  }

  /** Runs the test as on Cloudflare Workers. */
  function onWorkers() {
    const g = globalThis as Record<string, unknown>;
    const before = { caches: g.caches, WebSocketPair: g.WebSocketPair };
    g.caches ??= {};
    g.WebSocketPair = class {};
    restore.push(() => {
      for (const [name, value] of Object.entries(before)) {
        if (value === undefined) delete g[name];
        else g[name] = value;
      }
    });
  }

  it('finds a ComfyUI, also when its address ends with a slash', async () => {
    const endpoint = serve({ '/api/system_stats': () => Response.json(COMFY) });
    expect(await run('comfyui', { endpoint: `${endpoint}/` })).toEqual({ ok: true });
  });

  it('notices when something else answers at the address', async () => {
    const page = () => new Response('<!doctype html>', { status: 200 });
    const endpoint = serve({ '/api/system_stats': page, '/models': page });
    const wrong = { ok: false, problem: 'wrongService' };

    expect(await run('comfyui', { endpoint })).toMatchObject(wrong);
    // Open WebUI without /api/v1 answers with its page
    expect(await run('openai', { endpoint, apiKey: 'k' })).toMatchObject(wrong);
    // A WebUI that was started without --api
    expect(await run('stable-diffusion', { endpoint })).toMatchObject({ ...wrong, status: 404 });
  });

  it('tells a missing key from a wrong one', async () => {
    const endpoint = serve({
      '/sdapi/v1/sd-models': ({ headers }) =>
        headers.get('authorization') === `Basic ${btoa('user:right')}`
          ? Response.json([])
          : new Response('', { status: 401 }),
    });
    expect(await run('stable-diffusion', { endpoint })).toMatchObject({ problem: 'keyNeeded' });
    expect(await run('stable-diffusion', { endpoint, apiKey: 'user:wrong' })).toMatchObject({
      problem: 'keyRefused',
      status: 401,
    });
    expect(await run('stable-diffusion', { endpoint, apiKey: 'user:right' })).toEqual({ ok: true });
  });

  it.each([[{ data: [] }], [{ data: null }], [{ models: [{ name: 'llama3' }] }], [[]]])(
    "takes %j for a server with OpenAI's API",
    async (answer) => {
      const endpoint = `${serve({ '/v1/models': () => Response.json(answer) })}/v1`;
      expect(await run('openai', { endpoint, apiKey: 'any' })).toEqual({ ok: true });
    }
  );

  it('takes a key of Open WebUI that is only for images', async () => {
    const forbidden = () => new Response('', { status: 403 });
    const images = serve({
      '/api/v1/models': forbidden,
      '/api/v1/images/models': () => Response.json([]),
    });
    const nothing = serve({ '/api/v1/models': forbidden, '/api/v1/images/models': forbidden });

    expect(await run('openai', { endpoint: `${images}/api/v1`, apiKey: 'k' })).toEqual({
      ok: true,
    });
    expect(await run('openai', { endpoint: `${nothing}/api/v1`, apiKey: 'k' })).toMatchObject({
      problem: 'keyRefused',
      status: 403,
    });
  });

  it.each(['192.168.1.20:8188', 'localhost:8188', 'comfy', 'ftp://host'])(
    'asks for a whole address instead of %s',
    async (endpoint) => {
      expect(await run('comfyui', { endpoint })).toMatchObject({ problem: 'invalidAddress' });
    }
  );

  it('says when nothing is there, or nothing answers', async () => {
    const endpoint = serve({});
    await servers.splice(0)[0].stop(true);
    expect(await run('comfyui', { endpoint })).toMatchObject({ problem: 'unreachable' });

    answerAll(() => Promise.reject(new DOMException('late', 'TimeoutError')));
    expect(await run('comfyui', { endpoint })).toMatchObject({ problem: 'timeout' });
  });

  it('passes on any other status', async () => {
    const endpoint = serve({ '/api/system_stats': () => new Response('', { status: 502 }) });
    expect(await run('comfyui', { endpoint })).toMatchObject({
      problem: 'errorStatus',
      status: 502,
    });
  });

  it.each([
    ['openrouter', 'https://openrouter.ai/api/v1/key', 'authorization', 'Bearer k'],
    ['anthropic', 'https://api.anthropic.com/v1/models?limit=1', 'x-api-key', 'k'],
    [
      'falai',
      'https://api.fal.ai/v1/models/pricing?endpoint_id=fal-ai/flux/dev',
      'authorization',
      'Key k',
    ],
    [
      'workersai',
      'https://api.cloudflare.com/client/v4/accounts/acc/ai/models/search?per_page=1',
      'authorization',
      'Bearer k',
    ],
    ['openai', 'https://api.openai.com/v1/models', 'authorization', 'Bearer k'],
  ])('asks %s for something that needs the key', async (id, url, header, value) => {
    const asked = answerAll(() => Response.json({ data: [] }));
    expect(await run(id, { apiKey: 'k', accountId: 'acc' })).toEqual({ ok: true });
    expect(asked().url).toBe(url);
    expect(asked().headers.get(header)).toBe(value);
  });

  it('knows how Cloudflare refuses a token and an account', async () => {
    const settings = { apiKey: 'k', accountId: 'acc' };
    answerAll(() => Response.json({ errors: [{ code: 9106 }] }, { status: 400 }));
    expect(await run('workersai', settings)).toMatchObject({ problem: 'keyRefused' });

    answerAll(() => Response.json({ errors: [{ code: 7003 }] }, { status: 404 }));
    expect(await run('workersai', settings)).toMatchObject({ problem: 'wrongService' });
  });

  describe('on Cloudflare Workers', () => {
    const refuse = (status: number, code: number) =>
      answerAll(() => new Response(`error code: ${code}`, { status }));

    it.each(['http://192.168.2.120:8188', 'http://[fd00::1]:8188', 'http://localhost:8188'])(
      'explains why %s is refused',
      async (endpoint) => {
        onWorkers();
        refuse(403, 1003);
        expect(await run('comfyui', { endpoint })).toMatchObject({ problem: 'ipFromCloudflare' });
        // The same for a server that takes a second question
        expect(await run('openai', { endpoint, apiKey: 'k' })).toMatchObject({
          problem: 'ipFromCloudflare',
        });
      }
    );

    it('explains a name that leads to a home network', async () => {
      onWorkers();
      refuse(530, 1016);
      expect(await run('comfyui', { endpoint: 'http://comfy.home.arpa' })).toMatchObject({
        problem: 'nameFromCloudflare',
      });
    });

    it('leaves the refusal of a public server as it is', async () => {
      onWorkers();
      refuse(403, 1020);
      const endpoint = 'https://comfy.example.com';
      expect(await run('comfyui', { endpoint })).toMatchObject({ problem: 'keyNeeded' });
    });

    it('says nothing about Cloudflare elsewhere', async () => {
      refuse(403, 1003);
      expect(await run('comfyui', { endpoint: 'http://192.168.2.120:8188' })).toMatchObject({
        problem: 'keyNeeded',
      });
    });
  });
});
