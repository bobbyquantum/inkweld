import { inject } from '@angular/core';
import { LocalStorageService } from '@services/local/local-storage.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { API_PENDING } from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { UserAvatarComponent } from './user-avatar.component';

const meta: Meta<UserAvatarComponent> = {
  title: 'Components/User Avatar',
  component: UserAvatarComponent,
  argTypes: {
    username: { control: 'text' },
    size: { control: 'inline-radio', options: ['small', 'medium', 'large'] },
    hasAvatar: {
      control: 'boolean',
      description: 'False skips asking the server for a picture.',
    },
  },
  // `large` fills whatever holds it.
  decorators: [
    componentWrapperDecorator(
      story => `<div style="width: 160px; height: 160px">${story}</div>`
    ),
  ],
  args: { username: 'imogen', size: 'large', hasAvatar: false },
};

export default meta;
type Story = StoryObj<UserAvatarComponent>;

/** Without a picture, a pattern is drawn from the username. */
export const Generated: Story = { decorators: [storyApp()] };

/** Every username gets its own pattern, at each of the three sizes. */
export const Sizes: Story = {
  decorators: [storyApp()],
  render: () => ({
    props: { names: ['imogen', 'tomas.reyne', 'ada'] },
    template: `
      @for (name of names; track name) {
        <div style="display: flex; align-items: center; gap: 16px; margin-bottom: 16px; width: 320px">
          <app-user-avatar [username]="name" size="small" [hasAvatar]="false" />
          <app-user-avatar [username]="name" size="medium" [hasAvatar]="false" />
          <div style="flex: none; width: 96px; height: 96px">
            <app-user-avatar [username]="name" size="large" [hasAvatar]="false" />
          </div>
          <span>{{ name }}</span>
        </div>
      }
    `,
  }),
};

/** An uploaded picture, cropped to a circle. */
export const Uploaded: Story = {
  args: { username: 'ada', hasAvatar: true },
  decorators: [
    storyApp({
      setup: async () => {
        const storage = inject(LocalStorageService);
        const picture = await fetch(
          'assets/project-templates/worldbuilding-demo/media/elara.jpg'
        );
        await storage.saveUserAvatar('ada', await picture.blob());
      },
    }),
  ],
};

/** While the server is asked for the picture. */
export const Loading: Story = {
  args: { username: 'ada', hasAvatar: true },
  decorators: [
    storyApp({
      mode: 'server',
      api: { 'GET /api/v1/users/ada/avatar': API_PENDING },
    }),
  ],
};
