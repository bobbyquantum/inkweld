import { inject } from '@angular/core';
import { TimeSystemLibraryService } from '@services/timeline/time-system-library.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { screen, userEvent } from 'storybook/test';

import { storyApp } from '../../../../../../testing/stories/story-app';
import { TimeSystemsSettingsComponent } from './time-systems-settings.component';

const meta: Meta<TimeSystemsSettingsComponent> = {
  title: 'Project/Time Systems Settings',
  component: TimeSystemsSettingsComponent,
};

export default meta;
type Story = StoryObj<TimeSystemsSettingsComponent>;

/** The world's own calendar next to an invented one. */
export const List: Story = {
  decorators: [
    storyApp({
      project: 'worldbuilding-demo',
      setup: () => {
        inject(TimeSystemLibraryService).addCustomSystem({
          name: 'Reckoning of the Drowned Bells',
          unitLabels: ['Tide', 'Bell'],
          subdivisions: [12],
          format: '{u0}, bell {u1}',
          parseSeparator: ':',
        });
      },
    }),
  ],
};

/** The calendars that come with Inkweld, ready to install. */
export const Templates: Story = {
  ...List,
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByTestId('time-systems-install-template')
    );
    await screen.findByRole('menu');
  },
};

/** A project that hasn't chosen a calendar yet. */
export const Empty: Story = {
  decorators: [storyApp({ project: 'novel-demo' })],
};
