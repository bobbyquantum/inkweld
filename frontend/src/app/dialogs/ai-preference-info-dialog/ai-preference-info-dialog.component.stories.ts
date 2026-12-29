import { signal } from '@angular/core';
import { WebMcpService } from '@services/webmcp/webmcp.service';
import {
  applicationConfig,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import { AiPreferenceInfoDialogComponent } from './ai-preference-info-dialog.component';

const meta: Meta = {
  title: 'Dialogs/AI Preference Info',
};

export default meta;
type Story = StoryObj;

const dialog = dialogStory(AiPreferenceInfoDialogComponent, {
  width: '520px',
  maxWidth: 'calc(100vw - 32px)',
  autoFocus: 'dialog',
});

/** In a browser without WebMCP, which is most of them. */
export const Default: Story = {
  ...dialog,
  decorators: [dialog.decorators ?? [], storyApp()].flat(),
};

/** On a server, where AI apps can be connected to the account. */
export const Server: Story = {
  ...dialog,
  decorators: [dialog.decorators ?? [], storyApp({ mode: 'server' })].flat(),
};

/** In a browser that offers WebMCP, which a story can only pretend. */
export const WebMcpAvailable: Story = {
  ...dialog,
  decorators: [
    dialog.decorators ?? [],
    applicationConfig({
      providers: [
        {
          provide: WebMcpService,
          useValue: {
            supported: signal(true),
            refreshSupport: () => true,
          } satisfies Pick<WebMcpService, 'supported' | 'refreshSupport'>,
        },
      ],
    }),
    storyApp(),
  ].flat(),
};

/** On a phone, where the text scrolls. */
export const Phone: Story = {
  ...Default,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
