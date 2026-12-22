import {
  type LegalDocumentResponse,
  LegalDocumentResponseDocument,
} from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { API_PENDING, apiError } from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { LegalPageComponent } from './legal-page.component';

const PRIVACY: LegalDocumentResponse = {
  document: LegalDocumentResponseDocument.Privacy,
  version: '2026-03-01',
  content: `_Last updated 1 March 2026_

This server is run by **The Lamplight Writers**, a small writing group. We keep
what we need to run it and nothing else.

## What we store

- Your username, display name and email address.
- The projects you create here, including drafts, notes and images.
- Sign-in times, for thirty days.

## Who can read your work

Only you and the people you invite to a project. The administrators can reach
the server's files to make backups, and have agreed not to read them.

## Leaving

Delete your account from [the deletion page](/delete-account). Backups that
still hold your work are gone after six weeks.

| Data | Kept for |
| --- | --- |
| Projects | Until you delete them |
| Backups | Six weeks |
| Sign-in log | Thirty days |
`,
};

const TERMS: LegalDocumentResponse = {
  document: LegalDocumentResponseDocument.Terms,
  version: '2026-03-01',
  content: `What you write stays yours. By using this server you agree to:

1. Keep other members' unpublished work to yourself.
2. Upload only images you may use.
3. Write to the administrators before storing more than a few gigabytes.
`,
};

const meta: Meta<LegalPageComponent> = {
  title: 'Pages/Legal',
  component: LegalPageComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<LegalPageComponent>;

/** A privacy policy written in the admin settings, with a link to the terms. */
export const PrivacyPolicy: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      features: { hasPrivacyPolicy: true, hasTerms: true },
      api: { 'GET /api/v1/config/legal/privacy': PRIVACY },
    }),
  ],
};

/** The terms, on a server without a privacy policy. */
export const Terms: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      features: { hasTerms: true },
      route: { data: { document: 'terms' } },
      api: { 'GET /api/v1/config/legal/terms': TERMS },
    }),
  ],
};

/** The policy's table and headings on a phone. */
export const Phone: Story = {
  ...PrivacyPolicy,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** The server has no privacy policy. */
export const NotConfigured: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      api: { 'GET /api/v1/config/legal/privacy': apiError(404) },
    }),
  ],
};

/** The document could not be loaded. */
export const LoadError: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      api: { 'GET /api/v1/config/legal/privacy': apiError(500) },
    }),
  ],
};

/** Waiting for the document, or for the redirect to one hosted elsewhere. */
export const Loading: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      api: { 'GET /api/v1/config/legal/privacy': API_PENDING },
    }),
  ],
};
