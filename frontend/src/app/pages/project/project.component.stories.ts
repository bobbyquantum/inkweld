import { inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { ProjectStateService } from '@services/project/project-state.service';
import {
  type Decorator,
  type Meta,
  moduleMetadata,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, waitFor } from 'storybook/test';

import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../testing/stories/story-app';
import { ProjectComponent } from './project.component';
import { projectTabRoutes } from './project-tab.routes';

/** Opens a tab of the demo novel by its address, as the app does. */
const projectPage = (path: string): Decorator =>
  storyApp({
    project: 'novel-demo',
    setup: async () => {
      const state = inject(ProjectStateService);
      state.setExpanded('folder-manuscript', true);
      const router = inject(Router);
      router.resetConfig([
        { path: ':username/:slug', children: projectTabRoutes },
      ]);
      await router.navigateByUrl(
        `/${STORY_USER.username}/${STORY_PROJECT_SLUG}/${path}`
      );
    },
  }) as Decorator;

const meta: Meta<ProjectComponent> = {
  title: 'Project/Project Page',
  component: ProjectComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [
    // The page reads the open tab from the router, not from a fixed route.
    moduleMetadata({
      providers: [
        {
          provide: ActivatedRoute,
          useFactory: () => inject(Router).routerState.root,
        },
      ],
    }),
  ],
};

export default meta;
type Story = StoryObj<ProjectComponent>;

/** A novel open at its first chapter: the tree, the tabs and the editor. */
export const Chapter: Story = {
  decorators: [projectPage('document/doc-chapter-1')],
  play: async ({ canvas }) => {
    const editor = await canvas.findByTestId('document-editor');
    await waitFor(() => expect(editor).toBeVisible());
  },
};

/** On a phone the tree moves into a drawer behind the menu button. */
export const Phone: Story = {
  decorators: [projectPage('folder/folder-manuscript')],
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
