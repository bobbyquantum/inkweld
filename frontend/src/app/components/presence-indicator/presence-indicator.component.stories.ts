import { type Provider, signal } from '@angular/core';
import type { PresenceSession, PresenceStatus } from '@inkweld/presence';
import { PresenceService } from '@services/presence/presence.service';
import {
  applicationConfig,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { PresenceIndicatorComponent } from './presence-indicator.component';

const session = (
  username: string,
  status: PresenceStatus,
  color: string
): PresenceSession => ({
  sessionId: `session-${username}`,
  user: { id: `user-${username}`, username, color },
  status,
  location: { kind: 'elements' },
  lastActivityAt: Date.now(),
});

/** Presence comes over a live connection, so the people are put in directly. */
const online = (...sessions: PresenceSession[]) => {
  const presence: Pick<PresenceService, 'users'> = { users: signal(sessions) };
  const provider: Provider = { provide: PresenceService, useValue: presence };
  return [storyApp(), applicationConfig({ providers: [provider] })];
};

const tomas = session('tomas-reyne', 'editing', '#8e24aa');
const elias = session('elias', 'idle', '#1e88e5');
const mira = session('mira.stonehart', 'active', '#43a047');

const meta: Meta<PresenceIndicatorComponent> = {
  title: 'Project/Presence Indicator',
  component: PresenceIndicatorComponent,
};

export default meta;
type Story = StoryObj<PresenceIndicatorComponent>;

/** One other person has the project open. Alone, nothing is shown. */
export const OnePerson: Story = { decorators: online(mira) };

/** Someone writing, someone reading and someone who has stepped away. */
export const DifferentStatuses: Story = {
  decorators: online(tomas, mira, elias),
};

/** After five people the rest are counted. */
export const Crowded: Story = {
  decorators: online(
    tomas,
    mira,
    elias,
    session('lirael', 'active', '#d81b60'),
    session('marcus-webb', 'editing', '#fb8c00'),
    session('theron', 'active', '#00897b'),
    session('isolde', 'idle', '#757575')
  ),
};
