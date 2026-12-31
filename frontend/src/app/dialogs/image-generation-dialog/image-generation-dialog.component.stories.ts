import { inject } from '@angular/core';
import {
  type ImageGenerateResponse,
  type ImageGenerationStatus,
  ImageProviderType,
  type PublicImageModelProfile,
  PublicImageModelProfileProvider,
} from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, spyOn, userEvent, waitFor } from 'storybook/test';

import {
  API_PENDING,
  apiError,
  type StoryRoutes,
} from '../../../testing/stories/story-api';
import { type StoryAppOptions } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import { LocalStorageService } from '../../services/local/local-storage.service';
import {
  ImageGenerationDialogComponent,
  type ImageGenerationDialogData,
} from './image-generation-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Image Generation',
};

export default meta;
type Story = StoryObj;

const STATUS: ImageGenerationStatus = {
  available: true,
  providers: [
    {
      type: ImageProviderType.Openai,
      name: 'OpenAI',
      available: true,
      enabled: true,
      models: [],
    },
    {
      type: ImageProviderType.Falai,
      name: 'Fal.ai',
      available: true,
      enabled: true,
      models: [],
    },
  ],
};

const PAINTERLY: PublicImageModelProfile = {
  id: 'profile-painterly',
  name: 'Painterly',
  description: 'Oil and watercolour looks',
  provider: PublicImageModelProfileProvider.Falai,
  modelId: 'painterly-v2',
  enabled: true,
  supportsImageInput: true,
  supportsNegativePrompt: false,
  supportsCustomResolutions: false,
  usesAspectRatioOnly: false,
  supportedSizes: null,
  defaultSize: null,
  sortOrder: 0,
  creditCost: 1,
};

const PHOTOGRAPHIC: PublicImageModelProfile = {
  ...PAINTERLY,
  id: 'profile-photographic',
  name: 'Photographic',
  description: 'Realistic scenes with film grain',
  provider: PublicImageModelProfileProvider.Openai,
  modelId: 'photographic-v1',
  supportsImageInput: false,
  supportsNegativePrompt: false,
};

const PROMPT =
  'Elara Nightwhisper at the edge of Thornwood Forest at dusk, silver hair, a lantern in her hand, painted in soft watercolour.';

const GENERATED: ImageGenerateResponse = {
  created: 0,
  provider: ImageProviderType.Falai,
  model: 'painterly-v2',
  request: { prompt: PROMPT },
  data: ['elara', 'mira', 'thornwood', 'silverhollow'].map((name, index) => ({
    index,
    url: `assets/project-templates/worldbuilding-demo/media/${name}.jpg`,
  })),
};

/** A server without a text model. Admins and roles exist only on servers. */
const NO_TEXT_AI: StoryAppOptions = {
  mode: 'server',
  aiAllowed: true,
  features: { aiImagePrompt: false },
  // Story projects need a local profile.
  project: undefined,
};

/** The dialog in the demo world, on a server that answers with `api`. */
function generation(
  api: StoryRoutes = {},
  data: ImageGenerationDialogData = { prompt: PROMPT },
  app: StoryAppOptions = {}
): Story {
  return dialogStory(
    ImageGenerationDialogComponent,
    {
      data,
      width: '700px',
      maxWidth: '95vw',
      maxHeight: '90vh',
    },
    {
      project: 'worldbuilding-demo',
      ...app,
      api: {
        'GET /api/v1/ai/image/status': STATUS,
        'GET /api/v1/ai/image/custom-sizes': { sizes: [] },
        'GET /api/v1/ai/image-profiles': [PAINTERLY, PHOTOGRAPHIC],
        ...api,
      },
    }
  );
}

/** Goes to the prompt, and waits until the stepper really shows that step. */
const openPrompt = async () => {
  const next = await screen.findByTestId('image-gen-next-button');
  await userEvent.click(next);
  await waitFor(() => expect(next).not.toBeVisible());
};

const startGenerating = async () => {
  await openPrompt();
  await userEvent.click(await screen.findByTestId('image-gen-generate-button'));
};

/** First: which elements of the world the picture is about. */
export const ChooseContext: Story = {
  ...generation({}, { selectedElementIds: ['char-elara', 'loc-thornwood'] }),
  play: async () => {
    await expect(
      await screen.findAllByText('Thornwood Forest')
    ).not.toHaveLength(0);
  },
};

/** Then the prompt, written from the project's title for a cover. */
export const CoverPrompt: Story = {
  ...generation({}, { forCover: true }),
  play: async () => {
    await openPrompt();
    await expect(
      await screen.findByTestId('image-gen-prompt-input')
    ).toHaveValue(
      'Generate a front cover image for "Worldbuilding (Demo)". Create an evocative, visually striking book cover that captures the essence of the story.'
    );
  },
};

/** Or from what is filled in about the chosen elements. */
export const PromptFromElement: Story = {
  ...generation({}, { selectedElementIds: ['char-elara'] }),
  play: async () => {
    await openPrompt();
    await waitFor(() =>
      expect(
        screen.getByTestId<HTMLTextAreaElement>('image-gen-prompt-input').value
      ).toMatch(
        /^Elara Nightwhisper\n(.*\n)+Eye Color: Violet with silver flecks\n/
      )
    );
  },
};

/** A text that somebody changed stays when they choose something else. */
export const ChangedPrompt: Story = {
  ...PromptFromElement,
  play: async context => {
    await PromptFromElement.play?.(context);
    const prompt = await screen.findByTestId('image-gen-prompt-input');
    await userEvent.clear(prompt);
    await userEvent.type(prompt, 'Elara reads by candlelight');

    await userEvent.click(await screen.findByTestId('image-gen-back-button'));
    await userEvent.click(await screen.findByRole('switch', { name: /data/i }));
    await openPrompt();

    await expect(
      await screen.findByTestId('image-gen-prompt-input')
    ).toHaveValue('Elara reads by candlelight');
    const note = await screen.findByText(
      'This was written before you chose these elements.'
    );
    await waitFor(() => expect(note).toBeVisible());
  },
};

/** Not every model can use the picture of a character. */
export const ReferenceLeftOut: Story = {
  ...generation({}, { selectedElementIds: ['char-elara'] }),
  play: async () => {
    await openPrompt();
    await userEvent.click(
      await screen.findByTestId('image-gen-profile-select')
    );
    await userEvent.click(
      await screen.findByRole('option', { name: /Photographic/ })
    );
    const hint = await screen.findByText(
      "This model can't use reference images, so it only gets the text."
    );
    await waitFor(() => expect(hint).toBeVisible());
  },
};

/** Some providers add settings of their own. */
export const Quality: Story = {
  ...generation({ 'GET /api/v1/ai/image-profiles': [PHOTOGRAPHIC] }),
  play: async () => {
    await openPrompt();
    await expect(await screen.findByText('Standard')).toBeInTheDocument();
  },
};

/** While the pictures are made, the dialog can be closed. */
export const Generating: Story = {
  ...generation({ 'POST /api/v1/ai/image/generate': API_PENDING }),
  play: async () => {
    await startGenerating();
    await expect(
      await screen.findByText('Generating images...')
    ).toBeInTheDocument();
  },
};

/** Four pictures to choose from. */
export const Results: Story = {
  ...generation({ 'POST /api/v1/ai/image/generate': GENERATED }),
  play: async () => {
    await startGenerating();
    await waitFor(() =>
      expect(screen.getByTestId('image-gen-use-image-button')).toBeEnabled()
    );
  },
};

/** Four were asked for, and the provider made two. */
export const FewerImages: Story = {
  ...generation({
    'POST /api/v1/ai/image/generate': {
      ...GENERATED,
      data: [
        ...GENERATED.data.slice(0, 2),
        {
          index: 2,
          textContent:
            "MODERATION_BLOCKED: Your request was blocked by Fal.ai's content filter. Try rephrasing the prompt or using a different model.",
        },
        { index: 3, textContent: 'Too many requests' },
      ],
    },
  }),
  play: async () => {
    await openPrompt();
    await userEvent.click(
      await screen.findByRole('combobox', { name: 'Count' })
    );
    await userEvent.click(
      await screen.findByRole('option', { name: '4 images' })
    );
    await userEvent.click(screen.getByTestId('image-gen-generate-button'));
    await waitFor(() =>
      expect(screen.getByTestId('image-gen-fewer')).toHaveTextContent(
        /2 of 4 images were made\. Your request was blocked/
      )
    );
  },
};

/** The pictures are there, but this device has no room for them. */
export const NotSaved: Story = {
  ...generation({ 'POST /api/v1/ai/image/generate': GENERATED }, undefined, {
    setup: () => {
      spyOn(inject(LocalStorageService), 'saveMedia').mockRejectedValue(
        new DOMException('Full', 'QuotaExceededError')
      );
    },
  }),
  play: async () => {
    await startGenerating();
    await waitFor(() =>
      expect(screen.getByTestId('image-gen-not-saved')).toBeVisible()
    );
    await expect(
      screen.getByTestId('image-gen-use-image-button')
    ).toBeEnabled();
  },
};

/** The provider answered with an error. */
export const Failed: Story = {
  ...generation({
    'POST /api/v1/ai/image/generate': apiError(
      502,
      'The image provider is not responding. Try again in a few minutes.'
    ),
  }),
  play: async () => {
    await startGenerating();
    await expect(
      await screen.findByTestId('image-gen-error-message')
    ).toBeInTheDocument();
  },
};

/** The provider refused the prompt. */
export const Blocked: Story = {
  ...generation({
    'POST /api/v1/ai/image/generate': apiError(
      400,
      'MODERATION_BLOCKED: The prompt was flagged as violent. Reword it and try again.'
    ),
  }),
  play: async () => {
    await startGenerating();
    await expect(
      await screen.findByText('Content Moderated')
    ).toBeInTheDocument();
  },
};

/** The server has no provider set up: the prompt can still be written. */
export const NotAvailable: Story = {
  ...generation({
    'GET /api/v1/ai/image/status': { available: false, providers: [] },
  }),
  play: async () => {
    await openPrompt();
    const notice = await screen.findByText('Image Generation Is Not Set Up');
    await waitFor(() => expect(notice).toBeVisible());
  },
};

/** What the server offers could not be read. */
export const StatusFailed: Story = {
  ...generation({
    'GET /api/v1/ai/image/status': apiError(500, 'The database is locked'),
  }),
  play: async () => {
    await expect(
      await screen.findByTestId('retry-notice-button')
    ).toBeInTheDocument();
  },
};

/** The models to choose from could not be read. */
export const ProfilesFailed: Story = {
  ...StatusFailed,
  ...generation({ 'GET /api/v1/ai/image-profiles': apiError(503) }),
};

/** No model has been added to choose: the prompt can still be written. */
export const NoProfiles: Story = {
  ...generation({ 'GET /api/v1/ai/image-profiles': [] }),
  play: async () => {
    await openPrompt();
    const notice = await screen.findByTestId('image-gen-no-profile');
    await waitFor(() => expect(notice).toBeVisible());
    await expect(screen.getByTestId('image-gen-copy-button')).toBeEnabled();
  },
};

/** With no profile and no text model, members are told whom to ask. */
export const NothingSetUp: Story = {
  ...generation({ 'GET /api/v1/ai/image-profiles': [] }, undefined, NO_TEXT_AI),
  play: async () => {
    await openPrompt();
    // It is on the page before its step opens
    const hint = await screen.findByTestId('image-gen-no-text-ai');
    await waitFor(() => expect(hint).toBeVisible());
    await expect(screen.queryByTestId('image-gen-setup-text')).toBeNull();
  },
};

/** Admins get links to the settings instead. */
export const NothingSetUpAdmin: Story = {
  ...generation({ 'GET /api/v1/ai/image-profiles': [] }, undefined, {
    ...NO_TEXT_AI,
    user: { isAdmin: true },
  }),
  play: async () => {
    await openPrompt();
    // It is on the page before its step opens
    const hint = await screen.findByTestId('image-gen-setup-profiles');
    await waitFor(() => expect(hint).toBeVisible());
    await expect(screen.getByTestId('image-gen-setup-text')).toBeVisible();
  },
};

/** Choosing a result on a phone. */
export const Phone: Story = {
  ...Results,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
