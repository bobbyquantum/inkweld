/**
 * Image generation through a server that has OpenAI's API without being
 * OpenAI. Open WebUI answers with a bare list and with addresses on itself that
 * only its API key opens.
 */
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { getDatabase } from '../src/db/index';
import { configService } from '../src/services/config.service';
import { imageGenerationService } from '../src/services/image-generation.service';
import { OpenAIImageProvider } from '../src/services/image-providers/openai-provider';
import type { ReferenceImage, ResolvedImageRequest } from '../src/types/image-generation';
import { TEST_API_KEYS } from './test-credentials';

const PNG = Buffer.from('a drawn picture');
const KEY = `Bearer ${TEST_API_KEYS.OPENAI}`;

describe('OpenAI-compatible image servers', () => {
  const servers: ReturnType<typeof Bun.serve>[] = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.stop(true)));
  });

  function serve(answer: (path: string, authorization: string | null) => Response): string {
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: (request) =>
        answer(new URL(request.url).pathname, request.headers.get('authorization')),
    });
    servers.push(server);
    return `http://127.0.0.1:${server.port}`;
  }

  const providerFor = (endpoint: string) =>
    new OpenAIImageProvider({ apiKey: TEST_API_KEYS.OPENAI, endpoint, enabled: true });
  const request = {
    prompt: 'a castle',
    model: 'my-flux',
    provider: 'openai',
    size: '1024x1024',
  } as ResolvedImageRequest;

  /** Open WebUI: the image needs the key, or the answer is 401. */
  const openWebUi = () =>
    serve((path, authorization) => {
      if (authorization !== KEY) return new Response('no', { status: 401 });
      if (path === '/api/v1/images/generations') {
        return Response.json([{ id: 'f1', url: '/api/v1/files/f1/content' }]);
      }
      return new Response(PNG, { headers: { 'Content-Type': 'image/webp' } });
    });

  it("reads Open WebUI's list and fetches the image with the key", async () => {
    const result = await providerFor(`${openWebUi()}/api/v1`).generate(request);
    expect(result.data).toMatchObject([
      { b64Json: PNG.toString('base64'), mimeType: 'image/webp', index: 0 },
    ]);
    expect(result.created).toBeGreaterThan(0);
  });

  it('streams the finished image from a server that cannot stream', async () => {
    const events = await Array.fromAsync(
      providerFor(`${openWebUi()}/api/v1`).generateStream(request)
    );
    expect(events.map((event) => event.type)).toEqual(['completed']);
  });

  it('never takes the key to another server than the configured one', async () => {
    let visits = 0;
    const elsewhere = serve(() => {
      visits++;
      return new Response(PNG, { headers: { 'Content-Type': 'image/png' } });
    });
    const url = `${elsewhere}/image.png`;
    const direct = serve(() => Response.json({ created: 1, data: [{ url }] }));
    const [image] = (await providerFor(`${direct}/v1`).generate(request)).data;
    expect(image).toMatchObject({ url });
    expect(image.b64Json).toBeUndefined();

    const redirecting = serve((path) =>
      path === '/v1/images/generations'
        ? Response.json({ created: 1, data: [{ url: '/image.png' }] })
        : Response.redirect(url)
    );
    await expect(providerFor(`${redirecting}/v1`).generate(request)).rejects.toThrow();
    expect(visits).toBe(0);
  });

  it('stops reading an image that never ends', async () => {
    const chunk = new Uint8Array(4 * 1024 * 1024);
    let sent = 0;
    const endpoint = serve((path) =>
      path === '/v1/images/generations'
        ? Response.json([{ url: '/image.png' }])
        : new Response(
            new ReadableStream({
              pull(controller) {
                sent += chunk.length;
                // Ends in case nothing stops it, so that the test fails instead of hanging
                if (sent > 200 * 1024 * 1024) controller.close();
                else controller.enqueue(chunk);
              },
            }),
            { headers: { 'Content-Type': 'image/png' } }
          )
    );
    await expect(providerFor(`${endpoint}/v1`).generate(request)).rejects.toThrow('too large');
    expect(sent).toBeLessThan(200 * 1024 * 1024);
  });

  it('does not take a page for an image', async () => {
    const endpoint = serve((path) =>
      path === '/v1/images/generations'
        ? Response.json([{ url: '/login' }])
        : new Response('<html>', { headers: { 'Content-Type': 'text/html' } })
    );
    await expect(providerFor(`${endpoint}/v1`).generate(request)).rejects.toThrow('not an image');
  });

  const elara = { data: PNG.toString('base64'), mimeType: 'image/png' } as ReferenceImage;

  it.each([
    ['', [], '/v1/images/generations'],
    [' with a reference image', [elara], '/v1/images/edits'],
  ])('asks a server that fails only once%s', async (_name, referenceImages, address) => {
    const asked: string[] = [];
    const endpoint = serve((path) => {
      asked.push(path);
      return new Response('busy', { status: 500 });
    });
    const generate = providerFor(`${endpoint}/v1`).generate({ ...request, referenceImages });
    await expect(generate).rejects.toThrow('busy');
    expect(asked).toEqual([address]);
  });

  it('refuses to generate when the endpoint cannot be read, instead of using OpenAI', async () => {
    const read = spyOn(configService, 'getMany').mockRejectedValue(new Error('database is locked'));
    imageGenerationService.invalidateConfiguration();
    try {
      await expect(imageGenerationService.generate(getDatabase(), request)).rejects.toThrow(
        'locked'
      );
    } finally {
      read.mockRestore();
    }
  });
});
