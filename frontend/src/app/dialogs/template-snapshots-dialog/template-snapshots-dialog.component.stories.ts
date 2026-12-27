import { inject } from '@angular/core';
import { TemplateSnapshotService } from '@services/project/template-snapshot.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { type StoryAppOptions } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import { TemplateSnapshotsDialogComponent } from './template-snapshots-dialog.component';

const TEMPLATE_ID = 'character-v1';

const meta: Meta = {
  title: 'Dialogs/Template Snapshots',
};

export default meta;
type Story = StoryObj;

/** The dialog as the template editor opens it. */
function templateSnapshots(app: StoryAppOptions = {}): Story {
  return dialogStory(
    TemplateSnapshotsDialogComponent,
    {
      data: { templateId: TEMPLATE_ID },
      width: '550px',
      autoFocus: false,
    },
    { project: 'worldbuilding-demo', ...app }
  );
}

/** Earlier versions of the character template. */
export const Default: Story = templateSnapshots({
  setup: async () => {
    const snapshots = inject(TemplateSnapshotService);
    await snapshots.createTemplateSnapshot(
      TEMPLATE_ID,
      'The template we began with'
    );
    await snapshots.createTemplateSnapshot(
      TEMPLATE_ID,
      'Before splitting Magic into its own tab',
      'Affinity, discipline and cost were still one free-text field on the Background tab.'
    );
  },
});

/** A template that hasn't been saved yet. */
export const Empty: Story = templateSnapshots();

/** This device has none, and the server doesn't say which it has. */
export const ServerListMissing: Story = templateSnapshots({
  setup: () => {
    inject(TemplateSnapshotService).listTemplateSnapshots = () =>
      Promise.resolve({ snapshots: [], isComplete: false });
  },
});
