import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { API_PENDING, apiError } from '../../../testing/stories/story-api';
import { STORY_USER, storyApp } from '../../../testing/stories/story-app';
import { DeleteAccountComponent } from './delete-account.component';

const answerDelete = (answer: unknown) =>
  storyApp({
    mode: 'server',
    api: { 'DELETE /api/v1/users/me': answer },
  });

const askToDelete = async () => {
  await userEvent.click(screen.getByTestId('delete-account-button'));
  await screen.findByTestId('confirm-dialog-input');
};

const confirmDelete = async () => {
  await askToDelete();
  await userEvent.type(
    screen.getByTestId('confirm-dialog-input'),
    STORY_USER.username
  );
  await userEvent.click(screen.getByTestId('confirm-delete-button'));
};

const meta: Meta<DeleteAccountComponent> = {
  title: 'Settings/Delete Account',
  component: DeleteAccountComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 600px">${story}</div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<DeleteAccountComponent>;

/** What goes with the account, before anything happens. */
export const Default: Story = { decorators: [answerDelete(API_PENDING)] };

/** The username has to be typed before the account can be deleted. */
export const Confirm: Story = {
  decorators: [answerDelete(API_PENDING)],
  play: async () => {
    await askToDelete();
    await expect(screen.getByTestId('confirm-delete-button')).toBeDisabled();
  },
};

/** While the server deletes the account. */
export const Deleting: Story = {
  decorators: [answerDelete(API_PENDING)],
  play: async () => {
    await confirmDelete();
    await expect(
      await screen.findByText('Deleting your account…')
    ).toBeVisible();
  },
};

/** The server explains why it won't delete the only administrator. */
export const Refused: Story = {
  decorators: [
    answerDelete(
      apiError(
        409,
        'You are the only administrator. Make someone else an administrator first.'
      )
    ),
  ],
  play: async () => {
    await confirmDelete();
    await expect(
      await screen.findByText(/You are the only administrator/)
    ).toBeVisible();
  },
};
