/**
 * OpenAI image generation provider: the picture models of OpenAI, or of
 * another server with the same API (Open WebUI, LocalAI, ...) through the
 * endpoint.
 */
import OpenAI from 'openai';

import { BadRequestError } from '../../errors';
import {
  type ResolvedImageRequest,
  type GeneratedImageData,
  type ImageGenerateResponse,
  type ImageModelInfo,
  type ImageProviderType,
  type ImageStreamEvent,
  type ReferenceImage,
  blockedMessage,
  NO_REFERENCES_MESSAGE,
} from '../../types/image-generation';
import { applyProfileOptions, BaseImageProvider } from './base-provider';
import { fetchImageAsBase64 } from './fetch-image';
import { fetchFromServer, openWebUiEdit } from './openai-compatible';
import { logger } from '../logger.service';
import { isOpenAiEndpoint } from '../openai-lint.service';

const oaiLog = logger.child('OpenAI-Image');

/** Self-hosted servers may load a model first and draw on slow hardware. */
const OPENAI_TIMEOUT_MS = 3 * 60 * 1000;
const OTHER_SERVER_TIMEOUT_MS = 10 * 60 * 1000;

const STREAM_TIMED_OUT = 'OpenAI streaming image generation timed out';

const DEFAULT_SIZE = '1024x1024';

/** GPT image models have other names for the quality than the app. */
const QUALITY_NAMES: Record<string, string> = { standard: 'medium', hd: 'high' };

/** Reference images as OpenAI takes them. */
function asFiles(images: ReferenceImage[]): File[] {
  return images.map(({ data, mimeType }, index) => {
    const ending = mimeType.split('/')[1];
    return new File([Buffer.from(data, 'base64')], `image-${index + 1}.${ending}`, {
      type: mimeType,
    });
  });
}

/**
 * Whether a server that speaks OpenAI's API has no address for reference
 * images. OpenAI itself names a code when it doesn't know a model.
 */
function lacksEditing(error: unknown): boolean {
  const { status, code } = error as { status?: number; code?: string | null };
  return !code && (status === 404 || status === 405 || status === 501);
}

/**
 * OpenAI's own picture models. An admin can also choose another one that the
 * configured server lists, or type its ID.
 *
 * OpenAI switches its models off after about a year, and every picture fails
 * from then on, so look at this list now and then. Last checked in December
 * 2026: gpt-image-1, gpt-image-1-mini and gpt-image-1.5 are gone, and
 * gpt-image-2 goes on 10 February 2027.
 * https://developers.openai.com/api/docs/deprecations
 */
export const DEFAULT_OPENAI_MODELS: ImageModelInfo[] = [
  {
    id: 'gpt-image-2.6-flare',
    name: 'GPT Image 2.6 Flare',
    provider: 'openai',
    supportedSizes: ['1024x1024', '1024x1536', '1536x1024', 'auto'],
    supportsQuality: true,
    supportsStyle: false,
    maxImages: 10,
    description: 'Fast and less expensive, for trying things out',
  },
  {
    id: 'gpt-image-2.6-sunburst',
    name: 'GPT Image 2.6 Sunburst',
    provider: 'openai',
    supportedSizes: ['1024x1024', '1024x1536', '1536x1024', 'auto'],
    supportsQuality: true,
    supportsStyle: false,
    maxImages: 10,
    description: 'For detailed pictures',
  },
];

export class OpenAIImageProvider extends BaseImageProvider {
  readonly type: ImageProviderType = 'openai';
  readonly name = 'OpenAI';

  private client: OpenAI | null = null;
  private configuredModels: ImageModelInfo[] = DEFAULT_OPENAI_MODELS;

  constructor(config?: { apiKey?: string; enabled?: boolean }) {
    super(config);
    this.initializeClient();
  }

  private initializeClient(): void {
    if (this.apiKey) {
      this.client = new OpenAI({
        apiKey: this.apiKey,
        ...(this.endpoint && { baseURL: this.endpoint }),
        ...(this.usesOtherServer && { fetch: fetchFromServer }),
      });
    } else {
      this.client = null;
    }
  }

  override configure(config: {
    apiKey?: string;
    endpoint?: string;
    enabled?: boolean;
    models?: ImageModelInfo[];
  }): void {
    super.configure(config);
    this.initializeClient();
    if (config.models && config.models.length > 0) {
      this.configuredModels = config.models;
    }
  }

  /**
   * Set available models from configuration.
   * Models should be an array of ImageModelInfo objects.
   */
  setModels(models: ImageModelInfo[]): void {
    if (models && models.length > 0) {
      this.configuredModels = models.map((m) => ({ ...m, provider: 'openai' as const }));
    }
  }

  /** Whether requests go to another server than OpenAI's own. */
  private get usesOtherServer(): boolean {
    return !isOpenAiEndpoint(this.endpoint ?? undefined);
  }

  /** Word a failure for the person who asked for the image. */
  private explain(error: unknown, hasReferences: boolean): Error {
    const { code, message } = error as { code?: string | null; message?: string };
    if (code === 'moderation_blocked') return new Error(blockedMessage('OpenAI'), { cause: error });
    if (hasReferences && lacksEditing(error)) return new BadRequestError(NO_REFERENCES_MESSAGE);
    const service = this.usesOtherServer ? 'the configured server' : 'OpenAI';
    return new Error(`Failed to generate image with ${service}: ${message || 'Unknown error'}`, {
      cause: error,
    });
  }

  /** Make an image from reference images. */
  private async edit(
    client: OpenAI,
    params: ReturnType<OpenAIImageProvider['buildParams']> & { n: number },
    references: ReferenceImage[],
    options: OpenAI.RequestOptions
  ): Promise<OpenAI.ImagesResponse> {
    try {
      return await client.images.edit({ ...params, image: asFiles(references) }, options);
    } catch (error) {
      if (!this.usesOtherServer || !lacksEditing(error)) throw error;
      return client.post('/images/edit', { ...options, body: openWebUiEdit(params, references) });
    }
  }

  /**
   * An image that another server only names by its address. Browsers often
   * can't load it: Open WebUI's is relative and needs the API key, and a
   * server on the internal network isn't reachable for them. So read it here,
   * but only from the configured server itself, which gets the key.
   */
  private async embedImage(
    img: OpenAI.Images.Image,
    format: string
  ): Promise<Partial<GeneratedImageData>> {
    const asSent = { b64Json: img.b64_json, url: img.url, mimeType: `image/${format}` };
    if (img.b64_json || !img.url || !this.endpoint || !this.usesOtherServer) return asSent;
    const url = new URL(img.url, this.endpoint);
    if (url.origin !== new URL(this.endpoint).origin) return asSent;
    return fetchImageAsBase64(
      url,
      { Authorization: `Bearer ${this.apiKey}` },
      AbortSignal.timeout(60_000)
    );
  }

  isAvailable(): boolean {
    return this.enabled && !!this.apiKey && !!this.client;
  }

  getModels(): ImageModelInfo[] {
    return this.configuredModels;
  }

  /** What to ask for, apart from how many images and in which form they come. */
  private buildParams(request: ResolvedImageRequest) {
    const { model, quality, options } = request;
    const params = {
      prompt: this.buildPromptWithContext(request),
      model,
      size: request.size || DEFAULT_SIZE,
      output_format: 'png' as const, // GPT image models always use output_format
      ...(quality && {
        quality: (QUALITY_NAMES[quality] ?? quality) as OpenAI.Images.ImageEditParams['quality'],
      }),
      // Note: GPT image models do not support the 'style' parameter
    };
    applyProfileOptions(params, { ...options, quality: undefined, style: undefined });
    return params;
  }

  private async buildResponse(
    request: ResolvedImageRequest,
    images: OpenAI.Images.Image[],
    format: string,
    created = Math.floor(Date.now() / 1000)
  ): Promise<ImageGenerateResponse> {
    const data = images.map(async (image, index) => ({
      ...(await this.embedImage(image, format)),
      revisedPrompt: image.revised_prompt,
      index,
    }));
    return {
      created,
      data: await Promise.all(data),
      provider: this.type,
      model: request.model,
      request: {
        prompt: request.prompt,
        size: request.size || DEFAULT_SIZE,
        quality: request.quality,
        style: request.style,
      },
    };
  }

  async generate(request: ResolvedImageRequest): Promise<ImageGenerateResponse> {
    if (!this.isAvailable() || !this.client) {
      throw new Error('OpenAI image generation is not available. Please configure API key.');
    }

    // Model comes from the profile - no validation needed
    const params = { ...this.buildParams(request), n: request.n || 1 };
    const references = request.referenceImages ?? [];

    oaiLog.info(`Generating image`, {
      model: params.model,
      size: params.size,
      n: params.n,
      referenceImages: references.length,
    });

    const limitMs = this.usesOtherServer ? OTHER_SERVER_TIMEOUT_MS : OPENAI_TIMEOUT_MS;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), limitMs);
    const options = {
      signal: controller.signal,
      // A second try would draw the picture twice on somebody's own hardware
      ...(this.usesOtherServer && { maxRetries: 0 }),
    };
    try {
      const response = await (references.length > 0
        ? this.edit(this.client, params, references, options)
        : this.client.images.generate(params, options));

      oaiLog.info(`Image generated successfully`, { created: response.created });

      // Open WebUI answers with the bare list of images
      const made: OpenAI.Images.Image[] = Array.isArray(response)
        ? response
        : (response.data ?? []);
      return await this.buildResponse(request, made, params.output_format, response.created);
    } catch (error: unknown) {
      const err = error as { message?: string };
      if (controller.signal.aborted) {
        throw new Error(`Image generation timed out after ${limitMs / 60_000} minutes`, {
          cause: error,
        });
      }
      oaiLog.error(`Error generating image: ${err.message || 'Unknown error'}`);
      throw this.explain(error, references.length > 0);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * Generate images with streaming partial results.
   * Uses OpenAI's `stream: true` and `partial_images` parameters to
   * progressively yield intermediate renders before the final image. It is
   * always one image; `generate` makes several.
   *
   * Other servers mostly ignore `stream` and answer with plain JSON, so they
   * get an ordinary request.
   */
  async *generateStream(request: ResolvedImageRequest): AsyncGenerator<ImageStreamEvent> {
    if (!this.isAvailable() || !this.client) {
      yield { type: 'error', error: 'OpenAI image generation is not available.' };
      return;
    }

    if (this.usesOtherServer) {
      yield { type: 'completed', result: await this.generate(request) };
      return;
    }

    // Same as non-streaming, but with stream + partial_images
    const params = {
      ...this.buildParams(request),
      n: 1,
      stream: true as const,
      partial_images: 2, // 2 intermediate renders (balanced cost vs UX)
    };
    const image = asFiles(request.referenceImages ?? []);

    oaiLog.info(`Streaming image generation`, {
      model: params.model,
      size: params.size,
      referenceImages: image.length,
    });

    const { images } = this.client;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 300000); // 5 minutes for streaming
    const options = { signal: controller.signal };
    try {
      const stream = await (image.length > 0
        ? images.edit({ ...params, image }, options)
        : images.generate(params, options));

      for await (const event of stream) {
        switch (event.type) {
          case 'image_generation.partial_image':
          case 'image_edit.partial_image':
            yield {
              type: 'partial_image',
              b64Json: event.b64_json,
              partialImageIndex: event.partial_image_index ?? 0,
            };
            break;
          case 'image_generation.completed':
          case 'image_edit.completed':
            yield {
              type: 'completed',
              result: await this.buildResponse(request, [event], params.output_format),
            };
            return;
        }
      }
      // The library ends a stream without an error when it was stopped
      yield {
        type: 'error',
        error: controller.signal.aborted ? STREAM_TIMED_OUT : 'OpenAI sent no finished image',
      };
    } catch (error: unknown) {
      const err = error as { message?: string };
      if (controller.signal.aborted) {
        yield { type: 'error', error: STREAM_TIMED_OUT };
      } else {
        oaiLog.error(`Streaming error: ${err.message || 'Unknown error'}`);
        yield { type: 'error', error: this.explain(error, image.length > 0).message };
      }
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
