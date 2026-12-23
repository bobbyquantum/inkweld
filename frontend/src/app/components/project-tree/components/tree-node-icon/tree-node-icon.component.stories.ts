import { ElementType } from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { storyApp } from '../../../../../testing/stories/story-app';
import { TreeNodeIconComponent } from './tree-node-icon.component';

const meta: Meta<TreeNodeIconComponent> = {
  title: 'Project/Tree Node Icon',
  component: TreeNodeIconComponent,
  decorators: [storyApp({ project: 'worldbuilding-empty' })],
  argTypes: {
    type: { control: 'select', options: Object.values(ElementType) },
  },
  args: { type: ElementType.Item, isExpandable: false, isExpanded: false },
};

export default meta;
type Story = StoryObj<TreeNodeIconComponent>;

/** One icon; pick a type in the controls. */
export const Default: Story = {};

/** Every icon the tree picks by itself. */
export const AllTypes: Story = {
  render: () => ({
    props: {
      rows: [
        { label: 'Folder', type: ElementType.Folder, isExpandable: true },
        {
          label: 'Open folder',
          type: ElementType.Folder,
          isExpandable: true,
          isExpanded: true,
        },
        { label: 'Document', type: ElementType.Item },
        {
          label: 'Character, from its template',
          type: ElementType.Worldbuilding,
          schemaId: 'character-v1',
        },
        {
          label: 'Location, from its template',
          type: ElementType.Worldbuilding,
          schemaId: 'location-v1',
        },
        {
          label: 'Worldbuilding with a deleted template',
          type: ElementType.Worldbuilding,
          schemaId: 'deleted-template',
        },
        { label: 'Relationship chart', type: ElementType.RelationshipChart },
        { label: 'Canvas', type: ElementType.Canvas },
        {
          label: 'Map, with an icon of its own',
          type: ElementType.Canvas,
          metadata: { icon: 'map' },
        },
        { label: 'Timeline', type: ElementType.Timeline },
      ],
    },
    template: `
      @for (row of rows; track row.label) {
        <div style="display: flex; align-items: center; gap: 12px; padding: 4px">
          <app-tree-node-icon
            [type]="row.type"
            [schemaId]="row.schemaId"
            [isExpandable]="row.isExpandable ?? false"
            [isExpanded]="row.isExpanded ?? false"
            [metadata]="row.metadata" />
          {{ row.label }}
        </div>
      }`,
  }),
};
