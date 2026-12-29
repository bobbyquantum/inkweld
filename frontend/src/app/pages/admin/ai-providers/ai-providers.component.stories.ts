import {
  type ProviderConnectionTest,
  ProviderConnectionTestProblem,
  ProviderSettingSource,
  type ProvidersStatusResponse,
  type ProviderStatus,
  ProviderStatusMissing,
  type SetProviderEndpointRequest,
  type SetTextEnabledRequest,
} from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import {
  API_PENDING,
  apiError,
  type StoryRequest,
} from '../../../../testing/stories/story-api';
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
    missing: [ProviderStatusMissing.ApiKey],
    requiresEndpoint: true,
    hasEndpoint: false,
    imageEnabled: false,
    textEnabled: false,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    description: 'One key for the models of many companies',
    supportsImages: true,
    supportsText: true,
    hasApiKey: false,
    missing: [ProviderStatusMissing.ApiKey],
    imageEnabled: false,
    textEnabled: false,
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    description: 'Text generation',
    supportsImages: false,
    supportsText: true,
    hasApiKey: false,
    missing: [ProviderStatusMissing.ApiKey],
    textEnabled: false,
  },
  {
    id: 'stable-diffusion',
    name: 'Stable Diffusion',
    description: 'Self-hosted Stable Diffusion (Automatic1111 API)',
    supportsImages: true,
    supportsText: false,
    hasApiKey: false,
    missing: [ProviderStatusMissing.Endpoint],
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
    missing: [ProviderStatusMissing.Endpoint],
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
    missing: [ProviderStatusMissing.ApiKey],
    imageEnabled: false,
  },
  {
    id: 'workersai',
    name: 'Cloudflare Workers AI',
    description:
      'Image models on Cloudflare (FLUX and others). Free tier: 10K neurons/day.',
    supportsImages: true,
    supportsText: false,
    hasApiKey: false,
    missing: [ProviderStatusMissing.ApiKey, ProviderStatusMissing.AccountId],
    requiresAccountId: true,
    hasAccountId: false,
    imageEnabled: false,
  },
];

const SAVED = {
  hasApiKey: true,
  apiKeySource: ProviderSettingSource.Database,
  missing: [],
};

/** A few set up: one in use, one switched off, one missing its account ID. */
const SOME_CONFIGURED = PROVIDERS.map((provider): ProviderStatus => {
  switch (provider.id) {
    case 'comfyui':
      return {
        ...provider,
        missing: [],
        hasEndpoint: true,
        endpoint: 'http://writing-room.home.arpa:8188',
        endpointSource: ProviderSettingSource.Database,
        imageEnabled: true,
      };
    case 'openrouter':
      return { ...provider, ...SAVED, imageEnabled: true, textEnabled: true };
    case 'falai':
    case 'anthropic':
      return { ...provider, ...SAVED };
    case 'workersai':
      return {
        ...provider,
        ...SAVED,
        missing: [ProviderStatusMissing.AccountId],
      };
    default:
      return provider;
  }
});

const OWN_SERVER = 'http://writing-room.home.arpa:11434/v1';

/** Two servers of one's own, with a key that the environment brings. */
const OWN_SERVERS = PROVIDERS.map((provider): ProviderStatus => {
  switch (provider.id) {
    case 'openai':
      return {
        ...provider,
        ...SAVED,
        apiKeySource: ProviderSettingSource.Environment,
        hasEndpoint: true,
        endpoint: OWN_SERVER,
        endpointSource: ProviderSettingSource.Database,
      };
    case 'stable-diffusion':
      return {
        ...provider,
        missing: [],
        hasEndpoint: true,
        endpoint: 'http://writing-room.home.arpa:7860',
        endpointSource: ProviderSettingSource.Environment,
        imageEnabled: true,
      };
    default:
      return provider;
  }
});

const withProviders = (answer: unknown, more: Record<string, unknown> = {}) =>
  storyApp({
    mode: 'server',
    user: { isAdmin: true },
    api: { 'GET /api/v1/ai/providers/status': answer, ...more },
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

/** Servers of one's own: their addresses, and a key of the environment. */
export const OwnServers: Story = {
  decorators: [
    withProviders({
      providers: OWN_SERVERS,
    } satisfies ProvidersStatusResponse),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const openai = within(await canvas.findByTestId('ai-provider-card-openai'));
    await expect(openai.getByText(OWN_SERVER)).toBeVisible();
    await expect(
      openai.getByText("Configured (from the server's environment)")
    ).toBeVisible();
    await expect(
      openai.queryByTestId('ai-provider-delete-key-openai')
    ).toBeNull();
  },
};

/** A server at home that a hosted Inkweld can't call: saved, and explained. */
export const ConnectionProblem: Story = {
  decorators: [
    withProviders(
      { providers: SOME_CONFIGURED } satisfies ProvidersStatusResponse,
      {
        'PUT /api/v1/ai/providers/comfyui/endpoint': { success: true },
        'POST /api/v1/ai/providers/comfyui/test': {
          ok: false,
          problem: ProviderConnectionTestProblem.NameFromCloudflare,
          status: 530,
        } satisfies ProviderConnectionTest,
        'POST /api/v1/ai/providers/openrouter/test': {
          ok: true,
        } satisfies ProviderConnectionTest,
      }
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByTestId('ai-provider-test-openrouter')
    );
    await userEvent.click(
      canvas.getByTestId('ai-provider-update-endpoint-comfyui')
    );
    await userEvent.click(
      await canvas.findByTestId('ai-provider-endpoint-save')
    );

    const comfyui = within(canvas.getByTestId('ai-provider-card-comfyui'));
    await expect(
      await comfyui.findByText(
        /runs on Cloudflare, which finds no public server/
      )
    ).toBeVisible();
    await expect(comfyui.queryByTestId('ai-provider-endpoint-edit')).toBeNull();
    await expect(
      within(canvas.getByTestId('ai-provider-connection-openrouter')).getByText(
        'Works'
      )
    ).toBeVisible();
  },
};

/** The address that the stand-in for the server holds in the next story. */
let savedAddress = OWN_SERVER;

/** The address of an own server goes when its field is emptied and saved. */
export const RemovingAnAddress: Story = {
  beforeEach: () => {
    savedAddress = OWN_SERVER;
  },
  decorators: [
    withProviders(
      () => ({
        providers: OWN_SERVERS.map(provider =>
          provider.id === 'openai'
            ? {
                ...provider,
                hasEndpoint: savedAddress !== '',
                endpoint: savedAddress || undefined,
              }
            : provider
        ),
      }),
      {
        'POST /api/v1/ai/providers/openai/test': { ok: true },
        'PUT /api/v1/ai/providers/openai/endpoint': ({
          body,
        }: StoryRequest) => {
          savedAddress = (body as SetProviderEndpointRequest).endpoint;
          return { success: true };
        },
      }
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByTestId('ai-provider-update-endpoint-openai')
    );
    const field = await canvas.findByTestId('ai-provider-endpoint-input');
    await expect(field).toHaveValue(OWN_SERVER);
    await userEvent.clear(field);
    await userEvent.click(canvas.getByTestId('ai-provider-endpoint-save'));

    const openai = within(canvas.getByTestId('ai-provider-card-openai'));
    await expect(
      await openai.findByTestId('ai-provider-endpoint-optional')
    ).toBeVisible();
    await expect(openai.queryByText(OWN_SERVER)).toBeNull();
  },
};

/** Whether texts may go to OpenRouter in the next story. */
let textAllowed = true;

/** Text is no longer sent to a provider, which still makes images. */
export const StoppingText: Story = {
  beforeEach: () => {
    textAllowed = true;
  },
  decorators: [
    withProviders(
      () => ({
        providers: SOME_CONFIGURED.map(provider =>
          provider.id === 'openrouter'
            ? { ...provider, textEnabled: textAllowed }
            : provider
        ),
      }),
      {
        'PUT /api/v1/ai/providers/openrouter/text-enabled': ({
          body,
        }: StoryRequest) => {
          textAllowed = (body as SetTextEnabledRequest).enabled;
          return { success: true };
        },
      }
    ),
  ],
  play: async ({ canvasElement }) => {
    const card = within(
      await within(canvasElement).findByTestId('ai-provider-card-openrouter')
    );
    const text = card.getByRole('switch', { name: 'OpenRouter: Use for text' });
    await expect(text).toBeChecked();
    await userEvent.click(text);

    await waitFor(() => expect(text).not.toBeChecked());
    await expect(
      card.getByRole('switch', { name: 'OpenRouter: Use for images' })
    ).toBeChecked();
  },
};

/** Waiting for the server. */
export const Loading: Story = { decorators: [withProviders(API_PENDING)] };

/** The providers could not be loaded. */
export const LoadError: Story = { decorators: [withProviders(apiError(500))] };
