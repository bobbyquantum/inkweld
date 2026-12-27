import { type ElementTypeSchema } from '@models/schema-types';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent } from 'storybook/test';

import { projectTab, storyApp } from '../../../../testing/stories/story-app';
import { TemplateEditorPageComponent } from './template-editor-page.component';

const SHIP: ElementTypeSchema = {
  id: 'ship-v1',
  name: 'Ship',
  icon: 'sailing',
  description: 'A vessel, her crew and her history.',
  version: 1,
  tabs: [
    {
      key: 'vessel',
      label: 'Vessel',
      icon: 'sailing',
      fields: [
        { key: 'class', label: 'Class', type: 'text' },
        {
          key: 'rig',
          label: 'Rig',
          type: 'select',
          options: ['Sloop', 'Brig', 'Ferry'],
        },
        { key: 'crew', label: 'Crew size', type: 'number' },
        { key: 'seaworthy', label: 'Seaworthy', type: 'checkbox' },
        { key: 'flags', label: 'Flags flown', type: 'array' },
      ],
    },
    {
      key: 'history',
      label: 'History',
      icon: 'history_edu',
      fields: [{ key: 'voyages', label: 'Known voyages', type: 'textarea' }],
    },
  ],
};

const meta: Meta<TemplateEditorPageComponent> = {
  title: 'Project/Template Editor',
  component: TemplateEditorPageComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
  args: { schema: SHIP, readOnly: false },
};

export default meta;
type Story = StoryObj<TemplateEditorPageComponent>;

/** Editing a template with two tabs of fields. */
export const Editing: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

/** A template that was just created: one tab, no fields. */
export const NewTemplate: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: {
    schema: {
      id: 'custom-1',
      name: 'New Template',
      icon: 'article',
      description: '',
      version: 1,
      isNew: true,
      tabs: [{ key: 'general', label: 'General', fields: [] }],
    },
  },
};

/** A tab that holds a text or a canvas has a type and no fields to edit. */
export const ProseAndCanvasTabs: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: {
    schema: {
      ...SHIP,
      tabs: [
        SHIP.tabs[0],
        {
          key: 'log',
          label: "Captain's log",
          icon: 'menu_book',
          type: 'prose',
          fields: [],
        },
        {
          key: 'deck-plan',
          label: 'Deck plan',
          icon: 'map',
          type: 'canvas',
          fields: [],
        },
      ],
    },
  },
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByTestId('nav-deck-plan'));
    await expect(
      await canvas.findByTestId('tab-type-select-deck-plan')
    ).toBeVisible();
  },
};

/** The template as a viewer sees it. */
export const ReadOnly: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo', readOnly: true })],
  args: { readOnly: true },
};

/** The editor on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};
