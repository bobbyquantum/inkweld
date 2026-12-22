import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { projectTab, storyApp } from '../../../../../testing/stories/story-app';
import { SchemaEditorTabComponent } from './schema-editor-tab.component';

const route = { params: { schemaId: 'character-v1' } };

const meta: Meta<SchemaEditorTabComponent> = {
  title: 'Project/Schema Editor Tab',
  component: SchemaEditorTabComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<SchemaEditorTabComponent>;

/** The template characters are made from. */
export const CharacterTemplate: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo', route })],
};

/** A viewer can look at the template but not change it. */
export const ReadOnly: Story = {
  decorators: [
    storyApp({ project: 'worldbuilding-demo', readOnly: true, route }),
  ],
};
