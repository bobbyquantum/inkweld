import { inject } from '@angular/core';
import { SettingsService } from '@services/core/settings.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { AiPreferenceComponent } from './ai-preference.component';

const meta: Meta<AiPreferenceComponent> = {
  title: 'Components/AI Preference',
  component: AiPreferenceComponent,
  args: { floating: false },
};

export default meta;
type Story = StoryObj<AiPreferenceComponent>;

/** What everyone starts with: every AI feature is off. */
export const NoAi: Story = { decorators: [storyApp()] };

/** After opting in. */
export const AiAllowed: Story = {
  decorators: [
    storyApp({ setup: () => inject(SettingsService).setAiAllowed(true) }),
  ],
};

/** The frosted version used over the setup page's background image. */
export const Floating: Story = {
  args: { floating: true },
  decorators: [
    storyApp(),
    componentWrapperDecorator(
      story => `
        <div style="padding: 48px; display: flex; justify-content: center;
                    background: url('home_background.png') center / cover">
          ${story}
        </div>`
    ),
  ],
};
