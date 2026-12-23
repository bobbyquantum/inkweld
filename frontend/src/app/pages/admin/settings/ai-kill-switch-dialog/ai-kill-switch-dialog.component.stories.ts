import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { dialogStory } from '../../../../../testing/stories/story-dialog';
import { AiKillSwitchDialogComponent } from './ai-kill-switch-dialog.component';

const meta: Meta = { title: 'Admin/AI Kill Switch Dialog' };

export default meta;
type Story = StoryObj;

/** Asks before AI features are switched on for the whole server. */
export const Default: Story = {
  ...dialogStory(AiKillSwitchDialogComponent, {
    width: '500px',
    disableClose: true,
  }),
};
