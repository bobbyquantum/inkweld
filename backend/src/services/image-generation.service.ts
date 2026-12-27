/**
 * Unified image generation service that manages multiple providers.
 * Handles provider configuration, selection, and image generation.
 */
import { configService, type ConfigValue } from './config.service';
import type { ConfigKey } from '../db/schema/config';
import {
  ComfyUIProvider,
  FalAiImageProvider,
  OpenAIImageProvider,
  OpenRouterImageProvider,
  StableDiffusionProvider,
  WorkersAIImageProvider,
} from './image-providers/index';
import type {
  IImageProvider,
  ResolvedImageRequest,
  ImageGenerateResponse,
  ImageGenerationStatus,
  ImageModelInfo,
  ImageProviderType,
  ImageStreamEvent,
} from '../types/image-generation';
import type { DatabaseInstance } from '../types/context';
import { logger } from './logger.service';

const imgLog = logger.child('ImageGeneration');

/** Everything the providers are made from, to be read in one go. */
const SETTINGS = [
  'AI_IMAGE_ENABLED',
  'AI_IMAGE_DEFAULT_PROVIDER',
  'AI_OPENAI_API_KEY',
  'AI_OPENAI_ENDPOINT',
  'AI_IMAGE_OPENAI_ENABLED',
  'AI_IMAGE_OPENAI_MODELS',
  'AI_OPENROUTER_API_KEY',
  'AI_IMAGE_OPENROUTER_ENABLED',
  'AI_IMAGE_OPENROUTER_MODELS',
  'AI_SD_API_KEY',
  'AI_SD_ENDPOINT',
  'AI_IMAGE_SD_ENABLED',
  'AI_COMFYUI_API_KEY',
  'AI_COMFYUI_ENDPOINT',
  'AI_IMAGE_COMFYUI_ENABLED',
  'AI_FALAI_API_KEY',
  'AI_IMAGE_FALAI_ENABLED',
  'AI_IMAGE_FALAI_MODELS',
  'AI_WORKERSAI_API_TOKEN',
  'AI_WORKERSAI_ACCOUNT_ID',
  'AI_IMAGE_WORKERSAI_ENABLED',
  'AI_IMAGE_WORKERSAI_MODELS',
] as const satisfies readonly ConfigKey[];

type Settings = Record<(typeof SETTINGS)[number], ConfigValue>;

/**
 * How long settings count that were read once. A change is known at once where
 * it is made, but Cloudflare runs several copies of the server, and the others
 * hear of it only by reading again.
 */
const SETTINGS_TTL_MS = 5_000;

const isOn = ({ value }: ConfigValue): boolean => value === 'true' || value === '1';

/** A provider that nobody has switched on or off is on once it has what it needs. */
const isEnabled = (setting: ConfigValue, hasWhatItNeeds: boolean): boolean =>
  setting.source === 'default' ? hasWhatItNeeds : isOn(setting);

/** The models an administrator has listed, none when there is no list or it can't be read. */
function listedModels({ key, value }: ConfigValue): ImageModelInfo[] {
  if (!value) return [];
  try {
    const models: unknown = JSON.parse(value);
    return Array.isArray(models) ? models : [];
  } catch (error) {
    imgLog.warn(`Failed to parse the models in ${key}`, { error });
    return [];
  }
}

/** All providers, set up with these settings. Without settings each one is off. */
function createProviders(settings?: Settings): Map<ImageProviderType, IImageProvider> {
  const openai = new OpenAIImageProvider();
  const openrouter = new OpenRouterImageProvider();
  const stableDiffusion = new StableDiffusionProvider();
  const comfyui = new ComfyUIProvider();
  const falai = new FalAiImageProvider();
  const workersai = new WorkersAIImageProvider();

  if (settings && isOn(settings.AI_IMAGE_ENABLED)) {
    const openaiKey = settings.AI_OPENAI_API_KEY.value;
    openai.configure({
      enabled: isEnabled(settings.AI_IMAGE_OPENAI_ENABLED, !!openaiKey),
      apiKey: openaiKey,
      endpoint: settings.AI_OPENAI_ENDPOINT.value,
    });
    openai.setModels(listedModels(settings.AI_IMAGE_OPENAI_MODELS));

    const openrouterKey = settings.AI_OPENROUTER_API_KEY.value;
    openrouter.configure({
      enabled: isEnabled(settings.AI_IMAGE_OPENROUTER_ENABLED, !!openrouterKey),
      apiKey: openrouterKey,
    });
    openrouter.setModels(listedModels(settings.AI_IMAGE_OPENROUTER_MODELS));

    const sdEndpoint = settings.AI_SD_ENDPOINT.value;
    stableDiffusion.configure({
      enabled: isEnabled(settings.AI_IMAGE_SD_ENABLED, !!sdEndpoint),
      endpoint: sdEndpoint,
      apiKey: settings.AI_SD_API_KEY.value,
    });

    const comfyEndpoint = settings.AI_COMFYUI_ENDPOINT.value;
    comfyui.configure({
      enabled: isEnabled(settings.AI_IMAGE_COMFYUI_ENABLED, !!comfyEndpoint),
      endpoint: comfyEndpoint,
      apiKey: settings.AI_COMFYUI_API_KEY.value,
    });

    const falaiKey = settings.AI_FALAI_API_KEY.value;
    falai.configure({
      enabled: isEnabled(settings.AI_IMAGE_FALAI_ENABLED, !!falaiKey),
      apiKey: falaiKey,
    });
    falai.setModels(listedModels(settings.AI_IMAGE_FALAI_MODELS));

    const workersaiKey = settings.AI_WORKERSAI_API_TOKEN.value;
    const accountId = settings.AI_WORKERSAI_ACCOUNT_ID.value;
    workersai.configure({
      enabled: isEnabled(settings.AI_IMAGE_WORKERSAI_ENABLED, !!(workersaiKey && accountId)),
      apiKey: workersaiKey,
      accountId,
    });
    workersai.setModels(listedModels(settings.AI_IMAGE_WORKERSAI_MODELS));
  }

  return new Map<ImageProviderType, IImageProvider>(
    [openai, openrouter, stableDiffusion, comfyui, falai, workersai].map((p) => [p.type, p])
  );
}

/**
 * Service for managing image generation across multiple providers.
 */
class ImageGenerationService {
  private providers = createProviders();
  private preferredProvider = '';
  /** When the settings in use were read, 0 when they have to be read again. */
  private settingsReadAt = 0;

  /**
   * Read the settings and set the providers up with them. They are made anew
   * each time, so that a key, an address or a list of models that is gone from
   * the settings doesn't stay in use until the server is restarted. A failed
   * read is an error: without its address, the key and the prompt meant for an
   * own server would go to OpenAI.
   */
  async configure(db: DatabaseInstance): Promise<void> {
    const readAt = Date.now();
    const settings = await configService.getMany(db, SETTINGS);
    this.providers = createProviders(settings);
    this.preferredProvider = settings.AI_IMAGE_DEFAULT_PROVIDER.value;
    this.settingsReadAt = readAt;
  }

  private async ensureConfigured(db: DatabaseInstance): Promise<void> {
    if (Date.now() - this.settingsReadAt >= SETTINGS_TTL_MS) await this.configure(db);
  }

  /**
   * Get the status of all providers and overall availability.
   */
  async getStatus(db: DatabaseInstance): Promise<ImageGenerationStatus> {
    await this.ensureConfigured(db);

    const providers = Array.from(this.providers.values(), (p) => p.getStatus());
    const available = providers.filter((p) => p.available).map((p) => p.type);
    return {
      available: available.length > 0,
      providers,
      defaultProvider: available.find((type) => type === this.preferredProvider) ?? available[0],
    };
  }

  /**
   * Generate images using the resolved profile settings.
   * The route handler is responsible for resolving the profile.
   */
  async generate(
    db: DatabaseInstance,
    request: ResolvedImageRequest
  ): Promise<ImageGenerateResponse> {
    // Ensure we're configured
    await this.ensureConfigured(db);

    // Get provider from the resolved request
    const provider = this.providers.get(request.provider);

    if (!provider?.isAvailable()) {
      throw new Error(
        `Image provider '${request.provider}' is not available. Please check provider configuration.`
      );
    }

    imgLog.info(`Generating image with provider: ${provider.name}`, { model: request.model });

    return provider.generate(request);
  }

  /**
   * Generate images with streaming partial results.
   * Falls back to a single completed event if the provider doesn't support streaming.
   */
  async *generateStream(
    db: DatabaseInstance,
    request: ResolvedImageRequest
  ): AsyncGenerator<ImageStreamEvent> {
    await this.ensureConfigured(db);

    const provider = this.providers.get(request.provider);
    if (!provider?.isAvailable()) {
      yield {
        type: 'error',
        error: `Image provider '${request.provider}' is not available.`,
      };
      return;
    }

    imgLog.info(`Streaming image generation with provider: ${provider.name}`, {
      model: request.model,
    });

    // Use streaming if the provider supports it. A stream brings one picture;
    // several come together, as from `generate`.
    if (provider.generateStream && (request.n ?? 1) === 1) {
      yield* provider.generateStream(request);
    } else {
      // Fallback: regular generate wrapped as a single completed event
      try {
        const result = await provider.generate(request);
        yield { type: 'completed', result };
      } catch (error: unknown) {
        const err = error instanceof Error ? error : new Error(String(error));
        yield { type: 'error', error: err.message || 'Image generation failed' };
      }
    }
  }

  /**
   * Check if a provider supports streaming.
   */
  supportsStreaming(providerType: ImageProviderType): boolean {
    const provider = this.providers.get(providerType);
    return !!provider?.generateStream;
  }

  /**
   * Get a specific provider by type.
   */
  getProvider(type: ImageProviderType): IImageProvider | undefined {
    return this.providers.get(type);
  }

  /**
   * Check if any provider is available.
   */
  async isAvailable(db: DatabaseInstance): Promise<boolean> {
    const status = await this.getStatus(db);
    return status.available;
  }

  /**
   * Force reconfiguration (e.g., after admin changes settings)
   */
  invalidateConfiguration(): void {
    this.settingsReadAt = 0;
  }
}

// Singleton instance
export const imageGenerationService = new ImageGenerationService();
