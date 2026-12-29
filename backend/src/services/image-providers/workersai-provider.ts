/**
 * Cloudflare Workers AI image generation provider.
 *
 * Supports two modes:
 * 1. AI Binding (when running on Cloudflare Workers) - zero config, just works
 * 2. REST API (Docker, self-hosted, local dev) - requires account ID + API token
 *
 * @see https://developers.cloudflare.com/workers-ai/
 * @see https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/
 */
import type {
  ResolvedImageRequest,
  ImageGenerateResponse,
  ImageModelInfo,
  ImageProviderType,
  ReferenceImage,
} from '../../types/image-generation';
import { findModelLimits, normalizeSize } from '../../types/image-generation';
import { BaseImageProvider } from './base-provider';
import { generateBatch, oneByOne } from './image-batch';
import { logger } from '../logger.service';

const waiLog = logger.child('WorkersAI-Image');

/**
 * Cloudflare AI binding type (when running on Workers)
 * This is the interface for env.AI in Cloudflare Workers runtime
 */
interface CloudflareAiBinding {
  run(
    model: string,
    inputs: Record<string, unknown>,
    options?: Record<string, unknown>
  ): Promise<unknown>;
}

/** What a model is asked, whichever way it goes there. */
interface WorkersAIInput {
  prompt: string;
  width: number;
  height: number;
  steps?: number;
  images: ReferenceImage[];
}

/** FLUX.2 takes a form, with every reference image in a field of its own. */
function asForm({ prompt, width, height, steps, images }: WorkersAIInput): FormData {
  const form = new FormData();
  form.append('prompt', prompt);
  form.append('width', width.toString());
  form.append('height', height.toString());
  if (steps) form.append('steps', steps.toString());
  for (const [index, { data, mimeType }] of images.entries()) {
    const file = new Blob([Buffer.from(data, 'base64')], { type: mimeType });
    form.append(`input_image_${index}`, file);
  }
  return form;
}

/** The other models take JSON, with one image at most. */
function asJson({ prompt, width, height, steps, images }: WorkersAIInput): Record<string, unknown> {
  return {
    prompt,
    width,
    height,
    ...(steps && { num_steps: steps }),
    ...(images.length > 0 && { image_b64: images[0].data }),
  };
}

export class WorkersAIImageProvider extends BaseImageProvider {
  readonly type: ImageProviderType = 'workersai';
  readonly name = 'Cloudflare Workers AI';

  // No default models - must be configured via API or admin settings
  private configuredModels: ImageModelInfo[] = [];
  private accountId: string | null = null;
  private aiBinding: CloudflareAiBinding | null = null;

  constructor(config?: { apiKey?: string; accountId?: string; enabled?: boolean }) {
    super(config);
    if (config?.accountId) {
      this.accountId = config.accountId;
    }
  }

  override configure(config: {
    apiKey?: string;
    endpoint?: string;
    accountId?: string;
    enabled?: boolean;
    models?: ImageModelInfo[];
    aiBinding?: CloudflareAiBinding;
  }): void {
    super.configure(config);
    if (config.accountId !== undefined) {
      this.accountId = config.accountId || null;
    }
    if (config.models && config.models.length > 0) {
      this.configuredModels = config.models;
    }
    if (config.aiBinding !== undefined) {
      this.aiBinding = config.aiBinding || null;
    }
  }

  /**
   * Set available models from configuration.
   */
  setModels(models: ImageModelInfo[]): void {
    if (models && models.length > 0) {
      this.configuredModels = models.map((m) => ({ ...m, provider: 'workersai' as const }));
    }
  }

  /**
   * Set the Cloudflare AI binding (for Workers runtime)
   */
  setAiBinding(binding: CloudflareAiBinding): void {
    this.aiBinding = binding;
  }

  isAvailable(): boolean {
    // Available if we have AI binding (Workers) OR REST API credentials
    const hasRestApi = this.enabled && !!this.apiKey && !!this.accountId;
    const hasBinding = !!this.aiBinding;
    return hasRestApi || hasBinding;
  }

  getModels(): ImageModelInfo[] {
    return this.configuredModels;
  }

  protected override getUnavailableReason(): string {
    if (!this.enabled) {
      return 'Provider is disabled';
    }
    if (!this.aiBinding && (!this.apiKey || !this.accountId)) {
      return 'API token and Account ID not configured (required for REST API mode)';
    }
    return 'Unknown error';
  }

  async generate(request: ResolvedImageRequest): Promise<ImageGenerateResponse> {
    if (!this.isAvailable()) {
      throw new Error(
        'Workers AI is not available. Configure API token + Account ID, or use AI binding on Cloudflare.'
      );
    }
    return generateBatch(oneByOne(request.n), () => this.generateOne(request));
  }

  private async generateOne(request: ResolvedImageRequest): Promise<ImageGenerateResponse> {
    const model = request.model;
    const modelLimits = findModelLimits(model, 'workersai');
    const usesForm = modelLimits?.requiresMultipart ?? false;
    // Only FLUX.2 can be told what its images show. The others start from one.
    const prompt = this.buildPromptWithContext(
      usesForm ? request : { ...request, referenceImages: undefined }
    );

    // Parse size into width/height
    const [requestedWidth, requestedHeight] = this.parseSize(request.size || '1024x1024');

    // Normalize size to nearest supported size for this model
    const [width, height] = normalizeSize(requestedWidth, requestedHeight, modelLimits);

    if (width !== requestedWidth || height !== requestedHeight) {
      waiLog.info(
        `Normalized size from ${requestedWidth}x${requestedHeight} to ${width}x${height}`,
        {
          model,
        }
      );
    }

    const input: WorkersAIInput = {
      prompt,
      width,
      height,
      steps: request.options?.steps as number | undefined,
      images: request.referenceImages ?? [],
    };

    waiLog.info(`Generating image`, {
      model,
      width,
      height,
      promptLength: prompt.length,
      referenceImages: input.images.length,
    });

    try {
      const result = this.aiBinding
        ? await this.generateWithBinding(this.aiBinding, model, input, usesForm)
        : await this.generateWithRestApi(model, input, usesForm);

      return this.transformResult(result, model, request);
    } catch (error: unknown) {
      const err = error as Error;
      waiLog.error(`Error generating image: ${err.message}`);
      throw new Error(`Failed to generate image with Workers AI: ${err.message}`, { cause: error });
    }
  }

  /**
   * Generate using Cloudflare AI binding (Workers runtime)
   */
  private generateWithBinding(
    binding: CloudflareAiBinding,
    model: string,
    input: WorkersAIInput,
    usesForm: boolean
  ): Promise<unknown> {
    if (!usesForm) return binding.run(model, asJson(input));

    // A response writes the form out and knows the boundary between its fields
    const form = new Response(asForm(input));
    return binding.run(model, {
      multipart: { body: form.body, contentType: form.headers.get('content-type') },
    });
  }

  /**
   * Generate using REST API (Docker, self-hosted, local dev)
   */
  private async generateWithRestApi(
    model: string,
    input: WorkersAIInput,
    usesForm: boolean
  ): Promise<unknown> {
    if (!this.apiKey || !this.accountId) {
      throw new Error('API token and Account ID required for REST API mode');
    }

    const url = `https://api.cloudflare.com/client/v4/accounts/${this.accountId}/ai/run/${model}`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 90_000); // 90s (within CF Workers' 100s subrequest limit)

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          // For a form, fetch adds the type itself, with the boundary
          ...(!usesForm && { 'Content-Type': 'application/json' }),
        },
        body: usesForm ? asForm(input) : JSON.stringify(asJson(input)),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorText = await response.text();
        // Try to parse as JSON for more detailed error info
        let errorDetails: unknown;
        try {
          errorDetails = JSON.parse(errorText);
        } catch {
          errorDetails = errorText;
        }
        waiLog.error('Workers AI API error', {
          status: response.status,
          statusText: response.statusText,
          model,
          usesForm,
          errorDetails,
          requestedSize: `${input.width}x${input.height}`,
        });
        throw new Error(`Workers AI API error: ${response.status} - ${errorText}`);
      }

      // Workers AI returns the image directly as binary for image models
      // or as JSON with result for other models
      const contentType = response.headers.get('content-type') || '';

      if (contentType.includes('image/')) {
        // Direct binary image response
        const arrayBuffer = await response.arrayBuffer();
        const base64 = Buffer.from(arrayBuffer).toString('base64');
        return { image: base64 };
      } else {
        // JSON response
        return response.json();
      }
    } catch (error: unknown) {
      clearTimeout(timeoutId);
      const err = error as Error;
      if (err.name === 'AbortError') {
        throw new Error('Workers AI request timed out', { cause: error });
      }
      throw error;
    }
  }

  /**
   * Transform Workers AI result to standard response format
   */
  private transformResult(
    result: unknown,
    model: string,
    request: ResolvedImageRequest
  ): ImageGenerateResponse {
    // Workers AI returns different formats depending on the model
    const data = result as
      string | Buffer | { image?: string; result?: { image?: string } } | null | undefined;

    let b64Json: string | undefined;

    if (typeof data === 'string') {
      // Raw base64 string
      b64Json = data;
    } else if (Buffer.isBuffer(data)) {
      // Raw buffer
      b64Json = data.toString('base64');
    } else if (data?.image) {
      // Direct image in result
      b64Json = data.image;
    } else if (data?.result?.image) {
      // Nested result format
      b64Json = data.result.image;
    }

    if (!b64Json) {
      waiLog.error('Unexpected response format', { result: JSON.stringify(data).slice(0, 500) });
      throw new Error('Workers AI returned unexpected response format');
    }

    return {
      created: Math.floor(Date.now() / 1000),
      data: [
        {
          b64Json,
          mimeType: 'image/png',
          index: 0,
        },
      ],
      provider: this.type,
      model,
      request: {
        prompt: request.prompt,
        size: request.size,
        quality: request.quality,
        style: request.style,
      },
    };
  }

  /**
   * Parse size string into width and height
   */
  private parseSize(size: string): [number, number] {
    if (size === 'auto' || !size.includes('x')) {
      return [1024, 1024];
    }
    const [w, h] = size.split('x').map(Number);
    return [w || 1024, h || 1024];
  }
}
