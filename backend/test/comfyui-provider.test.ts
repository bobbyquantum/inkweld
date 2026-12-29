import { afterEach, describe, expect, it } from 'bun:test';
import { ComfyUIProvider } from '../src/services/image-providers/comfyui-provider';
import {
  fillWorkflow,
  resolveWorkflow,
  type ComfyWorkflow,
} from '../src/services/image-providers/comfyui-workflow';
import type { ResolvedImageRequest } from '../src/types/image-generation';
import { TEST_API_KEYS } from './test-credentials';

const PNG = Buffer.from('a drawn picture');

const WORKFLOW: ComfyWorkflow = {
  '3': { class_type: 'KSampler', inputs: { seed: '%seed%', steps: 4, positive: ['6', 0] } },
  '5': { class_type: 'EmptyLatentImage', inputs: { width: '%width%', height: '%height%' } },
  '6': { class_type: 'CLIPTextEncode', inputs: { text: 'ink drawing of %prompt%' } },
};

/** A ComfyUI server that finishes every workflow at the second look. */
class FakeComfyUI {
  readonly queued: ComfyWorkflow[] = [];
  readonly deleted: string[][] = [];
  readonly keys = new Set<string | null>();
  readonly uploads: string[] = [];
  refusal?: unknown;
  /** Runs that are taken before the refusal */
  accepts = 0;
  status: Record<string, unknown> = { status_str: 'success' };
  images = [{ filename: 'Inkweld_1.png', subfolder: 'a b', type: 'output' }];
  finishes = true;
  /** Polls that fail before the server answers again */
  hiccups = 0;
  private readonly polls = new Map<string, number>();

  private readonly server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request) => this.answer(request),
  });
  readonly endpoint = `http://127.0.0.1:${this.server.port}`;

  stop() {
    return this.server.stop(true);
  }

  private async answer(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    this.keys.add(request.headers.get('authorization'));
    if (pathname === '/api/prompt') {
      if (this.refusal && this.queued.length >= this.accepts)
        return Response.json(this.refusal, { status: 400 });
      this.queued.push(((await request.json()) as { prompt: ComfyWorkflow }).prompt);
      return Response.json({ prompt_id: `run-${this.queued.length}` });
    }
    if (pathname.startsWith('/api/history/')) {
      if (this.hiccups > 0) {
        this.hiccups--;
        return new Response('busy', { status: 500 });
      }
      const id = pathname.split('/').pop() ?? '';
      const polls = (this.polls.get(id) ?? 0) + 1;
      this.polls.set(id, polls);
      if (!this.finishes || polls < 2) return Response.json({});
      return Response.json({
        [id]: { status: this.status, outputs: { '9': { images: this.images } } },
      });
    }
    if (pathname === '/api/view') {
      const found = this.images.some(
        (image) =>
          image.filename === searchParams.get('filename') &&
          image.subfolder === searchParams.get('subfolder')
      );
      return found
        ? new Response(PNG, { headers: { 'Content-Type': 'image/png' } })
        : new Response('missing', { status: 404 });
    }
    if (pathname === '/api/upload/image') {
      const file = (await request.formData()).get('image') as File;
      this.uploads.push(await file.text());
      return Response.json({ name: 'reference.png', subfolder: 'in', type: 'input' });
    }
    if (pathname === '/api/queue') {
      this.deleted.push(((await request.json()) as { delete: string[] }).delete);
      return new Response();
    }
    return new Response('not found', { status: 404 });
  }
}

describe('ComfyUIProvider', () => {
  let comfy: FakeComfyUI | undefined;

  afterEach(async () => {
    await comfy?.stop();
    comfy = undefined;
  });

  function setUp(apiKey?: string, timeoutMs = 5000) {
    const server = new FakeComfyUI();
    comfy = server;
    const provider = new ComfyUIProvider(
      { endpoint: `${server.endpoint}/`, apiKey, enabled: true },
      { timeoutMs, pollIntervalMs: 1 }
    );
    const generate = (request: Partial<ResolvedImageRequest> = {}) =>
      provider.generate({
        prompt: 'a castle',
        model: 'sdxl.safetensors',
        provider: 'comfyui',
        size: '832x1248',
        ...request,
      } as ResolvedImageRequest);
    return { server, generate };
  }

  it('is available with an endpoint alone', () => {
    const endpoint = 'http://comfy.test:8188';
    expect(new ComfyUIProvider({ endpoint, enabled: true }).isAvailable()).toBe(true);
    expect(new ComfyUIProvider({ endpoint, enabled: false }).isAvailable()).toBe(false);
    expect(
      new ComfyUIProvider({ apiKey: TEST_API_KEYS.GENERIC, enabled: true }).isAvailable()
    ).toBe(false);
  });

  it('draws with the checkpoint of the profile', async () => {
    const { server, generate } = setUp();
    const result = await generate({ negativePrompt: 'fog', options: { steps: 12 } });

    expect(result.data).toEqual([
      { b64Json: PNG.toString('base64'), mimeType: 'image/png', index: 0 },
    ]);
    const [workflow] = server.queued;
    expect(workflow.checkpoint.inputs).toEqual({ ckpt_name: 'sdxl.safetensors' });
    expect(workflow.positive.inputs?.text).toBe('a castle');
    expect(workflow.negative.inputs?.text).toBe('fog');
    expect(workflow.latent.inputs).toMatchObject({ width: 832, height: 1248 });
    expect(workflow.sampler.inputs?.steps).toBe(12);
    expect(workflow.sampler.inputs?.seed).toBeNumber();
    expect([...server.keys]).toEqual([null]);
  });

  it("runs the profile's own workflow once per picture, each with its own seed", async () => {
    const { server, generate } = setUp(TEST_API_KEYS.GENERIC);
    const result = await generate({ n: 2, size: '2:3', options: { workflow: WORKFLOW } });

    expect(result.data.map((image) => image.index)).toEqual([0, 1]);
    const seeds = server.queued.map((workflow) => workflow['3'].inputs?.seed as number);
    expect(seeds[1]).toBe(seeds[0] + 1);
    expect(server.queued[0]['6'].inputs?.text).toBe('ink drawing of a castle');
    // An aspect ratio becomes about a megapixel, in multiples of 64
    expect(server.queued[0]['5'].inputs).toEqual({ width: 832, height: 1280 });
    expect([...server.keys]).toEqual([`Bearer ${TEST_API_KEYS.GENERIC}`]);
  });

  it('runs a workflow without a seed once, as it would only repeat itself', async () => {
    const { server, generate } = setUp();
    await generate({ n: 4, options: { workflow: { '6': WORKFLOW['6'] } } });
    expect(server.queued).toHaveLength(1);
  });

  it('uploads the reference image a workflow asks for', async () => {
    const { server, generate } = setUp();
    const workflow = {
      ...WORKFLOW,
      '8': { class_type: 'LoadImage', inputs: { image: '%reference_image%' } },
    };
    await generate({
      options: { workflow },
      referenceImages: [
        { data: Buffer.from('portrait').toString('base64'), mimeType: 'image/png' },
      ] as ResolvedImageRequest['referenceImages'],
    });
    expect(server.uploads).toEqual(['portrait']);
    expect(server.queued[0]['8'].inputs?.image).toBe('in/reference.png');

    await expect(generate({ options: { workflow } })).rejects.toThrow('reference image');
  });

  it('says why ComfyUI refused a workflow', async () => {
    const { server, generate } = setUp();
    server.refusal = {
      error: { message: 'Prompt outputs failed validation' },
      node_errors: {
        '4': {
          class_type: 'CheckpointLoaderSimple',
          errors: [{ message: 'Value not in list', details: 'ckpt_name' }],
        },
      },
    };
    await expect(generate()).rejects.toThrow(
      'CheckpointLoaderSimple: Value not in list: ckpt_name'
    );
  });

  it('says why a workflow stopped', async () => {
    const { server, generate } = setUp();
    server.status = {
      status_str: 'error',
      messages: [
        ['execution_start', {}],
        ['execution_error', { node_type: 'KSampler', exception_message: 'Out of memory\n' }],
      ],
    };
    await expect(generate()).rejects.toThrow('KSampler: Out of memory');
  });

  it('waits through a short hiccup of the server', async () => {
    const { server, generate } = setUp();
    server.hiccups = 2;
    expect((await generate()).data).toHaveLength(1);
  });

  it('takes its runs out of the queue when it gives up', async () => {
    const { server, generate } = setUp(undefined, 20);
    server.finishes = false;
    await expect(generate({ n: 2 })).rejects.toThrow('took too long');
    expect(server.deleted).toEqual([['run-1', 'run-2']]);
  });

  it('takes back the runs it queued before one was refused', async () => {
    const { server, generate } = setUp();
    server.refusal = { error: 'full' };
    server.accepts = 1;
    await expect(generate({ n: 2 })).rejects.toThrow('full');
    expect(server.deleted).toEqual([['run-1']]);
  });

  it('explains an unreachable server and a workflow without a picture', async () => {
    const { server, generate } = setUp();
    server.images = [];
    await expect(generate()).rejects.toThrow('Save Image node');
    await server.stop();
    await expect(generate()).rejects.toThrow("can't be reached");
  });
});

describe('ComfyUI workflows', () => {
  it('refuses what is not in API format or has no prompt', () => {
    expect(() => resolveWorkflow({ workflow: { nodes: [], links: [] } })).toThrow('API format');
    expect(() => resolveWorkflow({ workflow: {} })).toThrow('API format');
    expect(() => resolveWorkflow({ workflow: { '5': WORKFLOW['5'] } })).toThrow('%prompt%');
  });

  it('never fills in placeholders that stand in the prompt itself', () => {
    const filled = fillWorkflow(WORKFLOW, {
      prompt: 'a %seed% of 100%',
      negative_prompt: '',
      width: 64,
      height: 64,
      seed: 7,
      model: 'm',
    });
    expect(filled['6'].inputs?.text).toBe('ink drawing of a %seed% of 100%');
    expect(filled['3'].inputs).toEqual({ seed: 7, steps: 4, positive: ['6', 0] });
  });
});
