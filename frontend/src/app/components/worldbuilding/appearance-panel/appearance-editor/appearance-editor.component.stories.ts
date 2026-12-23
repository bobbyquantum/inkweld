import { type ElementAppearance } from '@models/element-appearance';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { AppearanceEditorComponent } from './appearance-editor.component';

const COLOUR_AND_GRADIENT: ElementAppearance = {
  menu: { type: 'color', mode: 'auto', value: '#2b6777', intensity: 40 },
  content: {
    type: 'gradient',
    mode: 'auto',
    value: 'linear-gradient(120deg, #1b3a4b 0%, #f0c987 100%)',
    intensity: 60,
  },
};

const meta: Meta<AppearanceEditorComponent> = {
  title: 'Components/Appearance Editor',
  component: AppearanceEditorComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 640px">${story}</div>`
    ),
  ],
  args: { value: COLOUR_AND_GRADIENT, disabled: false },
};

export default meta;
type Story = StoryObj<AppearanceEditorComponent>;

/** Neither the side bar nor the page has a background of its own. */
export const Off: Story = { args: { value: {} } };

/** A colour behind the side bar and a gradient behind the page. */
export const ColourAndGradient: Story = {};

/** Pictures, with a separate one for the light and the dark theme. */
export const SeparatePerTheme: Story = {
  args: {
    value: {
      menu: {
        type: 'image',
        mode: 'auto',
        value: 'media://silverhollow.jpg',
        intensity: 50,
      },
      content: {
        type: 'image',
        mode: 'manual',
        light: 'media://the-harbour-at-dawn-seen-from-the-lighthouse-steps.jpg',
      },
    },
  },
};

/** The settings when they can't be changed. */
export const Disabled: Story = { args: { disabled: true } };
