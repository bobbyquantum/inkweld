import { inject } from '@angular/core';
import { type FieldSchema } from '@models/schema-types';
import { RelationshipService } from '@services/relationship/relationship.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../testing/stories/story-app';
import { RelationshipFieldComponent } from './relationship-field.component';

const MOTHER: FieldSchema = {
  key: 'mother',
  label: 'Mother',
  type: 'relationship',
  targetSchemaId: 'character-v1',
  relationshipTypeId: 'fieldrel-character-mother',
};

const FRIENDS: FieldSchema = {
  key: 'friends',
  label: 'Friends',
  type: 'relationship',
  description: 'People this character would cross the forest for.',
  multiple: true,
  relationshipTypeId: 'friend',
};

const meta: Meta<RelationshipFieldComponent> = {
  title: 'Project/Relationship Field',
  component: RelationshipFieldComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 480px">${story}</div>`
    ),
  ],
  args: {
    field: MOTHER,
    sourceElementId: 'char-elara',
    username: STORY_USER.username,
    slug: STORY_PROJECT_SLUG,
    readOnly: false,
  },
};

export default meta;
type Story = StoryObj<RelationshipFieldComponent>;

/** A field that holds one link. */
export const Single: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

/** Nothing linked yet. */
export const Empty: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: { sourceElementId: 'char-mira' },
};

/** Several links, one to an element that has since been deleted. */
export const Multiple: Story = {
  decorators: [
    storyApp({
      project: 'worldbuilding-demo',
      setup: () => {
        const relationships = inject(RelationshipService);
        for (const id of ['char-mira', 'deity-lunara', 'char-deleted']) {
          relationships.addRelationship('char-elara', id, 'friend');
        }
      },
    }),
  ],
  args: { field: FRIENDS },
};

/** The links a viewer sees. */
export const ReadOnly: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo', readOnly: true })],
  args: { field: FRIENDS, readOnly: true },
};
