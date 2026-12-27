/**
 * OpenAI image generation provider: the picture models of OpenAI, or of
 * another server with the same API (Open WebUI, LocalAI, ...) through the
 * endpoint.
 */
import OpenAI from 'openai';

import type {
  ResolvedImageRequest,
  GeneratedImageData,
  ImageGenerateResponse,
  ImageModelInfo,
  ImageProviderType,
  ImageStreamEvent,
} from '../../types/image-generation';
import { BaseImageProvider } from './base-provider';
import { fetchImageAsBase64 } from './fetch-image';
import { logger } from '../logger.service';
import { isOpenAiEndpoint } from '../openai-lint.service';

const oaiLog = logger.child('OpenAI-Image');

/** Self-hosted servers may load a model first and draw on slow hardware. */
const OPENAI_TIMEOUT_MS = 3 * 60 * 1000;
const OTHER_SERVER_TIMEOUT_MS = 10 * 60 * 1000;

const STREAM_TIMED_OUT = 'OpenAI streaming image generation timed out';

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
      const options: { apiKey: string; baseURL?: string } = { apiKey: this.apiKey };
      if (this.endpoint) {
        options.baseURL = this.endpoint;
      }
      this.client = new OpenAI(options);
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

  /**
   * An image that another server only names by its address. Browsers often
   * can't load it: Open WebUI's is relative and needs the API key, and a
   * server on the internal network isn't reachable for them. So read it here,
   * but only from the configured server itself, which gets the key.
   */
  private async embedImage(img: OpenAI.Images.Image): Promise<Partial<GeneratedImageData>> {
    const asSent = { b64Json: img.b64_json, url: img.url, mimeType: 'image/png' };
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

  async generate(request: ResolvedImageRequest): Promise<ImageGenerateResponse> {
    if (!this.isAvailable() || !this.client) {
      throw new Error('OpenAI image generation is not available. Please configure API key.');
    }

    // Model comes from the profile - no validation needed
    const model = request.model;
    const size = request.size || '1024x1024';
    const n = request.n || 1;

    // Build prompt with worldbuilding context
    const prompt = this.buildPromptWithContext(request);

    oaiLog.info(`Generating image`, { model, size, n });

    // Build request parameters for GPT image models
    const params: OpenAI.Images.ImageGenerateParamsNonStreaming = {
      prompt,
      model,
      n,
      size,
      output_format: 'png', // GPT image models always use output_format
    };

    // Add quality parameter if provided
    // GPT image models use: 'low', 'medium', 'high', 'auto'
    if (request.quality) {
      // Map DALL-E style quality values to GPT image model values
      const qualityMap: Record<string, string> = {
        standard: 'medium',
        hd: 'high',
      };
      params.quality = (qualityMap[request.quality] ||
        request.quality) as OpenAI.Images.ImageGenerateParams['quality'];
    }

    // Note: GPT image models do not support the 'style' parameter

    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      this.usesOtherServer ? OTHER_SERVER_TIMEOUT_MS : OPENAI_TIMEOUT_MS
    );
    try {
      const response = await this.client.images.generate(params, {
        signal: controller.signal,
        // A second try would draw the picture twice on somebody's own hardware
        ...(this.usesOtherServer ? { maxRetries: 0 } : {}),
      });

      oaiLog.info(`Image generated successfully`, { created: response.created });

      // Open WebUI answers with the bare list of images
      const images: OpenAI.Images.Image[] = Array.isArray(response)
        ? response
        : (response.data ?? []);

      return {
        created: response.created ?? Math.floor(Date.now() / 1000),
        data: await Promise.all(
          images.map(async (img, index) => ({
            ...(await this.embedImage(img)),
            revisedPrompt: img.revised_prompt,
            index,
          }))
        ),
        provider: this.type,
        model,
        request: {
          prompt: request.prompt,
          size,
          quality: request.quality,
          style: request.style,
        },
      };
    } catch (error: unknown) {
      const err = error as { message?: string };
      if (controller.signal.aborted) {
        throw new Error('OpenAI image generation timed out', { cause: error });
      }
      oaiLog.error(`Error generating image: ${err.message || 'Unknown error'}`);
      throw new Error(`Failed to generate image with OpenAI: ${err.message || 'Unknown error'}`, {
        cause: error,
      });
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

    const model = request.model;
    const size = request.size || '1024x1024';
    const prompt = this.buildPromptWithContext(request);

    oaiLog.info(`Streaming image generation`, { model, size });

    // Build request parameters — same as non-streaming but with stream + partial_images
    const params: OpenAI.Images.ImageGenerateParamsStreaming = {
      prompt,
      model,
      n: 1,
      size,
      output_format: 'png',
      stream: true,
      partial_images: 2, // 2 intermediate renders (balanced cost vs UX)
    };

    if (request.quality) {
      const qualityMap: Record<string, string> = {
        standard: 'medium',
        hd: 'high',
      };
      params.quality = (qualityMap[request.quality] ||
        request.quality) as OpenAI.Images.ImageGenerateParams['quality'];
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 300000); // 5 minutes for streaming
    try {
      const stream = await this.client.images.generate(params, {
        signal: controller.signal,
      });

      // The SDK returns a Stream<ImageGenStreamEvent> when stream: true
      for await (const event of stream) {
        if (event.type === 'image_generation.partial_image') {
          yield {
            type: 'partial_image',
            b64Json: event.b64_json,
            partialImageIndex: event.partial_image_index ?? 0,
          };
        } else if (event.type === 'image_generation.completed') {
          // Build the full response matching ImageGenerateResponse shape
          const result: ImageGenerateResponse = {
            created: Math.floor(Date.now() / 1000),
            data: [
              {
                b64Json: event.b64_json,
                mimeType: 'image/png',
                index: 0,
              },
            ],
            provider: this.type,
            model,
            request: {
              prompt: request.prompt,
              size,
              quality: request.quality,
              style: request.style,
            },
          };

          yield { type: 'completed', result };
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
        yield {
          type: 'error',
          error: `Failed to generate image with OpenAI: ${err.message || 'Unknown error'}`,
        };
      }
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
