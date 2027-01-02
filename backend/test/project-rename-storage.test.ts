import { describe, it, expect, beforeAll, afterAll, afterEach, spyOn } from 'bun:test';
import { OpenAPIHono } from '@hono/zod-openapi';
import { and, eq } from 'drizzle-orm';
import * as bcrypt from 'bcryptjs';
import sharp from 'sharp';
import * as Y from 'yjs';
import {
  startTestServer,
  stopTestServer,
  TestClient,
  enablePasswordLoginForTests,
} from './server-test-helper';
import { TEST_PASSWORDS } from './test-credentials';
import { createObjectBucket } from './r2-bucket-mock';
import { getDatabase } from '../src/db/index';
import { FileStorageService, fileStorageService } from '../src/services/file-storage.service';
import { users, projects } from '../src/db/schema/index';
import { errorHandler } from '../src/middleware/error-handler';
import { projectService } from '../src/services/project.service';
import { yjsService } from '../src/services/yjs.service';
import projectRoutes from '../src/routes/project.routes';
import imageRoutes from '../src/routes/image.routes';
import mediaRoutes from '../src/routes/media.routes';
import type { AppContext } from '../src/types/context';

/**
 * A slug rename must take the project's files with it: media and the cover
 * are stored under `<username>/<slug>/`, on disk (Bun) and in R2 (Workers).
 */
describe('Project rename moves stored files', () => {
  const username = 'renamestorageuser';
  let client: TestClient;
  let userId: string;
  let coverPng: Buffer;

  const removeProjectDirectories = () =>
    Promise.all(
      ['fs-before', 'fs-after', 'fs-first', 'fs-second', 'fs-wanted'].map(async (slug) => {
        await yjsService.destroyProject(username, slug);
        await fileStorageService.deleteProjectDirectory(username, slug);
      })
    );

  beforeAll(async () => {
    const { baseUrl } = await startTestServer();
    await removeProjectDirectories();
    await enablePasswordLoginForTests();
    client = new TestClient(baseUrl);

    const db = getDatabase();
    await db.delete(users).where(eq(users.username, username));
    const [user] = await db
      .insert(users)
      .values({
        id: crypto.randomUUID(),
        username,
        email: `${username}@example.com`,
        password: await bcrypt.hash(TEST_PASSWORDS.DEFAULT, 10),
        approved: true,
        enabled: true,
      })
      .returning();
    userId = user.id;
    expect(await client.login(username, TEST_PASSWORDS.DEFAULT)).toBe(true);

    coverPng = await sharp({
      create: { width: 400, height: 600, channels: 3, background: '#336699' },
    })
      .png()
      .toBuffer();
  });

  afterAll(async () => {
    const db = getDatabase();
    await db.delete(projects).where(eq(projects.userId, userId));
    await db.delete(users).where(eq(users.id, userId));
    await removeProjectDirectories();
    await stopTestServer();
  });

  type Send = (path: string, init?: RequestInit) => Promise<Response>;

  /** Create a project, upload media and a cover, rename it, read both back. */
  async function renameWithFiles(send: Send, oldSlug: string, newSlug: string) {
    const created = await send('/api/v1/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: oldSlug, title: 'Rename me' }),
    });
    expect(created.status).toBe(201);

    const media = new FormData();
    media.append('file', new Blob([new Uint8Array(coverPng)], { type: 'image/png' }), 'map.png');
    expect(
      (await send(`/api/v1/media/${username}/${oldSlug}`, { method: 'POST', body: media })).status
    ).toBe(200);

    const cover = new FormData();
    cover.append('cover', new Blob([new Uint8Array(coverPng)], { type: 'image/png' }), 'cover.png');
    expect(
      (await send(`/api/v1/projects/${username}/${oldSlug}/cover`, { method: 'POST', body: cover }))
        .status
    ).toBe(200);

    const renamed = await send(`/api/v1/projects/${username}/${oldSlug}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: newSlug }),
    });
    expect(renamed.status).toBe(200);
    expect(((await renamed.json()) as { slug: string }).slug).toBe(newSlug);

    const mediaAfter = await send(`/api/v1/media/${username}/${newSlug}/map.png`);
    expect(mediaAfter.status).toBe(200);
    expect(Buffer.from(await mediaAfter.arrayBuffer()).equals(coverPng)).toBe(true);

    const coverAfter = await send(`/api/v1/projects/${username}/${newSlug}/cover`);
    expect(coverAfter.status).toBe(200);
    expect((await coverAfter.arrayBuffer()).byteLength).toBeGreaterThan(0);

    // The old slug redirects to the new one.
    const old = await send(`/api/v1/projects/${username}/${oldSlug}`);
    expect(old.status).toBe(301);
    expect(((await old.json()) as { newSlug: string }).newSlug).toBe(newSlug);
  }

  it('on the filesystem', async () => {
    await renameWithFiles(
      async (path, init) => (await client.request(path, init)).response,
      'fs-before',
      'fs-after'
    );
  });

  describe('to a free name on the filesystem', () => {
    const wanted = 'fs-wanted';
    const send = async (path: string, method: string, body = {}) =>
      (
        await client.request(path, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      ).response;
    const rename = (slug: string, newSlug: string) =>
      send(`/api/v1/projects/${username}/${slug}`, 'PUT', { slug: newSlug });
    const filesOf = async (slug: string) =>
      (await fileStorageService.listProjectFiles(username, slug)).map(({ filename }) => filename);
    const chapterOf = async (slug: string) =>
      (await yjsService.getDocument(`${username}:${slug}:chapter/`)).doc.getXmlFragment(
        'prosemirror'
      );

    /** A project with a file and a chapter that both name it. */
    async function create(slug: string): Promise<void> {
      expect((await send('/api/v1/projects', 'POST', { slug, title: slug })).status).toBe(201);
      await fileStorageService.saveProjectFile(username, slug, `${slug}.png`, coverPng);
      (await chapterOf(slug)).push([new Y.XmlText(`The chapter of ${slug}`)]);
    }

    afterEach(async () => {
      const db = getDatabase();
      await db.delete(projects).where(eq(projects.userId, userId));
      await removeProjectDirectories();
    });

    it('removes what an older version left there when it deleted a project', async () => {
      await create('fs-first');
      await fileStorageService.saveProjectFile(username, wanted, 'left.png', coverPng);

      expect((await rename('fs-first', wanted)).status).toBe(200);
      expect(await filesOf(wanted)).toEqual(['fs-first.png']);
      expect((await chapterOf(wanted)).toJSON()).toBe('The chapter of fs-first');
    });

    it('works while the store of the project that had it is still open', async () => {
      await create(wanted);
      await create('fs-first');
      expect((await send(`/api/v1/projects/${username}/${wanted}`, 'DELETE')).status).toBe(200);
      // Whoever asks for the deleted project now makes an empty store there
      expect((await chapterOf(wanted)).toJSON()).toBe('');

      expect((await rename('fs-first', wanted)).status).toBe(200);
      expect(await filesOf(wanted)).toEqual(['fs-first.png']);
      expect((await chapterOf(wanted)).toJSON()).toBe('The chapter of fs-first');
    });

    it('gives it to one of two projects that want it at the same moment', async () => {
      await create('fs-first');
      await create('fs-second');

      const slugs = ['fs-first', 'fs-second'];
      const answers = await Promise.all(slugs.map((slug) => rename(slug, wanted)));
      // Either of them may come first
      const won = answers.findIndex(({ status }) => status === 200);
      const [winner, loser] = won === 0 ? slugs : slugs.toReversed();
      expect(answers.map(({ status }) => status)).toEqual(won === 0 ? [200, 400] : [400, 200]);
      expect(await answers[1 - won].json()).toMatchObject({ code: 'SLUG_TAKEN' });
      expect([await filesOf(wanted), await filesOf(loser)]).toEqual([
        [`${winner}.png`],
        [`${loser}.png`],
      ]);
      expect((await chapterOf(wanted)).toJSON()).toBe(`The chapter of ${winner}`);
      expect((await chapterOf(loser)).toJSON()).toBe(`The chapter of ${loser}`);
    });

    it('gives a project one of two names wanted for it at the same moment', async () => {
      await create('fs-first');

      const names = ['fs-second', wanted];
      const answers = await Promise.all(names.map((name) => rename('fs-first', name)));
      // Either of them may come first
      const won = answers.findIndex(({ status }) => status === 200);
      expect(answers.map(({ status }) => status)).toEqual(won === 0 ? [200, 404] : [404, 200]);
      const rows = await getDatabase()
        .select({ slug: projects.slug })
        .from(projects)
        .where(eq(projects.userId, userId));
      expect(rows).toEqual([{ slug: names[won] }]);
      expect([await filesOf(names[won]), await filesOf(names[1 - won])]).toEqual([
        ['fs-first.png'],
        [],
      ]);
      expect((await chapterOf(names[won])).toJSON()).toBe('The chapter of fs-first');
    });

    it('keeps the files of a project when a new one takes the name meanwhile', async () => {
      await create('fs-first');
      const update = projectService.update.bind(projectService);
      const committing = Promise.withResolvers<void>();
      const held = Promise.withResolvers<void>();
      const commit = spyOn(projectService, 'update').mockImplementation(async (...change) => {
        committing.resolve();
        await held.promise;
        return update(...change);
      });
      const removeTombstone = spyOn(projectService, 'removeTombstone');
      const insertProject = projectService.create.bind(projectService);
      const created = Promise.withResolvers<void>();
      const insert = spyOn(projectService, 'create').mockImplementation(async (...values) => {
        const project = await insertProject(...values);
        created.resolve();
        return project;
      });

      const renaming = rename('fs-first', wanted);
      await committing.promise;
      const creating = send('/api/v1/projects', 'POST', { slug: wanted, title: 'New' });
      // Or its answer, if it could not be made
      await Promise.race([created.promise, creating]);
      // Time enough for the new project to empty its directory
      await Bun.sleep(100);
      expect(removeTombstone).not.toHaveBeenCalled();
      held.resolve();

      expect([(await renaming).status, (await creating).status]).toEqual([400, 201]);
      expect([await filesOf('fs-first'), await filesOf(wanted)]).toEqual([['fs-first.png'], []]);
      expect((await chapterOf('fs-first')).toJSON()).toBe('The chapter of fs-first');
      commit.mockRestore();
      removeTombstone.mockRestore();
      insert.mockRestore();
    });

    it('leads older names to the project, also after a rename that failed', async () => {
      const read = async (slug: string) => {
        const { response, json } = await client.request(`/api/v1/projects/${username}/${slug}`);
        return [response.status, ((await json()) as { newSlug: string }).newSlug];
      };
      await create('fs-before');
      expect((await rename('fs-before', 'fs-first')).status).toBe(200);
      const commit = spyOn(projectService, 'update').mockRejectedValueOnce(new Error('No room'));

      expect((await rename('fs-first', wanted)).status).toBe(500);
      commit.mockRestore();
      expect(await read('fs-before')).toEqual([301, 'fs-first']);

      expect((await rename('fs-first', wanted)).status).toBe(200);
      expect(await read('fs-before')).toEqual([301, wanted]);
      expect(await read('fs-first')).toEqual([301, wanted]);
    });

    it('moves nothing back when only the link from the old name fails', async () => {
      await create('fs-first');
      const link = spyOn(projectService, 'createSlugAlias').mockRejectedValue(new Error('No room'));

      expect((await rename('fs-first', wanted)).status).toBe(200);
      expect(await filesOf(wanted)).toEqual(['fs-first.png']);
      link.mockRestore();
    });

    it('empties no directory that may be the one of another project', async () => {
      await create('fs-first');
      await create('fs-second');
      // As old versions allowed it. To some file systems it is the wanted name.
      await getDatabase()
        .update(projects)
        .set({ slug: 'FS-Wanted' })
        .where(and(eq(projects.userId, userId), eq(projects.slug, 'fs-second')));
      await fileStorageService.saveProjectFile(username, wanted, 'old.png', coverPng);

      expect((await rename('fs-first', wanted)).status).toBe(500);
      expect([await filesOf(wanted), await filesOf('fs-first')]).toEqual([
        ['old.png'],
        ['fs-first.png'],
      ]);
    });

    it('empties no directory that may be the one of another account', async () => {
      await create('fs-first');
      // Both as old versions allowed them
      const db = getDatabase();
      const [other] = await db
        .insert(users)
        .values({
          id: crypto.randomUUID(),
          username: username.toUpperCase(),
          email: `capitals-${username}@example.com`,
          password: null,
        })
        .returning();
      const now = Date.now();
      await db.insert(projects).values({
        slug: 'FS-Wanted',
        title: 'In capitals',
        userId: other.id,
        createdDate: now,
        updatedDate: now,
      });
      await fileStorageService.saveProjectFile(username, wanted, 'old.png', coverPng);

      const { status } = await rename('fs-first', wanted);
      await db.delete(users).where(eq(users.id, other.id));
      expect(status).toBe(500);
      expect([await filesOf(wanted), await filesOf('fs-first')]).toEqual([
        ['old.png'],
        ['fs-first.png'],
      ]);
    });

    it('empties no directory that may be the one of the project itself', async () => {
      // As old versions allowed it. To some file systems both are one name.
      await create('fs-first');
      await getDatabase()
        .update(projects)
        .set({ slug: 'FS-First' })
        .where(eq(projects.userId, userId));
      await fileStorageService.deleteProjectDirectory(username, 'fs-first');
      await fileStorageService.saveProjectFile(username, 'FS-First', 'old.png', coverPng);
      // There the move refuses it, as the directory exists already
      const isOneName = (await filesOf('fs-first')).length > 0;
      const empty = spyOn(FileStorageService.prototype, 'deleteProjectDirectory');

      expect((await rename('FS-First', 'fs-first')).status).toBe(isOneName ? 500 : 200);
      expect(empty).not.toHaveBeenCalled();
      expect(await filesOf('fs-first')).toEqual(['old.png']);
      empty.mockRestore();
    });
  });

  it('in R2', async () => {
    const r2 = createObjectBucket();
    const app = new OpenAPIHono<AppContext>();
    app.use('*', async (c, next) => {
      c.set('db', getDatabase());
      c.set('storage', r2.bucket);
      await next();
    });
    app.onError(errorHandler);
    app.route('/api/v1/projects', projectRoutes);
    app.route('/api/v1/projects', imageRoutes);
    app.route('/api/v1/media', mediaRoutes);

    const token = (client as unknown as { token: string }).token;
    const send: Send = async (path, init = {}) => {
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token}`);
      return await app.request(path, { ...init, headers });
    };

    await renameWithFiles(send, 'r2-before', 'r2-after');

    const keys = [...r2.store.keys()];
    expect(keys.some((key) => key.startsWith(`${username}/r2-before/`))).toBe(false);
    expect(keys).toContain(`${username}/r2-after/map.png`);
    const coverKey = keys.find((key) => key.startsWith(`${username}/r2-after/cover-`));
    expect(coverKey).toBeDefined();
    expect(r2.store.get(coverKey as string)?.httpMetadata?.contentType).toBe('image/jpeg');
  });
});
