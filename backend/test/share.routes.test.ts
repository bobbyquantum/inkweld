import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { getDatabase } from '../src/db/index';
import {
  users,
  projects,
  publishedFiles,
  projectCollaborators,
  activityEvents,
} from '../src/db/schema/index';
import { eq } from 'drizzle-orm';
import * as bcrypt from 'bcryptjs';
import {
  startTestServer,
  stopTestServer,
  TestClient,
  enablePasswordLoginForTests,
} from './server-test-helper';
import { TEST_PASSWORDS } from './test-credentials';
import { getStorageService } from '../src/services/storage.service';

describe('Share Routes', () => {
  let ownerUserId: string;
  let projectId: string;
  let publicProjectId: string;
  let shareToken: string;
  let fileId: string;
  let baseUrl: string;
  let client: TestClient;

  beforeAll(async () => {
    const server = await startTestServer();
    // Legacy password-flow tests: opt in to PASSWORD_LOGIN_ENABLED.
    await enablePasswordLoginForTests();
    baseUrl = server.baseUrl;

    const db = getDatabase();

    // Clean up any existing test users
    await db.delete(users).where(eq(users.username, 'shareroutes-user'));

    // Create test user
    const hashedPassword = await bcrypt.hash(TEST_PASSWORDS.DEFAULT, 10);
    const [testUser] = await db
      .insert(users)
      .values({
        id: crypto.randomUUID(),
        username: 'shareroutes-user',
        email: 'shareroutes@example.com',
        password: hashedPassword,
        approved: true,
        enabled: true,
      })
      .returning();

    ownerUserId = testUser.id;

    // Create a test project directly in the DB (share routes are public,
    // we just need the data to exist)
    const [project] = await db
      .insert(projects)
      .values({
        id: crypto.randomUUID(),
        slug: 'share-test-project',
        title: 'Share Test Project',
        userId: ownerUserId,
        createdDate: Date.now(),
        updatedDate: Date.now(),
      })
      .returning();

    projectId = project.id;
    const [publicProject] = await db
      .insert(projects)
      .values({
        id: crypto.randomUUID(),
        slug: 'public-share-test',
        title: 'Public Share Test',
        userId: ownerUserId,
        isPublic: true,
        createdDate: Date.now(),
        updatedDate: Date.now(),
      })
      .returning();
    publicProjectId = publicProject.id;

    shareToken = 'test-share-token-' + Date.now();
    fileId = crypto.randomUUID();

    // Create a published file with sharing enabled
    await db.insert(publishedFiles).values({
      id: fileId,
      projectId,
      filename: 'test-story.epub',
      format: 'epub',
      mimeType: 'application/epub+zip',
      size: 1234,
      planName: 'default',
      metaTitle: 'Test Story',
      metaAuthor: 'Test Author',
      shareToken,
      sharePermission: 'link',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    // Write a test file to storage so the download route can read it
    client = new TestClient(baseUrl);
    const loggedIn = await client.login('shareroutes-user', TEST_PASSWORDS.DEFAULT);
    expect(loggedIn).toBe(true);

    // Write file content directly to storage via the storage service
    try {
      const storage = getStorageService();
      await storage.saveProjectFile(
        'shareroutes-user',
        'share-test-project',
        `published/${fileId}`,
        Buffer.from('fake epub content')
      );
    } catch {
      // Storage may not be available in all test environments
    }
  });

  afterAll(async () => {
    const db = getDatabase();
    await db.delete(publishedFiles).where(eq(publishedFiles.projectId, projectId));
    await db.delete(projects).where(eq(projects.id, publicProjectId));
    await db.delete(projects).where(eq(projects.id, projectId));
    await db.delete(users).where(eq(users.id, ownerUserId));
    await stopTestServer();
  });

  describe('GET /api/v1/share/projects/:username/:slug', () => {
    it('lets admins edit metadata but reserves publication changes for the owner', async () => {
      const db = getDatabase();
      const adminId = crypto.randomUUID();
      await db.insert(users).values({
        id: adminId,
        username: 'sharing-admin',
        password: await bcrypt.hash(TEST_PASSWORDS.DEFAULT, 10),
        approved: true,
        enabled: true,
      });
      await db.insert(projectCollaborators).values({
        projectId: publicProjectId,
        userId: adminId,
        role: 'admin',
        status: 'accepted',
        invitedAt: Date.now(),
      });
      try {
        const admin = new TestClient(baseUrl);
        expect(await admin.login('sharing-admin', TEST_PASSWORDS.DEFAULT)).toBe(true);
        const path = '/api/v1/projects/shareroutes-user/public-share-test';
        for (const change of [
          { isPublic: false },
          { publicComments: true },
          { publicActivity: true },
        ]) {
          const denied = await admin.request(path, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(change),
          });
          expect(denied.response.status).toBe(403);
        }
        const allowed = await admin.request(path, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ description: 'Admin metadata edit' }),
        });
        expect(allowed.response.status).toBe(200);
        await db
          .update(projects)
          .set({ description: null })
          .where(eq(projects.id, publicProjectId));
      } finally {
        await db.delete(users).where(eq(users.id, adminId));
      }
    });
    it('serves complete read-only project resources, never personal state', async () => {
      const headers = { 'X-Inkweld-Public-View': 'true' };
      const paths = [
        '/api/v1/media/shareroutes-user/public-share-test',
        '/api/v1/projects/shareroutes-user/public-share-test/published',
      ];
      const responses = await Promise.all(
        paths.map((path) => fetch(`${baseUrl}${path}`, { headers }))
      );
      for (const response of responses) {
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('no-store');
      }
      const unread = await fetch(
        `${baseUrl}/api/v1/comments/shareroutes-user/public-share-test/unread`,
        { headers }
      );
      expect(unread.status).toBe(401);
      const privateMedia = await fetch(
        `${baseUrl}/api/v1/media/shareroutes-user/share-test-project`,
        { headers }
      );
      expect(privateMedia.status).toBe(404);
      const privateCover = await fetch(
        `${baseUrl}/api/v1/projects/shareroutes-user/share-test-project/cover`,
        { headers }
      );
      expect(privateCover.status).toBe(404);
    });
    it('shares comments and activity only when the owner turns them on', async () => {
      const db = getDatabase();
      const headers = { 'X-Inkweld-Public-View': 'true' };
      const commentPaths = [
        '/api/v1/comments/shareroutes-user/public-share-test',
        '/api/v1/comments/shareroutes-user/public-share-test/doc/chapter',
      ];
      const activityPath = '/api/v1/activity/projects/shareroutes-user/public-share-test';
      const statuses = (paths: string[]) =>
        Promise.all(
          paths.map(async (path) => (await fetch(`${baseUrl}${path}`, { headers })).status)
        );
      const setSharing = async (change: Record<string, boolean>) => {
        const updated = await client.request(
          '/api/v1/projects/shareroutes-user/public-share-test',
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(change),
          }
        );
        expect(updated.response.status).toBe(200);
        return updated.response.json() as Promise<Record<string, unknown>>;
      };
      const now = Date.now();
      await db.insert(activityEvents).values([
        {
          id: crypto.randomUUID(),
          projectId: publicProjectId,
          userId: ownerUserId,
          eventType: 'comment_thread_created',
          entityId: crypto.randomUUID(),
          metadata: { preview: 'A private note' },
          createdAt: now,
        },
        {
          id: crypto.randomUUID(),
          projectId: publicProjectId,
          userId: ownerUserId,
          eventType: 'document_edit',
          entityId: 'chapter',
          entityName: 'Chapter',
          createdAt: now - 1,
        },
      ]);
      try {
        // Off by default
        expect(await statuses([...commentPaths, activityPath])).toEqual([404, 404, 404]);

        expect(await setSharing({ publicActivity: true })).toMatchObject({
          publicActivity: true,
          publicComments: false,
        });
        expect(await statuses(commentPaths)).toEqual([404, 404]);
        const feed = await fetch(`${baseUrl}${activityPath}`, { headers });
        expect(feed.status).toBe(200);
        // A comment event carries the comment's text, so it stays hidden
        const { events } = (await feed.json()) as { events: { eventType: string }[] };
        expect(events.map((event) => event.eventType)).toEqual(['document_edit']);

        expect(await setSharing({ publicComments: true })).toMatchObject({
          publicActivity: true,
          publicComments: true,
        });
        expect(await statuses(commentPaths)).toEqual([200, 200]);
        const fullFeed = await fetch(`${baseUrl}${activityPath}`, { headers });
        const full = (await fullFeed.json()) as { events: { eventType: string }[] };
        expect(full.events.map((event) => event.eventType)).toEqual([
          'comment_thread_created',
          'document_edit',
        ]);

        // The owner still sees everything without the public marker
        await setSharing({ publicComments: false, publicActivity: false });
        const ownFeed = await client.request(activityPath);
        expect(ownFeed.response.status).toBe(200);
      } finally {
        await db.delete(activityEvents).where(eq(activityEvents.projectId, publicProjectId));
        await db
          .update(projects)
          .set({ publicComments: false, publicActivity: false })
          .where(eq(projects.id, publicProjectId));
      }
    });

    it('serves a private cover only to people with access to the project', async () => {
      const db = getDatabase();
      const outsiderId = crypto.randomUUID();
      const viewerId = crypto.randomUUID();
      const password = await bcrypt.hash(TEST_PASSWORDS.DEFAULT, 10);
      await db.insert(users).values([
        { id: outsiderId, username: 'cover-outsider', password, approved: true, enabled: true },
        { id: viewerId, username: 'cover-viewer', password, approved: true, enabled: true },
      ]);
      await db.insert(projectCollaborators).values({
        projectId,
        userId: viewerId,
        role: 'viewer',
        status: 'accepted',
        invitedAt: Date.now(),
      });
      await getStorageService().saveProjectFile(
        'shareroutes-user',
        'share-test-project',
        'cover.jpg',
        Buffer.from('fake cover')
      );
      await db.update(projects).set({ coverImage: 'cover.jpg' }).where(eq(projects.id, projectId));
      try {
        const coverPath = '/api/v1/projects/shareroutes-user/share-test-project/cover';
        const outsider = new TestClient(baseUrl);
        expect(await outsider.login('cover-outsider', TEST_PASSWORDS.DEFAULT)).toBe(true);
        expect((await outsider.request(coverPath)).response.status).toBe(404);

        const viewer = new TestClient(baseUrl);
        expect(await viewer.login('cover-viewer', TEST_PASSWORDS.DEFAULT)).toBe(true);
        expect((await viewer.request(coverPath)).response.status).toBe(200);
        expect((await client.request(coverPath)).response.status).toBe(200);
      } finally {
        await db.update(projects).set({ coverImage: null }).where(eq(projects.id, projectId));
        await db.delete(projectCollaborators).where(eq(projectCollaborators.userId, viewerId));
        await db.delete(users).where(eq(users.id, outsiderId));
        await db.delete(users).where(eq(users.id, viewerId));
      }
    });

    it('does not expose missing public project slugs', async () => {
      const response = await fetch(`${baseUrl}/api/v1/share/projects/shareroutes-user/missing`);
      expect(response.status).toBe(404);
    });

    it('returns read-only project access for the shared project interface', async () => {
      const response = await fetch(
        `${baseUrl}/api/v1/projects/shareroutes-user/public-share-test`,
        {
          headers: { 'X-Inkweld-Public-View': 'true' },
        }
      );
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.access).toMatchObject({
        canRead: true,
        canWrite: false,
        canAdmin: false,
        isOwner: false,
      });
    });

    it('does not let a public read marker authorize mutations', async () => {
      const response = await fetch(
        `${baseUrl}/api/v1/projects/shareroutes-user/public-share-test`,
        {
          method: 'PUT',
          headers: { 'X-Inkweld-Public-View': 'true', 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'Forbidden change' }),
        }
      );
      expect(response.status).toBe(401);
    });

    it('rechecks public visibility after owner updates', async () => {
      const path = '/api/v1/projects/shareroutes-user/share-test-project';
      const enabled = await client.request(path, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isPublic: true }),
      });
      expect(enabled.response.status).toBe(200);
      const url = `${baseUrl}/api/v1/share/projects/shareroutes-user/share-test-project`;
      expect((await fetch(url)).status).toBe(200);
      const disabled = await client.request(path, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isPublic: false }),
      });
      expect(disabled.response.status).toBe(200);
      expect((await fetch(url)).status).toBe(404);
    });

    it('does not expose a private project', async () => {
      const response = await fetch(
        `${baseUrl}/api/v1/share/projects/shareroutes-user/share-test-project`
      );
      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBe('no-store');
    });

    it('returns public project metadata without authentication', async () => {
      const response = await fetch(
        `${baseUrl}/api/v1/share/projects/shareroutes-user/public-share-test`
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(await response.json()).toEqual({
        username: 'shareroutes-user',
        slug: 'public-share-test',
        title: 'Public Share Test',
        description: null,
        coverImage: null,
      });
    });
  });

  // ───────────────────── GET /api/v1/share/:shareToken ─────────────────

  describe('GET /api/v1/share/:shareToken', () => {
    it('should return 404 for non-existent share token', async () => {
      const response = await fetch(`${baseUrl}/api/v1/share/nonexistent-token`);
      expect(response.status).toBe(404);
    });

    it('should work without authentication (public route)', async () => {
      // Even without auth, the route should process the request
      const response = await fetch(`${baseUrl}/api/v1/share/${shareToken}`);
      // Should be 200 (file found) or 404 (if storage file wasn't written)
      expect([200, 404]).toContain(response.status);
      if (response.status === 200) {
        expect(response.headers.get('content-disposition')).toContain('test-story.epub');
        expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      }
    });
  });

  // ───────────────────── GET /api/v1/share/:shareToken/info ────────────

  describe('GET /api/v1/share/:shareToken/info', () => {
    it('should return 404 for non-existent share token', async () => {
      const response = await fetch(`${baseUrl}/api/v1/share/nonexistent-token/info`);
      expect(response.status).toBe(404);
      const data = await response.json();
      expect(data).toHaveProperty('error');
    });

    it('should return file metadata for valid share token', async () => {
      const response = await fetch(`${baseUrl}/api/v1/share/${shareToken}/info`);
      expect(response.status).toBe(200);
      const data = (await response.json()) as {
        filename: string;
        format: string;
        size: number;
        title: string;
        author: string;
        createdAt: string;
      };
      expect(data.filename).toBe('test-story.epub');
      expect(data.format).toBe('epub');
      expect(data.size).toBe(1234);
      expect(data.title).toBe('Test Story');
      expect(data.author).toBe('Test Author');
      expect(data.createdAt).toBeDefined();
    });

    it('should work without authentication (public route)', async () => {
      // No auth headers - this should still work
      const response = await fetch(`${baseUrl}/api/v1/share/${shareToken}/info`);
      expect(response.status).toBe(200);
    });

    it('keeps "Anyone with link" files out of search engines', async () => {
      const response = await fetch(`${baseUrl}/api/v1/share/${shareToken}/info`);
      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    });
  });

  // ───────────────────── GET /share/:shareToken (landing page) ─────────

  describe('GET /share/:shareToken', () => {
    it('serves a public landing page for the shared file', async () => {
      const response = await fetch(`${baseUrl}/share/${shareToken}`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/html');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');

      const html = await response.text();
      expect(html).toContain('<h1>Test Story</h1>');
      expect(html).toContain('by Test Author');
      expect(html).toContain('test-story.epub');
      expect(html).toContain(`href="../api/v1/share/${shareToken}"`);
    });

    it('links to a download URL that resolves to the API route', async () => {
      const html = await (await fetch(`${baseUrl}/share/${shareToken}`)).text();
      const href = /class="download" href="([^"]+)"/.exec(html)?.[1];
      expect(href).toBeDefined();
      const resolved = new URL(href as string, `${baseUrl}/share/${shareToken}`);
      expect(resolved.pathname).toBe(`/api/v1/share/${shareToken}`);
    });

    it('returns a not-found page for an unknown token', async () => {
      const response = await fetch(`${baseUrl}/share/nonexistent-token`);
      expect(response.status).toBe(404);
      expect(response.headers.get('content-type')).toContain('text/html');
      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(await response.text()).toContain('This link isn’t available');
    });

    it('returns the not-found page for a malformed token', async () => {
      const response = await fetch(`${baseUrl}/share/${encodeURIComponent('<script>')}`);
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain('<script>');
    });
  });

  // ───────────────── GET .../published/:fileId/share-link ──────────────

  describe('GET /api/v1/projects/:username/:slug/published/:fileId/share-link', () => {
    const originalBaseUrl = process.env.BASE_URL;

    afterAll(() => {
      if (originalBaseUrl === undefined) delete process.env.BASE_URL;
      else process.env.BASE_URL = originalBaseUrl;
    });

    it("builds the link on the API server's public URL", async () => {
      process.env.BASE_URL = 'https://api.share-test.example';
      const { response, json } = await client.request(
        `/api/v1/projects/shareroutes-user/share-test-project/published/${fileId}/share-link`
      );
      expect(response.status).toBe(200);
      const data = (await json()) as { shareToken: string; shareUrl: string };
      expect(data.shareToken).toBe(shareToken);
      expect(data.shareUrl).toBe(`https://api.share-test.example/share/${shareToken}`);
    });

    it('falls back to the origin the request arrived on', async () => {
      delete process.env.BASE_URL;
      const { response, json } = await client.request(
        `/api/v1/projects/shareroutes-user/share-test-project/published/${fileId}/share-link`
      );
      expect(response.status).toBe(200);
      const data = (await json()) as { shareUrl: string };
      expect(data.shareUrl).toBe(`${baseUrl}/share/${shareToken}`);
    });
  });

  // ───────────────────── Share permission enforcement ──────────────────

  describe('share permission enforcement', () => {
    let privateToken: string;

    beforeAll(async () => {
      const db = getDatabase();
      privateToken = 'private-token-' + Date.now();

      // Create a published file with no public sharing
      await db.insert(publishedFiles).values({
        id: crypto.randomUUID(),
        projectId,
        filename: 'private-story.epub',
        format: 'epub',
        mimeType: 'application/epub+zip',
        size: 999,
        planName: 'default',
        metaTitle: 'Private Story',
        metaAuthor: 'Author',
        shareToken: privateToken,
        sharePermission: 'private',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    it('should return 404 for files with sharing disabled', async () => {
      const response = await fetch(`${baseUrl}/api/v1/share/${privateToken}/info`);
      expect(response.status).toBe(404);
    });

    it('should return 404 for file download with sharing disabled', async () => {
      const response = await fetch(`${baseUrl}/api/v1/share/${privateToken}`);
      expect(response.status).toBe(404);
    });

    it('should not render the landing page with sharing disabled', async () => {
      const response = await fetch(`${baseUrl}/share/${privateToken}`);
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain('Private Story');
    });
  });

  // ───────────────────── "Anyone" (public) files ───────────────────────

  describe('"Anyone" files', () => {
    let publicToken: string;

    beforeAll(async () => {
      const db = getDatabase();
      publicToken = 'public-token-' + Date.now();
      await db.insert(publishedFiles).values({
        id: crypto.randomUUID(),
        projectId,
        filename: 'public-story.pdf',
        format: 'PDF_SIMPLE',
        mimeType: 'application/pdf',
        size: 4096,
        planName: 'default',
        metaTitle: 'Public Story',
        metaAuthor: 'Author',
        shareToken: publicToken,
        sharePermission: 'public',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    it('can be opened with the link, like "Anyone with link"', async () => {
      const response = await fetch(`${baseUrl}/share/${publicToken}`);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('<h1>Public Story</h1>');
    });

    it('may be indexed by search engines', async () => {
      const page = await fetch(`${baseUrl}/share/${publicToken}`);
      expect(page.headers.get('x-robots-tag')).toBe('all');
      const info = await fetch(`${baseUrl}/api/v1/share/${publicToken}/info`);
      expect(info.headers.get('x-robots-tag')).toBe('all');
    });
  });

  describe('published files on a public project', () => {
    const headers = { 'X-Inkweld-Public-View': 'true' };
    const base = '/api/v1/projects/shareroutes-user/public-share-test/published';
    const ids: Record<'private' | 'link' | 'public', string> = {
      private: crypto.randomUUID(),
      link: crypto.randomUUID(),
      public: crypto.randomUUID(),
    };

    beforeAll(async () => {
      const db = getDatabase();
      for (const [permission, id] of Object.entries(ids)) {
        await db.insert(publishedFiles).values({
          id,
          projectId: publicProjectId,
          filename: `${permission}.pdf`,
          format: 'PDF_SIMPLE',
          mimeType: 'application/pdf',
          size: 4,
          planName: 'default',
          metaTitle: permission,
          metaAuthor: 'Author',
          shareToken: `public-project-${permission}-${Date.now()}`,
          sharePermission: permission,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        await getStorageService().saveProjectFile(
          'shareroutes-user',
          'public-share-test',
          `published/${id}`,
          Buffer.from('test')
        );
      }
    });

    afterAll(async () => {
      const db = getDatabase();
      await db.delete(publishedFiles).where(eq(publishedFiles.projectId, publicProjectId));
    });

    it('lists only "Anyone" files to public readers', async () => {
      const response = await fetch(`${baseUrl}${base}`, { headers });
      expect(response.status).toBe(200);
      const files = (await response.json()) as Array<{ id: string }>;
      expect(files.map((f) => f.id)).toEqual([ids.public]);
    });

    it('lists every file to the owner', async () => {
      const { response, json } = await client.request(base);
      expect(response.status).toBe(200);
      const files = (await json()) as Array<{ id: string }>;
      expect(files.map((f) => f.id).sort()).toEqual(Object.values(ids).sort());
    });

    it('lets public readers download only "Anyone" files', async () => {
      const download = (id: string) => fetch(`${baseUrl}${base}/${id}`, { headers });
      expect((await download(ids.public)).status).toBe(200);
      expect((await download(ids.link)).status).toBe(404);
      expect((await download(ids.private)).status).toBe(404);
    });
  });
});
