import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, fn, userEvent } from 'storybook/test';

import { storyApp } from '../../../../testing/stories/story-app';
import { SpeakerPickerComponent } from './speaker-picker.component';

const MARA = { id: 'cast-mara', name: 'Mara Quinn' };
const TOMAS = { id: 'cast-tomas', name: 'Tomas Quinn' };

const meta: Meta<SpeakerPickerComponent> = {
  title: 'Project/Speaker Picker',
  component: SpeakerPickerComponent,
  parameters: { layout: 'fullscreen' },
  argTypes: { anchor: { control: false } },
  decorators: [storyApp({ project: 'script-demo' })],
  args: {
    anchor: new DOMRect(40, 24, 120, 32),
    mode: 'add',
    cast: [],
    picked: fn(),
    action: fn(),
    closed: fn(),
  },
};

export default meta;
type Story = StoryObj<SpeakerPickerComponent>;

/** Adding someone: people already talking first, then the project's cast. */
export const AddSpeaker: Story = {
  args: { cast: [MARA, TOMAS] },
};

/** A name nobody has yet becomes a new speaker. */
export const NewName: Story = {
  args: { cast: [MARA, TOMAS] },
  play: async ({ canvas }) => {
    await userEvent.type(
      await canvas.findByTestId('speaker-picker-search'),
      'Coastguard'
    );
    await expect(canvas.getByTestId('speaker-picker-option')).toHaveTextContent(
      'Coastguard'
    );
  },
};

/** Changing who says a line, or how: here it is spoken off screen. */
export const ChangeLine: Story = {
  args: {
    mode: 'change',
    cast: [MARA, TOMAS],
    current: MARA,
    extension: 'os',
  },
};
