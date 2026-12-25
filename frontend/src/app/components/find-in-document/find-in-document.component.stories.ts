import { inject } from '@angular/core';
import { FindInDocumentService } from '@services/core/find-in-document.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { FindInDocumentComponent } from './find-in-document.component';

interface SearchState {
  query?: string;
  matches?: number;
  current?: number;
  replaceWith?: string;
}

/** Opens the bar on a search the editor has already answered. */
const search = ({ query, matches, current, replaceWith }: SearchState) =>
  storyApp({
    setup: () => {
      const find = inject(FindInDocumentService);
      find.isOpen.set(true);
      find.query.set(query ?? '');
      find.matchCount.set(matches ?? 0);
      find.currentMatchNumber.set(current ?? 0);
      find.canReplace.set(true);
      find.isReplaceMode.set(replaceWith !== undefined);
      find.replacementText.set(replaceWith ?? '');
    },
  });

const meta: Meta<FindInDocumentComponent> = {
  title: 'Project/Find in Document',
  component: FindInDocumentComponent,
  parameters: { layout: 'fullscreen' },
  // The bar floats in the corner of the editor it searches.
  decorators: [
    componentWrapperDecorator(
      story => `<div style="position: relative; height: 200px">${story}</div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<FindInDocumentComponent>;

/** Just opened, nothing typed. */
export const Opened: Story = {
  decorators: [search({})],
};

/** On the third of twelve matches. */
export const Matches: Story = {
  decorators: [search({ query: 'ferry', matches: 12, current: 3 })],
};

/** Nothing in the document matches. */
export const NoResults: Story = {
  decorators: [search({ query: 'submarine' })],
};

/** With the replace row open. */
export const Replace: Story = {
  decorators: [
    search({
      query: 'ferry',
      matches: 12,
      current: 3,
      replaceWith: 'night boat',
    }),
  ],
};

/** Both rows on a phone. */
export const Phone: Story = {
  ...Replace,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
