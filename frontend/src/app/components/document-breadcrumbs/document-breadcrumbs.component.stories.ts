import { inject } from '@angular/core';
import { ProjectStateService } from '@services/project/project-state.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { DocumentBreadcrumbsComponent } from './document-breadcrumbs.component';

const meta: Meta<DocumentBreadcrumbsComponent> = {
  title: 'Project/Document Breadcrumbs',
  component: DocumentBreadcrumbsComponent,
  parameters: { layout: 'fullscreen' },
  args: { elementId: 'doc-chapter-2' },
};

export default meta;
type Story = StoryObj<DocumentBreadcrumbsComponent>;

/** The path to a chapter inside the manuscript folder. */
export const Default: Story = {
  decorators: [storyApp({ project: 'novel-demo' })],
};

/** Each step opens a menu of what's inside; the current one is bold. */
export const BrowseFolder: Story = {
  decorators: [storyApp({ project: 'novel-demo' })],
  play: async ({ canvas }) => {
    await userEvent.click(
      canvas.getByTestId('breadcrumb-segment-folder-manuscript')
    );
    const item = await screen.findByRole('menuitem', { name: /Low Water/ });
    await waitFor(() => expect(item).toBeVisible());
  },
};

/** On a phone a long path scrolls sideways. */
export const LongPathOnPhone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [
    storyApp({
      project: 'novel-demo',
      setup: () => {
        const state = inject(ProjectStateService);
        const names: Record<string, string> = {
          'folder-manuscript':
            'Book One: The Night Ferry and Other Crossings of the Low River',
          'doc-chapter-2':
            'Chapter Two, in which the water is lower than anyone remembers',
        };
        for (const element of state.elements()) {
          if (names[element.id]) state.renameNode(element, names[element.id]);
        }
      },
    }),
  ],
};
