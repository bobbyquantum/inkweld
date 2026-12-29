import {
  type ProvidersStatusResponse,
  type ProviderStatus,
} from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent, within } from 'storybook/test';

import { API_PENDING, apiError } from '../../../../testing/stories/story-api';
import { storyApp } from '../../../../testing/stories/story-app';
import { AdminAiProvidersComponent } from './ai-providers.component';

/** The providers a server knows, none of them set up. */
const PROVIDERS: ProviderStatus[] = [
  {
    id: 'openai',
    name: 'OpenAI Compatible',
    description:
      'GPT models for text and image generation, or any OpenAI-compatible API (Ollama, Open WebUI, LM Studio, etc.)',
    supportsImages: true,
    supportsText: true,
    hasApiKey: false,
    requiresEndpoint: true,
    hasEndpoint: false,
    imageEnabled: false,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    description: 'One key for the models of many companies',
    supportsImages: true,
    supportsText: true,
    hasApiKey: false,
    imageEnabled: false,
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    description: 'Text generation',
    supportsImages: false,
    supportsText: true,
    hasApiKey: false,
  },
  {
    id: 'stable-diffusion',
    name: 'Stable Diffusion',
    description: 'Self-hosted Stable Diffusion (Automatic1111 API)',
    supportsImages: true,
    supportsText: false,
    hasApiKey: false,
    apiKeyOptional: true,
    requiresEndpoint: true,
    hasEndpoint: false,
    imageEnabled: false,
  },
  {
    id: 'comfyui',
    name: 'ComfyUI',
    description: 'Self-hosted ComfyUI, with your own workflows',
    supportsImages: true,
    supportsText: false,
    hasApiKey: false,
    apiKeyOptional: true,
    requiresEndpoint: true,
    hasEndpoint: false,
    imageEnabled: false,
  },
  {
    id: 'falai',
    name: 'Fal.ai',
    description: 'Fal.ai image generation (Flux, SDXL)',
    supportsImages: true,
    supportsText: false,
    hasApiKey: false,
    imageEnabled: false,
  },
  {
    id: 'workersai',
    name: 'Cloudflare Workers AI',
    description:
      'Cloudflare AI models (Llama, Mistral, FLUX). Free tier: 10K neurons/day.',
    supportsImages: true,
    supportsText: true,
    hasApiKey: false,
    requiresAccountId: true,
    hasAccountId: false,
    imageEnabled: false,
  },
];

/** A few set up: one in use, one switched off, one missing its account ID. */
const SOME_CONFIGURED = PROVIDERS.map((provider): ProviderStatus => {
  switch (provider.id) {
    case 'comfyui':
      return { ...provider, hasEndpoint: true, imageEnabled: true };
    case 'openrouter':
      return { ...provider, hasApiKey: true, imageEnabled: true };
    case 'falai':
    case 'anthropic':
    case 'workersai':
      return { ...provider, hasApiKey: true };
    default:
      return provider;
  }
});

const withProviders = (answer: unknown) =>
  storyApp({
    mode: 'server',
    user: { isAdmin: true },
    api: { 'GET /api/v1/ai/providers/status': answer },
  });

const meta: Meta<AdminAiProvidersComponent> = {
  title: 'Admin/AI Providers',
  component: AdminAiProvidersComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<AdminAiProvidersComponent>;

/** Some providers with a key, some without. */
export const Default: Story = {
  decorators: [
    withProviders({
      providers: SOME_CONFIGURED,
    } satisfies ProvidersStatusResponse),
  ],
};

/** A server where nobody has added a key yet. */
export const NoneConfigured: Story = {
  decorators: [
    withProviders({ providers: PROVIDERS } satisfies ProvidersStatusResponse),
  ],
};

/** The cards on a phone. */
export const Phone: Story = {
  ...Default,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** Typing a key and an endpoint into their cards. */
export const Editing: Story = {
  ...NoneConfigured,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByTestId('ai-provider-add-key-openai')
    );
    await userEvent.type(
      await canvas.findByTestId('ai-provider-key-input'),
      'story-key'
    );
    await userEvent.click(
      canvas.getByTestId('ai-provider-add-endpoint-stable-diffusion')
    );
    await expect(canvas.getByTestId('ai-provider-key-save')).toBeEnabled();
    await expect(
      await canvas.findByTestId('ai-provider-endpoint-save')
    ).toBeDisabled();
  },
};

/** Waiting for the server. */
export const Loading: Story = { decorators: [withProviders(API_PENDING)] };

/** The providers could not be loaded. */
export const LoadError: Story = { decorators: [withProviders(apiError(500))] };
