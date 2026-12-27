/**
 * Unified image generation service that manages multiple providers.
 * Handles provider configuration, selection, and image generation.
 */
import { configService } from './config.service';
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
  ImageProviderType,
  ImageStreamEvent,
} from '../types/image-generation';
import type { DatabaseInstance } from '../types/context';
import { logger } from './logger.service';

const imgLog = logger.child('ImageGeneration');

/**
 * Service for managing image generation across multiple providers.
 */
class ImageGenerationService {
  private readonly providers: Map<ImageProviderType, IImageProvider> = new Map();
  private initialized = false;

  constructor() {
    // Create provider instances (not yet configured)
    this.providers.set('openai', new OpenAIImageProvider());
    this.providers.set('openrouter', new OpenRouterImageProvider());
    this.providers.set('stable-diffusion', new StableDiffusionProvider());
    this.providers.set('comfyui', new ComfyUIProvider());
    this.providers.set('falai', new FalAiImageProvider());
    this.providers.set('workersai', new WorkersAIImageProvider());
  }

  /**
   * Initialize or update provider configurations from database settings.
   * Should be called before using the service.
   */
  async configure(db: DatabaseInstance): Promise<void> {
    imgLog.info('Configuring providers from database...');

    const globalEnabled = await configService.getBoolean(db, 'AI_IMAGE_ENABLED');
    if (!globalEnabled) {
      imgLog.info('Image generation is globally disabled');
      for (const provider of this.providers.values()) {
        (provider as OpenAIImageProvider).configure({ enabled: false });
      }
      this.initialized = true;
      return;
    }

    // Configure OpenAI provider
    const openaiProvider = this.providers.get('openai') as OpenAIImageProvider;
    const openaiApiKey = await this.getConfigValue(db, 'AI_OPENAI_API_KEY');
    const openaiEndpoint = await this.getConfigValue(db, 'AI_OPENAI_ENDPOINT');
    const openaiEnabled = await this.resolveEnabled(db, 'AI_IMAGE_OPENAI_ENABLED', !!openaiApiKey);
    openaiProvider.configure({
      enabled: openaiEnabled,
      apiKey: openaiApiKey,
      endpoint: openaiEndpoint,
    });
    await this.loadCustomModels(db, 'AI_IMAGE_OPENAI_MODELS', openaiProvider, 'OpenAI');

    // Configure OpenRouter provider
    const openrouterProvider = this.providers.get('openrouter') as OpenRouterImageProvider;
    const openrouterApiKey = await this.getConfigValue(db, 'AI_OPENROUTER_API_KEY');
    const openrouterEnabled = await this.resolveEnabled(
      db,
      'AI_IMAGE_OPENROUTER_ENABLED',
      !!openrouterApiKey
    );
    openrouterProvider.configure({ enabled: openrouterEnabled, apiKey: openrouterApiKey });
    await this.loadCustomModels(db, 'AI_IMAGE_OPENROUTER_MODELS', openrouterProvider, 'OpenRouter');

    // Configure Stable Diffusion provider
    const sdProvider = this.providers.get('stable-diffusion') as StableDiffusionProvider;
    const sdEndpoint = await this.getConfigValue(db, 'AI_SD_ENDPOINT');
    const sdApiKey = await this.getConfigValue(db, 'AI_SD_API_KEY');
    const sdEnabled = await this.resolveEnabled(db, 'AI_IMAGE_SD_ENABLED', !!sdEndpoint);
    sdProvider.configure({ enabled: sdEnabled, endpoint: sdEndpoint, apiKey: sdApiKey });

    // Configure ComfyUI provider
    const comfyProvider = this.providers.get('comfyui') as ComfyUIProvider;
    const comfyEndpoint = await this.getConfigValue(db, 'AI_COMFYUI_ENDPOINT');
    const comfyApiKey = await this.getConfigValue(db, 'AI_COMFYUI_API_KEY');
    const comfyEnabled = await this.resolveEnabled(db, 'AI_IMAGE_COMFYUI_ENABLED', !!comfyEndpoint);
    comfyProvider.configure({
      enabled: comfyEnabled,
      endpoint: comfyEndpoint,
      apiKey: comfyApiKey,
    });

    // Configure Fal.ai provider
    const falaiProvider = this.providers.get('falai') as FalAiImageProvider;
    const falaiApiKey = await this.getConfigValue(db, 'AI_FALAI_API_KEY');
    const falaiEnabled = await this.resolveEnabled(db, 'AI_IMAGE_FALAI_ENABLED', !!falaiApiKey);
    falaiProvider.configure({ enabled: falaiEnabled, apiKey: falaiApiKey });
    await this.loadCustomModels(db, 'AI_IMAGE_FALAI_MODELS', falaiProvider, 'Fal.ai');

    // Configure Workers AI provider
    const workersaiProvider = this.providers.get('workersai') as WorkersAIImageProvider;
    const workersaiApiKey = await this.getConfigValue(db, 'AI_WORKERSAI_API_TOKEN');
    const workersaiAccountId = await this.getConfigValue(db, 'AI_WORKERSAI_ACCOUNT_ID');
    const workersaiEnabled = await this.resolveEnabled(
      db,
      'AI_IMAGE_WORKERSAI_ENABLED',
      !!(workersaiApiKey && workersaiAccountId)
    );
    workersaiProvider.configure({
      enabled: workersaiEnabled,
      apiKey: workersaiApiKey,
      accountId: workersaiAccountId,
    });
    await this.loadCustomModels(db, 'AI_IMAGE_WORKERSAI_MODELS', workersaiProvider, 'Workers AI');

    this.initialized = true;
    imgLog.info('Provider configuration complete');
  }

  private async resolveEnabled(
    db: DatabaseInstance,
    configKey: ConfigKey,
    autoEnabled: boolean
  ): Promise<boolean> {
    const config = await configService.getBooleanWithSource(db, configKey);
    return config.isExplicitlySet ? config.value : autoEnabled;
  }

  private async loadCustomModels(
    db: DatabaseInstance,
    configKey: ConfigKey,
    provider: { setModels(models: unknown[]): void },
    label: string
  ): Promise<void> {
    const modelsJson = await this.getConfigValue(db, configKey);
    if (!modelsJson) return;
    try {
      const customModels = JSON.parse(modelsJson);
      if (Array.isArray(customModels) && customModels.length > 0) {
        provider.setModels(customModels);
        imgLog.debug(`${label} using ${customModels.length} custom models`);
      }
    } catch (e) {
      imgLog.warn(`Failed to parse ${label} models config`, { error: e });
    }
  }

  /**
   * Get a config value. A missing one is an empty string, not undefined:
   * providers keep the key or address they had for undefined, and would go on
   * using one that an administrator has removed. A failed read is an error: an
   * empty endpoint would send the key and the prompt to OpenAI instead.
   */
  private async getConfigValue(db: DatabaseInstance, key: ConfigKey): Promise<string> {
    const configValue = await configService.get(db, key);
    return configValue.value || '';
  }

  /**
   * Get the status of all providers and overall availability.
   */
  async getStatus(db: DatabaseInstance): Promise<ImageGenerationStatus> {
    // Ensure we're configured
    if (!this.initialized) {
      await this.configure(db);
    }

    const providers = Array.from(this.providers.values()).map((p) => p.getStatus());
    const availableProviders = providers.filter((p) => p.available);

    // Get default provider from config
    let defaultProvider: ImageProviderType | undefined;
    try {
      const defaultProviderConfig = await this.getConfigValue(db, 'AI_IMAGE_DEFAULT_PROVIDER');
      if (defaultProviderConfig && this.providers.has(defaultProviderConfig as ImageProviderType)) {
        const provider = this.providers.get(defaultProviderConfig as ImageProviderType);
        if (provider?.isAvailable()) {
          defaultProvider = defaultProviderConfig as ImageProviderType;
        }
      }
    } catch {
      // Ignore errors getting default provider
    }

    // If no default set, use first available
    if (!defaultProvider && availableProviders.length > 0) {
      defaultProvider = availableProviders[0].type;
    }

    return {
      available: availableProviders.length > 0,
      providers,
      defaultProvider,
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
    if (!this.initialized) {
      await this.configure(db);
    }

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
    if (!this.initialized) {
      await this.configure(db);
    }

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
    this.initialized = false;
  }
}

// Singleton instance
export const imageGenerationService = new ImageGenerationService();
