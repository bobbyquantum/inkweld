import {
  createDefaultPublishStyles,
  type PublishStyles,
} from '@models/publish-style';
import { getPublishStylePreset } from '@models/publish-style-presets';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, fireEvent, waitFor } from 'storybook/test';

import { PublishStyleEditorComponent } from './publish-style-editor.component';

const preset = (id: string): PublishStyles =>
  getPublishStylePreset(id)?.build() ?? createDefaultPublishStyles();

/** A two-column handbook, which no preset describes. */
const TWO_COLUMNS: PublishStyles = {
  ...createDefaultPublishStyles(),
  preset: undefined,
  page: { ...createDefaultPublishStyles().page, size: 'a4', columns: 2 },
};

type Story = StoryObj<PublishStyleEditorComponent>;

const openSection =
  (testId: string): Story['play'] =>
  async ({ canvas }) => {
    const section = await canvas.findByTestId(testId);
    const header = section.querySelector('mat-expansion-panel-header');
    if (!header) throw new Error(`No header in ${testId}`);
    // userEvent skips everything in a disabled fieldset; a browser doesn't.
    await fireEvent.click(header);
    await waitFor(() =>
      expect(header).toHaveAttribute('aria-expanded', 'true')
    );
  };

const meta: Meta<PublishStyleEditorComponent> = {
  title: 'Project/Publish Style Editor',
  component: PublishStyleEditorComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 720px">${story}</div>`
    ),
  ],
  argTypes: {
    reflowable: {
      control: 'boolean',
      description: 'For e-books, which have no pages to set up.',
    },
    readOnly: { control: 'boolean' },
  },
  args: { styles: preset('manuscript'), reflowable: false, readOnly: false },
};

export default meta;

/** A preset for print, with a section for each part of the book. */
export const Preset: Story = {};

/** The page setup of a two-column layout that no preset describes. */
export const PageSetup: Story = {
  args: { styles: TWO_COLUMNS },
  play: openSection('section-page'),
};

/** Font, size and alignment of the running text. */
export const TextSettings: Story = { play: openSection('section-base-text') };

/** An e-book still using a preset made for print. */
export const EbookWithPrintPreset: Story = { args: { reflowable: true } };

/**
 * A viewer can look but not change the style. The publish plan tab puts the
 * editor in a disabled fieldset, which locks the plain inputs and buttons.
 */
export const ReadOnly: Story = {
  decorators: [
    componentWrapperDecorator(
      story =>
        `<fieldset disabled style="border: 0; padding: 0">${story}</fieldset>`
    ),
  ],
  args: { readOnly: true },
  play: openSection('section-base-text'),
};

/** The page setup on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  play: openSection('section-page'),
};
