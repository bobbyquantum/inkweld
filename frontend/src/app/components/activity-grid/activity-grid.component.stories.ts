import type { ProfileActivityDay } from '@inkweld/model/profile-activity-day';
import type { ProfileActivityYear } from '@inkweld/model/profile-activity-year';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { todayIn } from '@utils/calendar-days';
import { expect, userEvent, within } from 'storybook/test';

import { ActivityGridComponent } from './activity-grid.component';

/** A year of a steady writer: most weekdays, few Sundays, a break in August. */
function writingYear(year: number): ProfileActivityDay[] {
  const today = todayIn('UTC');
  const days: ProfileActivityDay[] = [];
  const date = new Date(Date.UTC(year, 0, 1));
  for (let i = 0; date.getUTCFullYear() === year; i++) {
    const day = date.toISOString().slice(0, 10);
    const resting =
      date.getUTCDay() === 0 || date.getUTCMonth() === 7 || i % 5 === 3;
    const words = resting || day > today ? 0 : 180 + ((i * 397) % 1900);
    days.push({ day, words, sessions: words > 0 ? 1 + (i % 3) : 0 });
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return days;
}

function activity(year: number): ProfileActivityYear {
  const days = writingYear(year);
  return {
    year,
    timeZone: 'UTC',
    days,
    totalWords: days.reduce((sum, d) => sum + d.words, 0),
    activeDays: days.filter(d => d.words > 0).length,
    longestStreak: 4,
    currentStreak: 2,
    availableYears: [2025, 2024, 2023],
  };
}

const meta: Meta<ActivityGridComponent> = {
  title: 'Components/Activity Grid',
  component: ActivityGridComponent,
  tags: ['autodocs'],
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 860px">${story}</div>`
    ),
  ],
  args: { data: activity(2025), loading: false },
};

export default meta;
type Story = StoryObj<ActivityGridComponent>;

/** A whole year of writing, with other years to pick from. */
export const FullYear: Story = {};

/** The current year keeps its full width but has no squares after today. */
export const YearInProgress: Story = {
  args: {
    data: {
      ...activity(new Date().getUTCFullYear()),
      availableYears: [new Date().getUTCFullYear()],
    },
  },
};

/** Pointing at a square shows what was written that day. */
export const DayTooltip: Story = {
  play: async ({ canvas, canvasElement }) => {
    const day = canvasElement.querySelector('[data-day="2025-06-12"]');
    await userEvent.hover(day!);
    const tooltip = await canvas.findByTestId('activity-tooltip');
    await expect(within(tooltip).getByText(/words on/)).toBeVisible();
  },
};

/** The shown year stays, dimmed, while another one loads. */
export const LoadingAnotherYear: Story = { args: { loading: true } };

/** The first load, before there is a grid to show. */
export const FirstLoad: Story = { args: { data: null, loading: true } };

/** Someone who hasn't written anything yet. */
export const Empty: Story = { args: { data: null } };

/** On a phone the grid scrolls sideways and the years sit below it. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
