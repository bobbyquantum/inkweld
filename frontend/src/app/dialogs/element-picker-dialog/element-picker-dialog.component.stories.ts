import { ElementType } from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import {
  storyApp,
  type StoryProject,
} from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  ElementPickerDialogComponent,
  type ElementPickerDialogData,
} from './element-picker-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Element Picker',
};

export default meta;
type Story = StoryObj;

function picker(project: StoryProject, data: ElementPickerDialogData): Story {
  const story = dialogStory(ElementPickerDialogComponent, {
    data,
    width: '500px',
    maxHeight: '80vh',
  });
  return {
    ...story,
    decorators: [story.decorators ?? [], storyApp({ project })].flat(),
  };
}

const pointOfView: ElementPickerDialogData = {
  title: 'POV character',
  filterType: ElementType.Worldbuilding,
  maxSelections: 1,
  allowCreate: true,
};

/** Choosing what goes into a publication. Folders bring their contents. */
export const ForPublication: Story = picker('novel-demo', {
  title: 'Add documents',
  subtitle:
    'Choose folders, documents and worldbuilding entries to include in this publication',
  excludeTypes: [
    ElementType.Canvas,
    ElementType.Timeline,
    ElementType.RelationshipChart,
  ],
  foldersIncludeChildren: true,
});

/** With one choice allowed, the others are off once it is made. */
export const PickOne: Story = {
  ...picker('novel-demo', pointOfView),
  play: async () => {
    await userEvent.click(
      await screen.findByRole('option', { name: /Tomas Reyne/ })
    );
    await waitFor(() =>
      expect(screen.getByTestId('element-picker-confirm')).toBeEnabled()
    );
  },
};

/** Nothing has that name. */
export const NoMatch: Story = {
  ...picker('novel-demo', pointOfView),
  play: async () => {
    await userEvent.type(
      await screen.findByTestId('element-picker-search'),
      'the dragon'
    );
    await waitFor(() =>
      expect(screen.queryAllByTestId('element-picker-item')).toHaveLength(0)
    );
  },
};

/** A project without any worldbuilding, where one can be created. */
export const NothingToPick: Story = picker('empty', pointOfView);

/** On a phone. */
export const Phone: Story = {
  ...ForPublication,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
