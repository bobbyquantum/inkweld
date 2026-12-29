import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import * as bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { getDatabase } from '../src/db/index';
import { projects, users } from '../src/db/schema/index';
import { FileStorageService } from '../src/services/file-storage.service';
import { projectService } from '../src/services/project.service';
import { getStorageService } from '../src/services/storage.service';
import {
  enablePasswordLoginForTests,
  startTestServer,
  stopTestServer,
  TestClient,
} from './server-test-helper';
import { TEST_PASSWORDS } from './test-credentials';

const OWNER = 'coverupload-owner';
const SLUG = 'coverupload-project';

describe('uploading a cover', () => {
  let client: TestClient;
  const spies: Array<{ mockRestore: () => void }> = [];

  /** Uploads a cover of one colour, and answers with the status. */
  const upload = async (background: string) => {
    const png = await sharp({ create: { width: 60, height: 90, channels: 3, background } })
      .png()
      .toBuffer();
    const form = new FormData();
    form.append('cover', new File([new Uint8Array(png)], 'cover.png', { type: 'image/png' }));
    const { response } = await client.request(`/api/v1/projects/${OWNER}/${SLUG}/cover`, {
      method: 'POST',
      body: form,
    });
    return response.status;
  };

  /** The colour of the cover the server gives out, or the status without one. */
  const servedCover = async () => {
    const { response } = await client.request(`/api/v1/projects/${OWNER}/${SLUG}/cover`);
    if (!response.ok) return response.status;
    const { dominant } = await sharp(Buffer.from(await response.arrayBuffer())).stats();
    if (dominant.r > dominant.b) return 'red';
    return 'blue';
  };

  const storedCovers = async () => {
    const files = await getStorageService().listProjectFiles(OWNER, SLUG);
    return files.filter(({ filename }) => filename.startsWith('cover-')).length;
  };

  beforeAll(async () => {
    const { baseUrl } = await startTestServer();
    await enablePasswordLoginForTests();
    const db = getDatabase();
    const userId = crypto.randomUUID();
    await db.insert(users).values({
      id: userId,
      username: OWNER,
      password: await bcrypt.hash(TEST_PASSWORDS.DEFAULT, 10),
      approved: true,
      enabled: true,
    });
    await db.insert(projects).values({
      id: crypto.randomUUID(),
      slug: SLUG,
      title: 'Covers',
      userId,
      createdDate: Date.now(),
      updatedDate: Date.now(),
    });
    client = new TestClient(baseUrl);
    expect(await client.login(OWNER, TEST_PASSWORDS.DEFAULT)).toBe(true);
    expect(await upload('#ff0000')).toBe(200);
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  afterAll(async () => {
    await getStorageService().deleteProjectDirectory(OWNER, SLUG);
    await getDatabase().delete(users).where(eq(users.username, OWNER));
    await stopTestServer();
  });

  it('leaves the project its cover when the new one cannot be stored', async () => {
    spies.push(
      spyOn(FileStorageService.prototype, 'saveProjectFile').mockRejectedValue(
        Object.assign(new Error('disk full'), { code: 'ENOSPC' })
      )
    );

    expect(await upload('#0000ff')).toBe(500);

    expect(await servedCover()).toBe('red');
    expect(await storedCovers()).toBe(1);
  });

  it('leaves the project its cover when the new one cannot be recorded', async () => {
    spies.push(spyOn(projectService, 'update').mockRejectedValue(new Error('disk full')));

    expect(await upload('#0000ff')).toBe(500);

    expect(await servedCover()).toBe('red');
    expect(await storedCovers()).toBe(1);
  });

  it('replaces the cover, and keeps no copy of the previous one', async () => {
    expect(await upload('#0000ff')).toBe(200);

    expect(await servedCover()).toBe('blue');
    expect(await storedCovers()).toBe(1);
  });

  it('makes a browser ask again each time, because the next cover has the same address', async () => {
    const { response } = await client.request(`/api/v1/projects/${OWNER}/${SLUG}/cover`);
    await response.body?.cancel();

    expect(response.headers.get('cache-control')).toBe('private, no-cache');
  });
});
