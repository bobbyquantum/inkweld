/**
 * Integration tests for route handlers with 0% function coverage.
 * Tests robots, admin, admin-config, announcement and snapshot routes.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'bun:test';
import { getDatabase } from '../src/db/index';
import { activityEvents, users, projects, announcements } from '../src/db/schema/index';
import { eq } from 'drizzle-orm';
import * as bcrypt from 'bcryptjs';
import {
  startTestServer,
  stopTestServer,
  TestClient,
  enablePasswordLoginForTests,
} from './server-test-helper';

// Resolved in beforeAll: the DB is only initialized once startTestServer()
// has run, and this file may be the first one bun loads.
let db: ReturnType<typeof getDatabase>;
let client: TestClient;
let adminClient: TestClient;
let testServer: { port: number; baseUrl: string };

const ADMIN_ID = crypto.randomUUID();
const USER_ID = crypto.randomUUID();

beforeAll(async () => {
  testServer = await startTestServer();
  db = getDatabase();
  // Legacy password-flow tests: opt in to PASSWORD_LOGIN_ENABLED.
  await enablePasswordLoginForTests();
  client = new TestClient(testServer.baseUrl);
  adminClient = new TestClient(testServer.baseUrl);

  // Clean up
  await db.delete(users).where(eq(users.username, 'routeadmin'));
  await db.delete(users).where(eq(users.username, 'routeuser'));

  const hashedPassword = await bcrypt.hash('adminpass123', 10);

  // Create admin user
  await db.insert(users).values({
    id: ADMIN_ID,
    username: 'routeadmin',
    email: 'routeadmin@example.com',
    password: hashedPassword,
    approved: true,
    enabled: true,
    isAdmin: true,
  });

  // Create regular user
  await db.insert(users).values({
    id: USER_ID,
    username: 'routeuser',
    email: 'routeuser@example.com',
    password: hashedPassword,
    approved: true,
    enabled: true,
    isAdmin: false,
  });

  await adminClient.login('routeadmin', 'adminpass123');
  await client.login('routeuser', 'adminpass123');
});

afterAll(async () => {
  await db.delete(announcements);
  await db.delete(users).where(eq(users.username, 'routeadmin'));
  await db.delete(users).where(eq(users.username, 'routeuser'));
  await db.delete(users).where(eq(users.username, 'pendinguser'));
  await stopTestServer();
});

// ============================================
// ROBOTS.TXT
// ============================================
describe('Robots.txt Route', () => {
  it('should return robots.txt content', async () => {
    const { response } = await client.request('/robots.txt');
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('User-agent: *');
    expect(text).toContain('GPTBot');
    expect(response.headers.get('content-type')).toContain('text/plain');
  });
});

// ============================================
// ADMIN ROUTES
// ============================================
describe('Admin Routes', () => {
  it('should reject non-admin access', async () => {
    const { response } = await client.request('/api/v1/admin/users/pending');
    expect(response.status).toBe(403);
  });

  it('should list pending users', async () => {
    const { response, json } = await adminClient.request('/api/v1/admin/users/pending');
    expect(response.status).toBe(200);
    const data = await json();
    expect(Array.isArray(data)).toBe(true);
  });

  describe('user management', () => {
    let pendingUserId: string;

    beforeEach(async () => {
      await db.delete(users).where(eq(users.username, 'pendinguser'));
      pendingUserId = crypto.randomUUID();
      const hashedPassword = await bcrypt.hash('pending123', 10);
      await db.insert(users).values({
        id: pendingUserId,
        username: 'pendinguser',
        email: 'pending@example.com',
        password: hashedPassword,
        approved: false,
        enabled: true,
        isAdmin: false,
      });
    });

    it('should approve a user', async () => {
      const { response, json } = await adminClient.request(
        `/api/v1/admin/users/${pendingUserId}/approve`,
        { method: 'POST' }
      );
      expect(response.status).toBe(200);
      const data = await json();
      expect(data.approved).toBe(true);
    });

    it('should reject a user', async () => {
      const { response, json } = await adminClient.request(
        `/api/v1/admin/users/${pendingUserId}/reject`,
        { method: 'POST' }
      );
      expect(response.status).toBe(200);
      const data = await json();
      expect(data.message).toBe('User rejected');
    });

    it('keeps a rejected user out of the pending list but in the user list', async () => {
      await adminClient.request(`/api/v1/admin/users/${pendingUserId}/reject`, {
        method: 'POST',
      });

      const pending = (await (
        await adminClient.request('/api/v1/admin/users/pending')
      ).json()) as Array<{ id: string }>;
      expect(pending.some((u) => u.id === pendingUserId)).toBe(false);

      const list = (await (
        await adminClient.request('/api/v1/users?search=pendinguser')
      ).json()) as {
        users: Array<{ id: string; approved: boolean; rejectedAt: number | null }>;
      };
      const entry = list.users.find((u) => u.id === pendingUserId);
      expect(entry?.approved).toBe(false);
      expect(typeof entry?.rejectedAt).toBe('number');

      const row = (await db.select().from(users).where(eq(users.id, pendingUserId)))[0];
      expect(row.rejectedAt).not.toBeNull();
    });

    it('lists a not-yet-decided user as pending with no rejection', async () => {
      const pending = (await (
        await adminClient.request('/api/v1/admin/users/pending')
      ).json()) as Array<{ id: string; rejectedAt: number | null }>;
      const entry = pending.find((u) => u.id === pendingUserId);
      expect(entry).toBeDefined();
      expect(entry?.rejectedAt).toBeNull();
    });

    it('approves a user that was rejected earlier', async () => {
      await adminClient.request(`/api/v1/admin/users/${pendingUserId}/reject`, {
        method: 'POST',
      });
      const { response, json } = await adminClient.request(
        `/api/v1/admin/users/${pendingUserId}/approve`,
        { method: 'POST' }
      );
      expect(response.status).toBe(200);
      const data = (await json()) as { approved: boolean; rejectedAt: number | null };
      expect(data.approved).toBe(true);
      expect(data.rejectedAt).toBeNull();
    });

    it('tells a rejected sign-in apart from a pending one', async () => {
      const signIn = async () => {
        const res = await fetch(`${testServer.baseUrl}/api/v1/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'pendinguser', password: 'pending123' }),
        });
        return { status: res.status, body: (await res.json()) as { code?: string } };
      };

      const pending = await signIn();
      expect(pending.status).toBe(403);
      expect(pending.body.code).toBe('ACCOUNT_PENDING');

      await adminClient.request(`/api/v1/admin/users/${pendingUserId}/reject`, {
        method: 'POST',
      });
      const rejected = await signIn();
      expect(rejected.status).toBe(403);
      expect(rejected.body.code).toBe('ACCOUNT_REJECTED');
    });

    it('should disable a user', async () => {
      const { response, json } = await adminClient.request(
        `/api/v1/admin/users/${pendingUserId}/disable`,
        { method: 'POST' }
      );
      expect(response.status).toBe(200);
      const data = await json();
      expect(data.enabled).toBe(false);
    });

    it('should enable a user', async () => {
      const { response, json } = await adminClient.request(
        `/api/v1/admin/users/${pendingUserId}/enable`,
        { method: 'POST' }
      );
      expect(response.status).toBe(200);
      const data = await json();
      expect(data.enabled).toBe(true);
    });

    it('should set user admin status', async () => {
      const { response, json } = await adminClient.request(
        `/api/v1/admin/users/${pendingUserId}/set-admin`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isAdmin: true }),
        }
      );
      expect(response.status).toBe(200);
      const data = await json();
      expect(data.isAdmin).toBe(true);
    });

    it('should set a per-user sync-quota override', async () => {
      const { response, json } = await adminClient.request(
        `/api/v1/admin/users/${pendingUserId}/quota`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ syncQuotaBytes: 5242880 }),
        }
      );
      expect(response.status).toBe(200);
      const data = await json();
      expect(data.syncQuotaBytes).toBe(5242880);
      expect(typeof data.storageUsedBytes).toBe('number');
    });

    it('should clear a sync-quota override with null', async () => {
      const { response, json } = await adminClient.request(
        `/api/v1/admin/users/${pendingUserId}/quota`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ syncQuotaBytes: null }),
        }
      );
      expect(response.status).toBe(200);
      const data = await json();
      expect(data.syncQuotaBytes).toBeNull();
    });

    it('should reject a negative sync-quota value', async () => {
      const { response } = await adminClient.request(`/api/v1/admin/users/${pendingUserId}/quota`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syncQuotaBytes: -1 }),
      });
      expect(response.status).toBe(400);
    });

    it('should refuse quota changes from a non-admin', async () => {
      const { response } = await client.request(`/api/v1/admin/users/${pendingUserId}/quota`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syncQuotaBytes: 1 }),
      });
      expect(response.status).toBe(403);
    });

    it('should return 404 when setting quota for a missing user', async () => {
      const { response } = await adminClient.request(
        `/api/v1/admin/users/${crypto.randomUUID()}/quota`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ syncQuotaBytes: 1024 }),
        }
      );
      expect(response.status).toBe(404);
    });

    it('should delete a user', async () => {
      const { response, json } = await adminClient.request(`/api/v1/admin/users/${pendingUserId}`, {
        method: 'DELETE',
      });
      expect(response.status).toBe(200);
      const data = await json();
      expect(data.message).toBe('User deleted');
    });

    it('should return 404 for non-existent user', async () => {
      const { response } = await adminClient.request(
        '/api/v1/admin/users/non-existent-id/approve',
        { method: 'POST' }
      );
      expect(response.status).toBe(404);
    });
  });
});

// ============================================
// ADMIN CONFIG ROUTES
// ============================================
describe('Admin Config Routes', () => {
  it('should reject non-admin access', async () => {
    const { response } = await client.request('/api/v1/admin/config');
    expect(response.status).toBe(403);
  });

  it('should list config keys', async () => {
    const { response, json } = await adminClient.request('/api/v1/admin/config/keys');
    expect(response.status).toBe(200);
    const data = await json();
    expect(Array.isArray(data)).toBe(true);
    expect(data.length).toBeGreaterThan(0);
    expect(data[0]).toHaveProperty('key');
    expect(data[0]).toHaveProperty('category');
  });

  it('should get all config values', async () => {
    const { response, json } = await adminClient.request('/api/v1/admin/config');
    expect(response.status).toBe(200);
    const data = await json();
    expect(typeof data).toBe('object');
  });

  it('should get config by category', async () => {
    const { response, json } = await adminClient.request('/api/v1/admin/config/category/general');
    expect(response.status).toBe(200);
    const data = await json();
    expect(typeof data).toBe('object');
  });

  it('should get a single config value', async () => {
    const { response, json } = await adminClient.request(
      '/api/v1/admin/config/USER_APPROVAL_REQUIRED'
    );
    expect(response.status).toBe(200);
    const data = await json();
    expect(data).toHaveProperty('key');
    expect(data).toHaveProperty('source');
  });

  it.each([
    ['the full list', '/api/v1/admin/config', true],
    ['a category', '/api/v1/admin/config/category/github', true],
    ['a single value', '/api/v1/admin/config/GITHUB_CLIENT_SECRET', false],
  ])('should hide a secret set by an environment variable in %s', async (_label, path, keyed) => {
    const previous = process.env['GITHUB_CLIENT_SECRET'];
    process.env['GITHUB_CLIENT_SECRET'] = 'env-client-secret';
    try {
      const { json } = await adminClient.request(path);
      const data = await json();
      const secret = keyed ? data.GITHUB_CLIENT_SECRET : data;
      expect(secret.source).toBe('environment');
      expect(secret.value).toBe('********');
    } finally {
      if (previous === undefined) delete process.env['GITHUB_CLIENT_SECRET'];
      else process.env['GITHUB_CLIENT_SECRET'] = previous;
    }
  });

  it('should return 400 for invalid config key', async () => {
    const { response } = await adminClient.request('/api/v1/admin/config/invalid_key_xyz');
    expect(response.status).toBe(400);
  });

  it('should set and delete a config value', async () => {
    // Set
    const { response: setRes, json: setJson } = await adminClient.request(
      '/api/v1/admin/config/USER_APPROVAL_REQUIRED',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: 'true' }),
      }
    );
    expect(setRes.status).toBe(200);
    const setData = await setJson();
    expect(setData).toHaveProperty('source', 'database');

    // Delete (revert)
    const { response: delRes } = await adminClient.request(
      '/api/v1/admin/config/USER_APPROVAL_REQUIRED',
      { method: 'DELETE' }
    );
    expect(delRes.status).toBe(200);
  });
});

// ============================================
// ANNOUNCEMENT ROUTES
// ============================================
describe('Announcement Routes', () => {
  let announcementId: string;

  describe('admin announcement management', () => {
    it('should create an announcement', async () => {
      const { response, json } = await adminClient.request('/api/v1/admin/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Test Announcement',
          content: 'This is a test announcement body.',
          type: 'announcement',
          priority: 'normal',
        }),
      });
      expect(response.status).toBe(201);
      const data = await json();
      expect(data.title).toBe('Test Announcement');
      announcementId = data.id;
    });

    it('should list all announcements (admin)', async () => {
      const { response, json } = await adminClient.request('/api/v1/admin/announcements');
      expect(response.status).toBe(200);
      const data = await json();
      expect(Array.isArray(data)).toBe(true);
      expect(data.length).toBeGreaterThanOrEqual(1);
    });

    it('should get a single announcement (admin)', async () => {
      const { response, json } = await adminClient.request(
        `/api/v1/admin/announcements/${announcementId}`
      );
      expect(response.status).toBe(200);
      const data = await json();
      expect(data.id).toBe(announcementId);
    });

    it('should update an announcement', async () => {
      const { response, json } = await adminClient.request(
        `/api/v1/admin/announcements/${announcementId}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'Updated Announcement' }),
        }
      );
      expect(response.status).toBe(200);
      const data = await json();
      expect(data.title).toBe('Updated Announcement');
    });

    it('should publish an announcement', async () => {
      const { response, json } = await adminClient.request(
        `/api/v1/admin/announcements/${announcementId}/publish`,
        { method: 'POST' }
      );
      expect(response.status).toBe(200);
      const data = await json();
      expect(data.publishedAt).toBeTruthy();
    });

    it('should unpublish an announcement', async () => {
      const { response, json } = await adminClient.request(
        `/api/v1/admin/announcements/${announcementId}/unpublish`,
        { method: 'POST' }
      );
      expect(response.status).toBe(200);
      const data = await json();
      expect(data.publishedAt).toBeNull();
    });

    it('should return 404 for non-existent announcement', async () => {
      const { response } = await adminClient.request('/api/v1/admin/announcements/non-existent-id');
      expect(response.status).toBe(404);
    });
  });

  describe('authenticated user announcements', () => {
    beforeAll(async () => {
      // Publish the announcement so it shows for users
      await adminClient.request(`/api/v1/admin/announcements/${announcementId}/publish`, {
        method: 'POST',
      });
    });

    it('should list announcements for authenticated user', async () => {
      const { response, json } = await client.request('/api/v1/announcements');
      expect(response.status).toBe(200);
      const data = await json();
      expect(Array.isArray(data)).toBe(true);
    });

    it('should get unread count', async () => {
      const { response, json } = await client.request('/api/v1/announcements/unread-count');
      expect(response.status).toBe(200);
      const data = await json();
      expect(typeof data.count).toBe('number');
    });

    it('should mark announcement as read', async () => {
      const { response, json } = await client.request(
        `/api/v1/announcements/${announcementId}/read`,
        { method: 'POST' }
      );
      expect(response.status).toBe(200);
      const data = await json();
      expect(data.message).toContain('read');
    });

    it('should mark all as read', async () => {
      const { response, json } = await client.request('/api/v1/announcements/read-all', {
        method: 'POST',
      });
      expect(response.status).toBe(200);
      const data = await json();
      expect(data.message).toContain('read');
    });

    it('should return 404 for non-existent announcement mark-read', async () => {
      const { response } = await client.request('/api/v1/announcements/non-existent-id/read', {
        method: 'POST',
      });
      expect(response.status).toBe(404);
    });
  });

  describe('public announcements', () => {
    it('should list public announcements', async () => {
      const unauthClient = new TestClient(testServer.baseUrl);
      const { response, json } = await unauthClient.request('/api/v1/announcements/public');
      expect(response.status).toBe(200);
      const data = await json();
      expect(Array.isArray(data)).toBe(true);
    });
  });

  describe('cleanup', () => {
    it('should delete the announcement', async () => {
      const { response, json } = await adminClient.request(
        `/api/v1/admin/announcements/${announcementId}`,
        { method: 'DELETE' }
      );
      expect(response.status).toBe(200);
      const data = await json();
      expect(data.message).toContain('deleted');
    });
  });
});

// ============================================
// SNAPSHOT ROUTES
// ============================================
describe('Snapshot Routes', () => {
  let projectId: string;
  let snapshotId: string;

  beforeAll(async () => {
    // Create a project for snapshot tests
    await db.delete(projects).where(eq(projects.slug, 'snap-test-project'));
    projectId = crypto.randomUUID();
    await db.insert(projects).values({
      id: projectId,
      name: 'Snap Test Project',
      title: 'Snap Test Project',
      slug: 'snap-test-project',
      userId: USER_ID,
      createdDate: Date.now(),
      updatedDate: Date.now(),
    });
  });

  afterAll(async () => {
    await db.delete(projects).where(eq(projects.slug, 'snap-test-project'));
  });

  it('should list snapshots (empty)', async () => {
    const { response, json } = await client.request(
      '/api/v1/snapshots/routeuser/snap-test-project'
    );
    expect(response.status).toBe(200);
    expect(await json()).toEqual([]);
  });

  it('should create a snapshot', async () => {
    const { response, json } = await client.request(
      '/api/v1/snapshots/routeuser/snap-test-project',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId: 'doc-123',
          name: 'Test Snapshot',
          description: 'A test snapshot',
          xmlContent: '<doc>Hello</doc>',
          wordCount: 1,
        }),
      }
    );
    expect(response.status).toBe(201);
    const data = await json();
    expect(data.name).toBe('Test Snapshot');
    snapshotId = data.id;
  });

  describe('one that was taken earlier', () => {
    const send = async (createdAt: string, name = 'On the train') => {
      const { response, json } = await client.request(
        '/api/v1/snapshots/routeuser/snap-test-project',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ documentId: 'doc-late', name, createdAt }),
        }
      );
      return { status: response.status, data: await json() };
    };
    const TAKEN = '2026-01-02T03:04:05.678Z';

    it('should keep the time it was taken', async () => {
      const { status, data } = await send(TAKEN);
      expect(status).toBe(201);
      expect(data.createdAt).toBe(TAKEN);
    });

    it('should store one that is sent again only once', async () => {
      const countEvents = () =>
        db.$count(activityEvents, eq(activityEvents.eventType, 'snapshot_created'));
      const first = await send(TAKEN);
      const events = await countEvents();

      const again = await send(TAKEN);
      expect(again.status).toBe(201);
      expect(again.data).toEqual(first.data);
      expect(await countEvents()).toBe(events);

      const other = await send(TAKEN, 'Another name');
      expect(other.data.id).not.toBe(first.data.id);
    });

    it('should not take a time in the future', async () => {
      const { data } = await send('2999-01-01T00:00:00.000Z');
      expect(Date.parse(data.createdAt)).toBeLessThanOrEqual(Date.now());
    });

    it('should refuse what is not a time', async () => {
      expect((await send('yesterday')).status).toBe(400);
    });
  });

  it('should get a single snapshot', async () => {
    const { response, json } = await client.request(
      `/api/v1/snapshots/routeuser/snap-test-project/${snapshotId}`
    );
    expect(response.status).toBe(200);
    const data = await json();
    expect(data.id).toBe(snapshotId);
    expect(data.xmlContent).toBe('<doc>Hello</doc>');
  });

  it('should preview a snapshot', async () => {
    const { response, json } = await client.request(
      `/api/v1/snapshots/routeuser/snap-test-project/${snapshotId}/preview`
    );
    expect(response.status).toBe(200);
    const data = await json();
    expect(data.id).toBe(snapshotId);
  });

  it('should restore a snapshot', async () => {
    const { response, json } = await client.request(
      `/api/v1/snapshots/routeuser/snap-test-project/${snapshotId}/restore`,
      { method: 'POST' }
    );
    expect(response.status).toBe(200);
    const data = await json();
    expect(data.snapshotId).toBe(snapshotId);
  });

  it('should return 404 for non-existent project', async () => {
    const { response } = await client.request('/api/v1/snapshots/routeuser/nonexistent-project');
    expect(response.status).toBe(404);
  });

  it('should delete a snapshot', async () => {
    const { response, json } = await client.request(
      `/api/v1/snapshots/routeuser/snap-test-project/${snapshotId}`,
      { method: 'DELETE' }
    );
    expect(response.status).toBe(200);
    const data = await json();
    expect(data.message).toContain('deleted');
  });
});
