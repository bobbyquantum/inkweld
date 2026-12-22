import { ElementType } from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../testing/stories/story-app';
import { WorldbuildingEditorComponent } from './worldbuilding-editor.component';

const meta: Meta<WorldbuildingEditorComponent> = {
  title: 'Project/Worldbuilding Editor',
  component: WorldbuildingEditorComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: {
    elementId: 'char-elara',
    elementType: ElementType.Worldbuilding,
    username: STORY_USER.username,
    slug: STORY_PROJECT_SLUG,
  },
};

export default meta;
type Story = StoryObj<WorldbuildingEditorComponent>;

/** A character from the demo world, with its fields filled in. */
export const Character: Story = {};
