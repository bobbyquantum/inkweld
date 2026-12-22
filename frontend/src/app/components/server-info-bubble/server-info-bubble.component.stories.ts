import { inject } from '@angular/core';
import { AuthTokenService } from '@services/auth/auth-token.service';
import { StorageContextService } from '@services/core/storage-context.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { ServerInfoBubbleComponent } from './server-info-bubble.component';

const meta: Meta<ServerInfoBubbleComponent> = {
  title: 'Components/Server Info Bubble',
  component: ServerInfoBubbleComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [
    // The bottom left corner of the welcome page
    componentWrapperDecorator(
      story => `
        <div style="height: 100dvh; background: url('home_background.png') center / cover">
          <div style="position: fixed; bottom: 16px; left: 16px">${story}</div>
        </div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<ServerInfoBubbleComponent>;

/** Connected to a server. */
export const OnServer: Story = {
  decorators: [storyApp({ mode: 'server', user: null })],
};

/** Working in this browser only. */
export const BrowserOnly: Story = { decorators: [storyApp()] };

/** Before setup there is no profile to show. */
export const NotSetUp: Story = { decorators: [storyApp({ mode: 'none' })] };

/** Switching between a server, this browser and a second server. */
export const SwitchProfile: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      setup: () => {
        const storage = inject(StorageContextService);
        storage.addLocalConfig({ name: 'Ada Quill', username: 'ada' });
        const club = storage.addServerConfig(
          'https://writing-club.example',
          'Riverside Writing Club',
          { name: 'Ada Quill', username: 'ada' }
        );
        inject(AuthTokenService).setTokenForConfig(club.id, 'story-token');
      },
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByTestId('server-info-bubble'));
    const item = await screen.findByText('Riverside Writing Club');
    await waitFor(() => expect(item).toBeVisible());
  },
};
