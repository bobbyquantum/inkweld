import {
  type AuthorizationInfo,
  type AuthorizationInfoProjectsInner,
  type ConsentResponse,
  OAuthService,
} from '@inkweld/index';
import {
  applicationConfig,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { NEVER, type Observable, of, throwError } from 'rxjs';
import { expect, userEvent, within } from 'storybook/test';

import { provideStoryApp } from '../../../testing/stories/story-app';
import { OAuthConsentComponent } from './oauth-consent.component';

const PROJECTS: AuthorizationInfoProjectsInner[] = [
  { id: 'project-salt-road', title: 'The Salt Road', slug: 'the-salt-road' },
  { id: 'project-harbour', title: 'Harbour Notes', slug: 'harbour-notes' },
  {
    id: 'project-tides',
    title: 'Tide Tables: A Field Guide to Leaving, Returning and Staying Put',
    slug: 'tide-tables',
  },
];

const INFO: AuthorizationInfo = {
  client: {
    id: 'companion',
    clientName: 'Manuscript Companion',
    clientUri: 'https://companion.example',
    logoUri: null,
  },
  projects: PROJECTS,
};

const REQUEST = {
  client_id: 'companion',
  redirect_uri: 'https://companion.example/callback',
  response_type: 'code',
  code_challenge: 'story-challenge',
  code_challenge_method: 'S256',
};

/** The consent endpoints are outside `/api/`, so the story answers them here. */
const consentPage = (
  info: Observable<AuthorizationInfo>,
  consent: () => Observable<ConsentResponse> = () => NEVER,
  queryParams: Record<string, string> = REQUEST
) =>
  applicationConfig({
    providers: [
      ...provideStoryApp({ mode: 'server', route: { queryParams } }),
      {
        provide: OAuthService,
        useValue: {
          getAuthorizationInfo: () => info,
          submitConsent: consent,
        },
      },
    ],
  });

async function authorizeAll(canvasElement: HTMLElement): Promise<void> {
  const canvas = within(canvasElement);
  await userEvent.click(
    await canvas.findByRole('button', { name: /^(select_all )?select all/i })
  );
  await userEvent.click(canvas.getByRole('button', { name: /authorize/i }));
}

const meta: Meta<OAuthConsentComponent> = {
  title: 'Pages/OAuth Consent',
  component: OAuthConsentComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<OAuthConsentComponent>;

/** An app asks for access; no project is picked yet. */
export const Default: Story = { decorators: [consentPage(of(INFO))] };

/** The same request on a phone. */
export const Phone: Story = {
  ...Default,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** The person has no projects to share. */
export const NoProjects: Story = {
  decorators: [consentPage(of({ ...INFO, projects: [] }))],
};

/** All projects picked and the answer on its way to the server. */
export const Authorizing: Story = {
  decorators: [consentPage(of(INFO))],
  play: async ({ canvasElement }) => {
    await authorizeAll(canvasElement);
    await expect(
      await within(canvasElement).findByRole('button', { name: /deny/i })
    ).toBeDisabled();
  },
};

/** Access granted. The page stays open when the app isn't a website. */
export const Complete: Story = {
  decorators: [
    // Only the fragment differs, so the story's frame stays where it is.
    consentPage(of(INFO), () =>
      of({ redirectUri: `${location.href.split('#')[0]}#authorized` })
    ),
  ],
  beforeEach: () => () =>
    history.replaceState(history.state, '', location.href.split('#')[0]),
  play: async ({ canvasElement }) => {
    await authorizeAll(canvasElement);
    await expect(
      await within(canvasElement).findByText('check_circle')
    ).toBeVisible();
  },
};

/** The server doesn't know the app. */
export const UnknownApp: Story = {
  decorators: [
    consentPage(
      throwError(() => ({
        error: {
          error: 'invalid_client',
          error_description: 'Unknown client',
        },
      }))
    ),
  ],
};

/** Opened without the details an app has to send. */
export const IncompleteRequest: Story = {
  decorators: [consentPage(of(INFO), () => NEVER, {})],
};

/** Reading the request. */
export const Loading: Story = { decorators: [consentPage(NEVER)] };
