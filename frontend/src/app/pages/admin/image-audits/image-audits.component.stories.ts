import {
  type ImageAuditStats,
  type ImageGenerationAudit,
  ImageGenerationAuditStatus,
  type PaginatedImageAudits,
} from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent, within } from 'storybook/test';

import {
  API_PENDING,
  apiError,
  type StoryRequest,
  type StoryRoutes,
} from '../../../../testing/stories/story-api';
import { storyApp } from '../../../../testing/stories/story-app';
import { AdminImageAuditsComponent } from './image-audits.component';

const audit = (
  id: string,
  username: string | null,
  prompt: string,
  changes: Partial<ImageGenerationAudit> = {}
): ImageGenerationAudit => ({
  id,
  userId: `user-${username ?? 'gone'}`,
  username,
  profileId: 'profile-covers',
  profileName: 'Book covers',
  prompt,
  referenceImageUrls: null,
  outputImageUrls: ['https://v3.fal.media/files/b/cover.png'],
  creditCost: 4,
  status: ImageGenerationAuditStatus.Success,
  message: null,
  createdAt: '2026-05-14T09:12:00Z',
  ...changes,
});

const AUDITS: ImageGenerationAudit[] = [
  audit(
    'audit-1',
    'ada',
    'A salt road crossing a dry sea bed at dawn, one figure with a measuring chain, muted ochre and blue, painted in gouache with room for a title at the top'
  ),
  audit('audit-2', 'iris', 'A victorian glasshouse at night, one lit window', {
    profileName: 'Quick sketches',
    // This service sends the picture itself, and the record only notes it
    outputImageUrls: ['data:image/png;base64,[generated-image]'],
    creditCost: 1,
    createdAt: '2026-05-13T21:40:00Z',
  }),
  audit(
    'audit-3',
    'tomas',
    'The duel in chapter twelve, as graphic as it gets',
    {
      status: ImageGenerationAuditStatus.Moderated,
      message: 'Refused by the provider',
      outputImageUrls: null,
      creditCost: 0,
      createdAt: '2026-05-12T16:05:00Z',
    }
  ),
  audit('audit-4', null, 'Map of an island shaped like a sleeping dog', {
    createdAt: '2026-04-28T08:30:00Z',
  }),
];

const STATS: ImageAuditStats = {
  totalRequests: 61,
  totalCredits: 184,
  successCount: 57,
  moderatedCount: 4,
  byProfile: [],
  byUser: [],
};

const adminApp = (api: StoryRoutes = {}) =>
  storyApp({
    mode: 'server',
    user: { isAdmin: true },
    api: {
      'GET /api/v1/admin/image-audits': ({
        url,
      }: StoryRequest): PaginatedImageAudits => {
        const found = url.searchParams.get('search') ? [] : AUDITS;
        return {
          audits: found,
          total: found.length && 61,
          page: 1,
          limit: 25,
          totalPages: found.length && 3,
        };
      },
      'GET /api/v1/admin/image-audits/stats/summary': STATS,
      ...api,
    },
  });

const meta: Meta<AdminImageAuditsComponent> = {
  title: 'Admin/Image Audits',
  component: AdminImageAuditsComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<AdminImageAuditsComponent>;

/**
 * Requests from several members, one refused and one from a deleted account.
 * The picture can be opened where the service gave a link to it.
 */
export const Default: Story = {
  decorators: [adminApp()],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findAllByTestId('audit-view-image')).toHaveLength(
      2
    );
  },
};

/** The wide table on a phone. */
export const Phone: Story = {
  ...Default,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** Nobody has generated an image yet. */
export const Empty: Story = {
  decorators: [
    adminApp({
      'GET /api/v1/admin/image-audits': {
        audits: [],
        total: 0,
        page: 1,
        limit: 25,
        totalPages: 0,
      } satisfies PaginatedImageAudits,
      'GET /api/v1/admin/image-audits/stats/summary': {
        ...STATS,
        totalRequests: 0,
        totalCredits: 0,
        successCount: 0,
        moderatedCount: 0,
      } satisfies ImageAuditStats,
    }),
  ],
};

/** A search that matches nothing. */
export const SearchNoMatch: Story = {
  decorators: [adminApp()],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(
      await canvas.findByTestId('audit-search-input'),
      'lighthouse'
    );
    await expect(
      await canvas.findByRole('heading', { level: 2 })
    ).toBeVisible();
  },
};

/** Waiting for the server. */
export const Loading: Story = {
  decorators: [
    adminApp({
      'GET /api/v1/admin/image-audits': API_PENDING,
      'GET /api/v1/admin/image-audits/stats/summary': API_PENDING,
    }),
  ],
};

/** The records could not be loaded. */
export const LoadError: Story = {
  decorators: [
    adminApp({
      'GET /api/v1/admin/image-audits': apiError(500),
      'GET /api/v1/admin/image-audits/stats/summary': apiError(500),
    }),
  ],
};
