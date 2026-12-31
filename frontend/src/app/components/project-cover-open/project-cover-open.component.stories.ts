import { inject, signal } from '@angular/core';
import {
  type CoverOpenProject,
  ProjectCoverOpenService,
} from '@services/core/project-cover-open.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { ProjectCoverOpenComponent } from './project-cover-open.component';

/** A download that never finishes. */
const pending = () => new Promise<never>(() => undefined);

const nightFerry: CoverOpenProject = {
  title: 'The Night Ferry',
  username: 'ada',
  description:
    'Ada Quill pilots the last ferry across the Low River. The night her ' +
    'missing brother pays for a ticket, she has until morning to find out ' +
    'where he has been.',
  listed: signal(true),
  activated: signal(true),
  pinned: signal(false),
  activationRequired: true,
  shared: false,
  actions: {
    togglePin: () => undefined,
    activate: pending,
    deactivate: pending,
    delete: pending,
  },
  size: () => Promise.resolve(4_812_000),
};

/** Lift a project's cover from a card in the grid, as a click on it does. */
const lifted = (changes: Partial<CoverOpenProject> = {}, coverUrl?: string) =>
  storyApp({
    setup: () => {
      const card = document.createElement('div');
      card.style.cssText =
        'position: fixed; top: 160px; left: 40px; width: 200px; height: 320px';
      if (coverUrl) {
        const image = document.createElement('img');
        image.dataset['testid'] = 'project-cover-image';
        image.src = coverUrl;
        card.append(image);
      }
      document.body.append(card);
      inject(ProjectCoverOpenService).select(
        card,
        { ...nightFerry, ...changes },
        () => new Promise(() => undefined)
      );
      card.remove();
    },
  });

const onShow = async () => {
  await waitFor(() =>
    expect(screen.getByTestId('project-cover-open')).toHaveClass(
      'cover-open--lifted'
    )
  );
};

const meta: Meta<ProjectCoverOpenComponent> = {
  title: 'Components/Project Cover Open',
  component: ProjectCoverOpenComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<ProjectCoverOpenComponent>;

/** The cover lifted off the grid, with the project's details beside it. */
export const Default: Story = {
  decorators: [
    lifted(
      { title: 'The Drowned Lantern' },
      'assets/project-templates/ttrpg-demo/media/cover-the-drowned-lantern.jpg'
    ),
  ],
  play: onShow,
};

/** A project without cover art of its own. */
export const DefaultCover: Story = {
  decorators: [lifted()],
  play: onShow,
};

/** A project that isn't on this device offers to download itself. */
export const NotOnThisDevice: Story = {
  decorators: [lifted({ activated: signal(false) })],
  play: onShow,
};

/** While it downloads. */
export const Downloading: Story = {
  decorators: [lifted({ activated: signal(false) })],
  play: async () => {
    await onShow();
    await userEvent.click(screen.getByTestId('cover-open-begin'));
    const item = await screen.findByRole('progressbar');
    await waitFor(() => expect(item).toBeVisible());
  },
};

/** The menu beside the close button. */
export const Menu: Story = {
  decorators: [lifted()],
  play: async () => {
    await onShow();
    await userEvent.click(screen.getByTestId('cover-open-menu'));
    const item = await screen.findByTestId('cover-open-delete');
    await waitFor(() => expect(item).toBeVisible());
  },
};

/** On a phone the title and button sit under the cover. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [lifted()],
  play: onShow,
};
