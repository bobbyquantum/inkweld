import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, waitFor } from 'storybook/test';

import { storyBook } from '../../../testing/stories/story-book';
import { BookPagesComponent } from './book-pages.component';

const meta: Meta<BookPagesComponent> = {
  title: 'Components/Book Pages',
  component: BookPagesComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [
    componentWrapperDecorator(
      story =>
        `<div style="height: 100dvh; overflow: auto; padding: 24px; box-sizing: border-box">${story}</div>`
    ),
  ],
  args: { book: storyBook() },
};

export default meta;
type Story = StoryObj<BookPagesComponent>;

/** A book, of which only the pages near the view are drawn. */
export const Pages: Story = {
  play: async ({ canvas }) => {
    const [first, ...others] = canvas.getAllByTestId('book-page');
    await waitFor(() => expect(first.querySelector('svg')).toBeVisible());
    await expect(others.at(-1)!.querySelector('svg')).toBeNull();
  },
};

/** An entry of the contents was pressed. */
export const FollowedLink: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('link', { name: 'Go to page 9' })
    );
    const page = canvas.getAllByTestId('book-page')[8];
    await expect(page).toHaveFocus();
    await waitFor(() => expect(page.querySelector('svg')).toBeVisible());
  },
};

/** The program draws no page. */
export const Failed: Story = {
  args: { book: storyBook(() => Promise.reject(new Error('Out of memory'))) },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText("Page 1 couldn't be drawn.")
    ).toBeVisible();
  },
};

/** The pages are as wide as the screen at most. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  play: Pages.play,
};
