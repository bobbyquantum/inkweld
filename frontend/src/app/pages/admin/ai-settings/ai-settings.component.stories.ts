import {
  type AdminImageModelProfile,
  AdminImageModelProfileProvider,
  type AdminListImageProviders200ResponseInner,
  type CustomSizesResponse,
  type DefaultTextToImageModelsResponse,
  type ImageModelsResponse,
  type ProvidersStatusResponse,
} from '@inkweld/index';
import { type ConfigValue } from '@services/admin/admin-config.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent, within } from 'storybook/test';

import {
  API_PENDING,
  apiError,
  type StoryRoutes,
} from '../../../../testing/stories/story-api';
import {
  storyApp,
  type StoryAppOptions,
} from '../../../../testing/stories/story-app';
import { AdminAiSettingsComponent } from './ai-settings.component';

/** What the server has stored, by key. API keys come back masked. */
const settings = (
  values: Record<string, string>
): Record<string, ConfigValue> =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      { key, value, source: 'database' },
    ])
  );

const profile = (
  id: string,
  name: string,
  changes: Partial<AdminImageModelProfile>
): AdminImageModelProfile => ({
  id,
  name,
  description: null,
  provider: AdminImageModelProfileProvider.Falai,
  modelId: 'fal-ai/flux/dev',
  enabled: true,
  supportsImageInput: false,
  supportsNegativePrompt: false,
  supportsCustomResolutions: false,
  usesAspectRatioOnly: false,
  supportedSizes: ['1024x1024', '1024x1536'],
  defaultSize: '1024x1024',
  sortOrder: 0,
  creditCost: 1,
  modelConfig: null,
  createdAt: '2026-04-01T10:00:00Z',
  updatedAt: '2026-04-01T10:00:00Z',
  ...changes,
});

const PROFILES: AdminImageModelProfile[] = [
  profile('profile-covers', 'Book covers', {
    description: 'Slow and detailed, in the shape of a paperback.',
    modelId: 'fal-ai/flux-pro/v1.1',
    supportsImageInput: true,
    supportsNegativePrompt: false,
  }),
  profile('profile-sketches', 'Quick sketches', {
    provider: AdminImageModelProfileProvider.Openrouter,
    modelId: 'black-forest-labs/flux.2-klein-9b-preview',
    usesAspectRatioOnly: true,
    supportedSizes: ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9', '21:9'],
    defaultSize: '1:1',
  }),
  profile('profile-old', 'Woodcuts (retired)', { enabled: false }),
];

const NO_MODELS: DefaultTextToImageModelsResponse = {
  providers: {
    openai: { name: 'OpenAI', models: [] },
    openrouter: { name: 'OpenRouter', models: [] },
    falai: { name: 'Fal.ai', models: [] },
  },
};

const SIZES: CustomSizesResponse = {
  sizes: [
    {
      id: 'paperback',
      name: 'Paperback cover',
      width: 1240,
      height: 1984,
      description: 'Five by eight inches',
    },
    { id: 'banner', name: 'Newsletter banner', width: 1600, height: 600 },
  ],
};

const adminApp = (
  api: StoryRoutes = {},
  features: StoryAppOptions['features'] = {}
) =>
  storyApp({
    mode: 'server',
    user: { isAdmin: true },
    features,
    api: {
      'GET /api/v1/admin/config': settings({
        AI_IMAGE_ENABLED: 'true',
        AI_FALAI_API_KEY: '********',
      }),
      'GET /api/v1/ai/image/default-models': NO_MODELS,
      'GET /api/v1/ai/image/custom-sizes': SIZES,
      'GET /api/v1/ai/providers/status': {
        providers: [],
      } satisfies ProvidersStatusResponse,
      'GET /api/v1/admin/image-profiles': PROFILES,
      'GET /api/v1/admin/image-profiles/providers': [
        { id: 'falai', name: 'Fal.ai' },
        { id: 'openrouter', name: 'OpenRouter' },
      ] satisfies AdminListImageProviders200ResponseInner[],
      ...api,
    },
  });

const meta: Meta<AdminAiSettingsComponent> = {
  title: 'Admin/AI Image Settings',
  component: AdminAiSettingsComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<AdminAiSettingsComponent>;

/** Three image profiles, one switched off, and two sizes of the server's own. */
export const Default: Story = { decorators: [adminApp()] };

/** OpenAI has switched off the model of the first profile. */
export const ModelGone: Story = {
  decorators: [
    adminApp({
      'GET /api/v1/admin/image-profiles': [
        profile('profile-gone', 'Posters', {
          provider: AdminImageModelProfileProvider.Openai,
          modelId: 'gpt-image-1',
          description: 'Bold colours, few details.',
        }),
        profile('profile-current', 'Quick sketches', {
          provider: AdminImageModelProfileProvider.Openai,
          modelId: 'gpt-image-2.6-flare',
        }),
      ],
      'GET /api/v1/ai/providers/openai/image-models': {
        cached: false,
        models: [
          {
            id: 'gpt-image-2.6-flare',
            name: 'gpt-image-2.6-flare',
            provider: 'openai',
          },
        ],
      } satisfies ImageModelsResponse,
    }),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const gone = await canvas.findByTestId('profile-item-profile-gone');
    await expect(
      await within(gone).findByTestId('profile-model-missing')
    ).toBeVisible();
    await expect(canvas.getAllByTestId('profile-model-missing')).toHaveLength(
      1
    );
  },
};

/** The profiles on a phone. */
export const Phone: Story = {
  ...Default,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** Image generation is on, but there is no profile or size yet. */
export const NoProfiles: Story = {
  decorators: [
    adminApp({
      'GET /api/v1/admin/image-profiles': [],
      'GET /api/v1/ai/image/custom-sizes': {
        sizes: [],
      } satisfies CustomSizesResponse,
    }),
  ],
};

/** The form for a new size. */
export const AddSize: Story = {
  ...NoProfiles,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole('button', { name: /add.*size/i })
    );
    await expect(
      await canvas.findByRole('button', { name: /cancel/i })
    ).toBeInTheDocument();
  },
};

/** Image generation is off, so there is nothing else to set. */
export const TurnedOff: Story = {
  decorators: [adminApp({ 'GET /api/v1/admin/config': settings({}) })],
};

/** The kill switch in the server's environment overrides this page. */
export const KillSwitch: Story = {
  decorators: [
    adminApp({}, { aiKillSwitch: true, aiKillSwitchLockedByEnv: true }),
  ],
};

/** Waiting for the server. */
export const Loading: Story = {
  decorators: [adminApp({ 'GET /api/v1/admin/config': API_PENDING })],
};

/** The settings are there, the profiles could not be loaded. */
export const ProfilesError: Story = {
  decorators: [adminApp({ 'GET /api/v1/admin/image-profiles': apiError(500) })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByTestId('profiles-retry')).toBeVisible();
    await expect(
      canvas.queryByTestId('profiles-empty-state')
    ).not.toBeInTheDocument();
  },
};

/** The settings could not be loaded. */
export const LoadError: Story = {
  decorators: [adminApp({ 'GET /api/v1/admin/config': apiError(500) })],
};
