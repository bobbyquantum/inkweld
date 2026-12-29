/**
 * AI Provider Management Routes
 *
 * Centralized routes for managing AI provider API keys.
 * These keys are shared across all AI features (image generation, text generation).
 */
import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { requireAuth, requireAdmin } from '../middleware/auth';
import { configService, type ConfigValue } from '../services/config.service';
import { imageGenerationService } from '../services/image-generation.service';
import {
  fetchFalModelWithSchema,
  listFalModelCatalog,
  parseModelSchema,
  type ParsedFalModelInfo,
} from '../services/fal-model-metadata.service';
import { hasEditVariant } from '../services/image-providers/falai-references';
import {
  fetchModelList,
  fetchOpenWebUiImageModels,
  LONG_LIST_TIMEOUT_MS,
  ModelListError,
} from '../services/ai-model-list';
import { testConnection } from '../services/ai-connection-test';
import { webUiAuthorization, webUiUrl } from '../services/image-providers/sd-webui';
import { logger } from '../services/logger.service';
import { isOpenAiEndpoint } from '../services/openai-lint.service';
import { stripTrailingSlashes } from '../utils/string-utils';
import {
  ErrorSchema,
  FalaiModelMetadataSchema,
  type ImageModelSchema,
  ImageModelsResponseSchema,
  type OpenRouterModelSchema,
  OpenRouterModelsResponseSchema,
  ProviderConnectionTestSchema,
  type ProviderStatusSchema,
  ProvidersStatusResponseSchema,
  SetImageEnabledRequestSchema,
  SetProviderAccountIdRequestSchema,
  SetProviderEndpointRequestSchema,
  SetProviderKeyRequestSchema,
  SetTextEnabledRequestSchema,
  SuccessResponseSchema,
  WorkersAiModelsResponseSchema,
} from '../schemas/ai-providers.schemas';
import {
  PROVIDER_DEFINITIONS,
  type ProviderDef,
  getAppName,
  getAppUrl,
  isProviderOn,
} from '../services/ai-provider-definitions';
import type { ConfigKey } from '../db/schema/config';
import type { AppContext, DatabaseInstance } from '../types/context';

const providerLog = logger.child('AIProviders');

const aiProvidersRoutes = new OpenAPIHono<AppContext>();

// Apply auth middleware to all routes
aiProvidersRoutes.use('*', requireAuth);

// ============================================================================
// Provider Definitions
// ============================================================================

// ============================================================================
// Routes
// ============================================================================

// Get status of all providers
const getStatusRoute = createRoute({
  method: 'get',
  path: '/status',
  tags: ['AI Providers'],
  summary: 'Get AI provider status',
  description: 'Get the configuration status of all AI providers',
  operationId: 'getAiProvidersStatus',
  responses: {
    200: {
      description: 'Provider status',
      content: { 'application/json': { schema: ProvidersStatusResponseSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

/** The settings behind all the cards, to be read in one go. */
const STATUS_SETTINGS = PROVIDER_DEFINITIONS.flatMap((def) => [
  def.apiKeyConfigKey,
  def.endpointConfigKey,
  def.accountIdConfigKey,
  def.imageEnabledConfigKey,
  def.textEnabledConfigKey,
]).filter((key) => key !== undefined);

/** A setting that is there: what it says, and where it comes from. */
function present(setting: ConfigValue | undefined) {
  if (!setting?.value.trim() || setting.source === 'default') return undefined;
  return { value: setting.value, source: setting.source };
}

/** What the card of a provider shows. The key itself stays here. */
function providerStatus(
  def: ProviderDef,
  settings: Partial<Record<ConfigKey, ConfigValue>>,
  forAdmin: boolean
): z.infer<typeof ProviderStatusSchema> {
  const read = (key: ConfigKey | undefined) => key && settings[key];
  const set = {
    apiKey: present(read(def.apiKeyConfigKey)),
    endpoint: present(read(def.endpointConfigKey)),
    accountId: present(read(def.accountIdConfigKey)),
  };
  const missing = def.needs.filter((need) => !set[need]);
  const images = read(def.imageEnabledConfigKey);
  const texts = read(def.textEnabledConfigKey);

  return {
    id: def.id,
    name: def.name,
    hasApiKey: !!set.apiKey,
    apiKeySource: set.apiKey?.source,
    missing,
    description: def.description,
    supportsImages: def.supportsImages,
    supportsText: def.supportsText,
    requiresEndpoint: !!def.endpointConfigKey,
    hasEndpoint: def.endpointConfigKey && !!set.endpoint,
    endpoint: forAdmin ? set.endpoint?.value : undefined,
    endpointSource: set.endpoint?.source,
    requiresAccountId: !!def.accountIdConfigKey,
    hasAccountId: def.accountIdConfigKey && !!set.accountId,
    accountId: forAdmin ? set.accountId?.value : undefined,
    accountIdSource: set.accountId?.source,
    imageEnabled: images && isProviderOn(images, !missing.length),
    imageEnabledExplicit: images && images.source !== 'default',
    textEnabled: texts && isProviderOn(texts, !missing.length),
  };
}

aiProvidersRoutes.openapi(getStatusRoute, async (c) => {
  const settings = await configService.getMany(c.get('db'), STATUS_SETTINGS);
  const forAdmin = !!c.get('user')?.isAdmin;
  const providers = PROVIDER_DEFINITIONS.map((def) => providerStatus(def, settings, forAdmin));
  return c.json({ providers }, 200);
});

/**
 * Store what an administrator entered. With nothing entered the saved value
 * goes, and the environment counts again, as everywhere in the settings.
 */
async function saveSetting(db: DatabaseInstance, key: ConfigKey, value: string): Promise<void> {
  if (value) await configService.set(db, key, value);
  else await configService.delete(db, key);
  // Pictures, and /config/features, go by the new settings at once.
  imageGenerationService.invalidateConfiguration();
}

// Set provider API key (admin only)
const setKeyRoute = createRoute({
  method: 'put',
  path: '/:providerId/key',
  tags: ['AI Providers'],
  summary: 'Set provider API key',
  description: 'Set or update the API key for a provider',
  operationId: 'setAiProviderKey',
  request: {
    params: z.object({
      providerId: z.string().openapi({ description: 'Provider ID' }),
    }),
    body: {
      content: {
        'application/json': { schema: SetProviderKeyRequestSchema },
      },
    },
  },
  responses: {
    200: {
      description: 'API key updated',
      content: { 'application/json': { schema: SuccessResponseSchema } },
    },
    400: {
      description: 'Invalid provider',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin access required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiProvidersRoutes.use('/:providerId/key', requireAdmin);
aiProvidersRoutes.openapi(setKeyRoute, async (c) => {
  const db = c.get('db');
  const { providerId } = c.req.valid('param');
  const { apiKey } = c.req.valid('json');

  const provider = PROVIDER_DEFINITIONS.find((p) => p.id === providerId);
  if (!provider) {
    return c.json({ error: `Unknown provider: ${providerId}` }, 400);
  }

  await saveSetting(db, provider.apiKeyConfigKey, apiKey);

  return c.json({ success: true }, 200);
});

// Delete provider API key (admin only)
const deleteKeyRoute = createRoute({
  method: 'delete',
  path: '/:providerId/key',
  tags: ['AI Providers'],
  summary: 'Delete provider API key',
  description:
    "Remove the saved API key of a provider. One in the server's environment counts again after that",
  operationId: 'deleteAiProviderKey',
  request: {
    params: z.object({
      providerId: z.string().openapi({ description: 'Provider ID' }),
    }),
  },
  responses: {
    200: {
      description: 'API key deleted',
      content: { 'application/json': { schema: SuccessResponseSchema } },
    },
    400: {
      description: 'Invalid provider',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin access required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiProvidersRoutes.use('/:providerId/key', requireAdmin);
aiProvidersRoutes.openapi(deleteKeyRoute, async (c) => {
  const db = c.get('db');
  const { providerId } = c.req.valid('param');

  const provider = PROVIDER_DEFINITIONS.find((p) => p.id === providerId);
  if (!provider) {
    return c.json({ error: `Unknown provider: ${providerId}` }, 400);
  }

  await saveSetting(db, provider.apiKeyConfigKey, '');

  return c.json({ success: true }, 200);
});

// Set provider endpoint (admin only, for providers that support it)
const setEndpointRoute = createRoute({
  method: 'put',
  path: '/:providerId/endpoint',
  tags: ['AI Providers'],
  summary: 'Set provider endpoint',
  description:
    'Set, update or, with an empty one, remove the custom endpoint of a provider (e.g., Stable Diffusion)',
  operationId: 'setAiProviderEndpoint',
  request: {
    params: z.object({
      providerId: z.string().openapi({ description: 'Provider ID' }),
    }),
    body: {
      content: {
        'application/json': { schema: SetProviderEndpointRequestSchema },
      },
    },
  },
  responses: {
    200: {
      description: 'Endpoint updated',
      content: { 'application/json': { schema: SuccessResponseSchema } },
    },
    400: {
      description: 'Invalid provider or provider does not support custom endpoints',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin access required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiProvidersRoutes.use('/:providerId/endpoint', requireAdmin);
aiProvidersRoutes.openapi(setEndpointRoute, async (c) => {
  const db = c.get('db');
  const { providerId } = c.req.valid('param');
  const { endpoint } = c.req.valid('json');

  const provider = PROVIDER_DEFINITIONS.find((p) => p.id === providerId);
  if (!provider) {
    return c.json({ error: `Unknown provider: ${providerId}` }, 400);
  }

  if (!provider.endpointConfigKey) {
    return c.json({ error: `Provider ${providerId} does not support custom endpoints` }, 400);
  }

  await saveSetting(db, provider.endpointConfigKey, endpoint);

  return c.json({ success: true }, 200);
});

// Set provider account ID (admin only, for providers that require it like Workers AI)
const setAccountIdRoute = createRoute({
  method: 'put',
  path: '/:providerId/account-id',
  tags: ['AI Providers'],
  summary: 'Set provider account ID',
  description:
    'Set, update or, with an empty one, remove the account ID of a provider (e.g., Cloudflare Workers AI)',
  operationId: 'setAiProviderAccountId',
  request: {
    params: z.object({
      providerId: z.string().openapi({ description: 'Provider ID' }),
    }),
    body: {
      content: {
        'application/json': { schema: SetProviderAccountIdRequestSchema },
      },
    },
  },
  responses: {
    200: {
      description: 'Account ID updated',
      content: { 'application/json': { schema: SuccessResponseSchema } },
    },
    400: {
      description: 'Invalid provider or provider does not require account ID',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin access required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiProvidersRoutes.use('/:providerId/account-id', requireAdmin);
aiProvidersRoutes.openapi(setAccountIdRoute, async (c) => {
  const db = c.get('db');
  const { providerId } = c.req.valid('param');
  const { accountId } = c.req.valid('json');

  const provider = PROVIDER_DEFINITIONS.find((p) => p.id === providerId);
  if (!provider) {
    return c.json({ error: `Unknown provider: ${providerId}` }, 400);
  }

  if (!provider.accountIdConfigKey) {
    return c.json({ error: `Provider ${providerId} does not require an account ID` }, 400);
  }

  await saveSetting(db, provider.accountIdConfigKey, accountId);

  return c.json({ success: true }, 200);
});

// Test the connection to a provider (admin only)
const testConnectionRoute = createRoute({
  method: 'post',
  path: '/:providerId/test',
  tags: ['AI Providers'],
  summary: 'Test the connection to a provider',
  description:
    'Ask a provider for something small with the settings in use, to find out whether its address and key work. Nothing is generated.',
  operationId: 'testAiProviderConnection',
  request: {
    params: z.object({
      providerId: z.string().openapi({ description: 'Provider ID' }),
    }),
  },
  responses: {
    200: {
      description: 'How the test went. A provider that does not work is no error of this request',
      content: { 'application/json': { schema: ProviderConnectionTestSchema } },
    },
    400: {
      description: 'Invalid provider, or it is not set up yet',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin access required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiProvidersRoutes.use('/:providerId/test', requireAdmin);
aiProvidersRoutes.openapi(testConnectionRoute, async (c) => {
  const { providerId } = c.req.valid('param');

  const provider = PROVIDER_DEFINITIONS.find((p) => p.id === providerId);
  if (!provider) {
    return c.json({ error: `Unknown provider: ${providerId}` }, 400);
  }

  const keys = {
    apiKey: provider.apiKeyConfigKey,
    endpoint: provider.endpointConfigKey,
    accountId: provider.accountIdConfigKey,
  };
  const saved = await configService.getMany(
    c.get('db'),
    Object.values(keys).filter((key) => key !== undefined)
  );
  const read = (key: ConfigKey | undefined) =>
    (key && present(saved[key])?.value.trim()) || undefined;
  const settings = {
    apiKey: read(keys.apiKey),
    endpoint: read(keys.endpoint),
    accountId: read(keys.accountId),
  };
  if (provider.needs.some((need) => !settings[need])) {
    return c.json({ error: `${provider.name} is not set up yet` }, 400);
  }

  return c.json(await testConnection(provider, settings), 200);
});

// Set provider image enabled state (admin only)
const setImageEnabledRoute = createRoute({
  method: 'put',
  path: '/:providerId/image-enabled',
  tags: ['AI Providers'],
  summary: 'Set provider image generation enabled state',
  description: 'Enable or disable image generation for a provider',
  operationId: 'setAiProviderImageEnabled',
  request: {
    params: z.object({
      providerId: z.string().openapi({ description: 'Provider ID' }),
    }),
    body: {
      content: {
        'application/json': { schema: SetImageEnabledRequestSchema },
      },
    },
  },
  responses: {
    200: {
      description: 'Image enabled state updated',
      content: { 'application/json': { schema: SuccessResponseSchema } },
    },
    400: {
      description: 'Invalid provider or provider does not support images',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin access required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiProvidersRoutes.use('/:providerId/image-enabled', requireAdmin);
aiProvidersRoutes.openapi(setImageEnabledRoute, async (c) => {
  const db = c.get('db');
  const { providerId } = c.req.valid('param');
  const { enabled } = c.req.valid('json');

  const provider = PROVIDER_DEFINITIONS.find((p) => p.id === providerId);
  if (!provider) {
    return c.json({ error: `Unknown provider: ${providerId}` }, 400);
  }

  if (!provider.supportsImages || !provider.imageEnabledConfigKey) {
    return c.json({ error: `Provider ${providerId} does not support image generation` }, 400);
  }

  await saveSetting(db, provider.imageEnabledConfigKey, enabled ? 'true' : 'false');

  return c.json({ success: true }, 200);
});

// Set whether a provider may get texts (admin only)
const setTextEnabledRoute = createRoute({
  method: 'put',
  path: '/:providerId/text-enabled',
  tags: ['AI Providers'],
  summary: 'Set whether texts may go to a provider',
  description:
    'Allow or stop sending texts to a provider. While it is stopped, Auto-Review is not available with it.',
  operationId: 'setAiProviderTextEnabled',
  request: {
    params: z.object({
      providerId: z.string().openapi({ description: 'Provider ID' }),
    }),
    body: {
      content: {
        'application/json': { schema: SetTextEnabledRequestSchema },
      },
    },
  },
  responses: {
    200: {
      description: 'Text enabled state updated',
      content: { 'application/json': { schema: SuccessResponseSchema } },
    },
    400: {
      description: 'Invalid provider or provider does not support text',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin access required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiProvidersRoutes.use('/:providerId/text-enabled', requireAdmin);
aiProvidersRoutes.openapi(setTextEnabledRoute, async (c) => {
  const { providerId } = c.req.valid('param');
  const { enabled } = c.req.valid('json');

  const provider = PROVIDER_DEFINITIONS.find((p) => p.id === providerId);
  if (!provider) {
    return c.json({ error: `Unknown provider: ${providerId}` }, 400);
  }

  if (!provider.textEnabledConfigKey) {
    return c.json({ error: `Provider ${providerId} does not support text generation` }, 400);
  }

  await saveSetting(c.get('db'), provider.textEnabledConfigKey, enabled ? 'true' : 'false');

  return c.json({ success: true }, 200);
});

// ============================================================================
// OpenRouter Models Fetching
// ============================================================================

// Simple in-memory cache for OpenRouter models
let openRouterModelsCache: {
  models: z.infer<typeof OpenRouterModelSchema>[];
  timestamp: number;
} | null = null;

// Cache for OpenRouter IMAGE models
let openRouterImageModelsCache: {
  models: z.infer<typeof ImageModelSchema>[];
  timestamp: number;
} | null = null;

// Cache for Fal.ai models (per category)
const falaiModelsCacheByCategory: Record<
  string,
  {
    models: z.infer<typeof ImageModelSchema>[];
    timestamp: number;
  }
> = {};

const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

/** What an administrator reads when a list can't be shown. */
const missingModels = (error: unknown) => {
  if (error instanceof ModelListError) return { error: error.message };
  throw error;
};

// Get OpenRouter models
const getOpenRouterModelsRoute = createRoute({
  method: 'get',
  path: '/openrouter/models',
  tags: ['AI Providers'],
  summary: 'Get OpenRouter models',
  description:
    'Fetch available models from OpenRouter API. Results are cached for 1 hour. Requires OpenRouter API key to be configured.',
  operationId: 'getOpenRouterModels',
  responses: {
    200: {
      description: 'List of available models',
      content: { 'application/json': { schema: OpenRouterModelsResponseSchema } },
    },
    400: {
      description: 'OpenRouter API key not configured',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Failed to fetch from OpenRouter',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiProvidersRoutes.openapi(getOpenRouterModelsRoute, async (c) => {
  // Get OpenRouter API key
  const apiKeyConfig = await configService.get(c.get('db'), 'AI_OPENROUTER_API_KEY');
  if (!apiKeyConfig.value) {
    return c.json({ error: 'OpenRouter API key not configured' }, 400);
  }

  // Check if we have a valid cache
  if (openRouterModelsCache && Date.now() - openRouterModelsCache.timestamp < CACHE_TTL_MS) {
    return c.json(
      {
        models: openRouterModelsCache.models,
        cached: true,
        lastUpdated: new Date(openRouterModelsCache.timestamp).toISOString(),
      },
      200
    );
  }

  try {
    const listed = await fetchModelList<{
      id: string;
      name: string;
      description?: string;
      context_length?: number;
      pricing?: {
        prompt?: string;
        completion?: string;
      };
      architecture?: {
        modality?: string;
        input_modalities?: string[];
        output_modalities?: string[];
      };
    }>(
      'OpenRouter',
      'https://openrouter.ai/api/v1/models',
      {
        Authorization: `Bearer ${apiKeyConfig.value}`,
        'HTTP-Referer': getAppUrl(c),
        'X-Title': getAppName(c),
      },
      LONG_LIST_TIMEOUT_MS
    );

    // Transform and filter models (only include text models)
    // Use output_modalities to properly detect text vs image-only models
    const models = listed
      .filter((m) => {
        // Include models that output text
        const outputModalities = m.architecture?.output_modalities || [];
        // If no output_modalities defined, assume it's a text model (legacy)
        if (outputModalities.length === 0) return true;
        // Include if it can output text
        return outputModalities.includes('text');
      })
      .map((m) => ({
        id: m.id,
        name: m.name || m.id,
        description: m.description,
        contextLength: m.context_length,
        pricing: m.pricing
          ? {
              prompt: m.pricing.prompt,
              completion: m.pricing.completion,
            }
          : undefined,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    // Update cache
    openRouterModelsCache = {
      models,
      timestamp: Date.now(),
    };

    return c.json(
      {
        models,
        cached: false,
        lastUpdated: new Date().toISOString(),
      },
      200
    );
  } catch (err) {
    return c.json(missingModels(err), 502);
  }
});

// ============================================================================
// OpenAI-Compatible Models Fetching
// ============================================================================

// Cache for OpenAI's models. It belongs to the address and the key that it was
// loaded with, so a changed setting never shows the models of the old one.
let openaiModelsCache: {
  source: string;
  models: Array<{ id: string; name: string }>;
  timestamp: number;
} | null = null;

// Get OpenAI-compatible models (supports custom endpoints like Ollama, LM Studio)
const getOpenaiCompatibleModelsRoute = createRoute({
  method: 'get',
  path: '/openai/models',
  tags: ['AI Providers'],
  summary: 'Get OpenAI-compatible models',
  description:
    'Fetch available models from the configured OpenAI-compatible endpoint (OpenAI API, Ollama, LM Studio, etc.). The list of OpenAI is cached for 1 hour, another server is asked each time.',
  operationId: 'getOpenaiCompatibleModels',
  responses: {
    200: {
      description: 'List of available models',
      content: {
        'application/json': {
          schema: z
            .object({
              models: z.array(
                z.object({
                  id: z.string().openapi({ description: 'Model ID' }),
                  name: z.string().openapi({ description: 'Model display name' }),
                })
              ),
              cached: z.boolean().openapi({ description: 'Whether from cache' }),
              lastUpdated: z
                .string()
                .optional()
                .openapi({ description: 'ISO timestamp of last update' }),
            })
            .openapi('OpenaiCompatibleModelsResponse'),
        },
      },
    },
    400: {
      description: 'OpenAI-compatible API key not configured',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Failed to fetch from endpoint',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

/** The server for the OpenAI-compatible provider, or undefined when it has no key. */
async function readOpenAiServer(db: DatabaseInstance) {
  const { AI_OPENAI_API_KEY: key, AI_OPENAI_ENDPOINT: address } = await configService.getMany(db, [
    'AI_OPENAI_API_KEY',
    'AI_OPENAI_ENDPOINT',
  ]);
  if (!key.value.trim()) return undefined;

  const endpoint = stripTrailingSlashes(address.value || 'https://api.openai.com/v1');
  const isOpenAi = isOpenAiEndpoint(endpoint);
  return {
    endpoint,
    isOpenAi,
    /** What it is called in a sentence for the administrator */
    name: isOpenAi ? 'OpenAI' : 'The server',
    /** The address and the key, for telling whether the settings have changed */
    source: `${endpoint} ${key.value}`,
    headers: { Authorization: `Bearer ${key.value}`, 'Content-Type': 'application/json' },
  };
}

type OpenAiServer = NonNullable<Awaited<ReturnType<typeof readOpenAiServer>>>;

/** All models of the OpenAI-compatible provider, whatever they make. */
async function listOpenAiModels({ endpoint, isOpenAi, name, source, headers }: OpenAiServer) {
  const cache = openaiModelsCache;
  if (cache?.source === source && Date.now() - cache.timestamp < CACHE_TTL_MS) {
    return {
      models: cache.models,
      cached: true,
      lastUpdated: new Date(cache.timestamp).toISOString(),
    };
  }

  const listed = await fetchModelList<{ id?: string; name?: string }>(
    name,
    `${endpoint}/models`,
    headers
  );

  // Ollama's own API has only a name: { models: [{ name: "llama3:latest", ... }] }
  const models = listed
    .map((model) => model.id ?? model.name)
    .filter((id) => id !== undefined)
    .map((id) => ({ id, name: id }))
    .sort((a, b) => a.name.localeCompare(b.name));

  // On a server of one's own, a model that was just installed shows up at once
  if (isOpenAi) openaiModelsCache = { source, models, timestamp: Date.now() };

  return { models, cached: false, lastUpdated: new Date().toISOString() };
}

aiProvidersRoutes.openapi(getOpenaiCompatibleModelsRoute, async (c) => {
  const server = await readOpenAiServer(c.get('db'));
  if (!server) return c.json({ error: 'OpenAI-compatible API key not configured' }, 400);

  try {
    return c.json(await listOpenAiModels(server), 200);
  } catch (err) {
    return c.json(missingModels(err), 502);
  }
});

// Get the picture models of the OpenAI-compatible provider (admin only: it can be a server of one's own)
const getOpenaiImageModelsRoute = createRoute({
  method: 'get',
  path: '/openai/image-models',
  tags: ['AI Providers'],
  summary: 'Get OpenAI-compatible image models',
  description:
    'Fetch the models for images from the configured OpenAI-compatible endpoint (OpenAI API, Open WebUI, LocalAI, etc.). Every model is listed when the server does not say which of them make images. The list of OpenAI is cached for 1 hour, another server is asked each time.',
  operationId: 'getOpenaiImageModels',
  responses: {
    200: {
      description: 'List of available image models',
      content: { 'application/json': { schema: ImageModelsResponseSchema } },
    },
    400: {
      description: 'OpenAI-compatible API key not configured',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin access required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Failed to fetch from endpoint',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

/** The models that make pictures. OpenAI lists the ones for texts as well, other servers use names of their own. */
async function listOpenAiImageModels(server: OpenAiServer) {
  const own =
    !server.isOpenAi &&
    (await fetchOpenWebUiImageModels(server.name, server.endpoint, server.headers));
  if (own) return { models: own, cached: false, lastUpdated: new Date().toISOString() };

  const list = await listOpenAiModels(server);
  const pictures = list.models.filter(({ id }) => /image|dall-e/i.test(id));
  return pictures.length > 0 ? { ...list, models: pictures } : list;
}

aiProvidersRoutes.use('/openai/image-models', requireAdmin);
aiProvidersRoutes.openapi(getOpenaiImageModelsRoute, async (c) => {
  const server = await readOpenAiServer(c.get('db'));
  if (!server) return c.json({ error: 'OpenAI-compatible API key not configured' }, 400);

  try {
    const { models, ...rest } = await listOpenAiImageModels(server);
    return c.json(
      { ...rest, models: models.map((model) => ({ ...model, provider: 'openai' })) },
      200
    );
  } catch (err) {
    return c.json(missingModels(err), 502);
  }
});

// ============================================================================
// OpenRouter IMAGE Models Fetching
// ============================================================================

// Get OpenRouter image models
const getOpenRouterImageModelsRoute = createRoute({
  method: 'get',
  path: '/openrouter/image-models',
  tags: ['AI Providers'],
  summary: 'Get OpenRouter image models',
  description:
    'Fetch available image generation models from OpenRouter API (Flux, SDXL, etc.). Results are cached for 1 hour.',
  operationId: 'getOpenRouterImageModels',
  responses: {
    200: {
      description: 'List of available image models',
      content: { 'application/json': { schema: ImageModelsResponseSchema } },
    },
    400: {
      description: 'OpenRouter API key not configured',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Failed to fetch from OpenRouter',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiProvidersRoutes.openapi(getOpenRouterImageModelsRoute, async (c) => {
  // Check if we have a valid cache
  if (
    openRouterImageModelsCache &&
    Date.now() - openRouterImageModelsCache.timestamp < CACHE_TTL_MS
  ) {
    return c.json(
      {
        models: openRouterImageModelsCache.models,
        cached: true,
        lastUpdated: new Date(openRouterImageModelsCache.timestamp).toISOString(),
      },
      200
    );
  }

  try {
    // Fetch models from OpenRouter's frontend API which includes all available models
    // The /api/v1/models endpoint only returns a subset, but /api/frontend/models has the full list
    // including FLUX, Gemini, GPT-5 Image, and other image generation models
    const listed = await fetchModelList<{
      slug: string;
      name: string;
      short_name?: string;
      description?: string;
      input_modalities?: string[];
      output_modalities?: string[];
    }>(
      'OpenRouter',
      'https://openrouter.ai/api/frontend/models',
      { 'HTTP-Referer': getAppUrl(c), 'X-Title': getAppName(c) },
      LONG_LIST_TIMEOUT_MS
    );

    // Filter for models that can OUTPUT images
    // The frontend API has modalities at the top level (not nested under architecture)
    providerLog.info(`OpenRouter API returned ${listed.length} total models`);

    const models = listed
      .filter((m) => {
        // Check if model has image in output_modalities
        const outputModalities = m.output_modalities || [];
        return outputModalities.includes('image');
      })
      .map((m) => {
        // Check if model supports image INPUT (for image-to-image)
        const inputModalities = m.input_modalities || [];
        const supportsImageInput = inputModalities.includes('image');

        return {
          id: m.slug, // Frontend API uses 'slug' instead of 'id'
          name: m.name || m.short_name || m.slug,
          description: m.description,
          provider: 'openrouter' as const,
          supportsImageInput,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    providerLog.info(`Filtered to ${models.length} image generation models`);

    // Update cache
    openRouterImageModelsCache = {
      models,
      timestamp: Date.now(),
    };

    return c.json(
      {
        models,
        cached: false,
        lastUpdated: new Date().toISOString(),
      },
      200
    );
  } catch (err) {
    return c.json(missingModels(err), 502);
  }
});

// ============================================================================
// Stable Diffusion Models Fetching
// ============================================================================

// Get the models of the Stable Diffusion WebUI (admin only: it is a server of one's own)
const getStableDiffusionModelsRoute = createRoute({
  method: 'get',
  path: '/stable-diffusion/models',
  tags: ['AI Providers'],
  summary: 'Get the models of the Stable Diffusion WebUI',
  description:
    'Fetch the models that are installed in the configured Stable Diffusion WebUI. It is asked each time.',
  operationId: 'getStableDiffusionModels',
  responses: {
    200: {
      description: 'List of available image models',
      content: { 'application/json': { schema: ImageModelsResponseSchema } },
    },
    400: {
      description: 'Stable Diffusion endpoint not configured',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin access required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Failed to fetch from the WebUI',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiProvidersRoutes.use('/stable-diffusion/models', requireAdmin);
aiProvidersRoutes.openapi(getStableDiffusionModelsRoute, async (c) => {
  const { AI_SD_ENDPOINT: endpoint, AI_SD_API_KEY: key } = await configService.getMany(
    c.get('db'),
    ['AI_SD_ENDPOINT', 'AI_SD_API_KEY']
  );
  if (!endpoint.value.trim()) {
    return c.json({ error: 'Stable Diffusion endpoint not configured' }, 400);
  }

  try {
    const listed = await fetchModelList<{ model_name: string }>(
      'Stable Diffusion',
      webUiUrl(endpoint.value, 'sd-models'),
      webUiAuthorization(key.value)
    );
    const models = listed
      .map(({ model_name: id }) => ({ id, name: id, provider: 'stable-diffusion' as const }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return c.json({ models, cached: false }, 200);
  } catch (err) {
    return c.json(missingModels(err), 502);
  }
});

// ============================================================================
// Fal.ai Models Fetching
// ============================================================================

// Get Fal.ai image models
const getFalaiModelsRoute = createRoute({
  method: 'get',
  path: '/falai/models',
  tags: ['AI Providers'],
  summary: 'Get Fal.ai image models',
  description:
    'Fetch available models from Fal.ai API by category. Results are cached for 1 hour per category.',
  operationId: 'getFalaiModels',
  parameters: [
    {
      name: 'category',
      in: 'query',
      required: false,
      schema: {
        type: 'string',
        enum: ['text-to-image', 'image-to-image', 'image-to-video', 'text-to-video'],
      },
      description: 'Model category (default: text-to-image)',
    },
    {
      name: 'q',
      in: 'query',
      required: false,
      schema: { type: 'string' },
      description: 'Search query to filter models',
    },
  ],
  responses: {
    200: {
      description: 'List of available image models',
      content: { 'application/json': { schema: ImageModelsResponseSchema } },
    },
    400: {
      description: 'Fal.ai API key not configured',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Failed to fetch from Fal.ai',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiProvidersRoutes.openapi(getFalaiModelsRoute, async (c) => {
  const db = c.get('db');
  const searchQuery = c.req.query('q');
  const category = c.req.query('category') || 'text-to-image';

  // If searching, don't use cache (search is dynamic)
  const useCache = !searchQuery;

  // Check if we have a valid cache for this category (only for non-search requests)
  const cachedData = falaiModelsCacheByCategory[category];
  if (useCache && cachedData && Date.now() - cachedData.timestamp < CACHE_TTL_MS) {
    return c.json(
      {
        models: cachedData.models,
        cached: true,
        lastUpdated: new Date(cachedData.timestamp).toISOString(),
      },
      200
    );
  }

  // Get Fal.ai API key (optional - API works without it but with rate limits)
  const apiKeyConfig = await configService.get(db, 'AI_FALAI_API_KEY');

  let listing: Awaited<ReturnType<typeof listFalModelCatalog>>;
  try {
    listing = await listFalModelCatalog({
      category,
      q: searchQuery,
      apiKey: apiKeyConfig.value || undefined,
    });
  } catch (err) {
    providerLog.error('Error fetching models:', err);
    return c.json(missingModels(err), 502);
  }
  if (!listing.complete) {
    providerLog.warn('Fal.ai model list is incomplete; a later page failed');
  }

  // Keep Fal's order: it lists the most-used models first.
  const models = listing.models.map((m) => ({
    id: m.endpoint_id,
    name: m.metadata?.display_name || m.endpoint_id.split('/').pop() || m.endpoint_id,
    description: m.metadata?.description,
    category: m.metadata?.category,
    provider: 'falai' as const,
  }));

  // Update cache for this category (only for complete, non-search results)
  if (useCache && listing.complete) {
    falaiModelsCacheByCategory[category] = {
      models,
      timestamp: Date.now(),
    };
  }

  return c.json(
    {
      models,
      cached: false,
      lastUpdated: new Date().toISOString(),
    },
    200
  );
});

// ============================================================================
// Fal.ai Model Metadata (with OpenAPI schema for sizes/resolutions)
// ============================================================================

// Get detailed Fal.ai model metadata
const getFalaiModelMetadataRoute = createRoute({
  method: 'get',
  path: '/falai/models/:modelId/metadata',
  tags: ['AI Providers'],
  summary: 'Get Fal.ai model metadata with supported sizes',
  description:
    'Fetch detailed model metadata from Fal.ai including supported sizes, resolutions, and whether custom resolutions are allowed. Uses OpenAPI schema expansion.',
  operationId: 'getFalaiModelMetadata',
  parameters: [
    {
      name: 'modelId',
      in: 'path',
      required: true,
      schema: { type: 'string' },
      description: 'Model endpoint ID (e.g., fal-ai/flux-2-pro)',
    },
  ],
  responses: {
    200: {
      description: 'Model metadata with size/resolution info',
      content: { 'application/json': { schema: FalaiModelMetadataSchema } },
    },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Model not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Failed to fetch from Fal.ai',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

// Cache for model metadata (keyed by model ID)
const falaiModelMetadataCache: Record<
  string,
  {
    data: ParsedFalModelInfo;
    timestamp: number;
  }
> = {};

aiProvidersRoutes.openapi(getFalaiModelMetadataRoute, async (c) => {
  const db = c.get('db');
  const modelId = c.req.param('modelId');

  if (!modelId) {
    return c.json({ error: 'Model ID is required' }, 400);
  }

  // Check cache
  const cached = falaiModelMetadataCache[modelId];
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return c.json(cached.data, 200);
  }

  // Get Fal.ai API key (optional)
  const apiKeyConfig = await configService.get(db, 'AI_FALAI_API_KEY');
  const apiKey = apiKeyConfig.value || undefined;

  try {
    const model = await fetchFalModelWithSchema(modelId, apiKey);

    if (!model) {
      return c.json({ error: 'Model not found' }, 404);
    }

    const parsed = parseModelSchema(model);
    // Reference images go to the variant of a model that only reads a prompt
    parsed.supportsImageInput ||= await hasEditVariant(modelId, apiKey);

    // Cache the result
    falaiModelMetadataCache[modelId] = {
      data: parsed,
      timestamp: Date.now(),
    };

    return c.json(parsed, 200);
  } catch (err) {
    providerLog.error(' Error fetching model metadata:', err);
    return c.json({ error: 'Failed to fetch model metadata from Fal.ai' }, 502);
  }
});

// ============================================================================
// Workers AI Model Search
// ============================================================================

// Cache for Workers AI models (keyed by task type)
const workersAiModelsCacheByTask: Record<
  string,
  {
    models: Array<{
      id: string;
      name: string;
      description?: string;
      task?: string;
      provider: 'workersai';
    }>;
    timestamp: number;
  }
> = {};

// Get Workers AI models
const getWorkersAiModelsRoute = createRoute({
  method: 'get',
  path: '/workersai/models',
  tags: ['AI Providers'],
  summary: 'Get Cloudflare Workers AI models',
  description:
    'Fetch available models from Cloudflare Workers AI. Can filter by task type. Results are cached for 1 hour.',
  operationId: 'getWorkersAiModels',
  parameters: [
    {
      name: 'task',
      in: 'query',
      required: false,
      schema: {
        type: 'string',
        enum: [
          'Text Generation',
          'Text-to-Image',
          'Image-to-Text',
          'Text Embeddings',
          'Automatic Speech Recognition',
          'Translation',
          'Summarization',
          'Text Classification',
          'Object Detection',
          'Image Classification',
        ],
      },
      description: 'Filter models by task type',
    },
    {
      name: 'q',
      in: 'query',
      required: false,
      schema: { type: 'string' },
      description: 'Search query to filter models by name',
    },
  ],
  responses: {
    200: {
      description: 'List of available models',
      content: { 'application/json': { schema: WorkersAiModelsResponseSchema } },
    },
    400: {
      description: 'Workers AI API credentials not configured',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Failed to fetch from Workers AI',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiProvidersRoutes.openapi(getWorkersAiModelsRoute, async (c) => {
  const db = c.get('db');
  const task = c.req.query('task');
  const searchQuery = c.req.query('q');

  // Cache key based on task (or 'all')
  const cacheKey = task || 'all';

  // If searching, don't use cache (search is dynamic)
  const useCache = !searchQuery;

  // Check if we have a valid cache for this task (only for non-search requests)
  const cachedData = workersAiModelsCacheByTask[cacheKey];
  if (useCache && cachedData && Date.now() - cachedData.timestamp < CACHE_TTL_MS) {
    return c.json(
      {
        models: cachedData.models,
        cached: true,
        lastUpdated: new Date(cachedData.timestamp).toISOString(),
      },
      200
    );
  }

  // Get Workers AI credentials
  const apiTokenConfig = await configService.get(db, 'AI_WORKERSAI_API_TOKEN');
  const accountIdConfig = await configService.get(db, 'AI_WORKERSAI_ACCOUNT_ID');

  if (!apiTokenConfig.value || !accountIdConfig.value) {
    return c.json({ error: 'Workers AI API token and account ID must be configured' }, 400);
  }

  try {
    // Build URL with query parameters
    const url = new URL(
      `https://api.cloudflare.com/client/v4/accounts/${accountIdConfig.value}/ai/models/search`
    );
    if (task) {
      url.searchParams.set('task', task);
    }
    if (searchQuery) {
      url.searchParams.set('search', searchQuery);
    }
    url.searchParams.set('per_page', '100');

    // Fetch models from Cloudflare
    const response = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${apiTokenConfig.value}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(LONG_LIST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const errorText = await response.text();
      providerLog.error('Failed to fetch Workers AI models', {
        status: response.status,
        error: errorText,
      });
      return c.json({ error: `Workers AI API error: ${response.status}` }, 502);
    }

    const data = (await response.json()) as {
      success: boolean;
      result: Array<{
        id: string;
        name: string;
        description?: string;
        task?: { name?: string };
      }>;
      errors?: Array<{ message: string }>;
    };

    if (!data.success) {
      const errorMsg = data.errors?.[0]?.message || 'Unknown error';
      providerLog.error('Workers AI API error', { error: errorMsg });
      return c.json({ error: `Workers AI API error: ${errorMsg}` }, 502);
    }

    // Transform models
    const models = data.result
      .map((m) => ({
        id: m.name, // Workers AI uses 'name' as the model identifier in run calls
        name: m.name.split('/').pop() || m.name,
        description: m.description,
        task: m.task?.name,
        provider: 'workersai' as const,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    // Update cache for this task (only for non-search requests)
    if (useCache) {
      workersAiModelsCacheByTask[cacheKey] = {
        models,
        timestamp: Date.now(),
      };
    }

    return c.json(
      {
        models,
        cached: false,
        lastUpdated: new Date().toISOString(),
      },
      200
    );
  } catch (err) {
    providerLog.error('Error fetching Workers AI models:', err);
    return c.json({ error: 'Failed to fetch models from Workers AI' }, 502);
  }
});

// Get Workers AI image models (shortcut filtered by Text-to-Image task)
const getWorkersAiImageModelsRoute = createRoute({
  method: 'get',
  path: '/workersai/image-models',
  tags: ['AI Providers'],
  summary: 'Get Cloudflare Workers AI image generation models',
  description:
    'Fetch available image generation models from Cloudflare Workers AI. This is a shortcut for filtering by Text-to-Image task.',
  operationId: 'getWorkersAiImageModels',
  responses: {
    200: {
      description: 'List of available image models',
      content: { 'application/json': { schema: ImageModelsResponseSchema } },
    },
    400: {
      description: 'Workers AI API credentials not configured',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Failed to fetch from Workers AI',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiProvidersRoutes.openapi(getWorkersAiImageModelsRoute, async (c) => {
  const db = c.get('db');

  // Check if we have a valid cache for image models
  const cacheKey = 'Text-to-Image';
  const cachedData = workersAiModelsCacheByTask[cacheKey];
  if (cachedData && Date.now() - cachedData.timestamp < CACHE_TTL_MS) {
    return c.json(
      {
        models: cachedData.models,
        cached: true,
        lastUpdated: new Date(cachedData.timestamp).toISOString(),
      },
      200
    );
  }

  // Get Workers AI credentials
  const apiTokenConfig = await configService.get(db, 'AI_WORKERSAI_API_TOKEN');
  const accountIdConfig = await configService.get(db, 'AI_WORKERSAI_ACCOUNT_ID');

  if (!apiTokenConfig.value || !accountIdConfig.value) {
    return c.json({ error: 'Workers AI API token and account ID must be configured' }, 400);
  }

  try {
    // Fetch image generation models specifically
    const url = new URL(
      `https://api.cloudflare.com/client/v4/accounts/${accountIdConfig.value}/ai/models/search`
    );
    url.searchParams.set('task', 'Text-to-Image');
    url.searchParams.set('per_page', '100');

    const response = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${apiTokenConfig.value}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(LONG_LIST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const errorText = await response.text();
      providerLog.error('Failed to fetch Workers AI image models', {
        status: response.status,
        error: errorText,
      });
      // Parse error if possible for better user feedback
      let errorDetail = `HTTP ${response.status}`;
      try {
        const errorJson = JSON.parse(errorText);
        if (errorJson.errors?.[0]?.message) {
          errorDetail = errorJson.errors[0].message;
        }
      } catch {
        // Use status code if JSON parsing fails
      }
      return c.json({ error: `Workers AI API error: ${errorDetail}` }, 502);
    }

    const data = (await response.json()) as {
      success: boolean;
      result: Array<{
        id: string;
        name: string;
        description?: string;
        task?: { name?: string };
      }>;
      errors?: Array<{ message: string }>;
    };

    if (!data.success) {
      const errorMsg = data.errors?.[0]?.message || 'Unknown error';
      providerLog.error('Workers AI API error', { error: errorMsg });
      return c.json({ error: `Workers AI API error: ${errorMsg}` }, 502);
    }

    // Transform models
    const models = data.result
      .map((m) => ({
        id: m.name,
        name: m.name.split('/').pop() || m.name,
        description: m.description,
        task: m.task?.name,
        provider: 'workersai' as const,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    // Update cache
    workersAiModelsCacheByTask[cacheKey] = {
      models,
      timestamp: Date.now(),
    };

    return c.json(
      {
        models,
        cached: false,
        lastUpdated: new Date().toISOString(),
      },
      200
    );
  } catch (err) {
    const errMessage = err instanceof Error ? err.message : String(err);
    providerLog.error('Error fetching Workers AI image models', { error: errMessage });
    return c.json({ error: `Failed to fetch image models from Workers AI: ${errMessage}` }, 502);
  }
});

export { aiProvidersRoutes };
