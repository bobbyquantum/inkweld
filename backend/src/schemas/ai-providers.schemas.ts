/**
 * Zod/OpenAPI schemas for the AI provider routes.
 */
import { z } from '@hono/zod-openapi';
import { CONNECTION_PROBLEMS } from '../services/ai-connection-test';
import { PROVIDER_NEEDS } from '../services/ai-provider-definitions';

const ProviderSettingSourceSchema = z
  .enum(['database', 'environment'])
  .openapi('ProviderSettingSource', {
    description:
      "Where a setting comes from: saved by an administrator, or the server's environment. Only a saved one can be removed here.",
  });

export const ProviderStatusSchema = z
  .object({
    id: z.string().openapi({ description: 'Provider identifier' }),
    name: z.string().openapi({ description: 'Provider display name' }),
    hasApiKey: z.boolean().openapi({ description: 'Whether an API key is configured' }),
    apiKeySource: ProviderSettingSourceSchema.optional(),
    missing: z
      .array(z.enum(PROVIDER_NEEDS))
      .optional()
      .openapi({ description: 'What still has to be set up before the provider works' }),
    description: z.string().openapi({ description: 'Provider description' }),
    supportsImages: z
      .boolean()
      .openapi({ description: 'Whether provider supports image generation' }),
    supportsText: z.boolean().openapi({ description: 'Whether provider supports text generation' }),
    requiresEndpoint: z
      .boolean()
      .optional()
      .openapi({ description: 'Whether provider requires a custom endpoint' }),
    hasEndpoint: z
      .boolean()
      .optional()
      .openapi({ description: 'Whether a custom endpoint is configured' }),
    endpoint: z
      .string()
      .optional()
      .openapi({ description: 'The custom endpoint in use. Only administrators get it' }),
    endpointSource: ProviderSettingSourceSchema.optional(),
    requiresAccountId: z
      .boolean()
      .optional()
      .openapi({ description: 'Whether provider requires an account ID (e.g., Workers AI)' }),
    hasAccountId: z
      .boolean()
      .optional()
      .openapi({ description: 'Whether an account ID is configured' }),
    accountId: z
      .string()
      .optional()
      .openapi({ description: 'The account ID in use. Only administrators get it' }),
    accountIdSource: ProviderSettingSourceSchema.optional(),
    imageEnabled: z
      .boolean()
      .optional()
      .openapi({ description: 'Whether image generation is enabled for this provider' }),
    imageEnabledExplicit: z.boolean().optional().openapi({
      description: 'Whether the enabled state was explicitly set (vs auto-detected from API key)',
    }),
    textEnabled: z
      .boolean()
      .optional()
      .openapi({ description: 'Whether texts may be sent to this provider, for reviews' }),
  })
  .openapi('ProviderStatus');

export const ProvidersStatusResponseSchema = z
  .object({
    providers: z.array(ProviderStatusSchema).openapi({ description: 'All AI providers' }),
  })
  .openapi('ProvidersStatusResponse');

export const SetProviderKeyRequestSchema = z
  .object({
    apiKey: z.string().trim().min(1).openapi({ description: 'API key to set' }),
  })
  .openapi('SetProviderKeyRequest');

export const SetProviderEndpointRequestSchema = z
  .object({
    endpoint: z
      .string()
      .trim()
      .openapi({ description: 'Custom endpoint URL (or empty to remove the saved one)' }),
  })
  .openapi('SetProviderEndpointRequest');

export const SetProviderAccountIdRequestSchema = z
  .object({
    accountId: z
      .string()
      .trim()
      .openapi({ description: 'Account ID (or empty to remove the saved one)' }),
  })
  .openapi('SetProviderAccountIdRequest');

export const SuccessResponseSchema = z
  .object({
    success: z.boolean().openapi({ description: 'Whether the operation succeeded' }),
  })
  .openapi('ProviderSuccessResponse');

export const ProviderConnectionTestSchema = z
  .object({
    ok: z.boolean().openapi({ description: 'Whether the provider answered as it should' }),
    problem: z
      .enum(CONNECTION_PROBLEMS)
      .optional()
      .openapi({ description: 'What is wrong, when it did not' }),
    status: z
      .number()
      .int()
      .optional()
      .openapi({ description: 'The HTTP status it answered with, when it refused' }),
  })
  .openapi('ProviderConnectionTest');

export const ErrorSchema = z
  .object({
    error: z.string().openapi({ description: 'Error message' }),
  })
  .openapi('ProviderError');

export const SetImageEnabledRequestSchema = z
  .object({
    enabled: z.boolean().openapi({ description: 'Whether image generation is enabled' }),
  })
  .openapi('SetImageEnabledRequest');

export const SetTextEnabledRequestSchema = z
  .object({
    enabled: z.boolean().openapi({ description: 'Whether texts may be sent to the provider' }),
  })
  .openapi('SetTextEnabledRequest');

export const OpenRouterModelSchema = z
  .object({
    id: z.string().openapi({ description: 'Model ID' }),
    name: z.string().openapi({ description: 'Model display name' }),
    description: z.string().optional().openapi({ description: 'Model description' }),
    contextLength: z.number().optional().openapi({ description: 'Context length in tokens' }),
    pricing: z
      .object({
        prompt: z.string().optional().openapi({ description: 'Price per 1M prompt tokens' }),
        completion: z
          .string()
          .optional()
          .openapi({ description: 'Price per 1M completion tokens' }),
      })
      .optional()
      .openapi({ description: 'Pricing information' }),
  })
  .openapi('OpenRouterModel');

export const OpenRouterModelsResponseSchema = z
  .object({
    models: z.array(OpenRouterModelSchema).openapi({ description: 'Available models' }),
    cached: z.boolean().openapi({ description: 'Whether the response was from cache' }),
    lastUpdated: z.string().optional().openapi({ description: 'ISO timestamp of last update' }),
  })
  .openapi('OpenRouterModelsResponse');

// Image model schema (simplified for image generation)
export const ImageModelSchema = z
  .object({
    id: z.string().openapi({ description: 'Model ID' }),
    name: z.string().openapi({ description: 'Model display name' }),
    description: z.string().optional().openapi({ description: 'Model description' }),
    category: z.string().optional().openapi({ description: 'Model category' }),
    provider: z.string().openapi({ description: 'Provider identifier' }),
    supportsImageInput: z
      .boolean()
      .optional()
      .openapi({ description: 'Whether model supports image input (for image-to-image)' }),
  })
  .openapi('ImageModel');

export const ImageModelsResponseSchema = z
  .object({
    models: z.array(ImageModelSchema).openapi({ description: 'Available image models' }),
    cached: z.boolean().openapi({ description: 'Whether the response was from cache' }),
    lastUpdated: z.string().optional().openapi({ description: 'ISO timestamp of last update' }),
  })
  .openapi('ImageModelsResponse');

// Fal.ai model category type (used in OpenAPI schema generation)
const _FalaiCategorySchema = z
  .enum(['text-to-image', 'image-to-image', 'image-to-video', 'text-to-video'])
  .openapi('FalaiCategory');

export const FalaiModelMetadataSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    category: z.string(),
    status: z.enum(['active', 'deprecated']),
    supportsImageInput: z
      .boolean()
      .openapi({ description: 'The model, or its variant for editing, takes images' }),
    supportsCustomResolutions: z.boolean(),
    supportedSizes: z.array(z.string()),
    supportedAspectRatios: z.array(z.string()),
    supportedResolutions: z.array(z.string()),
    sizeMode: z.enum(['dimensions', 'aspect_ratio', 'unknown']),
    usesAspectRatioOnly: z
      .boolean()
      .openapi({ description: 'The model takes an aspect ratio instead of pixel dimensions' }),
    defaultSize: z
      .string()
      .optional()
      .openapi({ description: 'Suggested default size, one of supportedSizes' }),
  })
  .openapi('FalaiModelMetadata');

export const WorkersAiModelsResponseSchema = z
  .object({
    models: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        description: z.string().optional(),
        task: z.string().optional(),
        provider: z.literal('workersai'),
      })
    ),
    cached: z.boolean(),
    lastUpdated: z.string(),
  })
  .openapi('WorkersAiModelsResponse');
