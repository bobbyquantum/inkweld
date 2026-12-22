import type { Project } from '@inkweld/index';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { ProjectCoverComponent } from './project-cover.component';

const project: Project = {
  id: 'project-night-ferry',
  slug: 'the-night-ferry',
  title: 'The Night Ferry',
  username: 'ada',
  coverImage: null,
  createdDate: '2025-10-01T09:00:00Z',
  updatedDate: '2026-03-02T09:00:00Z',
};

let cover: Blob;

const meta: Meta<ProjectCoverComponent> = {
  title: 'Components/Project Cover',
  component: ProjectCoverComponent,
  decorators: [
    storyApp({
      mode: 'server',
      api: { 'GET /api/v1/projects/*/*/cover': () => cover },
      setup: async () => {
        const image = await fetch(
          'assets/project-templates/ttrpg-demo/media/cover-the-drowned-lantern.jpg'
        );
        cover = await image.blob();
      },
    }),
    // The cover fills whatever holds it
    componentWrapperDecorator(
      story => `<div style="width: 220px; aspect-ratio: 1 / 1.6">${story}</div>`
    ),
  ],
  argTypes: {
    variant: { control: 'inline-radio', options: ['card', 'list', 'small'] },
  },
  args: { project, variant: 'card' },
};

export default meta;
type Story = StoryObj<ProjectCoverComponent>;

/** The default cover carries the author and title. */
export const DefaultCover: Story = {};

/** The project's own cover. */
export const OwnCover: Story = {
  args: {
    project: {
      ...project,
      slug: 'the-drowned-lantern',
      title: 'The Drowned Lantern',
      coverImage: 'cover.jpg',
    },
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByTestId('project-cover-image')
    ).toBeVisible();
  },
};

/** A title long enough to fill the default cover. */
export const LongTitle: Story = {
  args: {
    project: {
      ...project,
      title:
        'The Extraordinarily Incomprehensible Correspondence of Bartholomew Featherstonehaugh, Lamplighter',
      username: 'a-rather-long-pen-name',
    },
  },
};

/** The version on the project's home tab. */
export const ListVariant: Story = { args: { variant: 'list' } };

/** Before the project is known. */
export const Loading: Story = { args: { project: undefined } };
