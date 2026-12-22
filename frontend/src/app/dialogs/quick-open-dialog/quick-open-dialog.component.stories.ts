import { inject } from '@angular/core';
import { CommandRegistryService } from '@services/core/command-registry.service';
import { GlobalCommandsService } from '@services/core/global-commands.service';
import { PROJECT_COMMAND_CONTEXT } from '@services/core/quick-open.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { RecentFilesService } from '@services/project/recent-files.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  QuickOpenDialogComponent,
  type QuickOpenDialogData,
} from './quick-open-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Quick Open',
};

export default meta;
type Story = StoryObj;

const RECENT = ['doc-chapter-3', 'char-ada', 'doc-outline'];

/** What the project page does when it opens, after some editing. */
function openProjectPage(): void {
  inject(GlobalCommandsService).register();
  inject(CommandRegistryService).enterContext(PROJECT_COMMAND_CONTEXT);
  const recentFiles = inject(RecentFilesService);
  for (const element of inject(ProjectStateService).elements()) {
    if (RECENT.includes(element.id)) {
      recentFiles.addRecentFile(
        element,
        STORY_USER.username,
        STORY_PROJECT_SLUG
      );
    }
  }
}

/** The dialog as `QuickOpenService` opens it. */
function quickOpen(
  mode: QuickOpenDialogData['mode'],
  app: StoryAppOptions = { project: 'novel-demo', setup: openProjectPage }
): Story {
  const story = dialogStory(QuickOpenDialogComponent, {
    data: { mode },
    width: '600px',
    maxWidth: '90vw',
    maxHeight: '80vh',
    panelClass: 'quick-open-dialog',
    autoFocus: 'dialog',
  });
  return {
    ...story,
    decorators: [story.decorators ?? [], storyApp(app)].flat(),
  };
}

/** Before anything is typed, the files opened last come first. */
export const RecentFiles: Story = quickOpen('files');

/** Matching letters are marked in each name. */
export const FileMatches: Story = {
  ...quickOpen('files'),
  play: async () => {
    await userEvent.type(await screen.findByRole('combobox'), 'land');
    await expect(
      screen.getAllByRole('option', { name: /The Far Landing/ })[0]
    ).toBeVisible();
  },
};

/** No file has a name like that. */
export const NoMatch: Story = {
  ...quickOpen('files'),
  play: async () => {
    await userEvent.type(await screen.findByRole('combobox'), 'submarine');
    await expect(screen.queryAllByRole('option')).toHaveLength(0);
  },
};

/** The command palette: every command, with its shortcut. */
export const Commands: Story = quickOpen('commands');

/** Outside a project there are no files, only commands. */
export const OutsideProject: Story = quickOpen('commands', {
  setup: () => inject(GlobalCommandsService).register(),
});

/** The command palette on a phone. */
export const Phone: Story = {
  ...quickOpen('commands'),
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
