/**
 * Which text model improves image prompts, and where it runs.
 */
import { defaultTextModel } from '../config/default-text-models';
import type { DatabaseInstance } from '../types/context';
import type { TextProviderType } from '../types/text-generation';
import { configService } from './config.service';
import { isOpenAiEndpoint } from './openai-lint.service';

export type ImagePromptModel =
  | { provider: TextProviderType; model: string; apiKey: string; endpoint: string | null }
  | { error: string };

/** The provider that a model's name points to, if it does. */
function providerForModel(model: string): TextProviderType | undefined {
  // OpenRouter models typically have a slash (including anthropic/ prefixed models)
  if (model.includes('/')) return 'openrouter';
  if (model.startsWith('claude')) return 'anthropic';
  if (model.startsWith('gpt') || model.startsWith('o1')) return 'openai';
  return undefined;
}

/** The model as the administrator set it up, or what is missing. */
export async function resolveImagePromptModel(db: DatabaseInstance): Promise<ImagePromptModel> {
  const cfg = await configService.getMany(db, [
    'AI_TEXT_ENABLED',
    'AI_TEXT_IMAGE_PROMPT_MODEL',
    'AI_TEXT_DEFAULT_PROVIDER',
    'AI_TEXT_LINT_MODEL',
    'AI_OPENAI_API_KEY',
    'AI_OPENROUTER_API_KEY',
    'AI_ANTHROPIC_API_KEY',
    'AI_OPENAI_ENDPOINT',
  ] as const);
  if (cfg.AI_TEXT_ENABLED.value !== 'true') return { error: 'Text generation is not enabled' };

  const defaultProvider = (cfg.AI_TEXT_DEFAULT_PROVIDER.value as TextProviderType) || 'openai';
  const endpoint = cfg.AI_OPENAI_ENDPOINT.value;
  // A server of the administrator's own has its own model names, which can look
  // like anybody's ("qwen/qwen3-8b", "gpt-oss:20b"). Nothing about the name may
  // send the text to another company instead.
  const ownServer = defaultProvider === 'openai' && !isOpenAiEndpoint(endpoint ?? undefined);
  const chosen =
    cfg.AI_TEXT_IMAGE_PROMPT_MODEL.value || (ownServer && cfg.AI_TEXT_LINT_MODEL.value);
  if (ownServer && !chosen) return { error: 'No model is chosen for image prompts.' };

  const model = chosen || defaultTextModel(defaultProvider);
  const provider = ownServer ? defaultProvider : (providerForModel(model) ?? defaultProvider);
  const keys: Partial<Record<TextProviderType, string | null>> = {
    openai: cfg.AI_OPENAI_API_KEY.value,
    openrouter: cfg.AI_OPENROUTER_API_KEY.value,
    anthropic: cfg.AI_ANTHROPIC_API_KEY.value,
  };
  const apiKey = keys[provider]?.trim();
  if (!apiKey) return { error: `${provider} API key not configured` };
  return { provider, model, apiKey, endpoint };
}
