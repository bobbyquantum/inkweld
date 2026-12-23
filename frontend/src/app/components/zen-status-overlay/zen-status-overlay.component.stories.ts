import { inject } from '@angular/core';
import { DocumentSyncState } from '@models/document-sync-state';
import { SettingsService } from '@services/core/settings.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, userEvent, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { ZenStatusOverlayComponent } from './zen-status-overlay.component';

const meta: Meta<ZenStatusOverlayComponent> = {
  title: 'Components/Zen Status Overlay',
  component: ZenStatusOverlayComponent,
  parameters: { layout: 'fullscreen' },
  // Zen mode is dark in either theme.
  decorators: [
    componentWrapperDecorator(
      story => `
        <div style="height: 100dvh; background: #1a1a1a; color: #e0e0e0;
                    padding: 48px 24px; box-sizing: border-box">
          <p style="max-width: 560px; margin: 0 auto">
            The bell rang at two, as it had rung every night of her life, and
            Ada went down to the ferry with the lantern unlit.
          </p>
          ${story}
        </div>`
    ),
  ],
  argTypes: {
    syncState: {
      control: 'select',
      options: Object.values(DocumentSyncState),
    },
    syncLabel: {
      control: 'text',
      description: 'Tooltip and spoken text of the sync dot.',
    },
  },
  args: {
    wordCount: 48213,
    sessionWords: 642,
    syncState: DocumentSyncState.Synced,
    syncLabel: 'Synced',
  },
};

export default meta;
type Story = StoryObj<ZenStatusOverlayComponent>;

/** Words in the document and written this session, with both modes off. */
export const Default: Story = { decorators: [storyApp()] };

/** Typewriter scrolling and focus mode switched on. */
export const ModesOn: Story = {
  decorators: [
    storyApp({
      setup: () => {
        const settings = inject(SettingsService);
        settings.setZenTypewriterScrolling(true);
        settings.setZenFocusMode(true);
      },
    }),
  ],
};

/** An editing session that cut more than it added, on a local-only document. */
export const CuttingWords: Story = {
  decorators: [storyApp()],
  args: {
    wordCount: 47190,
    sessionWords: -1023,
    syncState: DocumentSyncState.Local,
    syncLabel: 'Saved on this device',
  },
};

/** The status line fades out of the way while typing. */
export const FadedWhileTyping: Story = {
  decorators: [storyApp()],
  play: async ({ canvas }) => {
    const overlay = await canvas.findByTestId('zen-status-overlay');
    await userEvent.keyboard('a');
    await waitFor(() =>
      expect(overlay).toHaveClass('zen-status-overlay--faded')
    );
  },
};

/** The status line on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [storyApp()],
};
