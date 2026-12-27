import { extendedSchema } from '@components/element-ref/extended-schema';
import { type AutoReviewMarkAttrs } from '@inkweld/prosemirror/schema';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { expect, fn, userEvent } from 'storybook/test';

import {
  API_PENDING,
  type StoryRoutes,
} from '../../../testing/stories/story-api';
import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../testing/stories/story-app';
import { AutoReviewPanelComponent } from './auto-review-panel.component';

const REVIEW = `/api/v1/projects/${STORY_USER.username}/${STORY_PROJECT_SLUG}/docs/doc-chapter-2/auto-review`;

const reviewApp = (api: StoryRoutes = {}) =>
  storyApp({
    mode: 'server',
    api: { [`GET ${REVIEW}/rejections`]: { count: 0 }, ...api },
  });

const NOTES: [string, AutoReviewMarkAttrs][] = [
  [
    'The oars was wet',
    {
      id: 'review-1',
      message: '"Oars" is plural, so the verb should be too.',
      suggestion: 'The oars were wet',
      category: 'grammar',
      severity: 'error',
    },
  ],
  [
    'very, very dark',
    {
      id: 'review-2',
      message: 'The repeated "very" weakens the line.',
      suggestion: 'pitch dark',
      category: 'style',
      severity: 'warning',
    },
  ],
  [
    'He looked at him and he nodded.',
    {
      id: 'review-3',
      message: 'It is not clear who nodded.',
      suggestion: '',
      category: 'clarity',
      severity: 'suggestion',
    },
  ],
];

/** A document whose paragraphs carry the reviewer's notes. */
function reviewedView(): EditorView {
  const paragraphs = NOTES.map(([text, attrs]) =>
    extendedSchema.nodes['paragraph'].create(
      null,
      extendedSchema.text(text, [
        extendedSchema.marks['auto_review'].create(attrs),
      ])
    )
  );
  return new EditorView(null, {
    state: EditorState.create({
      doc: extendedSchema.topNodeType.create(null, paragraphs),
    }),
  });
}

const meta: Meta<AutoReviewPanelComponent> = {
  title: 'Project/Auto-Review Panel',
  component: AutoReviewPanelComponent,
  parameters: { layout: 'fullscreen' },
  argTypes: { editorView: { control: false } },
  decorators: [
    componentWrapperDecorator(
      story => `<div style="width: 280px; height: 100dvh">${story}</div>`
    ),
  ],
  args: {
    username: STORY_USER.username,
    slug: STORY_PROJECT_SLUG,
    docId: 'doc-chapter-2',
    isOpen: true,
    canWrite: true,
    suggestionPositions: { 'review-1': 16, 'review-2': 180, 'review-3': 300 },
    closed: fn(),
  },
};

export default meta;
type Story = StoryObj<AutoReviewPanelComponent>;

/** Before the first review. */
export const Start: Story = {
  decorators: [reviewApp()],
};

/** Suggestions turned down before are remembered until they are reset. */
export const EarlierRejections: Story = {
  decorators: [reviewApp({ [`GET ${REVIEW}/rejections`]: { count: 3 } })],
};

/** The review is running. */
export const Reviewing: Story = {
  decorators: [reviewApp({ [`POST ${REVIEW}/review`]: API_PENDING })],
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByTestId('auto-review-btn'));
    await expect(
      await canvas.findByTestId('auto-review-panel-loading')
    ).toBeVisible();
  },
};

/** The suggestions, next to their text, with the first one opened. */
export const Suggestions: Story = {
  decorators: [reviewApp()],
  render: args => ({ props: { ...args, editorView: reviewedView() } }),
  play: async ({ canvas }) => {
    const [first] = await canvas.findAllByTestId(
      'auto-review-panel-suggestion'
    );
    await userEvent.click(first);
    await expect(
      await canvas.findByTestId('auto-review-accept-btn')
    ).toBeVisible();
  },
};

/** A remark proposes no other words, so there is nothing to accept. */
export const Remark: Story = {
  ...Suggestions,
  play: async ({ canvas }) => {
    const suggestions = await canvas.findAllByTestId(
      'auto-review-panel-suggestion'
    );
    await userEvent.click(suggestions[2]);
    await expect(
      await canvas.findByTestId('auto-review-reject-btn')
    ).toBeVisible();
    await expect(
      canvas.queryByTestId('auto-review-accept-btn')
    ).not.toBeInTheDocument();
  },
};

/** The review found nothing to change. */
export const NothingFound: Story = {
  decorators: [
    reviewApp({
      [`POST ${REVIEW}/review`]: { suggestions: [], clearedMarks: 0 },
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByTestId('auto-review-btn'));
    await expect(
      await canvas.findByTestId('auto-review-panel-empty')
    ).toBeVisible();
  },
};

/** A viewer can't start a review. */
export const ReadOnly: Story = {
  decorators: [reviewApp()],
  args: { canWrite: false },
};
