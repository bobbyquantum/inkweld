/**
 * Which text model improves image prompts, and where it runs.
 */
import { defaultTextModel } from '../config/default-text-models';
import type { DatabaseInstance } from '../types/context';
import { isOn } from './ai-provider-definitions';
import { configService } from './config.service';
import { isOpenAiEndpoint } from './openai-lint.service';
import {
  chosenTextProvider,
  TEXT_SETTINGS,
  textProvider,
  type TextProviderId,
} from './text-provider';

export type ImagePromptModel =
  { provider: TextProviderId; model: string; apiKey: string; endpoint: string } | { error: string };

/** The provider that a model's name points to, if it does. */
function providerForModel(model: string): TextProviderId | undefined {
  // OpenRouter models typically have a slash (including anthropic/ prefixed models)
  if (model.includes('/')) return 'openrouter';
  if (model.startsWith('claude')) return 'anthropic';
  if (model.startsWith('gpt') || model.startsWith('o1')) return 'openai';
  return undefined;
}

/** The model as the administrator set it up, or what is missing. */
export async function resolveImagePromptModel(db: DatabaseInstance): Promise<ImagePromptModel> {
  const settings = await configService.getMany(db, [
    ...TEXT_SETTINGS,
    'AI_TEXT_IMAGE_PROMPT_MODEL',
    'AI_TEXT_LINT_MODEL',
    'AI_OPENAI_ENDPOINT',
  ]);
  if (!isOn(settings.AI_TEXT_ENABLED)) return { error: 'Text generation is not enabled' };

  const defaultProvider = chosenTextProvider(settings);
  const endpoint = settings.AI_OPENAI_ENDPOINT.value;
  // A server of the administrator's own has its own model names, which can look
  // like anybody's ("qwen/qwen3-8b", "gpt-oss:20b"). Nothing about the name may
  // send the text to another company instead.
  const ownServer = defaultProvider === 'openai' && !isOpenAiEndpoint(endpoint);
  const chosen =
    settings.AI_TEXT_IMAGE_PROMPT_MODEL.value || (ownServer && settings.AI_TEXT_LINT_MODEL.value);
  if (ownServer && !chosen) return { error: 'No model is chosen for image prompts.' };

  const model = chosen || defaultTextModel(defaultProvider);
  const provider = ownServer ? defaultProvider : (providerForModel(model) ?? defaultProvider);
  const { apiKey, enabled } = textProvider(settings, provider);
  if (!apiKey) return { error: `${provider} API key not configured` };
  if (!enabled) return { error: `${provider} is switched off for text generation` };
  return { provider, model, apiKey, endpoint };
}
