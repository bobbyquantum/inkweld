import { type MatDialogConfig } from '@angular/material/dialog';
import {
  type AdminImageModelProfile,
  AdminImageModelProfileProvider,
  type ImageModelsResponse,
} from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { TEXT_TO_IMAGE_WORKFLOW } from '../../../../../testing/comfy-workflows';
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

/** A provider with fixed models. */
export const OpenAi: Story = {
  ...create,
  play: async () => {
    await chooseProvider('OpenAI Compatible');
    await userEvent.type(
      screen.getByTestId('profile-name-input'),
      'Quick sketches'
    );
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
    const [, , model] = await screen.findAllByRole('combobox');
    await userEvent.click(model);
    const option = await screen.findByRole('option', {
      name: /FLUX\.1 \[dev\]/,
    });
    // The list fades in.
    await waitFor(() => expect(option).toBeVisible());
  },
};

/** An existing profile, with its sizes and advanced settings. */
export const Edit: Story = {
  ...dialogStory(
    ImageProfileDialogComponent,
    opened({ mode: 'edit', profile: COVERS })
  ),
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
