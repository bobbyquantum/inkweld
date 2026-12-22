import {
  OAuthService,
  type OAuthSessionDetails,
  OAuthSessionDetailsGrantsInnerRole,
  type PublicOAuthSession,
} from '@inkweld/index';
import {
  applicationConfig,
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { NEVER, type Observable, of } from 'rxjs';
import { expect, userEvent } from 'storybook/test';

import { storyApp } from '../../../../../testing/stories/story-app';
import { AuthorizedAppsComponent } from './authorized-apps.component';

const sessions: PublicOAuthSession[] = [
  {
    id: 'session-outliner',
    client: { id: 'outliner', name: 'Margin Outliner', logoUri: null },
    createdAt: Date.parse('2026-01-18T09:20:00Z'),
    lastUsedAt: Date.parse('2026-03-01T19:05:00Z'),
    projectCount: 2,
  },
  {
    id: 'session-dictation',
    client: {
      id: 'dictation',
      name: 'Night Desk: dictation, transcripts and notes for long projects',
      logoUri: null,
    },
    createdAt: Date.parse('2025-10-02T22:41:00Z'),
    lastUsedAt: null,
    projectCount: 1,
  },
];

const details: OAuthSessionDetails = {
  session: sessions[0],
  grants: [
    {
      projectId: 'project-ferry',
      projectTitle: 'The Last Ferry to Harrow',
      projectSlug: 'last-ferry',
      role: OAuthSessionDetailsGrantsInnerRole.Editor,
    },
    {
      projectId: 'project-stories',
      projectTitle: 'Short stories',
      projectSlug: 'short-stories',
      role: OAuthSessionDetailsGrantsInnerRole.Viewer,
    },
  ],
};

/** The two calls the tab starts with, typed as the plain-body overloads. */
interface OAuthApiStub {
  listOAuthSessions: () => Observable<PublicOAuthSession[]>;
  getOAuthSessionDetails: () => Observable<OAuthSessionDetails>;
}

/** The OAuth endpoints are not under `/api`, so story routes don't cover them. */
const withSessions = (list: Observable<PublicOAuthSession[]>) => {
  const api: OAuthApiStub = {
    listOAuthSessions: () => list,
    getOAuthSessionDetails: () => of(details),
  };
  return [
    storyApp({
      mode: 'server',
      api: {
        'GET /api/v1/projects': [
          {
            id: 'project-field-guide',
            slug: 'field-guide',
            title: 'A Field Guide to Weather',
            username: 'ada',
          },
        ],
      },
    }),
    applicationConfig({
      providers: [{ provide: OAuthService, useValue: api }],
    }),
  ];
};

const meta: Meta<AuthorizedAppsComponent> = {
  title: 'Settings/Authorized Apps',
  component: AuthorizedAppsComponent,
  decorators: [
    // The width it gets in the settings dialog
    componentWrapperDecorator(
      story => `<div style="max-width: 720px">${story}</div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<AuthorizedAppsComponent>;

/** Two connected apps, one with a long name. */
export const Default: Story = { decorators: withSessions(of(sessions)) };

/** The projects an app can reach, and what it may do there. */
export const Expanded: Story = {
  ...Default,
  play: async ({ canvas }) => {
    const [expand] = await canvas.findAllByTestId('authorized-app-expand');
    await userEvent.click(expand);
    await expect(
      await canvas.findByText('The Last Ferry to Harrow')
    ).toBeVisible();
  },
};

/** Giving an app access to one more project. */
export const AddProject: Story = {
  ...Default,
  play: async context => {
    await Expanded.play?.(context);
    await userEvent.click(
      context.canvas.getByTestId('authorized-app-add-project-btn')
    );
    await expect(
      await context.canvas.findByTestId('authorized-app-add-project-row')
    ).toBeVisible();
  },
};

/** No apps yet. */
export const Empty: Story = { decorators: withSessions(of([])) };

/** Waiting for the server. */
export const Loading: Story = { decorators: withSessions(NEVER) };

/** Permissions on a phone. */
export const Phone: Story = {
  ...Expanded,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
