import { inject } from '@angular/core';
import type { ProjectStatsResponse } from '@models/writing-stats';
import { ProjectStateService } from '@services/project/project-state.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { API_PENDING } from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { ProjectStatsSummaryComponent } from './project-stats-summary.component';

/** A month of drafting, with a day off here and there. */
const daily = Array.from({ length: 30 }, (_, i) => ({
  day: new Date(Date.now() - (29 - i) * 86_400_000).toISOString().slice(0, 10),
  words: i % 6 === 4 ? 0 : 250 + ((i * 613) % 1700),
})).filter(d => d.words > 0);
const totalWords = daily.reduce((sum, d) => sum + d.words, 0);

const stats: ProjectStatsResponse = {
  projectId: 'project-night-ferry',
  windowDays: 30,
  totalWords,
  daily,
  contributors: [{ userId: 'user-ada', username: 'ada', words: totalWords }],
};

const share = (userId: string, username: string | null, percent: number) => ({
  userId,
  username,
  words: Math.round((totalWords * percent) / 100),
});

/** A server project; its data lives elsewhere, so only its name is set. */
const withStats = (answer: unknown) =>
  storyApp({
    mode: 'server',
    api: { 'GET /api/v1/stats/projects/ada/the-night-ferry': answer },
    setup: () =>
      inject(ProjectStateService).project.set({
        id: 'project-night-ferry',
        slug: 'the-night-ferry',
        title: 'The Night Ferry',
        username: 'ada',
        createdDate: '2025-10-01T09:00:00Z',
        updatedDate: '2026-03-02T09:00:00Z',
      }),
  });

const meta: Meta<ProjectStatsSummaryComponent> = {
  title: 'Project/Stats Summary',
  component: ProjectStatsSummaryComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 760px">${story}</div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<ProjectStatsSummaryComponent>;

/** The last month of someone who writes alone. */
export const OneWriter: Story = { decorators: [withStats(stats)] };

/** With several writers, who wrote how much. */
export const SeveralWriters: Story = {
  decorators: [
    withStats({
      ...stats,
      contributors: [
        share('user-ada', 'ada', 46),
        share('user-tomas', 'tomas', 24),
        share('user-mira', 'mira-stonehart-of-silverhollow', 14),
        share('user-elias', 'elias', 8),
        // An account that has since been deleted
        share('9f3b6c1e-77a2-4c55-8f0e-2f1f6b1d0c11', null, 5),
        share('user-lirael', 'lirael', 3),
      ],
    }),
  ],
};

/** A month without any writing. */
export const NothingWritten: Story = {
  decorators: [
    withStats({ ...stats, totalWords: 0, daily: [], contributors: [] }),
  ],
};

/** Waiting for the server. */
export const Loading: Story = { decorators: [withStats(API_PENDING)] };

/** Several writers on a phone. */
export const Phone: Story = {
  ...SeveralWriters,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
