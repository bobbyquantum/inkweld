import { type FieldSchema } from '@models/schema-types';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import { FieldConfigDialogComponent } from './field-config-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Field Settings',
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

export default meta;
type Story = StoryObj;

/** The types the template editor offers. */
const fieldTypes = [
  { value: 'text', label: 'Text' },
  { value: 'textarea', label: 'Text Area' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'select', label: 'Select' },
  { value: 'multiselect', label: 'Multi Select' },
  { value: 'checkbox', label: 'Checkbox' },
  { value: 'array', label: 'Array (Tags)' },
  { value: 'relationship', label: 'Relationship' },
];

const fieldConfig = (field: FieldSchema) =>
  dialogStory(FieldConfigDialogComponent, {
    data: { field, fieldTypes },
    disableClose: true,
    width: '560px',
    maxWidth: '92vw',
  });

/** Scroll to the end once the dialog has focused its first field. */
async function scrollToEnd(): Promise<void> {
  const label = await screen.findByLabelText('Field Label');
  await waitFor(() => expect(label).toHaveFocus());
  screen.getByTestId('fc-span').scrollIntoView({ block: 'end' });
}

/** A text field that a generator can fill in. */
export const Text: Story = fieldConfig({
  key: 'fullName',
  label: 'Full Name',
  type: 'text',
  placeholder: "Character's full name",
  generatorId: 'gen-character-names',
  layout: { span: 12 },
  validation: { required: true },
});

/** A longer text, with its height in rows and a key inside a group. */
export const TextArea: Story = fieldConfig({
  key: 'appearance.distinguishingFeatures',
  label: 'Distinguishing Features',
  type: 'textarea',
  placeholder: 'Scars, tattoos, unique physical traits...',
  description: 'What someone would remember after meeting them once.',
  rows: 3,
  layout: { span: 6 },
});

/** Further down: the list of choices, and how wide the field is. */
export const Choices: Story = {
  ...fieldConfig({
    key: 'allegiance',
    label: 'Allegiance',
    type: 'select',
    options: ['The near bank', 'The far landing', 'Neither'],
    layout: { span: 6 },
  }),
  play: scrollToEnd,
};

/** Further down: the calendar that a date field uses. */
export const DateField: Story = {
  ...fieldConfig({
    key: 'born',
    label: 'Born',
    type: 'date',
    timeSystemId: 'moonveil-reckoning',
    layout: { span: 6 },
  }),
  play: scrollToEnd,
};

/** Further down: which elements the field can link to. */
export const Relationship: Story = {
  ...fieldConfig({
    key: 'mother',
    label: 'Mother',
    type: 'relationship',
    targetSchemaId: 'character-v1',
    inverseLabel: 'Children',
    layout: { span: 12 },
  }),
  play: scrollToEnd,
};

/** On a phone. */
export const Phone: Story = {
  ...Text,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
