import { type MatDialogConfig } from '@angular/material/dialog';
import {
  type AdminImageModelProfile,
  AdminImageModelProfileProvider,
  type DefaultTextToImageModelsResponseProvidersOpenai,
  type FalaiModelMetadata,
  FalaiModelMetadataSizeMode,
  FalaiModelMetadataStatus,
  type ImageModelsResponse,
  ImageProviderType,
} from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor, within } from 'storybook/test';

import { TEXT_TO_IMAGE_WORKFLOW } from '../../../../../testing/comfy-workflows';
import { apiError } from '../../../../../testing/stories/story-api';
import { storyApp } from '../../../../../testing/stories/story-app';
import { dialogStory } from '../../../../../testing/stories/story-dialog';
import {
  ImageProfileDialogComponent,
  type ImageProfileDialogData,
} from './image-profile-dialog.component';

const PROVIDERS: ImageProfileDialogData['providers'] = [
  { id: 'openai', name: 'OpenAI Compatible' },
  { id: 'openrouter', name: 'OpenRouter' },
  { id: 'falai', name: 'Fal.ai' },
  { id: 'stable-diffusion', name: 'Stable Diffusion' },
  { id: 'comfyui', name: 'ComfyUI' },
];

const COVERS: AdminImageModelProfile = {
  id: 'profile-covers',
  name: 'Book covers',
  description: 'Slow and detailed, in the shape of a paperback.',
  provider: AdminImageModelProfileProvider.Falai,
  modelId: 'fal-ai/flux-pro/v1.1',
  enabled: true,
  supportsImageInput: false,
  supportsNegativePrompt: false,
  supportsCustomResolutions: true,
  usesAspectRatioOnly: false,
  supportedSizes: ['1024x1536', '1024x1024', '832x1248'],
  defaultSize: '1024x1536',
  sortOrder: 1,
  creditCost: 4,
  modelConfig: { guidance_scale: 3.5, output_format: 'png' },
  createdAt: '2026-04-01T10:00:00Z',
  updatedAt: '2026-04-01T10:00:00Z',
};

const FAL_MODELS: ImageModelsResponse = {
  cached: false,
  models: [
    {
      id: 'fal-ai/flux/dev',
      name: 'FLUX.1 [dev]',
      description: 'Good all-round quality',
      provider: 'falai',
    },
    {
      id: 'fal-ai/flux-pro/v1.1',
      name: 'FLUX1.1 [pro]',
      description: 'Slower, with more detail',
      provider: 'falai',
    },
  ],
};

/** What Fal.ai says about `fal-ai/flux-pro/v1.1`. */
const FAL_METADATA: FalaiModelMetadata = {
  id: 'fal-ai/flux-pro/v1.1',
  name: 'FLUX1.1 [pro]',
  description: 'Slower, with more detail',
  category: 'text-to-image',
  status: FalaiModelMetadataStatus.Active,
  supportsImageInput: true,
  supportsCustomResolutions: true,
  supportedSizes: ['1024x1024', '1024x1536', '1536x1024'],
  supportedAspectRatios: [],
  supportedResolutions: [],
  sizeMode: FalaiModelMetadataSizeMode.Dimensions,
  usesAspectRatioOnly: false,
};

/** The models of OpenAI that Inkweld knows by name. */
const OPENAI_NAMED: DefaultTextToImageModelsResponseProvidersOpenai = {
  name: 'OpenAI',
  models: [
    ['gpt-image-2.6-flare', 'GPT Image 2.6 Flare', 'Fast and less expensive'],
    [
      'gpt-image-2.6-sunburst',
      'GPT Image 2.6 Sunburst',
      'For detailed pictures',
    ],
  ].map(([id, name, description]) => ({
    id,
    name,
    description,
    provider: ImageProviderType.Openai,
    supportedSizes: ['1024x1024', '1024x1536', '1536x1024', 'auto'],
    supportsQuality: true,
    supportsStyle: false,
    maxImages: 10,
  })),
};

/** The picture models that OpenAI lists itself. */
const OPENAI_LISTED: ImageModelsResponse = {
  cached: false,
  models: ['gpt-image-2', 'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'].map(
    id => ({ id, name: id, provider: 'openai' })
  ),
};

/** The picture models of an Open WebUI, by the connections they come from. */
const OPEN_WEBUI_MODELS: ImageModelsResponse = {
  cached: false,
  models: [
    {
      id: 'flux1-dev-fp8.safetensors',
      name: 'flux1-dev-fp8.safetensors',
      description: 'ComfyUI in the study',
      provider: 'openai',
      supportsImageInput: true,
    },
    {
      id: '0f0b7a1e-5c0e-4a5e-9f43-6c1d2b7c8e90:',
      name: 'AUTOMATIC1111',
      description: 'AUTOMATIC1111',
      provider: 'openai',
      supportsImageInput: false,
    },
  ],
};

/** What is installed in a Stable Diffusion WebUI. */
const WEBUI_MODELS: ImageModelsResponse = {
  cached: false,
  models: ['dreamshaper_8', 'juggernautXL_v9', 'sd_xl_base_1.0'].map(id => ({
    id,
    name: id,
    provider: 'stable-diffusion',
  })),
};

/** What the WebUI answers in the open story. */
let webUi: unknown;
/** What the OpenAI-compatible server answers in the open story. */
let openAi: unknown;

const opened = (
  data: Omit<ImageProfileDialogData, 'providers'>
): MatDialogConfig<ImageProfileDialogData> => ({
  width: '600px',
  data: { ...data, providers: PROVIDERS },
});

/** Pick a provider in the open dialog. */
async function chooseProvider(name: string): Promise<void> {
  await userEvent.click(await screen.findByTestId('profile-provider-select'));
  await userEvent.click(await screen.findByRole('option', { name }));
}

const meta: Meta = {
  title: 'Admin/Image Profile Dialog',
  beforeEach: () => {
    webUi = WEBUI_MODELS;
    openAi = OPENAI_LISTED;
  },
  decorators: [
    storyApp({
      mode: 'server',
      user: { isAdmin: true },
      api: {
        'GET /api/v1/ai/providers/falai/models': FAL_MODELS,
        'POST /api/v1/admin/image-profiles/comfyui/inspect': {
          choices: [],
          unknownNodes: [],
        },
        'GET /api/v1/ai/providers/falai/models/*/metadata': FAL_METADATA,
        'GET /api/v1/ai/providers/openai/image-models': () => openAi,
        'GET /api/v1/ai/providers/openrouter/image-models': apiError(
          400,
          'OpenRouter API key not configured'
        ),
        'GET /api/v1/ai/providers/stable-diffusion/models': () => webUi,
        'GET /api/v1/ai/image/default-models': {
          providers: { openai: OPENAI_NAMED },
        },
      },
    }),
  ],
};

export default meta;
type Story = StoryObj;

const create = dialogStory(
  ImageProfileDialogComponent,
  opened({ mode: 'create' })
);

/** A new profile. The rest depends on the provider picked. */
export const Create: Story = { ...create };

/** Models of OpenAI: those known by name first, then the others it lists. */
export const OpenAi: Story = {
  ...create,
  play: async () => {
    await chooseProvider('OpenAI Compatible');
    await userEvent.click(screen.getByTestId('profile-model-input'));
    const option = await screen.findByRole('option', { name: /Flare/ });
    await waitFor(() => expect(option).toBeVisible());
    const list = within(option.closest<HTMLElement>('[role="listbox"]')!);
    const listed = list.getAllByRole('option').map(o => o.textContent.trim());
    await expect(listed).toHaveLength(3);
    await expect(listed[2]).toBe('gpt-image-2');
  },
};

/** A model chosen from the list. The field shows its ID. */
export const OpenAiChosen: Story = {
  ...create,
  play: async context => {
    await OpenAi.play?.(context);
    await userEvent.click(await screen.findByRole('option', { name: /Flare/ }));
    await expect(screen.getByTestId('profile-model-input')).toHaveValue(
      'gpt-image-2.6-flare'
    );
    await expect(screen.getByTestId('profile-name-input')).toHaveValue(
      'GPT Image 2.6 Flare'
    );
    await expect(screen.getByTestId('profile-dialog-submit')).toBeEnabled();
  },
};

/** A model that the provider doesn't list can be typed. */
export const TypedModel: Story = {
  ...create,
  play: async context => {
    await OpenAi.play?.(context);
    await userEvent.type(
      screen.getByTestId('profile-model-input'),
      'gpt-image-9'
    );
    const hint = await screen.findByText(/Not in the provider's list/);
    await waitFor(() => expect(hint).toBeVisible());
  },
};

/** An Open WebUI says where its models come from and which take images. */
export const OpenWebUi: Story = {
  beforeEach: () => {
    openAi = OPEN_WEBUI_MODELS;
  },
  ...dialogStory(
    ImageProfileDialogComponent,
    opened({
      mode: 'create',
      ownServers: { openai: 'http://192.168.1.20:3000/api/v1' },
    })
  ),
  play: async () => {
    await chooseProvider('OpenAI Compatible');
    await userEvent.click(screen.getByTestId('profile-model-input'));
    const option = await screen.findByRole('option', { name: /in the study/ });
    await waitFor(() => expect(option).toBeVisible());
    const list = within(option.closest<HTMLElement>('[role="listbox"]')!);
    await expect(list.getAllByRole('option')).toHaveLength(2);
  },
};

/** ComfyUI: a workflow, and the inputs Inkweld found in it. */
export const ComfyUi: Story = {
  ...create,
  play: async () => {
    await chooseProvider('ComfyUI');
    await userEvent.upload(
      await screen.findByTestId('workflow-file-input'),
      new File([JSON.stringify(TEXT_TO_IMAGE_WORKFLOW)], 'workflow.json', {
        type: 'application/json',
      })
    );
    await expect(
      await screen.findByTestId('workflow-node-count')
    ).toBeVisible();
  },
};

/** Picking a model from the provider's own list. */
export const BrowseModels: Story = {
  ...create,
  play: async () => {
    await chooseProvider('Fal.ai');
    await userEvent.click(await screen.findByTestId('profile-model-input'));
    const option = await screen.findByRole('option', {
      name: /FLUX\.1 \[dev\]/,
    });
    // The list fades in.
    await waitFor(() => expect(option).toBeVisible());
  },
};

/** What a model of Fal.ai takes is read when it's chosen: sizes and images. */
export const FalAiChosen: Story = {
  ...create,
  play: async context => {
    await BrowseModels.play?.(context);
    await userEvent.click(
      await screen.findByRole('option', { name: /FLUX1\.1 \[pro\]/ })
    );
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: 'Supports Image Input' })
      ).toBeChecked()
    );
    await expect(screen.getAllByTestId('profile-size-input')).toHaveLength(3);
  },
};

/** The models of a Stable Diffusion WebUI, after the one that is set there. */
export const StableDiffusion: Story = {
  ...create,
  play: async () => {
    await chooseProvider('Stable Diffusion');
    await userEvent.click(screen.getByTestId('profile-model-input'));
    const option = await screen.findByRole('option', { name: /dreamshaper/ });
    await waitFor(() => expect(option).toBeVisible());
    const list = within(option.closest<HTMLElement>('[role="listbox"]')!);
    const [first, ...others] = list.getAllByRole('option');
    await expect(first).toHaveTextContent(
      'The model that is set in your WebUI'
    );
    await expect(others).toHaveLength(3);
  },
};

/** A provider that isn't set up: the form says why there is no list. */
export const MissingList: Story = {
  ...create,
  play: async () => {
    await chooseProvider('OpenRouter');
    await expect(
      await screen.findByTestId('profile-list-problem')
    ).toHaveTextContent('OpenRouter API key not configured');
    await userEvent.click(screen.getByTestId('profile-model-input'));
    const hint = await screen.findByRole('option', {
      name: /You can type the ID of a model/,
    });
    await waitFor(() => expect(hint).toBeVisible());
  },
};

/** A WebUI that was started without its API. Its own model can be chosen. */
export const WebUiWithoutApi: Story = {
  beforeEach: () => {
    webUi = apiError(502, 'Stable Diffusion answered 404 Not Found.');
  },
  ...dialogStory(
    ImageProfileDialogComponent,
    opened({
      mode: 'create',
      ownServers: { 'stable-diffusion': 'http://192.168.1.20:7860' },
    })
  ),
  play: async () => {
    await chooseProvider('Stable Diffusion');
    const problem = await screen.findByTestId('profile-list-problem');
    await expect(problem).toHaveTextContent('http://192.168.1.20:7860');
    await expect(problem).toHaveTextContent('was started with --api');
  },
};

/** An existing profile, with its sizes and advanced settings. */
export const Edit: Story = {
  ...dialogStory(
    ImageProfileDialogComponent,
    opened({ mode: 'edit', profile: COVERS })
  ),
};

/** A size in a stored profile that neither the server nor writers can use. */
export const UnusableSize: Story = {
  ...dialogStory(
    ImageProfileDialogComponent,
    opened({
      mode: 'edit',
      profile: { ...COVERS, supportedSizes: ['1024x1536', 'square'] },
    })
  ),
  play: async () => {
    const error = await screen.findByText(
      'Write a size like 1024x1024, 16:9 or auto'
    );
    await waitFor(() => expect(error).toBeVisible());
  },
};

/** Pressing Create before filling anything in. */
export const MissingFields: Story = {
  ...create,
  play: async () => {
    const name = await screen.findByTestId('profile-name-input');
    await userEvent.click(name);
    await userEvent.tab();
    await expect(await screen.findByText('Name is required')).toBeVisible();
  },
};
