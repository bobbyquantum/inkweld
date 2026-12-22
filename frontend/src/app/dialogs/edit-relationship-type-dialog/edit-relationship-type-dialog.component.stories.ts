import {
  RelationshipCategory,
  type RelationshipTypeDefinition,
} from '@models/element-ref.model';
import { type ElementTypeSchema } from '@models/schema-types';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, waitFor } from 'storybook/test';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  EditRelationshipTypeDialogComponent,
  type EditRelationshipTypeDialogData,
} from './edit-relationship-type-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Edit Relationship Type',
};

export default meta;
type Story = StoryObj;

const template = (
  id: string,
  name: string,
  icon: string
): ElementTypeSchema => ({
  id,
  name,
  icon,
  description: '',
  version: 1,
  tabs: [],
});

const availableSchemas = [
  template('character-v1', 'Character', 'person'),
  template('location-v1', 'Location', 'place'),
  template('organization-v1', 'Organization', 'groups'),
  template('species-v1', 'Species', 'pets'),
  template('wb-item-v1', 'Item', 'category'),
  template('magic-system-v1', 'Magic System', 'auto_awesome'),
];

const ferryman: RelationshipTypeDefinition = {
  id: 'ferries',
  name: 'Ferries passengers for',
  inverseLabel: 'Is served by',
  showInverse: true,
  category: RelationshipCategory.Professional,
  icon: 'work',
  color: '#4682B4',
  isBuiltIn: false,
  sourceEndpoint: { allowedSchemas: ['character-v1'], maxCount: 1 },
  targetEndpoint: { allowedSchemas: ['location-v1', 'organization-v1'] },
};

const relationshipType = (
  data: Omit<EditRelationshipTypeDialogData, 'availableSchemas'>
) =>
  dialogStory(EditRelationshipTypeDialogComponent, {
    data: { availableSchemas, ...data },
    width: '640px',
    maxHeight: '90vh',
  });

/** A new type, which can't be created without both names. */
export const NewType: Story = relationshipType({ isNew: true });

/** An existing type. */
export const EditType: Story = relationshipType({ type: ferryman });

/** Further down: which kinds of elements the type can connect. */
export const AllowedElements: Story = {
  ...EditType,
  play: async () => {
    const section = await screen.findByTestId('target-endpoint-section');
    // The dialog scrolls back up when it focuses its first control.
    await waitFor(() =>
      expect(screen.getByRole('dialog')).toContainElement(
        document.activeElement as HTMLElement
      )
    );
    section.scrollIntoView({ block: 'end' });
    await expect(screen.getByTestId('target-schema-list')).toBeVisible();
  },
};

/** On a phone. */
export const Phone: Story = {
  ...EditType,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
