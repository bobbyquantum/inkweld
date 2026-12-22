import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { storyApp } from '../../../../../../testing/stories/story-app';
import { GeneratorsSettingsComponent } from './generators-settings.component';

const meta: Meta<GeneratorsSettingsComponent> = {
  title: 'Project/Generators Settings',
  component: GeneratorsSettingsComponent,
};

export default meta;
type Story = StoryObj<GeneratorsSettingsComponent>;

/** The generators a new world starts with, each with a sample roll. */
export const List: Story = {
  decorators: [storyApp({ project: 'worldbuilding-empty' })],
};

/** On a phone. */
export const Phone: Story = {
  ...List,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** A project with no generators. */
export const Empty: Story = {
  decorators: [storyApp({ project: 'script-demo' })],
};
