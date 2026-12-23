import { type CommentThreadResponse } from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { fn } from 'storybook/test';

import { API_PENDING, apiError } from '../../../../testing/stories/story-api';
import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../../testing/stories/story-app';
import { CommentPopoverComponent } from './comment-popover.component';

const THREAD_ID = '0b9f7a52-5a0e-4a39-9f0c-6b8c4d1e2f31';
const STARTED = Date.now() - 26 * 60 * 60 * 1000;

const TOMAS = {
  authorId: 'user-tomas',
  authorName: 'Tomas Reyne',
  authorUsername: 'tomas',
};
const ADA = {
  authorId: STORY_USER.id,
  authorName: 'Ada Quill',
  authorUsername: STORY_USER.username,
};

const THREAD: CommentThreadResponse = {
  id: THREAD_ID,
  documentId: 'doc-chapter-2',
  projectId: 'project-ferry',
  ...TOMAS,
  resolved: false,
  createdAt: new Date(STARTED).toISOString(),
  updatedAt: new Date(STARTED).toISOString(),
  messages: [
    {
      ...TOMAS,
      id: 'message-1',
      threadId: THREAD_ID,
      text: 'Would Ada really keep the coin? She was afraid of it.',
      createdAt: new Date(STARTED).toISOString(),
    },
    {
      ...ADA,
      id: 'message-2',
      threadId: THREAD_ID,
      text: 'She keeps it because she is afraid of it. I can make that clearer.',
      createdAt: new Date(STARTED + 21 * 60 * 60 * 1000).toISOString(),
    },
  ],
};

const COMMENTS = `/api/v1/comments/${STORY_USER.username}/${STORY_PROJECT_SLUG}`;

const threadAnswer = (answer: unknown) =>
  storyApp({
    mode: 'server',
    api: {
      [`GET ${COMMENTS}/threads/${THREAD_ID}`]: answer,
      [`POST ${COMMENTS}/seen`]: {},
      // Nobody here has uploaded a picture.
      'GET /api/v1/users/*/avatar': apiError(404),
    },
  });

const meta: Meta<CommentPopoverComponent> = {
  title: 'Project/Comment Popover',
  component: CommentPopoverComponent,
  parameters: { layout: 'fullscreen' },
  args: {
    username: STORY_USER.username,
    slug: STORY_PROJECT_SLUG,
    position: { x: 40, y: 20 },
    readOnly: false,
    attrs: {
      commentId: THREAD_ID,
      authorName: 'Tomas Reyne',
      preview: 'Would Ada really keep the coin?',
      messageCount: 2,
      resolved: false,
      createdAt: STARTED,
      localOnly: false,
      messages: null,
    },
    closed: fn(),
  },
};

export default meta;
type Story = StoryObj<CommentPopoverComponent>;

/** Clicking commented text opens its thread. */
export const Thread: Story = {
  decorators: [threadAnswer(THREAD)],
};

/** A resolved thread can be opened again. */
export const Resolved: Story = {
  decorators: [threadAnswer({ ...THREAD, resolved: true })],
};

/** A reader sees the thread without a reply box. */
export const ReadOnly: Story = {
  ...Thread,
  args: { readOnly: true },
};

/** Waiting for the server. */
export const Loading: Story = {
  decorators: [threadAnswer(API_PENDING)],
};

/** The thread is gone, or couldn't be loaded. */
export const Unavailable: Story = {
  decorators: [threadAnswer(apiError(404))],
};

/** Without a server, the thread is kept in the document itself. */
export const LocalComment: Story = {
  decorators: [storyApp()],
  args: {
    attrs: {
      commentId: THREAD_ID,
      authorName: 'Ada Quill',
      preview: 'Check the tide table.',
      messageCount: 1,
      resolved: false,
      createdAt: STARTED,
      localOnly: true,
      messages: JSON.stringify([
        {
          id: 'message-1',
          authorName: 'Ada Quill',
          authorUsername: STORY_USER.username,
          text: 'Check the tide table before this goes out.',
          createdAt: STARTED,
        },
      ]),
    },
  },
};
