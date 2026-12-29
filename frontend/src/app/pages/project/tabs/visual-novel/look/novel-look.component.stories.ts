import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import { projectTab } from '../../../../../../testing/stories/story-app';
import { novelView } from '../../../../../../testing/stories/story-novel';
import { NovelLookComponent } from './novel-look.component';

const meta: Meta<NovelLookComponent> = {
  title: 'Project/Visual Novel/Look',
  component: NovelLookComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<NovelLookComponent>;

/** The title screen, layout and colours of the exported novel. */
export const Demo: Story = {
  decorators: novelView(),
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('novel-accent')).toBeVisible();
  },
};

/** Another theme, and the author's own settings on top of it. */
export const OwnSettings: Story = {
  decorators: novelView(),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByTestId('novel-theme-noir'));
    await userEvent.click(canvas.getByTestId('novel-boxPosition-top'));
    await userEvent.selectOptions(
      canvas.getByTestId('novel-textFont'),
      'courier-prime'
    );
    await expect(canvas.getByTestId('novel-look-reset')).toBeVisible();
  },
};

/** The settings on a phone. */
export const Phone: Story = {
  ...Demo,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** A viewer sees the settings but cannot change them. */
export const ReadOnly: Story = {
  decorators: novelView({ readOnly: true }),
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('novel-accent')).toBeDisabled();
  },
};
