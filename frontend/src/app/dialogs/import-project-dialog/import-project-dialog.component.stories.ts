import JSZip from '@progress/jszip-esm';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { API_PENDING, apiError } from '../../../testing/stories/story-api';
import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import { ImportProjectDialogComponent } from './import-project-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Import Project',
};

export default meta;
type Story = StoryObj;

/** An exported copy of the demo novel, named like `slug`. */
async function archive(slug: string): Promise<File> {
  const zip = new JSZip();
  const files = [
    'project',
    'elements',
    'documents',
    'worldbuilding',
    'schemas',
  ].map(name => `${name}.json`);
  await Promise.all(
    files.map(async name => {
      const response = await fetch(
        `assets/project-templates/novel-demo/${name}`
      );
      zip.file(name, await response.text());
    })
  );
  zip.file(
    'manifest.json',
    JSON.stringify({
      version: 1,
      exportedAt: '2026-11-30T20:15:00.000Z',
      projectTitle: 'The Lantern Ferry',
      originalSlug: slug,
    })
  );
  const blob = await zip.generateAsync({ type: 'blob' });
  return new File([blob], `${slug}.inkweld.zip`, { type: 'application/zip' });
}

/** The dialog in a profile set up by `app`. */
function importProject(app: StoryAppOptions = {}): Story {
  return dialogStory(
    ImportProjectDialogComponent,
    {
      data: { username: STORY_USER.username },
      disableClose: true,
      width: '500px',
      maxWidth: '95vw',
    },
    app
  );
}

const chooseFile = async (file: File) =>
  userEvent.upload(await screen.findByTestId('import-file-input'), file);

const chooseArchive = async (slug = 'the-lantern-ferry') => {
  await chooseFile(await archive(slug));
  await screen.findByTestId('import-slug-input');
};

const startImport = async () => {
  await chooseArchive();
  const start = await screen.findByTestId('import-start-button');
  await waitFor(() => expect(start).toBeEnabled());
  await userEvent.click(start);
};

/** Waiting for an archive. */
export const ChooseFile: Story = importProject();

/** A file that isn't an exported project. */
export const DamagedFile: Story = {
  ...ChooseFile,
  play: async () => {
    await chooseFile(
      new File(
        [await new JSZip().generateAsync({ type: 'blob' })],
        'notes.zip',
        {
          type: 'application/zip',
        }
      )
    );
    await expect(
      await screen.findByTestId('import-parse-error')
    ).toBeInTheDocument();
  },
};

/** What is in the archive, and the name it gets here. */
export const Configure: Story = {
  ...ChooseFile,
  play: async () => {
    await chooseArchive();
    await waitFor(() =>
      expect(screen.getByTestId('import-start-button')).toBeEnabled()
    );
  },
};

/** Another project already uses the name. */
export const SlugTaken: Story = {
  ...importProject({ project: 'empty' }),
  play: async () => {
    await chooseArchive();
    const slug = screen.getByTestId('import-slug-input');
    await userEvent.clear(slug);
    await userEvent.type(slug, STORY_PROJECT_SLUG);
    await userEvent.tab();
    await expect(
      await screen.findByText('This slug is already taken')
    ).toBeInTheDocument();
  },
};

/** While the import runs, held here at creating the project. */
export const Importing: Story = {
  ...importProject({
    mode: 'server',
    api: { 'POST /api/v1/projects': API_PENDING },
  }),
  play: async () => {
    await startImport();
    await expect(
      await screen.findByTestId('import-progress')
    ).toBeInTheDocument();
  },
};

/** The project is ready. */
export const Complete: Story = {
  ...ChooseFile,
  play: async () => {
    await startImport();
    await expect(
      await screen.findByTestId('import-success')
    ).toBeInTheDocument();
  },
};

/** The project is here, but the server went away before it had all of it. */
export const NotSent: Story = {
  ...importProject({
    mode: 'server',
    api: {
      'POST /api/v1/projects': {
        id: 'lantern-ferry',
        title: 'The Lantern Ferry',
        slug: 'the-lantern-ferry',
        username: STORY_USER.username,
      },
      'GET /api/v1/projects/*/*': apiError(503),
    },
  }),
  play: async () => {
    await startImport();
    await expect(
      await screen.findByTestId('import-unsent')
    ).toBeInTheDocument();
  },
};

/** The server refused the project. */
export const Failed: Story = {
  ...importProject({
    mode: 'server',
    api: {
      'POST /api/v1/projects': apiError(500, 'The server could not save it'),
    },
  }),
  play: async () => {
    await startImport();
    await expect(await screen.findByTestId('import-error')).toBeInTheDocument();
  },
};
