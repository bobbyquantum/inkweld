import {
  type DefaultTextModelsResponse,
  type OpenaiCompatibleModelsResponse,
  type OpenRouterModelsResponse,
  TextProviderType,
} from '@inkweld/index';
import { type ConfigValue } from '@services/admin/admin-config.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, waitFor, within } from 'storybook/test';

import {
  API_PENDING,
  apiError,
  type StoryRoutes,
} from '../../../../testing/stories/story-api';
import {
  storyApp,
  type StoryAppOptions,
} from '../../../../testing/stories/story-app';
import { AdminAiTextSettingsComponent } from './ai-text-settings.component';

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

const NO_MODELS: DefaultTextModelsResponse = {
  providers: {
    openai: { name: 'OpenAI', models: [] },
    openrouter: { name: 'OpenRouter', models: [] },
    anthropic: { name: 'Anthropic', models: [] },
  },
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
        AI_TEXT_ENABLED: 'true',
        AI_TEXT_DEFAULT_PROVIDER: 'openrouter',
        AI_OPENROUTER_API_KEY: '********',
        AI_TEXT_LINT_MODEL: 'mistralai/mistral-small',
        AI_TEXT_LINT_PROMPT:
          'Point out tense slips and repeated words. Leave dialect in dialogue alone.',
        AI_TEXT_IMAGE_PROMPT_MODEL: 'meta-llama/llama-3.3-70b-instruct',
      }),
      'GET /api/v1/ai/text/default-models': NO_MODELS,
      'GET /api/v1/ai/providers/openrouter/models': {
        cached: false,
        models: [
          { id: 'mistralai/mistral-small', name: 'Mistral Small' },
          {
            id: 'meta-llama/llama-3.3-70b-instruct',
            name: 'Llama 3.3 70B Instruct',
          },
        ],
      } satisfies OpenRouterModelsResponse,
      'GET /api/v1/ai/providers/openai/models': {
        cached: false,
        models: [],
      } satisfies OpenaiCompatibleModelsResponse,
      ...api,
    },
  });

const meta: Meta<AdminAiTextSettingsComponent> = {
  title: 'Admin/AI Text Settings',
  component: AdminAiTextSettingsComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<AdminAiTextSettingsComponent>;

/** Models picked for the writing check and for image prompts. */
export const Default: Story = { decorators: [adminApp()] };

/** The same settings on a phone. */
export const Phone: Story = {
  ...Default,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** The model that was picked is gone: Anthropic has withdrawn it. */
export const WithdrawnModel: Story = {
  decorators: [
    adminApp({
      'GET /api/v1/admin/config': settings({
        AI_TEXT_ENABLED: 'true',
        AI_TEXT_DEFAULT_PROVIDER: 'anthropic',
        AI_ANTHROPIC_API_KEY: '********',
        AI_TEXT_LINT_MODEL: 'claude-sonnet-4-20250514',
      }),
      'GET /api/v1/ai/text/default-models': {
        providers: {
          ...NO_MODELS.providers,
          anthropic: {
            name: 'Anthropic',
            models: [
              {
                id: 'claude-haiku-5-5',
                name: 'Claude Haiku 5.5',
                provider: TextProviderType.Anthropic,
                maxTokens: 1000000,
              },
              {
                id: 'claude-sonnet-5-6',
                name: 'Claude Sonnet 5.6',
                provider: TextProviderType.Anthropic,
                maxTokens: 1000000,
              },
            ],
          },
        },
      } satisfies DefaultTextModelsResponse,
    }),
  ],
  play: async ({ canvas, userEvent }) => {
    const [, lintModel] = await canvas.findAllByRole('combobox');
    await expect(lintModel).toHaveTextContent('claude-sonnet-4-20250514');
    await userEvent.click(lintModel);
  },
};

/** The default provider may not get any text: AI Providers has it switched off. */
export const ProviderSwitchedOff: Story = {
  decorators: [
    adminApp({
      'GET /api/v1/admin/config': settings({
        AI_TEXT_ENABLED: 'true',
        AI_TEXT_DEFAULT_PROVIDER: 'openrouter',
        AI_OPENROUTER_API_KEY: '********',
        AI_TEXT_OPENROUTER_ENABLED: 'false',
      }),
    }),
  ],
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByTestId('ai-text-provider-problem')
    ).toHaveTextContent('OpenRouter is switched off for text');
  },
};

/** What the server has stored for an Ollama on another machine. */
const OWN_SERVER = settings({
  AI_TEXT_ENABLED: 'true',
  AI_TEXT_DEFAULT_PROVIDER: 'openai',
  AI_OPENAI_API_KEY: '********',
  AI_OPENAI_ENDPOINT: 'http://ollama:11434/v1',
  AI_TEXT_LINT_MODEL: 'llama3.1:8b',
});

/** The administrator's own AI server gives no answer. */
export const OwnServerSilent: Story = {
  decorators: [
    adminApp({
      'GET /api/v1/admin/config': OWN_SERVER,
      'GET /api/v1/ai/providers/openai/models': apiError(
        502,
        'The server gave no answer within 5 seconds.'
      ),
    }),
  ],
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByTestId('ai-text-provider-problem')
    ).toHaveTextContent(
      'http://ollama:11434/v1. The server gave no answer within 5 seconds.'
    );
  },
};

/** The page can be used while a list of models is on its way. */
export const ListOnItsWay: Story = {
  decorators: [
    adminApp({
      'GET /api/v1/admin/config': OWN_SERVER,
      'GET /api/v1/ai/providers/openai/models': API_PENDING,
    }),
  ],
  play: async ({ canvas, userEvent }) => {
    const list = await canvas.findByTestId('lint-model-select');
    await userEvent.click(within(list).getByRole('combobox'));
    await waitFor(() =>
      expect(
        screen.getByRole('option', { name: 'Loading models...' })
      ).toBeVisible()
    );
  },
};

/** Switched on before any provider has a key, so no model can be picked. */
export const NoProviders: Story = {
  decorators: [
    adminApp({
      'GET /api/v1/admin/config': settings({ AI_TEXT_ENABLED: 'true' }),
    }),
  ],
};

/** Text generation is off, so there is nothing else to set. */
export const TurnedOff: Story = {
  decorators: [adminApp({ 'GET /api/v1/admin/config': settings({}) })],
};

/** The kill switch on the settings page overrides this one. */
export const KillSwitch: Story = {
  decorators: [adminApp({}, { aiKillSwitch: true })],
};

/** Waiting for the server. */
export const Loading: Story = {
  decorators: [adminApp({ 'GET /api/v1/admin/config': API_PENDING })],
};

/** The settings could not be loaded. */
export const LoadError: Story = {
  decorators: [adminApp({ 'GET /api/v1/admin/config': apiError(500) })],
};
