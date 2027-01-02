import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import * as bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { getDatabase } from '../src/db/index';
import { projectCollaborators, projects, users } from '../src/db/schema/index';
import {
  ACTIVITY_EVENT_TYPES,
  activityEvents,
  type ActivityEventType,
} from '../src/db/schema/activity-events';
import { pathForLogging } from '../src/middleware/request-logger';
import { RegisterRequestSchema } from '../src/schemas/auth.schemas';
import { getStorageService } from '../src/services/storage.service';
import { rateLimitAddress } from '../src/utils/client-ip';
import { isProjectMediaName } from '../src/utils/storage-segment';
import {
  enablePasswordLoginForTests,
  startTestServer,
  stopTestServer,
  TestClient,
} from './server-test-helper';
import { TEST_PASSWORDS } from './test-credentials';

const OWNER = 'medianame-owner';
const VIEWER = 'medianame-viewer';
const SLUG = 'medianame-project';
const PUBLIC_VIEW = { 'X-Inkweld-Public-View': 'true' };

describe('what the media routes serve', () => {
  let baseUrl: string;
  let owner: TestClient;
  let viewer: TestClient;
  const projectId = crypto.randomUUID();
  const media = `/api/v1/media/${OWNER}/${SLUG}`;
  /** Files beside the media, which have access rules of their own. */
  const internal = ['published%2Ffile-id', '.yjs%2FCURRENT', '.yjs%2F..%2Fpublished%2Ffile-id'];

  beforeAll(async () => {
    ({ baseUrl } = await startTestServer());
    await enablePasswordLoginForTests();
    const db = getDatabase();
    const password = await bcrypt.hash(TEST_PASSWORDS.DEFAULT, 10);
    const ids = { [OWNER]: crypto.randomUUID(), [VIEWER]: crypto.randomUUID() };
    await db.insert(users).values(
      Object.entries(ids).map(([username, id]) => ({
        id,
        username,
        password,
        approved: true,
        enabled: true,
      }))
    );
    await db.insert(projects).values({
      id: projectId,
      slug: SLUG,
      title: 'Media names',
      userId: ids[OWNER],
      isPublic: true,
      publicActivity: true,
      createdDate: Date.now(),
      updatedDate: Date.now(),
    });
    await db.insert(projectCollaborators).values({
      projectId,
      userId: ids[VIEWER],
      role: 'viewer',
      status: 'accepted',
      invitedAt: Date.now(),
    });
    const storage = getStorageService();
    await storage.saveProjectFile(OWNER, SLUG, 'cover.png', Buffer.from('picture'));
    await storage.saveProjectFile(OWNER, SLUG, 'published/file-id', Buffer.from('owner only'));
    await storage.saveProjectFile(OWNER, SLUG, '.yjs/CURRENT', Buffer.from('documents'));
    owner = new TestClient(baseUrl);
    viewer = new TestClient(baseUrl);
    expect(await owner.login(OWNER, TEST_PASSWORDS.DEFAULT)).toBe(true);
    expect(await viewer.login(VIEWER, TEST_PASSWORDS.DEFAULT)).toBe(true);
  });

  afterAll(async () => {
    const db = getDatabase();
    await getStorageService().deleteProjectDirectory(OWNER, SLUG);
    await db.delete(users).where(eq(users.username, OWNER));
    await db.delete(users).where(eq(users.username, VIEWER));
    await stopTestServer();
  });

  it('serves media to a public reader, a viewer and the owner', async () => {
    const anonymous = await fetch(`${baseUrl}${media}/cover.png`, { headers: PUBLIC_VIEW });
    expect(await anonymous.text()).toBe('picture');
    expect((await viewer.request(`${media}/cover.png`)).response.status).toBe(200);
    expect((await owner.request(`${media}/cover.png`)).response.status).toBe(200);
  });

  it.each(internal)('serves %s to nobody', async (name) => {
    const anonymous = await fetch(`${baseUrl}${media}/${name}`, { headers: PUBLIC_VIEW });
    expect(anonymous.status).toBe(404);
    expect((await viewer.request(`${media}/${name}`)).response.status).toBe(404);
    expect((await owner.request(`${media}/${name}`)).response.status).toBe(404);
  });

  it('shows readers of the public link only what was done to the project itself', async () => {
    await getDatabase()
      .insert(activityEvents)
      .values(
        ACTIVITY_EVENT_TYPES.map((eventType) => ({
          projectId,
          eventType,
          entityId: 'file-id',
          createdAt: Date.now(),
        }))
      );
    const path = `/api/v1/activity/projects/${OWNER}/${SLUG}`;
    const publicTypes = async (): Promise<ActivityEventType[]> => {
      const response = await fetch(`${baseUrl}${path}`, { headers: PUBLIC_VIEW });
      const { events } = (await response.json()) as { events: { eventType: ActivityEventType }[] };
      return events.map((event) => event.eventType).toSorted();
    };
    // Not who was invited or joined, what was published, and how a snapshot is called
    const shownTypes = [
      'document_edit',
      'element_created',
      'element_deleted',
      'element_renamed',
      'element_tagged',
      'elements_reorganized',
      'relationship_created',
      'relationship_deleted',
      'worldbuilding_updated',
    ];
    expect(await publicTypes()).toEqual(shownTypes);

    // Those about comments once the owner shares the comments too
    await getDatabase()
      .update(projects)
      .set({ publicComments: true })
      .where(eq(projects.id, projectId));
    expect(await publicTypes()).toEqual([
      'comment_reply_added',
      'comment_thread_created',
      ...shownTypes,
    ]);

    const { json } = await viewer.request(path);
    expect(((await json()) as { events: unknown[] }).events).toHaveLength(
      ACTIVITY_EVENT_TYPES.length
    );
  });

  it('refuses a large body on the sign-in endpoints', async () => {
    const response = await fetch(`${baseUrl}/api/v1/auth/github/exchange-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'x'.repeat(300 * 1024) }),
    });
    expect(response.status).toBe(413);
  });
});

describe('isProjectMediaName', () => {
  it('accepts file names, also ones older than the upload rules', () => {
    for (const name of ['cover.jpg', 'Chapter 1 (draft).md', 'média été.png']) {
      expect(isProjectMediaName(name)).toBe(true);
    }
  });

  it('refuses paths and hidden names', () => {
    for (const name of ['', '.yjs', '.yjs/CURRENT', 'published/x', 'a\\b', '../x', 'a\0']) {
      expect(isProjectMediaName(name)).toBe(false);
    }
  });
});

describe('rateLimitAddress', () => {
  it('counts IPv6 addresses by their /64', () => {
    expect(rateLimitAddress('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(rateLimitAddress('2001:DB8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64');
    expect(rateLimitAddress('[2001:db8::1]')).toBe('2001:db8:0:0::/64');
    expect(rateLimitAddress('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
    expect(rateLimitAddress('2001:db8:1:3::1')).not.toBe(rateLimitAddress('2001:db8:1:2::1'));
  });

  it('leaves IPv4, IPv4-mapped and unreadable addresses as they are', () => {
    for (const ip of ['203.0.113.5', '::ffff:203.0.113.5', 'not:an:address', '1::2::3']) {
      expect(rateLimitAddress(ip)).toBe(ip);
    }
  });
});

describe('credentials and registration text', () => {
  it('keeps share tokens out of the logs', () => {
    expect(pathForLogging('/api/v1/share/secret/info')).toBe('/api/v1/share/<token>');
    expect(pathForLogging('/share/secret')).toBe('/share/<token>');
  });

  it('refuses a display name with room for a message', () => {
    const accepts = (name: string) =>
      RegisterRequestSchema.safeParse({ username: 'someone', name }).success;
    expect(accepts('Zoë O’Neill')).toBe(true);
    expect(accepts('x'.repeat(101))).toBe(false);
    expect(accepts('Bob\nYour account is overdue')).toBe(false);
  });
});
