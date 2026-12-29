/**
 * Stable Diffusion image generation provider.
 * Supports AUTOMATIC1111/Stable Diffusion WebUI API and compatible endpoints.
 */
import type {
  ResolvedImageRequest,
  ImageGenerateResponse,
  ImageModelInfo,
  ImageProviderType,
} from '../../types/image-generation';
import { applyProfileOptions, BaseImageProvider } from './base-provider';
import { logger } from '../logger.service';

const sdLog = logger.child('StableDiffusion');

/** Leaves the choice of the model to the WebUI. */
const DEFAULT_MODEL_ID = 'sd-default';

// Default models - actual models depend on the server configuration
const DEFAULT_SD_MODELS: ImageModelInfo[] = [
  {
    id: DEFAULT_MODEL_ID,
    name: 'Default Model',
    provider: 'stable-diffusion',
    supportedSizes: ['512x512', '1024x1024', '1024x1792', '1792x1024'],
    supportsQuality: false,
    supportsStyle: false,
    maxImages: 4,
    description: 'Uses the default model configured on the server',
  },
];

interface SDRequest {
  prompt: string;
  negative_prompt?: string;
  width?: number;
  height?: number;
  steps?: number;
  cfg_scale?: number;
  sampler_name?: string;
  batch_size?: number;
  n_iter?: number;
  /** The WebUI's own settings, for this request */
  override_settings?: Record<string, unknown>;
}

/** Start from an image, instead of from nothing. */
interface SDImg2ImgRequest extends SDRequest {
  /** Base64 encoded */
  init_images: string[];
  /** How much of the image may change, from 0 to 1 */
  denoising_strength: number;
  /** 1 fills the new size and cuts off what is left over. 0 would stretch. */
  resize_mode: 1;
}

/** Leaves enough of the image to recognise it, and lets the prompt set the scene. */
const DENOISING_STRENGTH = 0.75;

interface SDResponse {
  images: string[]; // Base64 encoded images
  parameters: Record<string, unknown>;
  info: string;
}

/** Why the WebUI turned a request down. One of its options may be wrong. */
interface SDErrorResponse {
  detail?: string | { loc?: (string | number)[]; msg: string }[];
  /** Of an error while it was drawing */
  errors?: string;
}

function readReason(body: string): string {
  let error: SDErrorResponse;
  try {
    error = JSON.parse(body) as SDErrorResponse;
  } catch {
    return '';
  }
  const { detail, errors } = error;
  if (!Array.isArray(detail)) return detail || errors || '';
  return detail.map(({ loc, msg }) => `${loc?.at(-1) ?? 'request'}: ${msg}`).join('; ');
}

interface SDModelResponse {
  title: string;
  model_name: string;
  hash?: string;
}

export class StableDiffusionProvider extends BaseImageProvider {
  readonly type: ImageProviderType = 'stable-diffusion';
  readonly name = 'Stable Diffusion';

  private cachedModels: ImageModelInfo[] = [];
  private lastModelFetch: number = 0;
  private readonly modelCacheDuration = 60000; // 1 minute

  constructor(config?: { apiKey?: string; endpoint?: string; enabled?: boolean }) {
    super(config);
  }

  protected override requiresApiKey(): boolean {
    // API key is optional for SD (depends on server config)
    return false;
  }

  protected override requiresEndpoint(): boolean {
    return true;
  }

  isAvailable(): boolean {
    return this.enabled && !!this.endpoint;
  }

  getModels(): ImageModelInfo[] {
    // Return cached models or default
    return this.cachedModels.length > 0 ? this.cachedModels : DEFAULT_SD_MODELS;
  }

  /**
   * Fetch available models from the SD server
   */
  async fetchModels(): Promise<ImageModelInfo[]> {
    if (!this.isAvailable()) {
      return DEFAULT_SD_MODELS;
    }

    // Use cache if fresh
    if (
      this.cachedModels.length > 0 &&
      Date.now() - this.lastModelFetch < this.modelCacheDuration
    ) {
      return this.cachedModels;
    }

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };

      if (this.apiKey) {
        headers['Authorization'] = `Bearer ${this.apiKey}`;
      }

      const response = await fetch(`${this.endpoint}/sdapi/v1/sd-models`, {
        method: 'GET',
        headers,
      });

      if (!response.ok) {
        sdLog.warn(`Failed to fetch models: ${response.status}`);
        return DEFAULT_SD_MODELS;
      }

      const models = (await response.json()) as SDModelResponse[];

      this.cachedModels = models.map((model) => ({
        id: model.model_name,
        name: model.title,
        provider: 'stable-diffusion' as const,
        supportedSizes: ['512x512', '1024x1024', '1024x1792', '1792x1024'],
        supportsQuality: false,
        supportsStyle: false,
        maxImages: 4,
        description: model.hash ? `Hash: ${model.hash}` : undefined,
      }));

      this.lastModelFetch = Date.now();
      return this.cachedModels;
    } catch (error) {
      sdLog.warn(`Error fetching models`, { error });
      return DEFAULT_SD_MODELS;
    }
  }

  async generate(request: ResolvedImageRequest): Promise<ImageGenerateResponse> {
    if (!this.isAvailable()) {
      throw new Error('Stable Diffusion is not available. Please configure endpoint.');
    }

    const [reference] = request.referenceImages ?? [];

    // Build prompt with worldbuilding context. The model starts from the image
    // and can't be told what it shows.
    const prompt = this.buildPromptWithContext({ ...request, referenceImages: undefined });

    // Parse size into width/height
    const [width, height] = this.parseSize(request.size || '1024x1024');

    sdLog.info(`Generating image: ${width}x${height}`);

    const sdRequest: SDRequest | SDImg2ImgRequest = {
      prompt,
      negative_prompt: request.negativePrompt,
      width,
      height,
      steps: 30,
      cfg_scale: 7,
      sampler_name: 'DPM++ 2M Karras',
      batch_size: Math.min(request.n || 1, 4),
      ...(reference && {
        init_images: [reference.data],
        denoising_strength: DENOISING_STRENGTH,
        resize_mode: 1,
      }),
    };
    applyProfileOptions(sdRequest, request.options);
    if (request.model !== DEFAULT_MODEL_ID) {
      sdRequest.override_settings = {
        // The WebUI passes over a name that it doesn't know
        sd_model_checkpoint: request.model,
        ...sdRequest.override_settings,
      };
    }
    const action = reference ? 'img2img' : 'txt2img';

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };

      if (this.apiKey) {
        headers['Authorization'] = `Bearer ${this.apiKey}`;
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 300000); // 5 minutes for SD

      const response = await fetch(`${this.endpoint}/sdapi/v1/${action}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(sdRequest),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorBody = await response.text();
        sdLog.error(`API error: ${response.status}`, { body: errorBody });
        const reason = readReason(errorBody);
        throw new Error(`Stable Diffusion API error: ${response.status} ${reason}`.trimEnd());
      }

      const data = (await response.json()) as SDResponse;

      sdLog.info(`Generated ${data.images.length} images`);

      return {
        created: Math.floor(Date.now() / 1000),
        data: data.images.map((b64, index) => ({
          b64Json: b64,
          mimeType: 'image/png',
          index,
        })),
        provider: this.type,
        model: request.model,
        request: {
          prompt: request.prompt,
          size: request.size,
        },
      };
    } catch (error: unknown) {
      const err = error as { name?: string; message?: string };
      if (err.name === 'AbortError') {
        throw new Error('Stable Diffusion image generation timed out', { cause: error });
      }
      sdLog.error(`Error generating image: ${err.message || 'Unknown error'}`);
      throw new Error(
        `Failed to generate image with Stable Diffusion: ${err.message || 'Unknown error'}`,
        { cause: error }
      );
    }
  }

  private parseSize(size: string): [number, number] {
    const parts = size.split('x');
    if (parts.length !== 2) {
      return [1024, 1024];
    }
    return [Number.parseInt(parts[0], 10), Number.parseInt(parts[1], 10)];
  }
}
