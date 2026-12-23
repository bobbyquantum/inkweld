import { inject } from '@angular/core';
import { TagService } from '@services/tag/tag.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { TagChipListComponent } from './tag-chip-list.component';

const meta: Meta<TagChipListComponent> = {
  title: 'Components/Tag Chip List',
  component: TagChipListComponent,
  argTypes: {
    compact: { control: 'boolean' },
    readonly: { control: 'boolean' },
    allowCustomTags: {
      control: 'boolean',
      description: 'Typing a name that no tag has creates that tag.',
    },
  },
  args: {
    elementId: 'char-elara',
    label: 'Tags',
    hint: 'Press Enter to add a tag',
    readonly: false,
    compact: false,
    allowCustomTags: true,
  },
};

export default meta;
type Story = StoryObj<TagChipListComponent>;

/** The tags on a character, each in its own colour. */
export const Default: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

/** An element without tags. */
export const Empty: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: { elementId: 'org-council' },
};

/** Typing filters the project's tags. */
export const Suggestions: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  play: async ({ canvas }) => {
    await userEvent.type(await canvas.findByRole('combobox'), 'ant');
    await waitFor(() =>
      expect(screen.getByRole('option', { name: /Antagonist/ })).toBeVisible()
    );
  },
};

/** The same tags without the controls to change them. */
export const ReadOnly: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo', readOnly: true })],
  args: { readonly: true, hint: '' },
};

/** Many tags, one with a long name, wrapping in the narrow compact field. */
export const ManyTags: Story = {
  decorators: [
    storyApp({
      project: 'worldbuilding-demo',
      setup: () => {
        const tags = inject(TagService);
        for (const tag of tags.getAvailableTagsForElement('char-elara')) {
          tags.addTag('char-elara', tag.id);
        }
        const { id } = tags.createCustomTag({
          name: 'Appears in the prologue under another name',
          icon: 'theater_comedy',
          color: '#6A1B9A',
          description: '',
        });
        tags.addTag('char-elara', id);
      },
    }),
  ],
  args: { compact: true },
  render: args => ({
    props: args,
    template: `
      <div style="width: 300px">
        <app-tag-chip-list [elementId]="elementId" [label]="label" [hint]="hint"
          [compact]="compact" [readonly]="readonly"
          [allowCustomTags]="allowCustomTags" />
      </div>
    `,
  }),
};
