import { WORLDBUILDING_ICONS } from '@models/worldbuilding-icons';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { dialogStory } from '../../../testing/stories/story-dialog';
import { IconPickerDialogComponent } from './icon-picker-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Icon Picker',
};

export default meta;
type Story = StoryObj;

/** The icons for a worldbuilding tab, with the current one marked. */
export const Default: Story = dialogStory(IconPickerDialogComponent, {
  data: {
    current: 'castle',
    icons: [...WORLDBUILDING_ICONS],
    titleKey: 'worldbuilding.schemaEdit.tabIcon',
  },
  disableClose: true,
  width: '480px',
  maxWidth: '92vw',
});

/** On a phone. */
export const Phone: Story = {
  ...Default,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
