import { type Route } from '@playwright/test';

import { mockApi } from './index';

/**
 * AI Image Generation handler for mock API
 * Handles image generation status, models, and generation requests
 */
export function setupAiImageHandlers(): void {
  // GET /api/v1/ai/providers/status - Providers status for admin page
  mockApi.addHandler('**/api/v1/ai/providers/status', async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        providers: [
          {
            id: 'openai',
            name: 'OpenAI',
            description:
              'Images and text, also from a server with the same API',
            hasApiKey: true,
            supportsImages: true,
            supportsText: true,
            imageEnabled: true,
            textEnabled: true,
          },
          {
            id: 'openrouter',
            name: 'OpenRouter',
            description: 'One key for the models of many companies',
            hasApiKey: true,
            supportsImages: true,
            supportsText: true,
            imageEnabled: true,
            textEnabled: true,
          },
          {
            id: 'falai',
            name: 'Fal.ai',
            description: 'Many models for images',
            hasApiKey: false,
            missing: ['apiKey'],
            supportsImages: true,
            supportsText: false,
            imageEnabled: false,
          },
        ],
      }),
    });
  });

  // GET /api/v1/ai/image/default-models - Get default image models
  mockApi.addHandler(
    '**/api/v1/ai/image/default-models',
    async (route: Route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          providers: {
            openai: {
              name: 'OpenAI',
              models: [
                {
                  id: 'gpt-image-2.6-flare',
                  name: 'GPT Image 2.6 Flare',
                  provider: 'openai',
                  supportedSizes: [
                    '1024x1024',
                    '1024x1536',
                    '1536x1024',
                    'auto',
                  ],
                  supportsQuality: true,
                  supportsStyle: false,
                  maxImages: 1,
                  description: 'Fast and less expensive, for trying things out',
                },
              ],
            },
            openrouter: {
              name: 'OpenRouter',
              models: [
                {
                  id: 'black-forest-labs/flux-1.1-pro',
                  name: 'FLUX 1.1 Pro',
                  provider: 'openrouter',
                  supportedSizes: ['1024x1024', '1024x1792', '1792x1024'],
                  supportsQuality: false,
                  supportsStyle: false,
                  maxImages: 1,
                  description:
                    'High-quality image generation by Black Forest Labs',
                },
              ],
            },
            falai: { name: 'Fal.ai', models: [] },
          },
        }),
      });
    }
  );

  // GET /api/v1/ai/image/custom-sizes - Get custom image sizes
  mockApi.addHandler(
    '**/api/v1/ai/image/custom-sizes',
    async (route: Route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sizes: [],
        }),
      });
    }
  );

  // GET /api/v1/ai/image/status - Image generation status
  mockApi.addHandler('**/api/v1/ai/image/status', async (route: Route) => {
    // Return data matching ImageGenerationStatus type
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        available: true,
        defaultProvider: 'openai',
        providers: [
          {
            type: 'openai',
            name: 'OpenAI',
            enabled: true,
            available: true,
            models: [
              {
                id: 'gpt-image-2.6-flare',
                name: 'GPT Image 2.6 Flare',
                provider: 'openai',
                supportedSizes: ['1024x1024', '1024x1536', '1536x1024', 'auto'],
                supportsQuality: true,
                supportsStyle: false,
                maxImages: 1,
                description: 'Fast and less expensive, for trying things out',
              },
              {
                id: 'gpt-image-2.6-sunburst',
                name: 'GPT Image 2.6 Sunburst',
                provider: 'openai',
                supportedSizes: ['1024x1024', '1024x1536', '1536x1024', 'auto'],
                supportsQuality: true,
                supportsStyle: false,
                maxImages: 1,
                description: 'For detailed pictures',
              },
            ],
          },
          {
            type: 'openrouter',
            name: 'OpenRouter',
            enabled: true,
            available: true,
            models: [
              {
                id: 'black-forest-labs/flux-1.1-pro',
                name: 'FLUX 1.1 Pro',
                provider: 'openrouter',
                supportedSizes: ['1024x1024', '1024x1792', '1792x1024'],
                supportsQuality: false,
                supportsStyle: false,
                maxImages: 1,
                description:
                  'High-quality image generation by Black Forest Labs',
              },
              {
                id: 'black-forest-labs/flux.2-flex',
                name: 'FLUX 2 Flex',
                provider: 'openrouter',
                supportedSizes: ['1024x1024', '1024x1792', '1792x1024'],
                supportsQuality: false,
                supportsStyle: false,
                maxImages: 1,
                description: 'Flexible FLUX model with fast generation',
              },
              {
                id: 'google/gemini-2.5-flash-image',
                name: 'Gemini 2.5 Flash Image',
                provider: 'openrouter',
                supportedSizes: ['1024x1024'],
                supportsQuality: false,
                supportsStyle: false,
                maxImages: 1,
                description: 'Google Gemini 2.5 Flash with image generation',
              },
              {
                id: 'google/gemini-3-pro-image-preview',
                name: 'Gemini 3 Pro Image (Preview)',
                provider: 'openrouter',
                supportedSizes: ['1024x1024'],
                supportsQuality: false,
                supportsStyle: false,
                maxImages: 1,
                description: 'Google Gemini 3 Pro image generation preview',
              },
            ],
          },
          {
            type: 'stable-diffusion',
            name: 'Stable Diffusion',
            enabled: false,
            available: false,
            models: [],
          },
        ],
      }),
    });
  });

  // GET /api/v1/ai/image/models/:provider - Get models for provider
  mockApi.addHandler('**/api/v1/ai/image/models/**', async (route: Route) => {
    const url = new URL(route.request().url());
    const pathParts = url.pathname.split('/');
    const provider = pathParts[pathParts.length - 1];

    interface ImageModelInfo {
      id: string;
      name: string;
      provider: string;
      supportedSizes: string[];
      supportsQuality: boolean;
      supportsStyle: boolean;
      maxImages: number;
      description?: string;
    }

    let models: ImageModelInfo[];

    switch (provider) {
      case 'openai':
        models = [
          {
            id: 'gpt-image-2.6-flare',
            name: 'GPT Image 2.6 Flare',
            provider: 'openai',
            supportedSizes: ['1024x1024', '1024x1536', '1536x1024', 'auto'],
            supportsQuality: true,
            supportsStyle: false,
            maxImages: 1,
            description: 'Fast and less expensive, for trying things out',
          },
          {
            id: 'gpt-image-2.6-sunburst',
            name: 'GPT Image 2.6 Sunburst',
            provider: 'openai',
            supportedSizes: ['1024x1024', '1024x1536', '1536x1024', 'auto'],
            supportsQuality: true,
            supportsStyle: false,
            maxImages: 1,
            description: 'For detailed pictures',
          },
        ];
        break;
      case 'openrouter':
        models = [
          {
            id: 'black-forest-labs/flux-1.1-pro',
            name: 'FLUX 1.1 Pro',
            provider: 'openrouter',
            supportedSizes: ['1024x1024', '1024x1792', '1792x1024'],
            supportsQuality: false,
            supportsStyle: false,
            maxImages: 1,
            description: 'High-quality image generation by Black Forest Labs',
          },
          {
            id: 'black-forest-labs/flux.2-flex',
            name: 'FLUX 2 Flex',
            provider: 'openrouter',
            supportedSizes: ['1024x1024', '1024x1792', '1792x1024'],
            supportsQuality: false,
            supportsStyle: false,
            maxImages: 1,
            description: 'Flexible FLUX model with fast generation',
          },
          {
            id: 'black-forest-labs/flux.2-pro',
            name: 'FLUX 2 Pro',
            provider: 'openrouter',
            supportedSizes: ['1024x1024', '1024x1792', '1792x1024'],
            supportsQuality: false,
            supportsStyle: false,
            maxImages: 1,
            description: 'High end FLUX model with fast generation',
          },
          {
            id: 'black-forest-labs/flux.2-max',
            name: 'FLUX 2 Max',
            provider: 'openrouter',
            supportedSizes: ['1024x1024', '1024x1792', '1792x1024'],
            supportsQuality: false,
            supportsStyle: false,
            maxImages: 1,
            description: 'Top tier FLUX model with fast generation',
          },
          {
            id: 'google/gemini-2.5-flash-image',
            name: 'Gemini 2.5 Flash Image',
            provider: 'openrouter',
            supportedSizes: ['1024x1024'],
            supportsQuality: false,
            supportsStyle: false,
            maxImages: 1,
            description: 'Google Gemini 2.5 Flash with image generation',
          },
          {
            id: 'google/gemini-3-pro-image-preview',
            name: 'Gemini 3 Pro Image (Preview)',
            provider: 'openrouter',
            supportedSizes: ['1024x1024'],
            supportsQuality: false,
            supportsStyle: false,
            maxImages: 1,
            description: 'Google Gemini 3 Pro image generation preview',
          },
        ];
        break;
      default:
        models = [];
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ models }),
    });
  });

  // GET /api/v1/ai/image-profiles - List user-facing profiles
  mockApi.addHandler('**/api/v1/ai/image-profiles', async (route: Route) => {
    const method = route.request().method();
    if (method !== 'GET') {
      await route.continue();
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      // Mirrors PublicImageModelProfile: the generation dialog drops any
      // profile whose `provider` is not an enabled provider in /ai/image/status.
      body: JSON.stringify([
        {
          id: 'profile-1',
          name: 'GPT Image 2.6 Flare',
          description: 'Fast GPT-based image generation',
          provider: 'openai',
          modelId: 'gpt-image-2.6-flare',
          enabled: true,
          supportsImageInput: true,
          supportsNegativePrompt: false,
          supportsCustomResolutions: false,
          usesAspectRatioOnly: false,
          supportedSizes: ['1024x1024', '1024x1536', '1536x1024', 'auto'],
          defaultSize: '1024x1024',
          sortOrder: 0,
          creditCost: 1,
        },
        {
          id: 'profile-2',
          name: 'FLUX Pro',
          description: 'High quality FLUX model',
          provider: 'openrouter',
          modelId: 'black-forest-labs/flux-1.1-pro',
          enabled: true,
          supportsImageInput: false,
          supportsNegativePrompt: false,
          supportsCustomResolutions: true,
          usesAspectRatioOnly: false,
          supportedSizes: ['1024x1024', '1024x1792', '1792x1024'],
          defaultSize: '1024x1024',
          sortOrder: 1,
          creditCost: 1,
        },
      ]),
    });
  });

  // PATCH/DELETE /api/v1/admin/image-profiles/:id - Update/delete profile
  mockApi.addHandler(
    '**/api/v1/admin/image-profiles/*',
    async (route: Route) => {
      const method = route.request().method();
      const url = route.request().url();

      // Don't match the base profiles endpoint or providers
      if (
        url.endsWith('/image-profiles') ||
        url.endsWith('/image-profiles/') ||
        url.includes('/providers')
      ) {
        await route.continue();
        return;
      }

      if (method === 'PATCH') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'profile-1',
            name: 'Updated Profile',
            description: 'Updated description',
            provider: 'openai',
            modelId: 'gpt-image-2.6-flare',
            enabled: true,
            sortOrder: 0,
            supportedSizes: ['1024x1024'],
            supportsImageInput: true,
            supportsNegativePrompt: false,
            supportsQuality: true,
            supportsStyle: false,
            supportsCustomResolutions: false,
            createdAt: '2024-01-01T00:00:00.000Z',
            updatedAt: new Date().toISOString(),
          }),
        });
      } else if (method === 'DELETE') {
        await route.fulfill({
          status: 204,
          contentType: 'application/json',
          body: '',
        });
      } else {
        await route.continue();
      }
    }
  );

  // GET /api/v1/admin/image-profiles/providers - Providers for profile creation
  // (the real endpoint returns a bare `{ id, name }[]`)
  mockApi.addHandler(
    '**/api/v1/admin/image-profiles/providers',
    async (route: Route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          { id: 'openai', name: 'OpenAI' },
          { id: 'openrouter', name: 'OpenRouter' },
          { id: 'falai', name: 'Fal.ai' },
        ]),
      });
    }
  );

  // GET /api/v1/admin/image-profiles - Admin list of profiles
  mockApi.addHandler('**/api/v1/admin/image-profiles', async (route: Route) => {
    const method = route.request().method();
    if (method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 'profile-1',
            name: 'GPT Image 2.6 Flare',
            description: 'Fast GPT-based image generation',
            provider: 'openai',
            modelId: 'gpt-image-2.6-flare',
            enabled: true,
            sortOrder: 0,
            supportedSizes: ['1024x1024', '1024x1536', '1536x1024', 'auto'],
            supportsImageInput: true,
            supportsNegativePrompt: false,
            supportsQuality: true,
            supportsStyle: false,
            supportsCustomResolutions: false,
            createdAt: '2024-01-01T00:00:00.000Z',
            updatedAt: '2024-01-01T00:00:00.000Z',
          },
          {
            id: 'profile-2',
            name: 'FLUX Pro',
            description: 'High quality FLUX model via OpenRouter',
            provider: 'openrouter',
            modelId: 'black-forest-labs/flux-1.1-pro',
            enabled: true,
            sortOrder: 1,
            supportedSizes: ['1024x1024', '1024x1792', '1792x1024'],
            supportsImageInput: false,
            supportsNegativePrompt: false,
            supportsQuality: false,
            supportsStyle: false,
            supportsCustomResolutions: true,
            createdAt: '2024-01-01T00:00:00.000Z',
            updatedAt: '2024-01-01T00:00:00.000Z',
          },
          {
            id: 'profile-3',
            name: 'Gemini Image',
            description: 'Google Gemini image generation (disabled)',
            provider: 'openrouter',
            modelId: 'google/gemini-2.5-flash-image',
            enabled: false,
            sortOrder: 2,
            supportedSizes: ['1024x1024'],
            supportsImageInput: false,
            supportsNegativePrompt: false,
            supportsQuality: false,
            supportsStyle: false,
            supportsCustomResolutions: false,
            createdAt: '2024-01-01T00:00:00.000Z',
            updatedAt: '2024-01-01T00:00:00.000Z',
          },
        ]),
      });
    } else if (method === 'POST') {
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'profile-new',
          name: 'New Profile',
          description: 'A newly created profile',
          provider: 'openai',
          modelId: 'gpt-image-2.6-flare',
          enabled: true,
          sortOrder: 3,
          supportedSizes: ['1024x1024'],
          supportsImageInput: false,
          supportsNegativePrompt: false,
          supportsQuality: false,
          supportsStyle: false,
          supportsCustomResolutions: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
      });
    } else {
      await route.continue();
    }
  });

  // POST /api/v1/ai/image/generate - Generate image
  mockApi.addHandler('**/api/v1/ai/image/generate', async (route: Route) => {
    const request = route.request();
    const method = request.method();

    if (method !== 'POST') {
      await route.continue();
      return;
    }

    // Parse request body
    let body: {
      prompt: string;
      provider?: string;
      model?: string;
      n?: number;
      size?: string;
    } = { prompt: '' };

    try {
      const postData = request.postData();
      if (postData) {
        body = JSON.parse(postData) as typeof body;
      }
    } catch {
      // Ignore parse errors
    }

    const prompt = body.prompt || 'A beautiful image';
    const provider = body.provider || 'openai';
    const model =
      body.model ||
      (provider === 'openai' ? 'gpt-image-2.6-flare' : 'flux-schnell');
    const n = body.n || 1;

    // Generate mock image data (1x1 pixel placeholder PNG in base64)
    // This is a tiny valid PNG that can be displayed
    const mockImageBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    // Generate n images
    const images = [];
    for (let i = 0; i < n; i++) {
      images.push({
        b64Json: mockImageBase64,
        revisedPrompt: `Generated image ${i + 1} for: ${prompt}`,
      });
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        created: Math.floor(Date.now() / 1000),
        data: images,
        provider,
        model,
        request: {
          prompt,
          n,
          size: body.size || '1024x1024',
        },
      }),
    });
  });
}
