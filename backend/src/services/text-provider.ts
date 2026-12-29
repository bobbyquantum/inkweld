/**
 * Where texts go (Auto-Review, prompts for pictures), and whether they may.
 */
import type { ConfigKey } from '../db/schema/config';
import { isOn, isProviderOn } from './ai-provider-definitions';
import type { ConfigValue } from './config.service';

/** The key of each provider of texts, and its switch on the page AI Providers. */
const PROVIDERS = {
  openai: { key: 'AI_OPENAI_API_KEY', enabled: 'AI_TEXT_OPENAI_ENABLED' },
  openrouter: { key: 'AI_OPENROUTER_API_KEY', enabled: 'AI_TEXT_OPENROUTER_ENABLED' },
  anthropic: { key: 'AI_ANTHROPIC_API_KEY', enabled: 'AI_TEXT_ANTHROPIC_ENABLED' },
} as const satisfies Record<string, { key: ConfigKey; enabled: ConfigKey }>;

export type TextProviderId = keyof typeof PROVIDERS;

/** What has to be read to know where texts may go. */
export const TEXT_SETTINGS = [
  'AI_TEXT_ENABLED',
  'AI_TEXT_DEFAULT_PROVIDER',
  'AI_OPENAI_API_KEY',
  'AI_TEXT_OPENAI_ENABLED',
  'AI_OPENROUTER_API_KEY',
  'AI_TEXT_OPENROUTER_ENABLED',
  'AI_ANTHROPIC_API_KEY',
  'AI_TEXT_ANTHROPIC_ENABLED',
] as const satisfies readonly ConfigKey[];

export type TextSettings = Record<(typeof TEXT_SETTINGS)[number], ConfigValue>;

/** The provider an administrator has chosen for texts: OpenAI, unless it is one of the others. */
export function chosenTextProvider(settings: TextSettings): TextProviderId {
  const chosen = settings.AI_TEXT_DEFAULT_PROVIDER.value;
  return chosen === 'openrouter' || chosen === 'anthropic' ? chosen : 'openai';
}

/** The key of a provider, and whether texts may go there. */
export function textProvider(
  settings: TextSettings,
  provider: TextProviderId
): { apiKey: string; enabled: boolean } {
  const { key, enabled } = PROVIDERS[provider];
  const apiKey = settings[key].value.trim();
  return { apiKey, enabled: isProviderOn(settings[enabled], !!apiKey) };
}

/** Whether texts can be reviewed: the chosen provider has a key and may get them. */
export function canReviewTexts(settings: TextSettings): boolean {
  const { apiKey, enabled } = textProvider(settings, chosenTextProvider(settings));
  return isOn(settings.AI_TEXT_ENABLED) && enabled && !!apiKey;
}
