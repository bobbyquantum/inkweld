import {
  ChangelogService,
  type ChangelogVersion,
} from '@services/core/changelog.service';
import {
  applicationConfig,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { NEVER, type Observable, of, throwError } from 'rxjs';

import { ChangelogComponent } from './changelog.component';

/**
 * The changelog is a static file rather than an API answer, so the states
 * other than "loaded" need the service that reads it replaced.
 */
const changelog = (versions: Observable<ChangelogVersion[]>) =>
  applicationConfig({
    providers: [
      {
        provide: ChangelogService,
        useValue: { getChangelog: () => versions } satisfies Pick<
          ChangelogService,
          'getChangelog'
        >,
      },
    ],
  });

const meta: Meta<ChangelogComponent> = {
  title: 'Pages/Changelog',
  component: ChangelogComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<ChangelogComponent>;

/** The real changelog, with the newest version open. */
export const Default: Story = {};

/** Long entries on a narrow screen. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** Before the file has arrived. */
export const Loading: Story = { decorators: [changelog(NEVER)] };

/** The file could not be read. */
export const LoadError: Story = {
  decorators: [changelog(throwError(() => new Error('Not found')))],
};

/** A changelog with no versions in it. */
export const Empty: Story = { decorators: [changelog(of([]))] };
