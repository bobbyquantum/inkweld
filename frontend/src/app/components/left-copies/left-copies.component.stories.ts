import { inject } from '@angular/core';
import { asideKey, type SetAside } from '@services/local/copy-plan';
import { ProjectActivationService } from '@services/local/project-activation.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, screen, within } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { LeftCopiesComponent } from './left-copies.component';

/** Copies here of projects that aren't on the server, or in the cloud. */
const copiesOf = (...copies: SetAside[]) =>
  storyApp({
    mode: 'server',
    setup: async () => {
      const activation = inject(ProjectActivationService);
      await Promise.all(
        copies.map((aside, index) => {
          const { projectKey } = aside;
          const projectId = `story-${index}`;
          return activation.activateMoved(
            projectKey,
            asideKey(projectKey, projectId),
            { projectId, aside }
          );
        })
      );
    },
  });

const deleted: SetAside = {
  projectKey: 'story/the-long-road',
  title: 'The Long Road',
  reason: 'deleted',
};

const meta: Meta<LeftCopiesComponent> = {
  title: 'Components/Left Copies',
  component: LeftCopiesComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [
    // The surface colours come from the home page
    componentWrapperDecorator(
      story => `
        <div style="padding-top: 24px; --s: var(--sys-surface);
                    --t1: var(--sys-on-surface);
                    --t2: var(--sys-on-surface-variant);
                    --b: var(--sys-outline-variant)">${story}</div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<LeftCopiesComponent>;

/** Something in the copy may never have been sent. */
export const DeletedElsewhere: Story = { decorators: [copiesOf(deleted)] };

/** Another project was made under the same name, and one is just gone. */
export const Several: Story = {
  decorators: [
    copiesOf(
      deleted,
      {
        projectKey: 'story/winter-tales',
        title: 'Winter Tales',
        reason: 'replaced',
      },
      {
        projectKey: 'story/a-very-long-title',
        title:
          'The Complete and Unabridged Chronicles of the Lighthouse Keeper',
        reason: 'missing',
      }
    ),
  ],
};

/** The buttons go below the text on a phone. */
export const Phone: Story = {
  ...DeletedElsewhere,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** It can't be brought back, so somebody has to type the answer. */
export const DeletingACopy: Story = {
  ...DeletedElsewhere,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByTestId('left-copy-remove'));
    const dialog = within(await screen.findByRole('dialog'));
    await expect(
      dialog.getByText(/the only copy of "The Long Road"/)
    ).toBeInTheDocument();
  },
};
