/**
 * Base abstract class for image generation providers.
 * Provides common functionality and defines the interface for all providers.
 */
import type {
  IImageProvider,
  ResolvedImageRequest,
  ImageGenerateResponse,
  ImageModelInfo,
  ImageProviderStatus,
  ImageProviderType,
  ReferenceImage,
} from '../../types/image-generation';

/**
 * Lay a profile's model config (the admin's "Model Config JSON") over what a
 * service is asked, so that parameters of its own, such as GPT Image's
 * `background` or the `steps` of a turbo model, can be set per profile. The
 * prompt is never overridden.
 */
export function applyProfileOptions(
  input: object,
  options: Record<string, unknown> | undefined
): void {
  const { prompt: _, ...settings } = options ?? {};
  const given = Object.entries(settings).filter(([, value]) => value !== undefined);
  Object.assign(input, Object.fromEntries(given));
}

export abstract class BaseImageProvider implements IImageProvider {
  abstract readonly type: ImageProviderType;
  abstract readonly name: string;

  protected apiKey: string | null = null;
  protected endpoint: string | null = null;
  protected enabled: boolean = false;

  constructor(config?: { apiKey?: string; endpoint?: string; enabled?: boolean }) {
    if (config) {
      this.apiKey = config.apiKey ?? null;
      this.endpoint = config.endpoint ?? null;
      this.enabled = config.enabled ?? false;
    }
  }

  /**
   * Update provider configuration
   */
  configure(config: { apiKey?: string; endpoint?: string; enabled?: boolean }): void {
    if (config.apiKey !== undefined) {
      this.apiKey = config.apiKey || null;
    }
    if (config.endpoint !== undefined) {
      this.endpoint = config.endpoint || null;
    }
    if (config.enabled !== undefined) {
      this.enabled = config.enabled;
    }
  }

  /**
   * Check if the provider is available
   */
  abstract isAvailable(): boolean;

  /**
   * Get available models
   */
  abstract getModels(): ImageModelInfo[];

  /**
   * Generate images
   */
  abstract generate(request: ResolvedImageRequest): Promise<ImageGenerateResponse>;

  /**
   * Get provider status
   */
  getStatus(): ImageProviderStatus {
    return {
      type: this.type,
      name: this.name,
      available: this.isAvailable(),
      enabled: this.enabled,
      models: this.getModels(),
      error: !this.isAvailable() && this.enabled ? this.getUnavailableReason() : undefined,
    };
  }

  /**
   * Get the reason why the provider is unavailable
   */
  protected getUnavailableReason(): string {
    if (!this.enabled) {
      return 'Provider is disabled';
    }
    if (!this.apiKey && this.requiresApiKey()) {
      return 'API key not configured';
    }
    if (!this.endpoint && this.requiresEndpoint()) {
      return 'Endpoint not configured';
    }
    return 'Unknown error';
  }

  /**
   * Whether this provider requires an API key
   */
  protected requiresApiKey(): boolean {
    return true;
  }

  /**
   * Whether this provider requires a custom endpoint
   */
  protected requiresEndpoint(): boolean {
    return false;
  }

  /**
   * Build the final prompt including worldbuilding context
   */
  protected buildPromptWithContext(request: ResolvedImageRequest): string {
    const parts = [request.prompt];

    // Say which image is whose first: some models only read the start of a prompt
    if (request.referenceImages?.length) {
      const shown = request.referenceImages.map(
        ({ name, type }, index) => `image ${index + 1} shows "${name}" (${type})`
      );
      parts.unshift(`Reference images: ${shown.join(', ')}. Keep what they look like.`);
    }

    const context = (request.worldbuildingContext ?? []).filter(
      ({ roleDescription, data }) => roleDescription || Object.keys(data).length > 0
    );
    if (context.length > 0) {
      const described = context.map(
        ({ role, name, type, roleDescription, data }) =>
          `${this.getRolePrefix(role)} "${name}" (${type}):\n${roleDescription || ''}\nData: ${JSON.stringify(data, null, 2)}`
      );
      parts.push(`--- Worldbuilding Context ---\n${described.join('\n\n')}`);
    }

    return parts.join('\n\n');
  }

  /** A reference image as text, for services that take it in place of an address. */
  protected asDataUrl({ mimeType, data }: ReferenceImage): string {
    return `data:${mimeType};base64,${data}`;
  }

  /**
   * Get prefix text for a worldbuilding element role
   */
  private getRolePrefix(role: string): string {
    switch (role) {
      // The image of a 'reference' goes along, which makes it no less of a subject
      case 'subject':
      case 'reference':
        return '[Main Subject]';
      case 'setting':
        return '[Setting/Location]';
      case 'style':
        return '[Style Reference]';
      default:
        return '[Context]';
    }
  }
}
