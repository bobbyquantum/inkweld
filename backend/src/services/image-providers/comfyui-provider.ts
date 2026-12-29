/**
 * ComfyUI image generation provider.
 *
 * Queues a workflow on a self-hosted ComfyUI server, waits for it and reads the
 * images. The workflow is the profile's own (`modelConfig.workflow`) or a plain
 * checkpoint one, see comfyui-workflow.ts.
 */
import { mapSequential } from '@inkweld/async';
import type {
  ResolvedImageRequest,
  ImageGenerateResponse,
  ImageModelInfo,
  ImageProviderType,
  ReferenceImage,
} from '../../types/image-generation';
import { stripTrailingSlashes } from '../../utils/string-utils';
import { logger } from '../logger.service';
import { BaseImageProvider } from './base-provider';
import {
  fillWorkflow,
  resolveWorkflow,
  workflowUses,
  type ComfyWorkflow,
} from './comfyui-workflow';
import { fetchImageAsBase64 } from './fetch-image';

const comfyLog = logger.child('ComfyUI');

/** A first run also loads the model, which can take minutes on its own. */
const GENERATION_TIMEOUT_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 30 * 1000;
const POLL_INTERVAL_MS = 1500;
/** Polls in a row without an answer before the server counts as gone. */
const MAX_MISSED_POLLS = 3;
/** Pixels to aim for when a request only names an aspect ratio. */
const RATIO_PIXELS = 1024 * 1024;

const DEFAULT_COMFYUI_MODELS: ImageModelInfo[] = [
  {
    id: 'sd_xl_base_1.0.safetensors',
    name: 'Stable Diffusion XL',
    provider: 'comfyui',
    supportedSizes: ['1024x1024', '832x1248', '1248x832'],
    supportsQuality: false,
    supportsStyle: false,
    maxImages: 4,
    description: 'Any checkpoint on the ComfyUI server, by its file name',
  },
];

interface ComfyError {
  message?: string;
  details?: string;
}

/** What POST /prompt answers with when a workflow can't run. */
interface PromptRefusal {
  error?: ComfyError | string;
  node_errors?: Record<string, { class_type?: string; errors?: ComfyError[] }>;
}

interface OutputImage {
  filename: string;
  subfolder?: string;
  type?: string;
}

interface HistoryEntry {
  outputs?: Record<string, { images?: OutputImage[] }>;
  status?: { status_str?: string; messages?: [string, Record<string, unknown>][] } | null;
}

export class ComfyUIProvider extends BaseImageProvider {
  readonly type: ImageProviderType = 'comfyui';
  readonly name = 'ComfyUI';

  constructor(
    config?: { apiKey?: string; endpoint?: string; enabled?: boolean },
    private readonly timing = {
      timeoutMs: GENERATION_TIMEOUT_MS,
      pollIntervalMs: POLL_INTERVAL_MS,
    }
  ) {
    super(config);
  }

  protected override requiresApiKey(): boolean {
    // ComfyUI has no sign-in of its own; the key is for a proxy in front of it
    return false;
  }

  protected override requiresEndpoint(): boolean {
    return true;
  }

  isAvailable(): boolean {
    return this.enabled && !!this.endpoint;
  }

  getModels(): ImageModelInfo[] {
    return DEFAULT_COMFYUI_MODELS;
  }

  async generate(request: ResolvedImageRequest): Promise<ImageGenerateResponse> {
    if (!this.isAvailable()) {
      throw new Error('ComfyUI is not available. Please configure its endpoint.');
    }

    try {
      const workflow = resolveWorkflow(request.options);
      const [width, height] = pixelSize(request.size);
      const reference = await this.prepareReference(workflow, request.referenceImages);
      const seed = randomSeed();
      // Without a seed to change, running a workflow again gives the same image
      const runs = workflowUses(workflow, 'seed') ? Math.min(request.n ?? 1, 4) : 1;
      comfyLog.info(`Generating image: ${width}x${height}`, { runs });

      const deadline = Date.now() + this.timing.timeoutMs;
      const workflows = Array.from({ length: runs }, (_, run) =>
        fillWorkflow(workflow, {
          // The prompt as the author left it: a text encoder draws
          // everything it is given, the raw data of an element too.
          prompt: request.prompt,
          negative_prompt: request.negativePrompt ?? '',
          width,
          height,
          seed: seed + run,
          model: request.model,
          reference_image: reference,
        })
      );
      const finished = await this.runAll(workflows, deadline);
      const failed = finished.find((entry) => entry.status?.status_str === 'error');
      if (failed) throw new Error(describeFailure(failed));
      const images = await mapSequential(finished.flatMap(outputImages), (image) =>
        this.download(image)
      );
      if (images.length === 0) {
        throw new Error('The workflow finished without an image. It needs a Save Image node.');
      }

      return {
        created: Math.floor(Date.now() / 1000),
        data: images.map((image, index) => ({ ...image, index })),
        provider: this.type,
        model: request.model,
        request: { prompt: request.prompt, size: request.size },
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      comfyLog.error(`Error generating image: ${message}`);
      throw new Error(`Failed to generate image with ComfyUI: ${message}`, { cause: error });
    }
  }

  private headers(): Record<string, string> {
    return this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {};
  }

  private url(path: string): string {
    return `${stripTrailingSlashes(this.endpoint ?? '')}/api${path}`;
  }

  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await fetch(this.url(path), {
        ...init,
        headers: { ...this.headers(), ...(init.headers as Record<string, string> | undefined) },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new Error("The ComfyUI server can't be reached", { cause: error });
    }
  }

  private postJson(path: string, body: unknown): Promise<Response> {
    return this.call(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /** Upload the picture a workflow asks for and return the name to load it by. */
  private async prepareReference(
    workflow: ComfyWorkflow,
    references: ReferenceImage[] | undefined
  ): Promise<string | undefined> {
    if (!workflowUses(workflow, 'reference_image')) return undefined;
    const [reference] = references ?? [];
    if (!reference) {
      throw new Error(
        'This profile works from a reference image. Select an element that has one and turn on Reference.'
      );
    }
    const mimeType = reference.mimeType ?? 'image/png';
    const data = Buffer.from(reference.data.replace(/^data:[^,]*,/, ''), 'base64');
    const form = new FormData();
    form.append(
      'image',
      new Blob([new Uint8Array(data)], { type: mimeType }),
      `inkweld-${crypto.randomUUID()}.${mimeType.split('/')[1] ?? 'png'}`
    );
    form.append('type', 'input');
    const response = await this.call('/upload/image', { method: 'POST', body: form });
    if (!response.ok) {
      throw new Error(`The reference image could not be uploaded (${response.status})`);
    }
    const stored = (await response.json()) as { name: string; subfolder?: string };
    return stored.subfolder ? `${stored.subfolder}/${stored.name}` : stored.name;
  }

  private async queue(workflow: ComfyWorkflow): Promise<string> {
    const response = await this.postJson('/prompt', { prompt: workflow });
    if (!response.ok) {
      const refusal = (await response.json().catch(() => ({}))) as PromptRefusal;
      throw new Error(describeRefusal(refusal) || `The server answered ${response.status}`);
    }
    const { prompt_id } = (await response.json()) as { prompt_id?: string };
    if (!prompt_id) throw new Error('The server did not accept the workflow');
    return prompt_id;
  }

  private async runAll(workflows: ComfyWorkflow[], deadline: number): Promise<HistoryEntry[]> {
    const promptIds: string[] = [];
    try {
      // Sequential: ComfyUI works through its queue in the order of arrival
      await mapSequential(workflows, async (workflow) => {
        promptIds.push(await this.queue(workflow));
      });
      return await mapSequential(promptIds, (id) => this.waitFor(id, deadline));
    } catch (error) {
      // Take back what hasn't started, or it would still be drawn for nobody.
      // A run in progress stays: older servers can only stop whatever is
      // running, which may be somebody else's.
      if (promptIds.length > 0) {
        await this.postJson('/queue', { delete: promptIds }).catch(() => undefined);
      }
      throw error;
    }
  }

  /**
   * The finished run. ComfyUI lists it in its history once it has ended. It can
   * be too busy to answer now and then, which doesn't mean the run is lost.
   */
  private async waitFor(promptId: string, deadline: number, misses = 0): Promise<HistoryEntry> {
    let missed = 0;
    try {
      const entry = await this.readHistory(promptId);
      if (entry) return entry;
    } catch (error) {
      missed = misses + 1;
      if (missed >= MAX_MISSED_POLLS) throw error;
    }
    if (Date.now() >= deadline) throw new Error('The server took too long');
    await new Promise((resolve) => setTimeout(resolve, this.timing.pollIntervalMs));
    return this.waitFor(promptId, deadline, missed);
  }

  private async readHistory(promptId: string): Promise<HistoryEntry | undefined> {
    const response = await this.call(`/history/${encodeURIComponent(promptId)}`);
    if (!response.ok) throw new Error(`The server answered ${response.status}`);
    return ((await response.json()) as Record<string, HistoryEntry>)[promptId];
  }

  private download(image: OutputImage): Promise<{ b64Json: string; mimeType: string }> {
    const query = new URLSearchParams({
      filename: image.filename,
      subfolder: image.subfolder ?? '',
      type: image.type ?? 'output',
    });
    return fetchImageAsBase64(
      this.url(`/view?${query.toString()}`),
      this.headers(),
      AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    );
  }
}

/** Saved images, or the previews of a workflow that saves none. */
function outputImages(entry: HistoryEntry): OutputImage[] {
  const images = Object.values(entry.outputs ?? {}).flatMap((output) => output.images ?? []);
  const saved = images.filter((image) => image.type === 'output');
  return saved.length > 0 ? saved : images;
}

function describeRefusal({ error, node_errors }: PromptRefusal): string {
  const node = Object.values(node_errors ?? {}).find((candidate) => candidate.errors?.length);
  const reason = node?.errors?.[0] ?? (typeof error === 'string' ? { message: error } : error);
  const text = [reason?.message, reason?.details].filter(Boolean).join(': ');
  return node?.class_type ? `${node.class_type}: ${text}` : text;
}

function describeFailure(entry: HistoryEntry): string {
  const [, details] = entry.status?.messages?.find(([kind]) => kind === 'execution_error') ?? [];
  const message = details?.['exception_message'];
  const node = details?.['node_type'];
  if (typeof message !== 'string') return 'The workflow stopped before it was finished';
  return typeof node === 'string' ? `${node}: ${message.trim()}` : message.trim();
}

/** Width and height for a size such as "832x1248" or "2:3". */
function pixelSize(size: string | undefined): [number, number] {
  const pixels = /^(\d+)x(\d+)$/.exec(size ?? '');
  if (pixels) return [Number(pixels[1]), Number(pixels[2])];
  const [width, height] = (size ?? '').split('@')[0].split(':').map(Number);
  if (!(width > 0 && height > 0)) return [1024, 1024];
  // Diffusion models want multiples of 64
  const side = (ratio: number) =>
    Math.max(64, Math.round(Math.sqrt(RATIO_PIXELS * ratio) / 64) * 64);
  return [side(width / height), side(height / width)];
}

function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}
