import { type CommentThreadResponse } from '@inkweld/index';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, fn, userEvent } from 'storybook/test';

import { API_PENDING, apiError } from '../../../../testing/stories/story-api';
import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../../testing/stories/story-app';
import { CommentPanelComponent } from './comment-panel.component';

const HOUR = 60 * 60 * 1000;
const ago = (hours: number) =>
  new Date(Date.now() - hours * HOUR).toISOString();

const AUTHORS = {
  ada: 'Ada Quill',
  tomas: 'Tomas Reyne',
  imogen: 'Imogen Hale',
};

type Author = keyof typeof AUTHORS;

/** A thread whose messages are [who, what, how many hours ago]. */
function thread(
  id: string,
  messages: [Author, string, number][],
  resolved = false
): CommentThreadResponse {
  const author = (username: Author) => ({
    authorId: `user-${username}`,
    authorName: AUTHORS[username],
    authorUsername: username,
  });
  const [[starter, , started]] = messages;
  return {
    id,
    documentId: 'doc-chapter-2',
    projectId: 'project-ferry',
    ...author(starter),
    resolved,
    createdAt: ago(started),
    updatedAt: ago(started),
    messages: messages.map(([username, text, hours], i) => ({
      id: `${id}-${i}`,
      threadId: id,
      ...author(username),
      text,
      createdAt: ago(hours),
    })),
  };
}

const COIN = '0b9f7a52-5a0e-4a39-9f0c-6b8c4d1e2f31';
const LANDING = '3c1d8e64-7b1f-4c4a-8a2d-7c9d5e2f3a42';
const BELL = '5e2f9f76-8c20-4d5b-9b3e-8daf6f304b53';

const THREADS = [
  thread(COIN, [
    ['tomas', 'Would Ada really keep the coin? She was afraid of it.', 26],
    [
      'ada',
      'She keeps it because she is afraid of it. I can make that clearer.',
      5,
    ],
    ['imogen', 'One line in the next chapter would do it.', 1],
  ]),
  thread(LANDING, [
    [
      'imogen',
      'The landing is on the east bank here, but in chapter one the sun sets behind it. Which one is right, and does the timetable still work if it moves?',
      50,
    ],
  ]),
  thread(BELL, [['ada', 'Bell or horn? Bell.', 80]], true),
];

const LIST = `GET /api/v1/comments/${STORY_USER.username}/${STORY_PROJECT_SLUG}/doc/doc-chapter-2`;

const comments = (answer: unknown) =>
  storyApp({
    mode: 'server',
    api: {
      [LIST]: answer,
      // Nobody here has uploaded a picture.
      'GET /api/v1/users/*/avatar': apiError(404),
    },
  });

const meta: Meta<CommentPanelComponent> = {
  title: 'Project/Comment Panel',
  component: CommentPanelComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [
    componentWrapperDecorator(
      story => `<div style="display: flex; height: 100dvh">${story}</div>`
    ),
  ],
  args: {
    username: STORY_USER.username,
    slug: STORY_PROJECT_SLUG,
    documentId: 'doc-chapter-2',
    isOpen: true,
    canWrite: true,
    threadPositions: { [COIN]: 24, [LANDING]: 300, [BELL]: 460 },
    editorScrollTop: 0,
    editorContentHeight: 700,
    closed: fn(),
    threadSelected: fn(),
  },
};

export default meta;
type Story = StoryObj<CommentPanelComponent>;

/** Each thread sits next to the words it is about; one is resolved. */
export const Threads: Story = {
  decorators: [comments(THREADS)],
};

/** A thread opened to read it all and reply. */
export const ThreadOpen: Story = {
  ...Threads,
  play: async ({ canvas }) => {
    const [first] = await canvas.findAllByTestId('comment-panel-thread');
    await userEvent.click(first);
    await expect(await canvas.findByTestId('panel-reply-input')).toBeVisible();
  },
};

/** Nobody has commented yet, so the panel says how to. */
export const Empty: Story = {
  decorators: [comments([])],
};

/** Waiting for the server. */
export const Loading: Story = {
  decorators: [comments(API_PENDING)],
};

/** The comments couldn't be loaded. */
export const LoadFailed: Story = {
  decorators: [comments(apiError(500))],
};
