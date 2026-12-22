import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { fn } from 'storybook/test';

import { MediaFilterPanelComponent } from './media-filter-panel.component';

const ELEMENTS = [
  { id: 'char-elara', name: 'Elara Nightwhisper', icon: 'person' },
  { id: 'loc-thornwood', name: 'Thornwood Forest', icon: 'place' },
  {
    id: 'org-council',
    name: 'The Most Honourable Council of Hammers and Anvils',
    icon: 'groups',
  },
];

const TAGS = [
  {
    id: 'protagonist',
    name: 'Protagonist',
    icon: 'star',
    color: '#FFD700',
  },
  { id: 'reference', name: 'Reference', icon: 'image', color: '#1E90FF' },
];

const meta: Meta<MediaFilterPanelComponent> = {
  title: 'Project/Media Filter Panel',
  component: MediaFilterPanelComponent,
  tags: ['autodocs'],
  decorators: [
    componentWrapperDecorator(
      story => `<div style="width: 280px">${story}</div>`
    ),
  ],
  args: {
    filters: {
      category: 'all',
      elementIds: [],
      tagIds: [],
      dateFrom: null,
      dateTo: null,
    },
    availableElements: ELEMENTS,
    availableTags: TAGS,
    filtersChange: fn(),
    addElement: fn(),
    addTag: fn(),
    clearAll: fn(),
    closePanel: fn(),
  },
};

export default meta;
type Story = StoryObj<MediaFilterPanelComponent>;

/** Nothing is filtered yet. */
export const NoFilters: Story = {};

/** Every kind of filter at once, one of them with a long name. */
export const Filtered: Story = {
  args: {
    filters: {
      category: 'inline',
      elementIds: ['char-elara', 'org-council'],
      tagIds: ['protagonist'],
      dateFrom: new Date(2026, 0, 15),
      dateTo: new Date(2026, 5, 30),
    },
  },
};

/** A new project has no elements or tags to filter by. */
export const NewProject: Story = {
  args: { availableElements: [], availableTags: [] },
};
