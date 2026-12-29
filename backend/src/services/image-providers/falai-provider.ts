/**
 * Fal.ai image generation provider.
 * Uses the @fal-ai/client SDK for image generation.
 *
 * Different models have different input structures:
 * - FLUX 2 Pro: uses `image_size: { width, height }` with flexible resolutions
 * - Nano Banana Pro: uses `aspect_ratio` + `resolution` (1K/2K/4K)
 * - GPT Image 1.5: uses `image_size` with the name of one of three sizes
 *
 * Each model has its own supported sizes/aspect ratios since different
 * models have different capabilities.
 */
import { fal, ValidationError } from '@fal-ai/client';
import {
  type GeneratedImageData,
  type ResolvedImageRequest,
  type ImageGenerateResponse,
  type ImageModelInfo,
  type ImageProviderType,
  type ImageSize,
  blockedMessage,
  findModelLimits,
  MODERATION_BLOCKED,
  normalizeSize,
} from '../../types/image-generation';
import { BadRequestError } from '../../errors';
import { aspectRatioOf, parseAspectRatioSize } from '../../utils/aspect-ratio';
import { DEFAULT_CUSTOM_DIMENSION_SIZES } from '../fal-model-metadata.service';
import { applyProfileOptions, BaseImageProvider } from './base-provider';
import { splitImageCount } from './falai-image-count';
import { explainRefusal, withReferences } from './falai-references';
import { generateBatch } from './image-batch';
import { logger } from '../logger.service';

const falLog = logger.child('Fal.ai');

/**
 * Size mode determines how size is passed to the model.
 * - 'dimensions': Uses width x height (e.g., 1920x1080)
 * - 'aspect_ratio': Uses aspect ratio + resolution (e.g., 16:9 + 4K)
 */
export type FalAiSizeMode = 'dimensions' | 'aspect_ratio';

/**
 * Extended model info for Fal.ai models with size mode metadata.
 */
export interface FalAiModelInfo extends ImageModelInfo {
  /** How this model accepts size input */
  sizeMode: FalAiSizeMode;
  /** For aspect_ratio mode: available resolutions like ["1K", "2K", "4K"] */
  resolutions?: string[];
  /** For aspect_ratio mode: available aspect ratios */
  aspectRatios?: string[];
}

/**
 * FLUX 2 Pro supported sizes (dimensions mode).
 * Supports flexible resolutions - these are curated presets.
 */
const FLUX_2_PRO_SIZES: ImageSize[] = [
  // Standard square
  '1024x1024', // 1:1 square
  // HD/Video sizes
  '1920x1080', // 16:9 HD 1080p landscape
  '1080x1920', // 9:16 HD 1080p portrait
  // Ebook/Print sizes
  '1600x2560', // Ebook cover (common Kindle size)
  '2560x1600', // Landscape ebook/print
  // Standard aspect ratios
  '832x1248', // 2:3 portrait
  '1248x832', // 3:2 landscape
  '864x1184', // 3:4 portrait
  '1184x864', // 4:3 landscape
  '896x1152', // 4:5 portrait
  '1152x896', // 5:4 landscape
  '768x1344', // 9:16 tall portrait
  '1344x768', // 16:9 wide landscape
];

const NANO_BANANA_ASPECT_RATIOS = [
  '1:1', // Square
  '16:9', // Landscape
  '9:16', // Portrait (tall)
  '4:3', // Standard landscape
  '3:4', // Standard portrait
  '21:9', // Ultrawide
  '3:2', // Classic photo landscape
  '2:3', // Classic photo portrait
  '5:4', // Large format landscape
  '4:5', // Large format portrait
];

const NANO_BANANA_RESOLUTIONS = ['1K', '2K', '4K'];

/**
 * Convert aspect ratio + resolution to a size string for storage.
 * Format: "ratio@resolution" (e.g., "16:9@4K", "1:1@512sq"). A model without
 * a `resolution` input stores the bare ratio ("16:9").
 */
function aspectRatioToSizeString(ratio: string, resolution: string): ImageSize {
  return `${ratio}@${resolution}`;
}

/**
 * Generate all supported sizes for Nano Banana (aspect ratio combinations).
 */
function getAspectRatioSizes(aspectRatios: string[], resolutions: string[]): ImageSize[] {
  const sizes: ImageSize[] = [];
  for (const ratio of aspectRatios) {
    for (const res of resolutions) {
      sizes.push(aspectRatioToSizeString(ratio, res));
    }
  }
  return sizes;
}

const NANO_BANANA_SUPPORTED_SIZES = getAspectRatioSizes(
  NANO_BANANA_ASPECT_RATIOS,
  NANO_BANANA_RESOLUTIONS
);

/**
 * Default Fal.ai image models.
 * Each model has its own size configuration since capabilities vary.
 * More models can be enabled via the AI_IMAGE_FALAI_MODELS config.
 *
 * See https://fal.ai/models for the full list of available models.
 */
export const DEFAULT_FALAI_MODELS: FalAiModelInfo[] = [
  {
    id: 'fal-ai/flux-2-pro',
    name: 'FLUX 2 Pro',
    provider: 'falai',
    supportedSizes: FLUX_2_PRO_SIZES,
    supportsQuality: false,
    supportsStyle: false,
    maxImages: 4,
    description: 'FLUX 2 Pro - excellent quality with flexible resolution',
    sizeMode: 'dimensions',
  },
  {
    id: 'openai/gpt-image-2.6/flare/text-to-image',
    name: 'GPT Image 2.6 Flare',
    provider: 'falai',
    supportedSizes: DEFAULT_CUSTOM_DIMENSION_SIZES,
    supportsQuality: false,
    supportsStyle: false,
    maxImages: 4,
    description: 'GPT Image 2.6 Flare - fast, with flexible resolution',
    sizeMode: 'dimensions',
  },
  {
    id: 'fal-ai/nano-banana-pro',
    name: 'Nano Banana Pro',
    provider: 'falai',
    supportedSizes: NANO_BANANA_SUPPORTED_SIZES,
    supportsQuality: false,
    supportsStyle: false,
    maxImages: 4,
    description: 'Nano Banana Pro - fast generation with aspect ratio + resolution control',
    sizeMode: 'aspect_ratio',
    resolutions: NANO_BANANA_RESOLUTIONS,
    aspectRatios: NANO_BANANA_ASPECT_RATIOS,
  },
];

/**
 * Map from model ID to its size mode for quick lookup.
 */
const MODEL_SIZE_MODES: Record<string, FalAiSizeMode> = {
  'fal-ai/flux-2-pro': 'dimensions',
  'fal-ai/nano-banana-pro': 'aspect_ratio',
};

interface FalAiImage {
  url: string;
  width?: number;
  height?: number;
  content_type?: string;
}

/**
 * Fal.ai generation result structure
 */
interface FalAiResult {
  data: {
    images?: FalAiImage[];
    /** Some models that make one image name it this way */
    image?: FalAiImage;
    seed?: number;
    prompt?: string;
    /** Whether Fal.ai's filter objected, for each image. Those come out black. */
    has_nsfw_concepts?: boolean[] | null;
  };
  requestId: string;
}

/** The images in an answer, with the reason in place of each one that was blocked. */
function readImages({ data }: FalAiResult): GeneratedImageData[] {
  const made = Array.isArray(data.images) ? data.images : [data.image].filter((image) => !!image);
  return made.map(({ url, content_type: mimeType }, index) =>
    data.has_nsfw_concepts?.[index] === true
      ? { textContent: blockedMessage('Fal.ai'), index }
      : { url, mimeType: mimeType || 'image/png', revisedPrompt: data.prompt || undefined, index }
  );
}

export class FalAiImageProvider extends BaseImageProvider {
  readonly type: ImageProviderType = 'falai';
  readonly name = 'Fal.ai';

  private configuredModels: FalAiModelInfo[] = DEFAULT_FALAI_MODELS;

  constructor(config?: { apiKey?: string; enabled?: boolean }) {
    super(config);
    // Configure fal client if API key is provided
    if (config?.apiKey) {
      this.configureFalClient(config.apiKey);
    }
  }

  /**
   * Configure the fal client with credentials
   */
  private configureFalClient(apiKey: string): void {
    fal.config({
      credentials: apiKey,
    });
  }

  override configure(config: {
    apiKey?: string;
    endpoint?: string;
    enabled?: boolean;
    models?: ImageModelInfo[];
  }): void {
    super.configure(config);
    if (config.apiKey) {
      this.configureFalClient(config.apiKey);
    }
    if (config.models && config.models.length > 0) {
      // Preserve sizeMode from default models if not provided
      this.configuredModels = config.models.map((m) => {
        const defaultModel = DEFAULT_FALAI_MODELS.find((dm) => dm.id === m.id);
        return {
          ...m,
          provider: 'falai' as const,
          sizeMode: (m as FalAiModelInfo).sizeMode || defaultModel?.sizeMode || 'dimensions',
          resolutions: (m as FalAiModelInfo).resolutions || defaultModel?.resolutions,
          aspectRatios: (m as FalAiModelInfo).aspectRatios || defaultModel?.aspectRatios,
        };
      });
    }
  }

  /**
   * Set available models from configuration.
   */
  setModels(models: ImageModelInfo[]): void {
    if (models && models.length > 0) {
      this.configuredModels = models.map((m) => {
        const defaultModel = DEFAULT_FALAI_MODELS.find((dm) => dm.id === m.id);
        return {
          ...m,
          provider: 'falai' as const,
          sizeMode:
            (m as FalAiModelInfo).sizeMode ||
            MODEL_SIZE_MODES[m.id] ||
            defaultModel?.sizeMode ||
            'dimensions',
          resolutions: (m as FalAiModelInfo).resolutions || defaultModel?.resolutions,
          aspectRatios: (m as FalAiModelInfo).aspectRatios || defaultModel?.aspectRatios,
        };
      });
    }
  }

  isAvailable(): boolean {
    return this.enabled && !!this.apiKey;
  }

  getModels(): FalAiModelInfo[] {
    return this.configuredModels;
  }

  /**
   * Convert a size string to width/height object for Fal.ai (dimensions mode)
   */
  private parseSize(size: string): { width: number; height: number } {
    const match = /^(\d+)x(\d+)$/.exec(size);
    if (match) {
      return {
        width: Number.parseInt(match[1], 10),
        height: Number.parseInt(match[2], 10),
      };
    }
    // Default to 1024x1024
    return { width: 1024, height: 1024 };
  }

  /**
   * Get size mode for a model
   */
  private getSizeMode(modelId: string): FalAiSizeMode {
    const model = this.configuredModels.find((m) => m.id === modelId);
    return model?.sizeMode || MODEL_SIZE_MODES[modelId] || 'dimensions';
  }

  /**
   * Build size parameters for the request.
   *
   * A ratio size ("16:9@2K", "1:1") always means aspect-ratio input, whatever
   * the model, so profiles for models scanned from Fal's catalogue work
   * without a code entry. `resolution` is only sent when the size names one.
   * Pixel sizes go to `image_size` unless the model (or the profile, via
   * `usesAspectRatioOnly`) only takes an aspect ratio. A model that knows a few
   * sizes by name gets the name of the nearest one.
   */
  private buildSizeParams(
    modelId: string,
    size: string,
    usesAspectRatioOnly = false
  ): Record<string, string | number | { width: number; height: number }> {
    const parsed = parseAspectRatioSize(size);
    const limits = findModelLimits(modelId, 'falai');
    if (limits?.supportedSizes) {
      const { width, height } = this.parseSize(size);
      const shape = parsed?.ratio.split(':').map(Number) ?? [width, height];
      return { image_size: normalizeSize(shape[0], shape[1], limits).join('x') };
    }
    if (parsed) {
      return parsed.resolution
        ? { aspect_ratio: parsed.ratio, resolution: parsed.resolution }
        : { aspect_ratio: parsed.ratio };
    }

    const knownAspectModel = this.getSizeMode(modelId) === 'aspect_ratio';
    if (knownAspectModel || usesAspectRatioOnly) {
      // Only the built-in aspect-ratio models are known to take `resolution`.
      const resolution: Record<string, string> = knownAspectModel ? { resolution: '2K' } : {};
      return { aspect_ratio: aspectRatioOf(size) ?? '1:1', ...resolution };
    }

    // Dimensions mode
    const { width, height } = this.parseSize(size);
    return {
      image_size: { width, height },
    };
  }

  async generate(request: ResolvedImageRequest): Promise<ImageGenerateResponse> {
    if (!this.isAvailable() || !this.apiKey) {
      throw new Error('Fal.ai image generation is not available. Please configure API key.');
    }
    // Ensure fal client is configured with current API key
    this.configureFalClient(this.apiKey);

    const { model, input } = await this.prepare(request);
    const counts = await splitImageCount(request.n ?? 1, model, this.apiKey);
    falLog.info(`Generating image`, { model, size: request.size, counts });
    return generateBatch(counts, (count) => this.ask(request, model, input, count));
  }

  /** What to ask, and which model: reference images may need another one. */
  private async prepare(
    request: ResolvedImageRequest
  ): Promise<{ model: string; input: Record<string, unknown> }> {
    // Model comes from the profile - no validation needed
    const { model, size, usesAspectRatioOnly, negativePrompt } = request;
    const input: Record<string, unknown> = {
      // Build prompt with worldbuilding context
      prompt: this.buildPromptWithContext(request),
      // Get size parameters based on model's size mode
      ...this.buildSizeParams(model, size || '1024x1024', usesAspectRatioOnly),
      output_format: 'png',
      ...(negativePrompt && { negative_prompt: negativePrompt }),
      enable_safety_checker: false,
    };
    applyProfileOptions(input, request.options);

    const references = (request.referenceImages ?? []).map((image) => this.asDataUrl(image));
    try {
      return await withReferences({ model, input }, references, this.apiKey ?? undefined);
    } catch (error) {
      throw this.explain(error);
    }
  }

  /** Send one request, for as many images as the model makes at once. */
  private async ask(
    request: ResolvedImageRequest,
    model: string,
    input: Record<string, unknown>,
    count: number
  ): Promise<ImageGenerateResponse> {
    try {
      // Use fal.subscribe for async generation with progress updates
      const result = (await fal.subscribe(model, {
        input: count > 1 ? { num_images: count, ...input } : input,
        logs: true,
        // The app stops waiting a little later. Images that come in after that
        // are paid for, and nobody gets them.
        timeout: 300_000,
        onQueueUpdate: (update) => {
          if (update.status === 'IN_PROGRESS') {
            falLog.debug('Generation in progress...');
            if ('logs' in update && Array.isArray(update.logs)) {
              update.logs.map((log) => log.message).forEach((msg) => falLog.debug(msg));
            }
          }
        },
      })) as FalAiResult;

      falLog.debug(`Response received`, { requestId: result.requestId });

      const images = readImages(result);
      if (images.length === 0) {
        falLog.error('No images in response', { response: JSON.stringify(result, null, 2) });
        throw new Error('Fal.ai did not return any images.');
      }

      falLog.info(`Image generated successfully`, { count: images.length });

      return {
        created: Math.floor(Date.now() / 1000),
        data: images,
        provider: this.type,
        model: request.model,
        request: {
          prompt: request.prompt,
          size: request.size,
          quality: request.quality,
          style: request.style,
        },
      };
    } catch (error: unknown) {
      throw this.explain(error);
    }
  }

  /** Word a failure for the person who asked for the image. */
  private explain(error: unknown): Error {
    const reason = error instanceof ValidationError ? explainRefusal(error) : error;
    const message = (reason as { message?: string }).message || 'Unknown error';
    falLog.error(`Error generating image: ${message}`);
    if (reason instanceof BadRequestError) return reason;
    if (message.startsWith(MODERATION_BLOCKED)) return new Error(message, { cause: error });
    return new Error(`Failed to generate image with Fal.ai: ${message}`, { cause: error });
  }
}
