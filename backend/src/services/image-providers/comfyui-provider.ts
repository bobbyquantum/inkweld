/**
 * ComfyUI image generation provider.
 *
 * Queues a workflow on a self-hosted ComfyUI server, waits for it and reads the
 * images. The workflow is the profile's own, see comfyui-workflow.ts.
 */
import { mapSequential } from '@inkweld/async';
import type {
  ResolvedImageRequest,
  ImageGenerateResponse,
  ImageModelInfo,
  ImageProviderType,
  ReferenceImage,
} from '../../types/image-generation';
import { mapWithConcurrency } from '../../utils/concurrency';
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

/** Node types asked about at once. */
const NODE_INFO_CONCURRENCY = 6;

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

/** One node type of GET /object_info, as far as it is read here. */
interface NodeInfo {
  input?: Record<string, Record<string, unknown[]> | undefined>;
}

/** What a ComfyUI server has for a workflow. */
export interface WorkflowInspection {
  /** Files to choose from, for each input that names one */
  choices: { node: string; input: string; options: string[] }[];
  /** Node types the server doesn't know, for example from a custom node */
  unknownNodes: string[];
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
    // A workflow names its models itself
    return [];
  }

  /** Which files the server has for a workflow, and which nodes it lacks. */
  async inspectWorkflow(workflow: ComfyWorkflow): Promise<WorkflowInspection> {
    if (!this.isAvailable()) {
      throw new Error('ComfyUI is not available. Please configure its endpoint.');
    }
    const types = [...new Set(Object.values(workflow).map((node) => node.class_type))];
    const infos = new Map(
      await mapWithConcurrency(
        types,
        NODE_INFO_CONCURRENCY,
        async (type) => [type, await this.readNodeInfo(type)] as const
      )
    );
    const choices = Object.entries(workflow).flatMap(([node, { class_type, inputs }]) =>
      Object.keys(inputs ?? {}).flatMap((input) => {
        const options = fileOptions(infos.get(class_type), input);
        return options ? [{ node, input, options }] : [];
      })
    );
    return { choices, unknownNodes: types.filter((type) => !infos.get(type)) };
  }

  private async readNodeInfo(type: string): Promise<NodeInfo | undefined> {
    const response = await this.call(`/object_info/${encodeURIComponent(type)}`);
    if (!response.ok) throw new Error(`The server answered ${response.status}`);
    // An unknown type gets an empty object
    return ((await response.json()) as Record<string, NodeInfo>)[type];
  }

  async generate(request: ResolvedImageRequest): Promise<ImageGenerateResponse> {
    if (!this.isAvailable()) {
      throw new Error('ComfyUI is not available. Please configure its endpoint.');
    }

    try {
      // Without a negative prompt from the author, the workflow's own stays
      const workflow = resolveWorkflow(
        request.options,
        request.negativePrompt ? [] : ['negative_prompt']
      );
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
      if (promptIds.length > 0) await this.takeBack(promptIds);
      throw error;
    }
  }

  /**
   * Stop runs that would still be drawn for nobody. Servers without a jobs API
   * only take back what hasn't started: they can stop whatever is running, but
   * that may be somebody else's.
   */
  private async takeBack(promptIds: string[]): Promise<void> {
    try {
      const cancelled = await this.postJson('/jobs/cancel', { job_ids: promptIds }).then(
        ({ ok }) => ok,
        () => false
      );
      if (!cancelled) await this.postJson('/queue', { delete: promptIds });
    } catch (error) {
      comfyLog.warn('Could not cancel the runs', { error });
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

/**
 * The files an input can name (`ckpt_name`, `clip_name2`…), undefined for any
 * other input. Older nodes list them in place of the type, newer ones beside it.
 */
function fileOptions(info: NodeInfo | undefined, input: string): string[] | undefined {
  if (!/_name\d*$/.test(input) || input === 'sampler_name') return undefined;
  const [type, details] =
    Object.values(info?.input ?? {}).find((group) => group?.[input])?.[input] ?? [];
  const options = Array.isArray(type)
    ? (type as unknown[])
    : (details as { options?: unknown[] } | undefined)?.options;
  return options?.filter((option): option is string => typeof option === 'string');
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
