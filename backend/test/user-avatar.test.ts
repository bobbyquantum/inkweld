import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import sharp from 'sharp';
import { getDatabase } from '../src/db';
import { users } from '../src/db/schema/index';
import { errorHandler } from '../src/middleware/error-handler';
import userRoutes from '../src/routes/user.routes';
import { FileStorageService } from '../src/services/file-storage.service';
import { type AppContext } from '../src/types/context';
import { createObjectBucket } from './r2-bucket-mock';
import {
  enablePasswordLoginForTests,
  startTestServer,
  stopTestServer,
  TestClient,
} from './server-test-helper';
import { TEST_PASSWORDS } from './test-credentials';

/** A picture of one colour, as the app's cropper hands it over. */
const picture = (background: string): Promise<Buffer> =>
  sharp({ create: { width: 300, height: 300, channels: 3, background } })
    .png()
    .toBuffer();

describe('profile pictures', () => {
  let client: TestClient;
  let visitor: TestClient;
  let baseUrl: string;

  beforeAll(async () => {
    ({ baseUrl } = await startTestServer());
    await enablePasswordLoginForTests();
    await getDatabase().delete(users).where(eq(users.username, 'pictured'));
    await getDatabase()
      .insert(users)
      .values({
        id: crypto.randomUUID(),
        username: 'pictured',
        password: await bcrypt.hash(TEST_PASSWORDS.DEFAULT, 4),
        approved: true,
        enabled: true,
      });
    client = new TestClient(baseUrl);
    await client.login('pictured', TEST_PASSWORDS.DEFAULT);
    visitor = new TestClient(baseUrl);
  });

  beforeEach(async () => {
    await client.request('/api/v1/users/avatar', { method: 'DELETE' });
  });

  afterAll(async () => {
    await client.request('/api/v1/users/avatar', { method: 'DELETE' });
    await getDatabase().delete(users).where(eq(users.username, 'pictured'));
    await stopTestServer();
  });

  async function upload(file: Buffer, type = 'image/png'): Promise<Response> {
    const body = new FormData();
    body.append('avatar', new File([new Uint8Array(file)], 'me', { type }));
    const { response } = await client.request('/api/v1/users/avatar', { method: 'POST', body });
    return response;
  }

  const show = (headers: Record<string, string> = {}): Promise<Response> =>
    fetch(`${baseUrl}/api/v1/users/pictured/avatar`, { headers });

  const hasPicture = async (): Promise<boolean | undefined> => {
    const [person] = await getDatabase().select().from(users).where(eq(users.username, 'pictured'));
    return person?.hasAvatar;
  };

  it('can be uploaded, and everybody sees it', async () => {
    expect((await upload(await picture('crimson'))).status).toBe(200);

    const shown = await show();
    expect(shown.status).toBe(200);
    expect(shown.headers.get('content-type')).toBe('image/png');
    const { channels } = await sharp(Buffer.from(await shown.arrayBuffer())).stats();
    expect(channels.map(({ mean }) => mean).slice(0, 3)).toEqual([220, 20, 60]);
    expect(await hasPicture()).toBe(true);
  });

  it('is sent again only once it has changed', async () => {
    await upload(await picture('crimson'));
    const first = await show();
    const tag = first.headers.get('etag')!;
    expect(first.headers.get('cache-control')).toBe('private, no-cache');

    const same = await show({ 'If-None-Match': tag, Origin: 'http://localhost:4200' });
    expect(same.status).toBe(304);
    expect(await same.text()).toBe('');
    // The app may run at another address than the server
    expect(same.headers.get('access-control-allow-origin')).toBe('http://localhost:4200');
    expect(same.headers.get('access-control-allow-credentials')).toBe('true');

    await upload(await picture('navy'));
    const changed = await show({ 'If-None-Match': tag });
    expect(changed.status).toBe(200);
    expect(changed.headers.get('etag')).not.toBe(tag);
  });

  it('can be removed', async () => {
    await upload(await picture('crimson'));
    const { response } = await client.request('/api/v1/users/avatar', { method: 'DELETE' });

    expect(response.status).toBe(200);
    expect((await show()).status).toBe(404);
    expect(await hasPicture()).toBe(false);
    // Removing it twice is no mistake
    const again = await client.request('/api/v1/users/avatar', { method: 'DELETE' });
    expect(again.response.status).toBe(200);
  });

  it('can only be changed by somebody who is signed in', async () => {
    await upload(await picture('crimson'));

    const { response } = await visitor.request('/api/v1/users/avatar', { method: 'DELETE' });
    expect(response.status).toBe(401);
    expect((await show()).status).toBe(200);
  });

  it('is still served when it could not be removed', async () => {
    await upload(await picture('crimson'));
    const remove = spyOn(FileStorageService.prototype, 'deleteUserAvatar').mockRejectedValue(
      new Error('EIO')
    );
    try {
      const { response } = await client.request('/api/v1/users/avatar', { method: 'DELETE' });
      expect(response.status).toBe(500);
    } finally {
      remove.mockRestore();
    }
    expect(await hasPicture()).toBe(true);
  });

  it('does not count as missing while the disk fails', async () => {
    await upload(await picture('crimson'));
    const read = spyOn(FileStorageService.prototype, 'getUserAvatar').mockRejectedValue(
      Object.assign(new Error('EIO: i/o error'), { code: 'EIO' })
    );
    try {
      expect((await show()).status).toBe(500);
    } finally {
      read.mockRestore();
    }
  });

  it('is kept in the bucket of a server on Cloudflare', async () => {
    const { bucket, store } = createObjectBucket();
    const worker = new Hono<AppContext>();
    worker.use('*', async (c, next) => {
      c.set('db', getDatabase());
      c.set('storage', bucket);
      await next();
    });
    worker.route('/users', userRoutes);
    worker.onError(errorHandler);
    const { token } = client as unknown as { token: string };
    const signedIn = { Authorization: `Bearer ${token}` };
    const body = new FormData();
    const crimson = await picture('crimson');
    body.append('avatar', new File([new Uint8Array(crimson)], 'me', { type: 'image/png' }));

    const uploaded = await worker.request('/users/avatar', {
      method: 'POST',
      headers: signedIn,
      body,
    });
    expect(uploaded.status).toBe(200);
    expect(store.size).toBe(1);
    // There is no disk to look at
    expect((await show()).status).toBe(404);
    expect((await worker.request('/users/pictured/avatar')).status).toBe(200);

    // Pictures aren't converted there, so it is served as what it is
    const photo = await sharp(crimson).jpeg().toBuffer();
    for (const object of store.values()) object.body = new Uint8Array(photo);
    const shown = await worker.request('/users/pictured/avatar');
    expect(shown.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await shown.arrayBuffer()).equals(photo)).toBe(true);

    await worker.request('/users/avatar', { method: 'DELETE', headers: signedIn });
    expect(store.size).toBe(0);
    expect((await worker.request('/users/pictured/avatar')).status).toBe(404);
  });
});
