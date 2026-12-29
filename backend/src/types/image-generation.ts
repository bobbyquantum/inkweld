/**
 * Types for the multi-provider image generation system.
 */

/**
 * Supported image generation provider types
 */
export type ImageProviderType =
  'openai' | 'openrouter' | 'stable-diffusion' | 'comfyui' | 'falai' | 'workersai';

/**
 * Image sizes supported across providers.
 * Includes standard sizes, OpenRouter aspect ratio sizes, and Fal.ai extended sizes.
 */
export type ImageSize =
  | '256x256'
  | '512x512'
  | '1024x1024'
  | '1024x1536'
  | '1536x1024'
  | '1024x1792'
  | '1792x1024'
  | '832x1248' // 2:3 portrait
  | '1248x832' // 3:2 landscape
  | '864x1184' // 3:4 portrait
  | '1184x864' // 4:3 landscape
  | '896x1152' // 4:5 portrait
  | '1152x896' // 5:4 landscape
  | '768x1344' // 9:16 tall portrait
  | '1344x768' // 16:9 wide landscape
  | '1536x672' // 21:9 ultra-wide
  // Fal.ai extended sizes (flexible resolution support)
  | '1920x1080' // HD 1080p landscape
  | '1080x1920' // HD 1080p portrait
  | '1600x2560' // Ebook cover (Kindle)
  | '2560x1600' // Landscape ebook/print
  | 'auto'
  | (string & {}); // Allow custom sizes as strings (e.g., "1200x1800")

/**
 * Custom image size profile defined by users
 */
export interface CustomImageSize {
  /** Unique identifier for this size */
  id: string;
  /** User-friendly name for the size */
  name: string;
  /** Width in pixels */
  width: number;
  /** Height in pixels */
  height: number;
  /** Optional description */
  description?: string;
}

/**
 * Image quality settings
 */
export type ImageQuality = 'low' | 'medium' | 'high' | 'auto' | 'standard' | 'hd';

/**
 * Image style settings (provider-specific)
 */
export type ImageStyle = 'vivid' | 'natural';

/**
 * Configuration for a single image generation provider
 */
export interface ImageProviderConfig {
  /** Provider type identifier */
  type: ImageProviderType;
  /** Human-readable provider name */
  name: string;
  /** Whether this provider is enabled */
  enabled: boolean;
  /** API key for authentication */
  apiKey?: string;
  /** Custom API endpoint (for self-hosted or alternative endpoints) */
  endpoint?: string;
  /** Default model for this provider */
  defaultModel?: string;
  /** Available models for this provider */
  availableModels?: string[];
  /** Provider-specific settings */
  settings?: Record<string, unknown>;
}

/**
 * Provider-specific model info
 */
export interface ImageModelInfo {
  id: string;
  name: string;
  provider: ImageProviderType;
  supportedSizes: ImageSize[];
  supportsQuality: boolean;
  supportsStyle: boolean;
  maxImages: number;
  description?: string;
  /** Whether this model supports reference/input images */
  supportsImageInput?: boolean;
  /** Maximum number of reference images allowed (0 = none) */
  maxInputImages?: number;
  /** Maximum prompt tokens (approximate) - triggers truncation if exceeded */
  maxPromptTokens?: number;
}

/**
 * Known model limits - hard-coded overrides for specific models
 * These are discovered through testing and provider documentation
 */
export interface ModelLimits {
  /** Model ID patterns that share these limits (can match across providers) */
  models: string[];
  /** Maximum prompt characters before truncation */
  maxPromptChars?: number;
  /** Maximum number of input/reference images */
  maxInputImages?: number;
  /** Whether the model supports image input at all */
  supportsImageInput?: boolean;
  /** Whether the model requires multipart/form-data format (Workers AI FLUX.2) */
  requiresMultipart?: boolean;
  /**
   * Supported image sizes. If specified, requested sizes will be
   * normalized to the nearest supported size.
   * Format: "WxH" strings like "1024x1024"
   */
  supportedSizes?: string[];
  /** Prompting guide notes for this model */
  promptingNotes?: string;
}

/**
 * Registry of known model limits.
 * Each entry has an array of model patterns that share the same limits.
 * Patterns are matched against "provider/modelId" or just "modelId".
 */
export const KNOWN_MODEL_LIMITS: ModelLimits[] = [
  // Black Forest Labs FLUX.2 [klein] - optimized for narrative prose prompts
  {
    models: [
      'black-forest-labs/flux.2-klein-4b', // OpenRouter
      'fal-ai/flux-2/klein/4b', // Fal.ai
      'flux.2-klein-4b', // Generic match
    ],
    maxPromptChars: 3000,
    maxInputImages: 2,
    supportsImageInput: true,
    promptingNotes: `FLUX.2 [klein] Prompting Guide:
- Write like a novelist, not keywords. Flowing prose with subject first.
- Structure: Subject → Setting → Details → Lighting → Atmosphere
- Lighting is THE most important element - describe source, quality, direction, temperature
- Word order matters: front-load important elements
- Optimal length: 30-80 words for most work, up to 300+ words for complex scenes
- NO prompt upsampling - what you write is what you get
- Add style/mood tags at end: "Style: [style]. Mood: [mood]."

BAD: "woman, blonde, short hair, neutral background, earrings"
GOOD: "A woman with short, blonde hair poses against a light neutral background. She wears colorful earrings, resting her chin on her hand. Soft, warm afternoon light."

For image editing with references:
- "Turn into [style]" or "Reskin as [description]"
- "Replace [element] with [new element]"
- "Change image 1 to match the style of image 2"
- Be specific about what changes, avoid vague "make it better"`,
  },
  // Cloudflare Workers AI FLUX.2 models - require multipart format
  {
    models: [
      '@cf/black-forest-labs/flux-2-klein-4b', // Workers AI klein 4B
      '@cf/black-forest-labs/flux-2-klein-9b', // Workers AI klein 9B
      '@cf/black-forest-labs/flux-2-dev', // Workers AI dev
    ],
    maxPromptChars: 3000,
    maxInputImages: 4,
    supportsImageInput: true,
    /** Workers AI FLUX.2 models require multipart/form-data format */
    requiresMultipart: true,
    /** FLUX models work with multiples of 256, common sizes below */
    supportedSizes: [
      '512x512',
      '768x512',
      '512x768',
      '1024x512',
      '512x1024',
      '1024x768',
      '768x1024',
      '1024x1024',
      '1280x768',
      '768x1280',
      '1280x1024',
      '1024x1280',
      '1536x1024',
      '1024x1536',
    ],
    promptingNotes: `Workers AI FLUX.2 Prompting Guide:
- Write like a novelist, not keywords. Flowing prose with subject first.
- Structure: Subject → Setting → Details → Lighting → Atmosphere
- Lighting is THE most important element - describe source, quality, direction, temperature
- Optimal length: 30-80 words for most work, up to 300+ words for complex scenes`,
  },
  // OpenAI's older models at Fal.ai have three sizes and take their names
  {
    models: [
      'fal-ai/gpt-image-1.5',
      'fal-ai/gpt-image-1.5/edit',
      'fal-ai/gpt-image-1-mini',
      'fal-ai/gpt-image-1-mini/edit',
    ],
    supportedSizes: ['1024x1024', '1536x1024', '1024x1536'],
  },
  // Add more model families as we discover their limits
];

/**
 * Find limits for a specific model.
 * @param modelId The model ID (e.g., 'black-forest-labs/flux.2-klein-4b')
 * @param provider Optional provider prefix (e.g., 'openrouter')
 */
export function findModelLimits(modelId: string, provider?: string): ModelLimits | undefined {
  const fullId = provider ? `${provider}/${modelId}` : modelId;

  for (const limits of KNOWN_MODEL_LIMITS) {
    for (const pattern of limits.models) {
      // Check exact match or if modelId ends with the pattern
      if (fullId === pattern || modelId === pattern || fullId.endsWith(pattern)) {
        return limits;
      }
    }
  }
  return undefined;
}

/** How many reference images can go along with one prompt, and how large. */
export interface ReferenceImageRules {
  count: number;
  /** The longest side that is accepted, in pixels, where there is such a limit */
  maxEdge?: number;
}

/**
 * What each service accepts, unless its model is listed above with a number of
 * its own. Stable Diffusion and the older models of Workers AI start from one
 * image and change it. Last checked in December 2026.
 *
 * https://developers.openai.com/api/reference/resources/images/methods/edit/
 * https://openrouter.ai/docs/api/api-reference/images/generate-an-image
 * https://developers.cloudflare.com/workers-ai/models/flux-2-klein-4b/
 */
const REFERENCE_IMAGE_RULES: Record<ImageProviderType, ReferenceImageRules> = {
  openai: { count: 16 },
  openrouter: { count: 16 },
  falai: { count: 16 },
  workersai: { count: 1, maxEdge: 511 },
  'stable-diffusion': { count: 1 },
  comfyui: { count: 1 },
};

/** The reference images that a model accepts, if it accepts any. */
export function referenceImageRules(
  provider: ImageProviderType,
  modelId: string
): ReferenceImageRules {
  const rules = REFERENCE_IMAGE_RULES[provider];
  return { ...rules, count: findModelLimits(modelId, provider)?.maxInputImages ?? rules.count };
}

/**
 * How the reason begins when a service's content filter stopped an image. The
 * app tells such an image from one that failed.
 */
export const MODERATION_BLOCKED = 'MODERATION_BLOCKED: ';

/** Says that the content filter of a service stopped an image. */
export function blockedMessage(service: string): string {
  return `${MODERATION_BLOCKED}Your request was blocked by ${service}'s content filter. Try rephrasing the prompt or using a different model.`;
}

/** Says that a model takes no reference images. */
export const NO_REFERENCES_MESSAGE =
  "This model can't use reference images. Switch them off, or choose another image profile.";

/** Say that a request has more reference images than its model accepts. */
export function referenceLimitMessage(count: number): string {
  const accepted = count === 1 ? '1 reference image' : `${count} reference images`;
  return `This model accepts only ${accepted}. Switch the others off.`;
}

/**
 * Normalize a requested size to the nearest supported size for a model.
 * If the model has no size constraints, returns the original size.
 *
 * @param width Requested width
 * @param height Requested height
 * @param modelLimits Model limits with optional supportedSizes
 * @returns [normalizedWidth, normalizedHeight]
 */
export function normalizeSize(
  width: number,
  height: number,
  modelLimits?: ModelLimits
): [number, number] {
  // If no model limits or no size constraints, return as-is
  if (!modelLimits?.supportedSizes || modelLimits.supportedSizes.length === 0) {
    return [width, height];
  }

  const supportedSizes = modelLimits.supportedSizes;
  const requestedPixels = width * height;
  const requestedRatio = width / height;

  let bestMatch = supportedSizes[0];
  let bestScore = Infinity;

  for (const sizeStr of supportedSizes) {
    const [w, h] = sizeStr.split('x').map(Number);
    if (!w || !h) continue;

    // Score based on aspect ratio similarity and total pixel difference
    const ratio = w / h;
    const pixels = w * h;

    // Weight aspect ratio match heavily, then consider size
    const ratioDiff = Math.abs(ratio - requestedRatio);
    const pixelDiff = Math.abs(pixels - requestedPixels) / 1000000; // Normalize

    const score = ratioDiff * 10 + pixelDiff;

    if (score < bestScore) {
      bestScore = score;
      bestMatch = sizeStr;
    }
  }

  const [normalizedWidth, normalizedHeight] = bestMatch.split('x').map(Number);
  return [normalizedWidth || width, normalizedHeight || height];
}

/**
 * The image of a worldbuilding element that goes along with the prompt. The
 * server reads it from the project (`utils/reference-image-loader.ts`).
 */
export interface ReferenceImage {
  /** The element that it shows, and what kind of element that is */
  name: string;
  type: string;
  /** Base64-encoded, without a `data:` prefix */
  data: string;
  /** PNG, JPEG or WebP */
  mimeType: string;
  /** Where the element keeps it, for the audit log */
  source: string;
}

/**
 * Request to generate images (API input)
 */
export interface ImageGenerateRequest {
  /** The main prompt for image generation */
  prompt: string;
  /** Profile ID to use for generation settings */
  profileId: string;
  /** Project key (username/slug) for loading reference images */
  projectKey?: string;
  /** Number of images to generate */
  n?: number;
  /** Image size (overrides profile default) */
  size?: ImageSize;
  /** Image quality (overrides profile config) */
  quality?: ImageQuality;
  /** Image style (overrides profile config) */
  style?: ImageStyle;
  /** Negative prompt (for Stable Diffusion and ComfyUI) */
  negativePrompt?: string;
  /** Worldbuilding elements context - the image of an element with role 'reference' goes along */
  worldbuildingContext?: WorldbuildingContext[];
}

/**
 * Internal request with resolved profile settings (used by providers)
 */
export interface ResolvedImageRequest {
  /** The main prompt for image generation */
  prompt: string;
  /** Profile ID that was used */
  profileId: string;
  /** Resolved provider from profile */
  provider: ImageProviderType;
  /** Resolved model from profile */
  model: string;
  /** Number of images to generate */
  n?: number;
  /** Image size */
  size?: ImageSize;
  /** Image quality */
  quality?: ImageQuality;
  /** Image style */
  style?: ImageStyle;
  /** Negative prompt */
  negativePrompt?: string;
  /** Worldbuilding elements context */
  worldbuildingContext?: WorldbuildingContext[];
  /** The images of elements that the new one goes by, in the order the prompt names them */
  referenceImages?: ReferenceImage[];
  /** Profile-specific model config options */
  options?: Record<string, unknown>;
  /**
   * When true, the model only accepts aspect ratio (e.g., "16:9") not pixel dimensions.
   * The provider should use image_config.aspect_ratio instead of size in the prompt.
   */
  usesAspectRatioOnly?: boolean;
}

/**
 * Worldbuilding element reference for prompt context
 */
export interface WorldbuildingContext {
  /** Element ID */
  elementId: string;
  /** Element name */
  name: string;
  /** Element type */
  type: string;
  /** How to use this element in the prompt */
  role: 'subject' | 'setting' | 'style' | 'reference';
  /** Description of the element's role */
  roleDescription?: string;
  /** Raw JSON data from the worldbuilding element */
  data: Record<string, unknown>;
}

/**
 * Generated image data
 */
export interface GeneratedImageData {
  /** Base64-encoded image data */
  b64Json?: string;
  /** URL to the image */
  url?: string;
  /** MIME type of the image (e.g. 'image/png', 'image/jpeg') */
  mimeType?: string;
  /** Revised prompt (if provider modified it) */
  revisedPrompt?: string;
  /** Image index in batch */
  index: number;
  /**
   * Why there is no image, when this one was asked for and didn't come: what
   * the model wrote in its place, or how the service refused it.
   */
  textContent?: string;
}

/**
 * Response from image generation
 */
export interface ImageGenerateResponse {
  /** Unix timestamp of creation */
  created: number;
  /** Generated images */
  data: GeneratedImageData[];
  /** Provider that generated the images */
  provider: ImageProviderType;
  /** Model used */
  model: string;
  /** Original request for reference */
  request: Pick<ResolvedImageRequest, 'prompt' | 'size' | 'quality' | 'style'>;
  /**
   * Raw text content from the model if it returned text instead of an image.
   * Useful for showing refusal messages or explanations to the user.
   */
  textContent?: string;
}

/**
 * Status of an image provider
 */
export interface ImageProviderStatus {
  /** Provider type */
  type: ImageProviderType;
  /** Human-readable name */
  name: string;
  /** Whether the provider is configured and available */
  available: boolean;
  /** Whether the provider is enabled in settings */
  enabled: boolean;
  /** Available models */
  models: ImageModelInfo[];
  /** Error message if unavailable */
  error?: string;
}

/**
 * Overall image generation status
 */
export interface ImageGenerationStatus {
  /** Whether any provider is available */
  available: boolean;
  /** List of all configured providers */
  providers: ImageProviderStatus[];
  /** Default provider if multiple are available */
  defaultProvider?: ImageProviderType;
}

/**
 * SSE event types for streaming image generation.
 * Used by providers that support progressive partial image rendering (e.g., OpenAI).
 */

/**
 * Partial image event — sent as each intermediate render becomes available.
 */
export interface ImageStreamPartialEvent {
  type: 'partial_image';
  /** Base64-encoded partial image data (progressively refined) */
  b64Json: string;
  /** Index of this partial image within the current generation (0-based) */
  partialImageIndex: number;
}

/**
 * Completed event — sent when the final image is ready.
 */
export interface ImageStreamCompletedEvent {
  type: 'completed';
  /** The full generation response (same shape as non-streaming) */
  result: ImageGenerateResponse;
}

/**
 * Error event — sent if generation fails mid-stream.
 */
export interface ImageStreamErrorEvent {
  type: 'error';
  /** Human-readable error message */
  error: string;
}

/**
 * Union type for all streaming image generation events.
 */
export type ImageStreamEvent =
  ImageStreamPartialEvent | ImageStreamCompletedEvent | ImageStreamErrorEvent;

/**
 * Interface for image generation providers
 */
export interface IImageProvider {
  /** Provider type identifier */
  readonly type: ImageProviderType;
  /** Human-readable name */
  readonly name: string;

  /**
   * Check if the provider is available (configured and working)
   */
  isAvailable(): boolean;

  /**
   * Get available models for this provider
   */
  getModels(): ImageModelInfo[];

  /**
   * Generate images using this provider
   */
  generate(request: ResolvedImageRequest): Promise<ImageGenerateResponse>;

  /**
   * Generate images with streaming partial results.
   * Only some providers support this (e.g., OpenAI with `partial_images`).
   * Falls back to non-streaming `generate()` if not implemented.
   */
  generateStream?(request: ResolvedImageRequest): AsyncGenerator<ImageStreamEvent>;

  /**
   * Get provider status
   */
  getStatus(): ImageProviderStatus;
}

/**
 * Provider configuration as stored in database/config
 */
export interface StoredProviderConfig {
  /** Provider type */
  type: ImageProviderType;
  /** Whether enabled */
  enabled: boolean;
  /** Encrypted API key reference */
  apiKeyConfigKey?: string;
  /** Custom endpoint */
  endpoint?: string;
  /** Default model */
  defaultModel?: string;
  /** Additional settings (JSON string) */
  settings?: string;
}

/**
 * Admin config keys for image generation
 * Note: API keys are now shared across features (AI_OPENAI_API_KEY, etc.)
 */
export const IMAGE_GENERATION_CONFIG_KEYS = {
  /** Master enable/disable for image generation */
  ENABLED: 'AI_IMAGE_ENABLED',
  /** Default provider */
  DEFAULT_PROVIDER: 'AI_IMAGE_DEFAULT_PROVIDER',
  /** OpenAI API key (shared across all AI features) */
  OPENAI_API_KEY: 'AI_OPENAI_API_KEY',
  /** OpenAI enabled */
  OPENAI_ENABLED: 'AI_IMAGE_OPENAI_ENABLED',
  /** OpenRouter API key (shared across all AI features) */
  OPENROUTER_API_KEY: 'AI_OPENROUTER_API_KEY',
  /** OpenRouter enabled */
  OPENROUTER_ENABLED: 'AI_IMAGE_OPENROUTER_ENABLED',
  /** Stable Diffusion endpoint (shared) */
  SD_ENDPOINT: 'AI_SD_ENDPOINT',
  /** Stable Diffusion API key (shared) */
  SD_API_KEY: 'AI_SD_API_KEY',
  /** Stable Diffusion enabled */
  SD_ENABLED: 'AI_IMAGE_SD_ENABLED',
  /** Fal.ai API key (shared) */
  FALAI_API_KEY: 'AI_FALAI_API_KEY',
  /** Fal.ai enabled */
  FALAI_ENABLED: 'AI_IMAGE_FALAI_ENABLED',
} as const;
