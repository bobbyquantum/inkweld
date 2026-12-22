import { inject } from '@angular/core';
import { PublishFormat } from '@models/publish-plan';
import { type PublishedFile, SharePermission } from '@models/published-file';
import { PublishedFilesService } from '@services/publish/published-files.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import { PublishCompleteDialogComponent } from './publish-complete-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Publish Complete',
};

export default meta;
type Story = StoryObj;

const epub: PublishedFile = {
  id: 'published-1',
  projectId: 'project-1',
  filename: 'the-last-ferry.epub',
  format: PublishFormat.EPUB,
  mimeType: 'application/epub+zip',
  size: 486_211,
  planName: 'Reader copy',
  sharePermission: SharePermission.Private,
  createdAt: '2026-05-02T18:20:00.000Z',
  updatedAt: '2026-05-02T18:20:00.000Z',
  metadata: {
    title: 'The Last Ferry',
    author: 'Ada Quill',
    itemCount: 12,
    wordCount: 48_200,
  },
};

/** The dialog as the publish plan tab opens it. */
function publishComplete(
  app: StoryAppOptions,
  file: Partial<PublishedFile> = {}
): Story {
  const story = dialogStory(PublishCompleteDialogComponent, {
    data: {
      file: { ...epub, ...file },
      projectKey: `${STORY_USER.username}/${STORY_PROJECT_SLUG}`,
      blob: new Blob(['epub'], { type: epub.mimeType }),
    },
    width: '480px',
  });
  return {
    ...story,
    decorators: [story.decorators ?? [], storyApp(app)].flat(),
  };
}

/** A Browser profile can only download the file. */
export const Local: Story = publishComplete({ mode: 'local' });

/** On a server, only the author can open it until they share it. */
export const Private: Story = publishComplete({ mode: 'server' });

/** Shared with a link to copy. */
export const Shared: Story = publishComplete(
  { mode: 'server' },
  { sharePermission: SharePermission.Link, shareToken: 'k3J8sQz1Yb' }
);

/** The upload failed: the file is only on this device, and can be retried. */
export const UploadFailed: Story = publishComplete({
  mode: 'server',
  setup: () =>
    inject(PublishedFilesService).lastUploadError.set(
      '503 Service Unavailable'
    ),
});

/** The server refused the file because the account's storage is full. */
export const StorageFull: Story = publishComplete({
  mode: 'server',
  setup: () => {
    const files = inject(PublishedFilesService);
    files.lastUploadError.set('403 Storage quota exceeded');
    files.lastUploadRefusedForQuota.set(true);
  },
});

/** A long file name. */
export const LongFilename: Story = publishComplete(
  { mode: 'server' },
  {
    filename:
      'the-cartographer-of-unremembered-coastlines-and-other-improbable-voyages-advance-reader-copy.epub',
  }
);
