/**
 * Text models offered for each provider while its own list can't be fetched.
 *
 * The first model of each list is the one that "Use Default" stands for: the
 * provider's small model, fast and cheap enough to read a whole chapter.
 *
 * Providers switch their models off after a year or two, and a request for a
 * model that is gone fails, so look at these lists now and then. Last checked
 * in December 2026.
 */
import type { TextModelInfo, TextProviderType } from '../types/text-generation';

/**
 * Default OpenAI text models
 */
export const DEFAULT_OPENAI_TEXT_MODELS: TextModelInfo[] = [
  {
    id: 'gpt-6-luna',
    name: 'GPT-6 Luna',
    provider: 'openai',
    maxTokens: 1050000,
    supportsJsonMode: true,
    supportsStreaming: true,
    description: 'Fast and cost-effective, for focused tasks',
    costTier: 1,
  },
  {
    id: 'gpt-6.1-terra',
    name: 'GPT-6.1 Terra',
    provider: 'openai',
    maxTokens: 1050000,
    supportsJsonMode: true,
    supportsStreaming: true,
    description: 'Efficient model with clear writing',
    costTier: 2,
  },
  {
    id: 'gpt-6.2-sol',
    name: 'GPT-6.2 Sol',
    provider: 'openai',
    maxTokens: 1050000,
    supportsJsonMode: true,
    supportsStreaming: true,
    description: 'Balance of intelligence and cost for everyday work',
    costTier: 3,
  },
  {
    id: 'gpt-6.3-astra',
    name: 'GPT-6.3 Astra',
    provider: 'openai',
    maxTokens: 1050000,
    supportsJsonMode: true,
    supportsStreaming: true,
    description: 'Most capable model, for the hardest tasks',
    costTier: 5,
  },
];

/**
 * Default OpenRouter text models
 * OpenRouter provides access to many models - these are curated popular ones
 */
export const DEFAULT_OPENROUTER_TEXT_MODELS: TextModelInfo[] = [
  {
    id: 'openai/gpt-6-luna',
    name: 'GPT-6 Luna',
    provider: 'openrouter',
    maxTokens: 1050000,
    supportsJsonMode: true,
    supportsStreaming: true,
    description: 'Fast and cost-effective, for focused tasks',
    costTier: 1,
  },
  {
    id: 'anthropic/claude-haiku-5.5',
    name: 'Claude Haiku 5.5',
    provider: 'openrouter',
    maxTokens: 1000000,
    supportsStreaming: true,
    description: 'Fast and efficient for simple tasks',
    costTier: 1,
  },
  {
    id: 'google/gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    provider: 'openrouter',
    maxTokens: 1000000,
    supportsStreaming: true,
    description: 'Fast Google model with a large context',
    costTier: 2,
  },
  {
    id: 'anthropic/claude-sonnet-5.6',
    name: 'Claude Sonnet 5.6',
    provider: 'openrouter',
    maxTokens: 1000000,
    supportsStreaming: true,
    description: 'Balance of intelligence and speed',
    costTier: 3,
  },
  {
    id: 'anthropic/claude-opus-5.6',
    name: 'Claude Opus 5.6',
    provider: 'openrouter',
    maxTokens: 1000000,
    supportsStreaming: true,
    description: 'Capable Claude model for complex tasks',
    costTier: 4,
  },
];

/**
 * Default Anthropic text models (direct API)
 */
export const DEFAULT_ANTHROPIC_TEXT_MODELS: TextModelInfo[] = [
  {
    id: 'claude-haiku-5-5',
    name: 'Claude Haiku 5.5',
    provider: 'anthropic',
    maxTokens: 1000000,
    supportsJsonMode: false,
    supportsStreaming: true,
    description: 'Fast and efficient for simple tasks',
    costTier: 1,
  },
  {
    id: 'claude-sonnet-5-6',
    name: 'Claude Sonnet 5.6',
    provider: 'anthropic',
    maxTokens: 1000000,
    supportsJsonMode: false,
    supportsStreaming: true,
    description: 'Balance of intelligence and speed',
    costTier: 3,
  },
  {
    id: 'claude-opus-5-6',
    name: 'Claude Opus 5.6',
    provider: 'anthropic',
    maxTokens: 1000000,
    supportsJsonMode: false,
    supportsStreaming: true,
    description: 'Capable model for complex tasks',
    costTier: 4,
  },
  {
    id: 'claude-fable-5-2',
    name: 'Claude Fable 5.2',
    provider: 'anthropic',
    maxTokens: 1000000,
    supportsJsonMode: false,
    supportsStreaming: true,
    description: 'Most capable Claude model, for the hardest tasks',
    costTier: 5,
  },
];

/**
 * Get default models for a specific provider
 */
export function getDefaultTextModels(provider: TextProviderType): TextModelInfo[] {
  switch (provider) {
    case 'openai':
      return DEFAULT_OPENAI_TEXT_MODELS;
    case 'openrouter':
      return DEFAULT_OPENROUTER_TEXT_MODELS;
    case 'anthropic':
      return DEFAULT_ANTHROPIC_TEXT_MODELS;
    default:
      return [];
  }
}

/**
 * The model to ask for when the administrator has chosen none: each provider
 * knows only its own names.
 */
export function defaultTextModel(provider: TextProviderType): string {
  const [first = DEFAULT_OPENAI_TEXT_MODELS[0]] = getDefaultTextModels(provider);
  return first.id;
}

/**
 * Get all default text models from all providers
 */
export function getAllDefaultTextModels(): Record<TextProviderType, TextModelInfo[]> {
  return {
    openai: DEFAULT_OPENAI_TEXT_MODELS,
    openrouter: DEFAULT_OPENROUTER_TEXT_MODELS,
    anthropic: DEFAULT_ANTHROPIC_TEXT_MODELS,
    workersai: [], // No default models - fetched from API
  };
}
