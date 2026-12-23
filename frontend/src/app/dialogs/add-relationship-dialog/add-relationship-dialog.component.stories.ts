import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  AddRelationshipDialogComponent,
  type AddRelationshipDialogData,
} from './add-relationship-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Add Relationship',
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

export default meta;
type Story = StoryObj;

/** The dialog as it opens for Elara, a character of the demo world. */
const forElara = (data: Partial<AddRelationshipDialogData> = {}) =>
  dialogStory(AddRelationshipDialogComponent, {
    data: {
      sourceElementId: 'char-elara',
      sourceSchemaType: 'character-v1',
      ...data,
    },
    disableClose: true,
    width: '500px',
  });

/** The first step: only the relationship type is asked for. */
export const ChooseType: Story = forElara();

/** The types a character can have, with the name of the other direction. */
export const TypeList: Story = {
  ...forElara(),
  play: async () => {
    await userEvent.click(await screen.findByRole('combobox'));
    await waitFor(() =>
      expect(screen.getByRole('option', { name: /Mentor of/ })).toBeVisible()
    );
  },
};

/** Searching for the other element. Only kinds the type allows are offered. */
export const SearchElement: Story = {
  ...forElara({ preselectedTypeId: 'friend' }),
  play: async () => {
    await userEvent.type(
      await screen.findByTestId('element-search-input'),
      'th'
    );
    await waitFor(() =>
      expect(
        screen.getByRole('option', { name: /Theron Blackwood/ })
      ).toBeVisible()
    );
    await expect(
      screen.queryByRole('option', { name: /Thornwood Forest/ })
    ).toBeNull();
  },
};

/** No element of an allowed kind has that name. */
export const NoMatch: Story = {
  ...forElara({ preselectedTypeId: 'friend' }),
  play: async () => {
    await userEvent.type(
      await screen.findByTestId('element-search-input'),
      'Aldric'
    );
    await waitFor(() =>
      expect(screen.getByRole('option', { name: /no .*match/i })).toBeVisible()
    );
  },
};

/** Everything is filled in, with a note about the friendship. */
export const Complete: Story = {
  ...forElara({ preselectedTypeId: 'friend' }),
  play: async () => {
    await userEvent.click(await screen.findByTestId('element-search-input'));
    await userEvent.click(
      await screen.findByRole('option', { name: /Mira Stonehart/ })
    );
    await userEvent.type(
      await screen.findByTestId('relationship-note-input'),
      'They met at the forge in Ironhold and still write every winter.',
      { delay: null }
    );
    await waitFor(() =>
      expect(screen.getByTestId('add-relationship-button')).toBeEnabled()
    );
  },
};
