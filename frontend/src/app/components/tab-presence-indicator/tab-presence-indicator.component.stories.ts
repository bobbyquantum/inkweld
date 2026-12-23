import { signal } from '@angular/core';
import { type PresenceSession, type PresenceStatus } from '@inkweld/presence';
import { PresenceService } from '@services/presence/presence.service';
import {
  type Meta,
  moduleMetadata,
  type StoryObj,
} from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { TabPresenceIndicatorComponent } from './tab-presence-indicator.component';

const session = (
  username: string,
  color: string,
  status: PresenceStatus
): PresenceSession => ({
  sessionId: `session-${username}`,
  user: { id: `user-${username}`, username, color },
  status,
  location: { kind: 'timeline', elementId: 'timeline-moonveil' },
  lastActivityAt: 0,
});

const CO_WRITERS = [
  session('imogen', '#c2185b', 'editing'),
  session('tomas.reyne', '#00796b', 'active'),
  session('elias', '#5d4037', 'idle'),
  session('rhosyn', '#303f9f', 'active'),
  session('mira', '#e65100', 'active'),
  session('lorrin', '#6a1b9a', 'idle'),
  session('kesta', '#2e7d32', 'active'),
];

/**
 * Who is here arrives over a WebSocket, so these stories stand in for the
 * service that holds it.
 */
const presence = (sessions: PresenceSession[]) =>
  moduleMetadata({
    providers: [
      {
        provide: PresenceService,
        useValue: {
          usersAtLocation: () => signal(sessions),
        } satisfies Pick<PresenceService, 'usersAtLocation'>,
      },
    ],
  });

const meta: Meta<TabPresenceIndicatorComponent> = {
  title: 'Components/Tab Presence Indicator',
  component: TabPresenceIndicatorComponent,
  decorators: [storyApp()],
  args: { location: 'timeline:timeline-moonveil', maxDisplayed: 5 },
};

export default meta;
type Story = StoryObj<TabPresenceIndicatorComponent>;

/** Three co-writers on the same tab: one editing, one looking, one idle. */
export const CoWriters: Story = {
  decorators: [presence(CO_WRITERS.slice(0, 3))],
};

/** More people than fit are counted in a chip at the end. */
export const Overflow: Story = {
  decorators: [presence(CO_WRITERS)],
  args: { maxDisplayed: 4 },
};
