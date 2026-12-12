/**
 * AI Image Generation Routes
 *
 * Unified routes for multi-provider image generation (text-to-image).
 * Supports OpenAI GPT Image, OpenRouter, Stable Diffusion, and Fal.ai.
 */
import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { requireAuth, requireAdmin } from '../middleware/auth';
import { userRateLimit } from '../middleware/rate-limit';
import { requireAiEnabled } from '../utils/ai-kill-switch';
import { imageGenerationService } from '../services/image-generation.service';
import { imageProfileService } from '../services/image-profile.service';
import { imageAuditService } from '../services/image-audit.service';
import { configService } from '../services/config.service';
import { getStorageService } from '../services/storage.service';
import { projectService } from '../services/project.service';
import { collaborationService } from '../services/collaboration.service';
import { NotFoundError } from '../errors';
import { logger } from '../services/logger.service';
import { DEFAULT_OPENAI_MODELS } from '../services/image-providers/openai-provider';
import { DEFAULT_FALAI_MODELS } from '../services/image-providers/falai-provider';
import {
  loadReferenceImagesFromContext,
  getElementImageUrls,
} from '../utils/reference-image-loader';
import type { AppContext, DatabaseInstance, User } from '../types/context';
import type { ImageModelProfile } from '../db/schema/image-model-profiles';
import type { StorageService } from '../services/storage.service';
import type {
  ImageProviderType,
  ImageSize,
  ImageGenerateResponse,
  ReferenceImage,
  WorldbuildingContext,
  CustomImageSize,
  ResolvedImageRequest,
} from '../types/image-generation';

const aiImageLog = logger.child('AIImage');
const aiImageRoutes = new OpenAPIHono<AppContext>();

// Apply auth middleware to all routes
aiImageRoutes.use('*', requireAuth);

// The AI kill switch blocks provider status and every generation request.
// The configuration endpoints (custom sizes, model catalogs) stay open so an
// admin can set AI up before turning the switch off.
aiImageRoutes.use('/status', requireAiEnabled);
aiImageRoutes.use('/generate', requireAiEnabled);
aiImageRoutes.use('/generate-stream', requireAiEnabled);

// Each generation costs the instance money: cap it per account.
const imageGenerationLimit = userRateLimit('ai-image', 60 * 60 * 1000, 60);
aiImageRoutes.use('/generate', imageGenerationLimit);
aiImageRoutes.use('/generate-stream', imageGenerationLimit);

// ============================================================================
// Schemas
// ============================================================================

const ProviderTypeSchema = z
  .enum(['openai', 'openrouter', 'stable-diffusion', 'falai', 'workersai'])
  .openapi('ImageProviderType');

/**
 * Image size accepted by the generate endpoints. Profiles store sizes in the
 * provider's own format, so this is a shape check rather than a fixed list:
 * - pixels: "1024x1024", "1600x2560"
 * - aspect ratio: "16:9", "2.35:1" (OpenRouter, Fal.ai models without a resolution input)
 * - aspect ratio + resolution: "16:9@4K", "1:1@512sq" (Fal.ai)
 * - "auto"
 * The profile's `supportedSizes` decides which of these a request may use.
 */
const PIXEL_SIZE_PATTERN = /^\d{1,5}x\d{1,5}$/;
const RATIO_PATTERN = /^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/;
const RESOLUTION_PATTERN = /^[A-Za-z0-9]{1,16}$/;

/** Largest pixel area a profile without a size list accepts. */
const MAX_UNLISTED_PIXELS = 2048 * 2048;

/**
 * Whether a profile with no `supportedSizes` may use `size`: "auto", an
 * aspect ratio without a resolution, or pixels up to MAX_UNLISTED_PIXELS.
 */
export function isUnlistedSizeAllowed(size: string): boolean {
  if (size === 'auto' || RATIO_PATTERN.test(size)) return true;
  if (!PIXEL_SIZE_PATTERN.test(size)) return false;
  const [width, height] = size.split('x').map(Number);
  return width * height <= MAX_UNLISTED_PIXELS;
}

function isImageSize(size: string): boolean {
  if (size === 'auto' || PIXEL_SIZE_PATTERN.test(size)) return true;
  const [ratio, resolution, ...rest] = size.split('@');
  if (rest.length > 0 || !RATIO_PATTERN.test(ratio)) return false;
  return resolution === undefined || RESOLUTION_PATTERN.test(resolution);
}

const ImageSizeSchema = z.string().max(40).refine(isImageSize, 'Invalid image size').openapi({
  example: '1024x1024',
  description:
    'Image size: pixels ("1024x1024"), an aspect ratio ("16:9"), an aspect ratio with a resolution ("16:9@4K") or "auto". Uses the profile default if not specified.',
});

const WorldbuildingContextSchema = z
  .object({
    elementId: z.string().openapi({ description: 'Element ID' }),
    name: z.string().openapi({ description: 'Element name' }),
    type: z.string().openapi({ description: 'Element type' }),
    role: z
      .enum(['subject', 'setting', 'style', 'reference'])
      .openapi({ description: 'Role of the element in the prompt' }),
    roleDescription: z.string().optional().openapi({ description: 'Description of the role' }),
    data: z
      .record(z.string(), z.unknown())
      .openapi({ description: 'Raw worldbuilding element data' }),
  })
  .openapi('WorldbuildingContext');

// Note: ReferenceImage is an internal type - images are loaded server-side
// from worldbuilding elements with role "reference", not sent from client

const GenerateRequestSchema = z
  .object({
    prompt: z.string().min(1).max(16000).openapi({
      example: 'A fantasy castle on a misty mountain',
      description:
        'The image generation prompt (up to 16,000 characters for rich worldbuilding context)',
    }),
    profileId: z.string().uuid().openapi({
      description: 'Image model profile ID - determines provider, model, and default settings',
    }),
    projectKey: z.string().optional().openapi({
      example: 'alice/my-novel',
      description:
        'Project key (username/slug) for loading reference images from worldbuilding elements. Required if worldbuildingContext includes elements with role "reference".',
    }),
    n: z.number().int().min(1).max(4).optional().openapi({
      example: 1,
      description: 'Number of images to generate',
    }),
    size: ImageSizeSchema.optional(),
    quality: z.enum(['standard', 'hd']).optional().openapi({
      example: 'standard',
      description: 'Image quality (overrides profile config)',
    }),
    style: z.enum(['vivid', 'natural']).optional().openapi({
      example: 'vivid',
      description: 'Image style (overrides profile config)',
    }),
    negativePrompt: z.string().optional().openapi({
      description: 'Negative prompt (for Stable Diffusion models)',
    }),
    worldbuildingContext: z.array(WorldbuildingContextSchema).optional().openapi({
      description:
        'Worldbuilding elements to include in the prompt. Elements with role "reference" will have their images loaded server-side.',
    }),
  })
  .openapi('ImageGenerateRequest');

const GeneratedImageSchema = z
  .object({
    b64Json: z.string().optional().openapi({ description: 'Base64-encoded image data' }),
    url: z.string().optional().openapi({ description: 'URL to the image' }),
    mimeType: z
      .string()
      .optional()
      .openapi({ description: 'MIME type of the image (e.g. image/png, image/jpeg)' }),
    revisedPrompt: z.string().optional().openapi({ description: 'Revised prompt if modified' }),
    index: z.number().openapi({ description: 'Image index in batch' }),
    textContent: z.string().optional().openapi({
      description: 'Raw text content if the model returned text instead of an image',
    }),
  })
  .openapi('GeneratedImage');

const GenerateResponseSchema = z
  .object({
    created: z.number().openapi({ description: 'Unix timestamp of creation' }),
    data: z.array(GeneratedImageSchema).openapi({ description: 'Generated images' }),
    provider: ProviderTypeSchema.openapi({ description: 'Provider that generated the images' }),
    model: z.string().openapi({ description: 'Model used' }),
    request: z
      .object({
        prompt: z.string(),
        size: z.string().optional(),
        quality: z.string().optional(),
        style: z.string().optional(),
      })
      .openapi({ description: 'Original request parameters' }),
    textContent: z.string().optional().openapi({
      description:
        'Raw text content if the model returned text instead of an image (refusal or explanation)',
    }),
  })
  .openapi('ImageGenerateResponse');

const ModelInfoSchema = z
  .object({
    id: z.string().openapi({ description: 'Model ID' }),
    name: z.string().openapi({ description: 'Model name' }),
    provider: ProviderTypeSchema,
    supportedSizes: z.array(z.string()).openapi({ description: 'Supported image sizes' }),
    supportsQuality: z.boolean().openapi({ description: 'Whether quality setting is supported' }),
    supportsStyle: z.boolean().openapi({ description: 'Whether style setting is supported' }),
    maxImages: z.number().openapi({ description: 'Maximum images per request' }),
    description: z.string().optional().openapi({ description: 'Model description' }),
  })
  .openapi('ImageModelInfo');

const ProviderStatusSchema = z
  .object({
    type: ProviderTypeSchema,
    name: z.string().openapi({ description: 'Provider display name' }),
    available: z.boolean().openapi({ description: 'Whether provider is available' }),
    enabled: z.boolean().openapi({ description: 'Whether provider is enabled' }),
    models: z.array(ModelInfoSchema).openapi({ description: 'Available models' }),
    error: z.string().optional().openapi({ description: 'Error message if unavailable' }),
  })
  .openapi('ImageProviderStatus');

const StatusResponseSchema = z
  .object({
    available: z.boolean().openapi({ description: 'Whether any provider is available' }),
    providers: z.array(ProviderStatusSchema).openapi({ description: 'All configured providers' }),
    defaultProvider: ProviderTypeSchema.optional().openapi({ description: 'Default provider' }),
  })
  .openapi('ImageGenerationStatus');

const ErrorSchema = z
  .object({
    error: z.string().openapi({ description: 'Error message' }),
  })
  .openapi('ImageGenerationError');

// Custom image size schema
const CustomImageSizeSchema = z
  .object({
    id: z.string().openapi({ description: 'Unique identifier for this size' }),
    name: z.string().openapi({ description: 'User-friendly name for the size' }),
    width: z.number().int().min(256).max(4096).openapi({ description: 'Width in pixels' }),
    height: z.number().int().min(256).max(4096).openapi({ description: 'Height in pixels' }),
    description: z.string().optional().openapi({ description: 'Optional description' }),
  })
  .openapi('CustomImageSize');

const CustomSizesResponseSchema = z
  .object({
    sizes: z.array(CustomImageSizeSchema).openapi({ description: 'Custom image sizes' }),
  })
  .openapi('CustomSizesResponse');

// Default models response schema - provides default model configs for text-to-image providers
const DefaultTextToImageModelsResponseSchema = z
  .object({
    providers: z
      .object({
        openai: z
          .object({
            name: z.string().openapi({ description: 'Provider display name' }),
            models: z.array(ModelInfoSchema).openapi({ description: 'Default models' }),
          })
          .openapi({ description: 'OpenAI default models' }),
        openrouter: z
          .object({
            name: z.string().openapi({ description: 'Provider display name' }),
            models: z.array(ModelInfoSchema).openapi({ description: 'Default models' }),
          })
          .openapi({ description: 'OpenRouter default models' }),
        falai: z
          .object({
            name: z.string().openapi({ description: 'Provider display name' }),
            models: z.array(ModelInfoSchema).openapi({ description: 'Default models' }),
          })
          .openapi({ description: 'Fal.ai default models' }),
      })
      .openapi({ description: 'Default models grouped by provider' }),
  })
  .openapi('DefaultTextToImageModelsResponse');

// ============================================================================
// Routes
// ============================================================================

// Get status of all providers
const statusRoute = createRoute({
  method: 'get',
  path: '/status',
  tags: ['AI Image Generation'],
  summary: 'Get image generation status',
  description: 'Get the status of all configured image generation providers',
  operationId: 'getImageGenerationStatus',
  responses: {
    200: {
      description: 'Provider status',
      content: { 'application/json': { schema: StatusResponseSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'AI is disabled on this server (AI kill switch is on)',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiImageRoutes.openapi(statusRoute, async (c) => {
  const db = c.get('db');
  const status = await imageGenerationService.getStatus(db);
  return c.json(status, 200);
});

// Generate images
const generateRoute = createRoute({
  method: 'post',
  path: '/generate',
  tags: ['AI Image Generation'],
  summary: 'Generate images',
  description: 'Generate images using the specified or default provider',
  operationId: 'generateImage',
  request: {
    body: {
      content: {
        'application/json': { schema: GenerateRequestSchema },
      },
    },
  },
  responses: {
    200: {
      description: 'Images generated successfully',
      content: { 'application/json': { schema: GenerateResponseSchema } },
    },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'AI is disabled on this server (AI kill switch is on)',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    503: {
      description: 'No provider available',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

type ValidatedBody = z.infer<typeof GenerateRequestSchema>;

interface ResolvedProfile {
  profile: ImageModelProfile;
  provider: ImageProviderType;
  model: string;
  profileConfig: Record<string, unknown> | null | undefined;
  size: ImageSize | undefined;
  quality: 'standard' | 'hd' | undefined;
  style: 'vivid' | 'natural' | undefined;
}

async function resolveProfileSettings(
  db: DatabaseInstance,
  body: ValidatedBody
): Promise<ResolvedProfile | { error: string }> {
  const profile = await imageProfileService.getById(db, body.profileId);
  if (!profile) return { error: 'Image profile not found' };
  if (!profile.enabled) return { error: 'Image profile is disabled' };

  const profileConfig = profile.modelConfig;
  let size: ImageSize | undefined = body.size;
  if (!size && profile.defaultSize) {
    size = profile.defaultSize as ImageSize;
  }

  if (size && profile.supportedSizes && !profile.supportedSizes.includes(size)) {
    return {
      error: `Size '${size}' is not supported by this profile. Supported: ${profile.supportedSizes.join(', ')}`,
    };
  }
  // A profile without a size list still must not let callers pick sizes or
  // resolutions that cost far more than the admin planned for.
  if (
    size &&
    !profile.supportedSizes &&
    size !== profile.defaultSize &&
    !isUnlistedSizeAllowed(size)
  ) {
    return {
      error: `Size '${size}' is not allowed by this profile. Ask an administrator to list it in the profile's sizes.`,
    };
  }

  let quality = body.quality;
  let style = body.style;
  if (profileConfig) {
    // The admin's quality is a ceiling: a caller can't raise it (e.g. to
    // "hd", the most expensive tier) by sending their own.
    if (profileConfig.quality) quality = profileConfig.quality as 'standard' | 'hd';
    if (!style && profileConfig.style) style = profileConfig.style as 'vivid' | 'natural';
  }

  return {
    profile,
    provider: profile.provider as ImageProviderType,
    model: profile.modelId,
    profileConfig,
    size,
    quality,
    style,
  };
}

async function loadReferenceImagesForRequest(
  db: DatabaseInstance,
  storage: StorageService,
  user: User | undefined,
  body: ValidatedBody
): Promise<{
  referenceImages: ReferenceImage[] | undefined;
  referenceImageUrls: string[];
}> {
  const worldbuildingContext = body.worldbuildingContext as WorldbuildingContext[] | undefined;
  if (!worldbuildingContext?.length || !body.projectKey) {
    return { referenceImages: undefined, referenceImageUrls: [] };
  }

  const [username, slug] = body.projectKey.split('/');
  if (!username || !slug) {
    return { referenceImages: undefined, referenceImageUrls: [] };
  }

  // `projectKey` is a free-form client string. Reference images are read from
  // that project's storage and worldbuilding docs and forwarded to the image
  // provider, so the caller must be able to read the project. Without this
  // any authenticated user could pull element images out of any project.
  const project = await projectService.findByUsernameAndSlug(db, username, slug);
  if (!project || !user) {
    throw new NotFoundError('Project not found');
  }
  if (project.userId !== user.id) {
    const access = await collaborationService.checkAccess(db, project.id, user.id);
    if (!access.canRead) {
      throw new NotFoundError('Project not found');
    }
  }

  const referenceImageUrls = await getElementImageUrls(username, slug, worldbuildingContext);
  const referenceImages = await loadReferenceImagesFromContext(
    storage,
    username,
    slug,
    worldbuildingContext
  );
  if (referenceImages.length > 0) {
    aiImageLog.info(`Loaded ${referenceImages.length} reference images from project storage`);
  }
  return { referenceImages, referenceImageUrls };
}

async function recordGenerationAudit(
  db: DatabaseInstance,
  user: User | undefined,
  profile: ImageModelProfile,
  prompt: string,
  result: ImageGenerateResponse,
  referenceImageUrls: string[]
): Promise<void> {
  const isModerated = !!(
    result.textContent ||
    (result.data.length > 0 && result.data.every((d) => d.textContent && !d.b64Json && !d.url))
  );
  const outputImageUrls = result.data
    .filter((d) => d.url || d.b64Json)
    .map((d) => d.url || `data:${d.mimeType || 'image/png'};base64,[generated-image]`);

  try {
    await imageAuditService.create(db, {
      userId: user?.id ?? '',
      profileId: profile.id,
      profileName: profile.name,
      prompt,
      referenceImageUrls: referenceImageUrls.length > 0 ? referenceImageUrls : undefined,
      outputImageUrls: outputImageUrls.length > 0 ? outputImageUrls : undefined,
      // Providers honour `n`, so a request can produce several billed images.
      creditCost: profile.creditCost * Math.max(1, outputImageUrls.length),
      status: isModerated ? 'moderated' : 'success',
      message: isModerated ? result.textContent || result.data[0]?.textContent : undefined,
    });
  } catch (auditError) {
    aiImageLog.error('Failed to record image generation audit:', auditError);
  }
}

aiImageRoutes.openapi(generateRoute, async (c) => {
  const db = c.get('db');
  const storage = getStorageService(c.get('storage'));
  const user = c.get('user');

  try {
    const body = await c.req.json();
    const validatedBody = GenerateRequestSchema.parse(body);

    const isAvailable = await imageGenerationService.isAvailable(db);
    if (!isAvailable) {
      return c.json(
        {
          error:
            'No image generation provider is available. Please configure at least one provider.',
        },
        503
      );
    }

    const profileResult = await resolveProfileSettings(db, validatedBody);
    if ('error' in profileResult) {
      return c.json({ error: profileResult.error }, 400);
    }

    const { profile, provider, model, size, quality, style, profileConfig } = profileResult;

    const { referenceImages, referenceImageUrls } = await loadReferenceImagesForRequest(
      db,
      storage,
      user,
      validatedBody
    );

    const result = await imageGenerationService.generate(db, {
      prompt: validatedBody.prompt,
      profileId: validatedBody.profileId,
      provider,
      model,
      n: validatedBody.n,
      size,
      quality,
      style,
      negativePrompt: validatedBody.negativePrompt,
      worldbuildingContext: validatedBody.worldbuildingContext as
        WorldbuildingContext[] | undefined,
      referenceImages,
      options: profileConfig || undefined,
      usesAspectRatioOnly: profile.usesAspectRatioOnly,
    });

    await recordGenerationAudit(
      db,
      user,
      profile,
      validatedBody.prompt,
      result,
      referenceImageUrls
    );

    return c.json(result, 200);
  } catch (error: unknown) {
    // Access-control failures are the caller's problem, not a provider
    // outage: let the error handler map them to 404 instead of a 503.
    if (error instanceof NotFoundError) throw error;

    const err = error instanceof Error ? error : new Error(String(error));
    aiImageLog.error(' Error in generate endpoint:', err);

    if (err.name === 'ZodError') {
      return c.json({ error: 'Invalid request body' }, 400);
    }

    return c.json({ error: err.message || 'Failed to generate image' }, 503);
  }
});

// Get available models for a provider
const modelsRoute = createRoute({
  method: 'get',
  path: '/models/{provider}',
  tags: ['AI Image Generation'],
  summary: 'Get available models',
  description: 'Get available models for a specific provider',
  operationId: 'getProviderModels',
  request: {
    params: z.object({
      provider: ProviderTypeSchema,
    }),
  },
  responses: {
    200: {
      description: 'Available models',
      content: {
        'application/json': {
          schema: z.object({
            models: z.array(ModelInfoSchema),
          }),
        },
      },
    },
    404: {
      description: 'Provider not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiImageRoutes.openapi(modelsRoute, async (c) => {
  const db = c.get('db');
  const { provider } = c.req.valid('param');

  // Ensure service is configured
  await imageGenerationService.configure(db);

  const providerInstance = imageGenerationService.getProvider(provider as ImageProviderType);
  if (!providerInstance) {
    return c.json({ error: `Provider ${provider} not found` }, 404);
  }

  return c.json({ models: providerInstance.getModels() }, 200);
});

// ============================================================================
// Custom Sizes Routes
// ============================================================================

// Get custom image sizes
const getCustomSizesRoute = createRoute({
  method: 'get',
  path: '/custom-sizes',
  tags: ['AI Image Generation'],
  summary: 'Get custom image sizes',
  description: 'Get user-defined custom image size profiles',
  operationId: 'getCustomImageSizes',
  responses: {
    200: {
      description: 'Custom sizes',
      content: { 'application/json': { schema: CustomSizesResponseSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiImageRoutes.openapi(getCustomSizesRoute, async (c) => {
  const db = c.get('db');

  try {
    const sizesJson = await configService.get(db, 'AI_IMAGE_CUSTOM_SIZES');
    const sizes: CustomImageSize[] =
      sizesJson && typeof sizesJson === 'string' ? JSON.parse(sizesJson) : [];
    return c.json({ sizes }, 200);
  } catch (error) {
    aiImageLog.error(' Error getting custom sizes:', error);
    return c.json({ sizes: [] }, 200);
  }
});

// Update custom image sizes (admin only)
const updateCustomSizesRoute = createRoute({
  method: 'put',
  path: '/custom-sizes',
  tags: ['AI Image Generation'],
  summary: 'Update custom image sizes',
  description: 'Update user-defined custom image size profiles (admin only)',
  operationId: 'updateCustomImageSizes',
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            sizes: z.array(CustomImageSizeSchema),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Custom sizes updated',
      content: { 'application/json': { schema: CustomSizesResponseSchema } },
    },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Forbidden - admin access required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

// Admin-only middleware for this route
aiImageRoutes.put('/custom-sizes', requireAdmin);

aiImageRoutes.openapi(updateCustomSizesRoute, async (c) => {
  const db = c.get('db');

  try {
    const body = await c.req.json();
    const validated = z.object({ sizes: z.array(CustomImageSizeSchema) }).parse(body);

    // Validate unique IDs
    const ids = new Set<string>();
    for (const size of validated.sizes) {
      if (ids.has(size.id)) {
        return c.json({ error: `Duplicate size ID: ${size.id}` }, 400);
      }
      ids.add(size.id);
    }

    // Save to config
    await configService.set(db, 'AI_IMAGE_CUSTOM_SIZES', JSON.stringify(validated.sizes));

    return c.json({ sizes: validated.sizes }, 200);
  } catch (error: unknown) {
    const err = error instanceof Error ? error : new Error(String(error));
    aiImageLog.error(' Error updating custom sizes:', err);

    if (err.name === 'ZodError') {
      return c.json({ error: 'Invalid request body' }, 400);
    }

    return c.json({ error: err.message || 'Failed to update custom sizes' }, 400);
  }
});

// ============================================================================
// Streaming Image Generation (SSE) — not in OpenAPI spec
// ============================================================================

/**
 * POST /generate-stream
 *
 * Server-Sent Events endpoint for streaming image generation.
 * Yields partial_image events as intermediate renders become available,
 * followed by a completed event with the final result, or an error event.
 *
 * SSE event format:
 *   event: partial_image | completed | error
 *   data: { ... }
 *
 * Only OpenAI provider currently supports true streaming partial images.
 * Other providers fall back to a single completed event.
 */
aiImageRoutes.post('/generate-stream', async (c) => {
  const db = c.get('db');
  const storage = getStorageService(c.get('storage'));
  const user = c.get('user');

  try {
    const body = await c.req.json();
    const validatedBody = GenerateRequestSchema.parse(body);

    const isAvailable = await imageGenerationService.isAvailable(db);
    if (!isAvailable) {
      return c.json({ error: 'No image generation provider is available.' }, 503);
    }

    const profileResult = await resolveProfileSettings(db, validatedBody);
    if ('error' in profileResult) {
      return c.json({ error: profileResult.error }, 400);
    }

    const { profile, provider, model, size, quality, style, profileConfig } = profileResult;

    const { referenceImages, referenceImageUrls } = await loadReferenceImagesForRequest(
      db,
      storage,
      user,
      validatedBody
    );

    const worldbuildingContext = validatedBody.worldbuildingContext as
      WorldbuildingContext[] | undefined;

    const resolvedRequest: ResolvedImageRequest = {
      prompt: validatedBody.prompt,
      profileId: validatedBody.profileId,
      provider,
      model,
      n: validatedBody.n,
      size,
      quality,
      style,
      negativePrompt: validatedBody.negativePrompt,
      worldbuildingContext,
      referenceImages,
      options: profileConfig || undefined,
      usesAspectRatioOnly: profile.usesAspectRatioOnly,
    };

    // Return SSE stream
    return new Response(
      new ReadableStream({
        async start(controller) {
          const encoder = new TextEncoder();

          const send = (event: string, data: unknown) => {
            controller.enqueue(
              encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
            );
          };

          try {
            for await (const event of imageGenerationService.generateStream(db, resolvedRequest)) {
              send(event.type, event);

              if (event.type === 'completed') {
                await recordGenerationAudit(
                  db,
                  user,
                  profile,
                  validatedBody.prompt,
                  event.result,
                  referenceImageUrls
                );
              }
            }
          } catch (err: unknown) {
            const error = err instanceof Error ? err : new Error(String(err));
            aiImageLog.error('Stream error:', error);
            send('error', { type: 'error', error: error.message || 'Stream failed' });
          } finally {
            controller.close();
          }
        },
      }),
      {
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        },
      }
    );
  } catch (error: unknown) {
    const err = error instanceof Error ? error : new Error(String(error));
    aiImageLog.error('Error in generate-stream endpoint:', err);

    if (err.name === 'ZodError') {
      return c.json({ error: 'Invalid request body' }, 400);
    }
    return c.json({ error: err.message || 'Failed to start streaming generation' }, 503);
  }
});

// ============================================================================
// Default Models Route (text-to-image)
// ============================================================================

// Get default models for all text-to-image providers
// This is the single source of truth for model configurations
const defaultModelsRoute = createRoute({
  method: 'get',
  path: '/default-models',
  tags: ['AI Image Generation'],
  summary: 'Get default text-to-image models',
  description:
    'Get default model configurations for all text-to-image providers. This is the authoritative source of available models - frontend should use this instead of hardcoding model lists.',
  operationId: 'getDefaultTextToImageModels',
  responses: {
    200: {
      description: 'Default models for all providers',
      content: { 'application/json': { schema: DefaultTextToImageModelsResponseSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

aiImageRoutes.openapi(defaultModelsRoute, (c) => {
  // Return the default models from each provider
  // These are the built-in defaults that can be overridden via admin config
  return c.json(
    {
      providers: {
        openai: {
          name: 'OpenAI',
          models: DEFAULT_OPENAI_MODELS,
        },
        openrouter: {
          name: 'OpenRouter',
          models: [], // Models fetched dynamically from OpenRouter API
        },
        falai: {
          name: 'Fal.ai',
          models: DEFAULT_FALAI_MODELS,
        },
      },
    },
    200
  );
});

export default aiImageRoutes;
