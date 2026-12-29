/**
 * OpenRouter image generation provider.
 *
 * Asks through chat completions, and through the Image API for a model that
 * can't be had that way: since June 2026 new image models only come there.
 * https://openrouter.ai/blog/announcements/image-api/
 *
 * Uses direct fetch for Cloudflare Workers compatibility. The SDK's Responses
 * API accumulates CPU time through streaming, exceeding Workers limits.
 */
import {
  type ResolvedImageRequest,
  type GeneratedImageData,
  type ImageGenerateResponse,
  type ImageModelInfo,
  type ImageProviderType,
  type ReferenceImage,
  blockedMessage,
  MODERATION_BLOCKED,
} from '../../types/image-generation';
import { BaseImageProvider } from './base-provider';
import { generateBatch, oneByOne } from './image-batch';
import { logger } from '../logger.service';
import { aspectRatioOf } from '../../utils/aspect-ratio';
import { optimizePromptForModel } from '../../utils/prompt-utils';

const orLog = logger.child('OpenRouter');

const API_URL = 'https://openrouter.ai/api/v1';

/** How long an image may take. The app waits a little longer. */
const TIME_LIMIT_MS = 300_000;

/**
 * Models that are known to need the Image API, so that they are asked there at
 * once. Not in the class, whose objects are replaced every few seconds.
 */
const imageApiModels = new Set<string>();

/** An image that goes along, as both ways to ask take it. */
interface OpenRouterImagePart {
  type: 'image_url';
  image_url: { url: string };
}

type OpenRouterContentPart = { type: 'text'; text: string } | OpenRouterImagePart;

interface OpenRouterRequestBody {
  model: string;
  modalities: string[];
  messages: { role: string; content: OpenRouterContentPart[] }[];
  image_config?: { aspect_ratio: string };
}

interface OpenRouterImageResponse {
  choices?: Array<{
    message?: OpenRouterMessage;
  }>;
}

interface OpenRouterMessage {
  content?: string | Array<{ type: string; text?: string; image_url?: { url: string } }>;
  images?: Array<{ url?: string; image_url?: { url: string } }>;
}

/** What the Image API answers. */
interface OpenRouterImagesResponse {
  data?: Array<{ b64_json?: string; url?: string; media_type?: string }>;
}

/** Send a request to one of OpenRouter's addresses. */
type Ask = <T>(path: string, body: object) => Promise<T>;

const NO_IMAGE = 'The model did not generate an image and provided no explanation.';

/** A request that OpenRouter turned down, for another reason than its content. */
class OpenRouterRefusal extends Error {
  constructor(
    readonly status: number,
    reason: string
  ) {
    super(`OpenRouter API error (${status}): ${reason}`);
    this.name = 'OpenRouterRefusal';
  }

  /** Whether the model may exist, only not where it was asked for. */
  get mayBeElsewhere(): boolean {
    return this.status === 400 || this.status === 404;
  }

  /** Whether the Image API has no such model. */
  get modelIsUnknown(): boolean {
    return this.status === 404 || this.message.includes('does not support image output');
  }
}

export class OpenRouterImageProvider extends BaseImageProvider {
  readonly type: ImageProviderType = 'openrouter';
  readonly name = 'OpenRouter';

  private configuredModels: ImageModelInfo[] = [];
  private appUrl: string =
    process.env.FRONTEND_URL || process.env.BASE_URL || 'https://inkweld.app';
  private appName: string = process.env.APP_NAME || 'Inkweld';

  constructor(config?: { apiKey?: string; enabled?: boolean; appUrl?: string; appName?: string }) {
    super(config);
    if (config?.appUrl) this.appUrl = config.appUrl;
    if (config?.appName) this.appName = config.appName;
  }

  override configure(config: {
    apiKey?: string;
    endpoint?: string;
    enabled?: boolean;
    models?: ImageModelInfo[];
    appUrl?: string;
    appName?: string;
  }): void {
    super.configure(config);
    if (config.models && config.models.length > 0) {
      this.configuredModels = config.models;
    }
    if (config.appUrl) this.appUrl = config.appUrl;
    if (config.appName) this.appName = config.appName;
  }

  /**
   * Set available models from configuration.
   */
  setModels(models: ImageModelInfo[]): void {
    if (models && models.length > 0) {
      this.configuredModels = models.map((m) => ({ ...m, provider: 'openrouter' as const }));
    }
  }

  isAvailable(): boolean {
    return this.enabled && !!this.apiKey;
  }

  getModels(): ImageModelInfo[] {
    return this.configuredModels;
  }

  async generate(request: ResolvedImageRequest): Promise<ImageGenerateResponse> {
    if (!this.isAvailable()) {
      throw new Error('OpenRouter image generation is not available. Please configure API key.');
    }
    return generateBatch(oneByOne(request.n), () => this.generateOne(request));
  }

  private async generateOne(request: ResolvedImageRequest): Promise<ImageGenerateResponse> {
    const { model } = request;
    const prompt = this.buildPrompt(request);
    const references = (request.referenceImages ?? []).map((image) => this.asPart(image));

    orLog.info(`Generating image`, {
      model,
      aspectRatio: request.size,
      promptChars: prompt.length,
      referenceImages: references.length,
    });

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TIME_LIMIT_MS);
    const ask = <T>(path: string, body: object) => this.ask<T>(path, body, controller.signal);
    try {
      const askImageApi = () => this.askImageApi(ask, request, prompt, references);
      if (imageApiModels.has(model)) return await askImageApi();
      const afterRefusal = (refusal: unknown) => this.askElsewhere(refusal, askImageApi);
      return await this.askChat(ask, request, prompt, references).catch(afterRefusal);
    } catch (error: unknown) {
      throw this.wrapError(error);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /** Try the Image API after a refusal, which stays the answer if that doesn't know the model. */
  private async askElsewhere(
    refusal: unknown,
    askImageApi: () => Promise<ImageGenerateResponse>
  ): Promise<ImageGenerateResponse> {
    if (!(refusal instanceof OpenRouterRefusal && refusal.mayBeElsewhere)) throw refusal;
    try {
      return await askImageApi();
    } catch (error) {
      throw error instanceof OpenRouterRefusal && error.modelIsUnknown ? refusal : error;
    }
  }

  private buildPrompt(request: ResolvedImageRequest): string {
    const { model } = request;
    const fitted = optimizePromptForModel(this.buildPromptWithContext(request), this.type, model);
    if (fitted.wasOptimized) {
      orLog.warn(`Prompt truncated for model limits`, {
        model,
        originalChars: fitted.originalChars,
        optimizedChars: fitted.optimizedChars,
      });
    }
    return fitted.prompt;
  }

  private asPart(image: ReferenceImage): OpenRouterImagePart {
    return { type: 'image_url', image_url: { url: this.asDataUrl(image) } };
  }

  private async ask<T>(path: string, body: object, signal: AbortSignal): Promise<T> {
    const response = await fetch(`${API_URL}/${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': this.appUrl,
        'X-Title': this.appName,
      },
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) throw await this.readRefusal(response);
    return (await response.json()) as T;
  }

  private async askChat(
    ask: Ask,
    request: ResolvedImageRequest,
    prompt: string,
    references: OpenRouterImagePart[]
  ): Promise<ImageGenerateResponse> {
    const body = this.buildChatBody(request, prompt, references);
    const { choices } = await ask<OpenRouterImageResponse>('chat/completions', body);
    const message = choices?.[0]?.message;
    const images = this.extractImagesFromMessage(message);
    return images.length > 0
      ? this.buildResponse(request, images)
      : this.handleNoImages(message, request);
  }

  private buildChatBody(
    { model, size }: ResolvedImageRequest,
    prompt: string,
    references: OpenRouterImagePart[]
  ): OpenRouterRequestBody {
    const ratio = aspectRatioOf(size ?? '');
    return {
      model,
      modalities: ['text', 'image'],
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, ...references] }],
      ...(ratio && ratio !== '1:1' && { image_config: { aspect_ratio: ratio } }),
    };
  }

  private async askImageApi(
    ask: Ask,
    request: ResolvedImageRequest,
    prompt: string,
    references: OpenRouterImagePart[]
  ): Promise<ImageGenerateResponse> {
    const { model, size } = request;
    const ratio = aspectRatioOf(size ?? '');
    const { data = [] } = await ask<OpenRouterImagesResponse>('images', {
      model,
      prompt,
      ...(ratio && { aspect_ratio: ratio }),
      ...(references.length > 0 && { input_references: references }),
    });
    imageApiModels.add(model);
    const images = data
      .filter((image) => image.b64_json || image.url)
      .map((image, index) => ({
        b64Json: image.b64_json,
        url: image.url,
        mimeType: image.media_type ?? 'image/png',
        index,
      }));
    if (images.length === 0) throw new Error(NO_IMAGE);
    return this.buildResponse(request, images);
  }

  /** Why OpenRouter turned a request down. */
  private async readRefusal(response: Response): Promise<Error> {
    const errorBody = await response.text();
    let parsedError: {
      error?: { message?: string; metadata?: { raw?: string; provider_name?: string } };
    } | null = null;
    try {
      parsedError = JSON.parse(errorBody);
    } catch {
      // Not JSON
    }

    const errorMessage = parsedError?.error?.message || errorBody;
    const rawMetadata = parsedError?.error?.metadata?.raw || '';
    const providerName = parsedError?.error?.metadata?.provider_name || 'the provider';

    const isModerated =
      errorMessage.includes('Request Moderated') ||
      errorMessage.includes('Content Moderated') ||
      rawMetadata.includes('Request Moderated') ||
      rawMetadata.includes('Moderated');

    if (isModerated) return new Error(blockedMessage(providerName));

    return new OpenRouterRefusal(response.status, errorMessage);
  }

  private parseImageUrl(imageUrl: string, index: number): GeneratedImageData {
    if (imageUrl.startsWith('data:image/')) {
      const base64Match = /^data:(image\/[^;]+);base64,(.+)$/.exec(imageUrl);
      if (base64Match) {
        return { b64Json: base64Match[2], mimeType: base64Match[1], index };
      }
    }
    return { url: imageUrl, index };
  }

  private extractImagesFromMessage(message: OpenRouterMessage | undefined): GeneratedImageData[] {
    if (!message) return [];

    // Try message.images array first
    if (message.images && Array.isArray(message.images)) {
      const images = message.images.flatMap((img, i) => {
        const imageUrl = img.image_url?.url || img.url;
        return imageUrl ? [this.parseImageUrl(imageUrl, i)] : [];
      });
      if (images.length > 0) return images;
    }

    // Fall back to content array
    if (Array.isArray(message.content)) {
      return message.content.flatMap((item, i) => {
        if (item.type === 'image_url' && item.image_url?.url) {
          return [this.parseImageUrl(item.image_url.url, i)];
        }
        return [];
      });
    }

    return [];
  }

  private extractTextContent(message: OpenRouterMessage | undefined): string {
    if (!message) return '';
    if (typeof message.content === 'string') return message.content.trim();
    if (Array.isArray(message.content)) {
      return message.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text ?? '')
        .join('\n')
        .trim();
    }
    return '';
  }

  private handleNoImages(
    message: OpenRouterMessage | undefined,
    request: ResolvedImageRequest
  ): ImageGenerateResponse {
    const textContent = this.extractTextContent(message);

    orLog.error('No images in response', undefined, {
      textContent: textContent.substring(0, 500),
      rawMessage: JSON.stringify(message ?? null).substring(0, 2000),
    });

    if (!textContent) throw new Error(NO_IMAGE);
    return {
      ...this.buildResponse(request, []),
      textContent: textContent.length > 500 ? textContent.substring(0, 500) + '...' : textContent,
    };
  }

  private buildResponse(
    request: ResolvedImageRequest,
    images: GeneratedImageData[]
  ): ImageGenerateResponse {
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
  }

  private wrapError(error: unknown): Error {
    const err = error instanceof Error ? error : new Error('Unknown error', { cause: error });
    const errorMessage = err.message || 'Unknown error';

    if (errorMessage.startsWith(MODERATION_BLOCKED)) {
      return err;
    }

    if (err.name === 'AbortError') {
      return new Error('OpenRouter image generation timed out', { cause: error });
    }

    orLog.error(`Error generating image: ${errorMessage}`, undefined, {
      errorName: err.name,
      rawError: JSON.stringify(err).substring(0, 1000),
    });

    return new Error(`Failed to generate image with OpenRouter: ${errorMessage}`, {
      cause: error,
    });
  }
}
