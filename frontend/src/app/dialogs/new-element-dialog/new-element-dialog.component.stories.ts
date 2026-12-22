import { ElementType } from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  NewElementDialogComponent,
  type NewElementDialogData,
} from './new-element-dialog.component';

const meta: Meta = {
  title: 'Dialogs/New Element',
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

export default meta;
type Story = StoryObj;

/** The dialog as `DialogGatewayService.openNewElementDialog` opens it. */
const newElement = (data?: NewElementDialogData): Story =>
  dialogStory(NewElementDialogComponent, {
    disableClose: true,
    width: data?.skipTypeSelection ? '500px' : '800px',
    maxWidth: '90vw',
    maxHeight: '90vh',
    ...(data ? { data } : {}),
  });

/** Every kind of element, grouped, before one is chosen. */
export const ChooseType: Story = newElement();

/** A type is chosen and named, so it can be created. */
export const Filled: Story = {
  ...newElement(),
  play: async () => {
    await userEvent.click(await screen.findByTestId('element-type-item'));
    await userEvent.type(
      screen.getByTestId('element-name-input'),
      'The Night Market'
    );
    await expect(screen.getByTestId('create-element-button')).toBeEnabled();
  },
};

/** Opened from the element picker: only the project's templates. */
export const WorldbuildingOnly: Story = newElement({ worldbuildingOnly: true });

/** A search that matches no type. */
export const NoMatch: Story = {
  ...newElement(),
  play: async () => {
    await userEvent.type(
      await screen.findByRole('textbox', { name: /search/i }),
      'spreadsheet'
    );
    await expect(screen.queryByTestId('element-type-item')).toBeNull();
  },
};

/** New Folder: the type is known, so only the name is asked. */
export const NameOnly: Story = newElement({
  skipTypeSelection: true,
  preselectedType: ElementType.Folder,
});

/** The name was left empty. */
export const NameRequired: Story = {
  ...newElement({
    skipTypeSelection: true,
    preselectedType: ElementType.Folder,
  }),
  play: async () => {
    await userEvent.click(await screen.findByTestId('element-name-input'));
    await userEvent.tab();
    await expect(await screen.findByText(/is required/i)).toBeVisible();
  },
};

/** On a phone the types stack in one column. */
export const Phone: Story = {
  ...newElement(),
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
