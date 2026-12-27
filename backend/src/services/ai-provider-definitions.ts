/**
 * Static AI provider definitions and request-environment helpers.
 */
import type { ConfigKey } from '../db/schema/config';
import type { ConfigValue } from './config.service';

/** The settings that a provider can need before it works. */
export const PROVIDER_NEEDS = ['apiKey', 'endpoint', 'accountId'] as const;
export type ProviderNeed = (typeof PROVIDER_NEEDS)[number];

export interface ProviderDef {
  id: string;
  name: string;
  description: string;
  supportsImages: boolean;
  supportsText: boolean;
  /** What has to be set up before the provider works. */
  needs: readonly ProviderNeed[];
  apiKeyConfigKey: ConfigKey;
  endpointConfigKey?: ConfigKey;
  accountIdConfigKey?: ConfigKey; // Config key for account ID (e.g., Workers AI)
  imageEnabledConfigKey?: ConfigKey; // Config key for image generation enabled state
  textEnabledConfigKey?: ConfigKey; // Config key for whether texts may go there
}

/** Whether a setting says yes. */
export const isOn = ({ value }: ConfigValue): boolean => value === 'true' || value === '1';

/** The switch of a provider: until somebody uses it, it is on once the provider has what it needs. */
export const isProviderOn = (setting: ConfigValue, hasWhatItNeeds: boolean): boolean =>
  setting.source === 'default' ? hasWhatItNeeds : isOn(setting);

export const PROVIDER_DEFINITIONS: ProviderDef[] = [
  {
    id: 'openai',
    name: 'OpenAI Compatible',
    description:
      'GPT models for text and image generation, or any OpenAI-compatible API (Ollama, LM Studio, Open WebUI, etc.)',
    supportsImages: true,
    supportsText: true,
    needs: ['apiKey'],
    apiKeyConfigKey: 'AI_OPENAI_API_KEY',
    endpointConfigKey: 'AI_OPENAI_ENDPOINT',
    imageEnabledConfigKey: 'AI_IMAGE_OPENAI_ENABLED',
    textEnabledConfigKey: 'AI_TEXT_OPENAI_ENABLED',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    description: 'Access to many models including Claude, Gemini, Flux',
    supportsImages: true,
    supportsText: true,
    needs: ['apiKey'],
    apiKeyConfigKey: 'AI_OPENROUTER_API_KEY',
    imageEnabledConfigKey: 'AI_IMAGE_OPENROUTER_ENABLED',
    textEnabledConfigKey: 'AI_TEXT_OPENROUTER_ENABLED',
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    description: 'Claude models for text generation',
    supportsImages: false,
    supportsText: true,
    needs: ['apiKey'],
    apiKeyConfigKey: 'AI_ANTHROPIC_API_KEY',
    textEnabledConfigKey: 'AI_TEXT_ANTHROPIC_ENABLED',
  },
  {
    id: 'stable-diffusion',
    name: 'Stable Diffusion',
    description: 'Self-hosted Stable Diffusion WebUI (AUTOMATIC1111 and compatible)',
    supportsImages: true,
    supportsText: false,
    needs: ['endpoint'],
    apiKeyConfigKey: 'AI_SD_API_KEY',
    endpointConfigKey: 'AI_SD_ENDPOINT',
    imageEnabledConfigKey: 'AI_IMAGE_SD_ENABLED',
  },
  {
    id: 'comfyui',
    name: 'ComfyUI',
    description: 'Self-hosted ComfyUI, with your own workflows',
    supportsImages: true,
    supportsText: false,
    needs: ['endpoint'],
    apiKeyConfigKey: 'AI_COMFYUI_API_KEY',
    endpointConfigKey: 'AI_COMFYUI_ENDPOINT',
    imageEnabledConfigKey: 'AI_IMAGE_COMFYUI_ENABLED',
  },
  {
    id: 'falai',
    name: 'Fal.ai',
    description: 'Fal.ai image generation (Flux, SDXL)',
    supportsImages: true,
    supportsText: false,
    needs: ['apiKey'],
    apiKeyConfigKey: 'AI_FALAI_API_KEY',
    imageEnabledConfigKey: 'AI_IMAGE_FALAI_ENABLED',
  },
  {
    id: 'workersai',
    name: 'Cloudflare Workers AI',
    description: 'Image models on Cloudflare (FLUX and others). Free tier: 10K neurons/day.',
    supportsImages: true,
    supportsText: false,
    needs: ['apiKey', 'accountId'],
    apiKeyConfigKey: 'AI_WORKERSAI_API_TOKEN',
    accountIdConfigKey: 'AI_WORKERSAI_ACCOUNT_ID',
    imageEnabledConfigKey: 'AI_IMAGE_WORKERSAI_ENABLED',
  },
];

export function getAppUrl(c: { env: unknown }): string {
  return (
    (c.env as Record<string, string>)?.['FRONTEND_URL'] ||
    process.env.FRONTEND_URL ||
    (c.env as Record<string, string>)?.['BASE_URL'] ||
    process.env.BASE_URL ||
    'https://inkweld.app'
  );
}

export function getAppName(c: { env: unknown }): string {
  return (c.env as Record<string, string>)?.['APP_NAME'] || process.env.APP_NAME || 'Inkweld';
}
