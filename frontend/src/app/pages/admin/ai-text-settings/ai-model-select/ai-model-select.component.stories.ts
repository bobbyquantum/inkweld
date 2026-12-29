import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, fn, screen, waitFor } from 'storybook/test';

import { AiModelSelectComponent } from './ai-model-select.component';

const meta: Meta<AiModelSelectComponent> = {
  title: 'Admin/AI Model Select',
  component: AiModelSelectComponent,
  args: {
    label: 'Lint model',
    searchLabel: 'Search lint models',
    models: [
      { id: 'gpt-6-luna', name: 'GPT-6 Luna', provider: 'OpenAI' },
      { id: 'gpt-6-terra', name: 'GPT-6 Terra', provider: 'OpenAI' },
      {
        id: 'claude-haiku-5-5',
        name: 'Claude Haiku 5.5',
        provider: 'Anthropic',
      },
      {
        id: 'mistralai/mistral-small',
        name: 'Mistral Small',
        provider: 'OpenRouter',
      },
    ],
    chosen: 'gpt-6-terra',
    defaultModel: { id: 'gpt-6-luna', name: 'GPT-6 Luna' },
    emptyText: 'No Providers Configured',
    selectionChange: fn(),
  },
};

export default meta;
type Story = StoryObj<AiModelSelectComponent>;

/** The models of three providers, open. */
export const Default: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('combobox'));
    await waitFor(() =>
      expect(screen.getByTestId('model-search-input')).toBeVisible()
    );
    await expect(screen.getAllByRole('option')).toHaveLength(5);
  },
};

/** A model that the list lacks is typed into the search field. */
export const TypedByHand: Story = {
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(canvas.getByRole('combobox'));
    await userEvent.type(
      await screen.findByTestId('model-search-input'),
      'gpt-7-sol'
    );
    await userEvent.click(
      await screen.findByRole('option', { name: 'Use "gpt-7-sol"' })
    );
    await expect(args.selectionChange).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ value: 'gpt-7-sol' })
    );
  },
};

/** The chosen model is gone from a list that is known to be complete. */
export const Withdrawn: Story = {
  args: { chosen: 'gpt-4o', complete: true },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByRole('combobox')).toHaveTextContent('gpt-4o');
    await userEvent.click(canvas.getByRole('combobox'));
    await waitFor(() =>
      expect(
        screen.getByRole('option', { name: /gpt-4o\s+not listed/i })
      ).toBeVisible()
    );
  },
};

/** A server of one's own that holds no model yet. */
export const Empty: Story = {
  args: {
    models: [],
    chosen: '',
    defaultModel: null,
    emptyText: 'This server has no models yet',
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('combobox'));
    await waitFor(() =>
      expect(
        screen.getByRole('option', { name: 'This server has no models yet' })
      ).toBeVisible()
    );
  },
};

/** While another setting is being saved. */
export const Disabled: Story = { args: { disabled: true } };
