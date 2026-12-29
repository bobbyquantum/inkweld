import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import * as bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { getDatabase } from '../src/db/index';
import { projects, users } from '../src/db/schema/index';
import { configService } from '../src/services/config.service';
import { fileStorageService } from '../src/services/file-storage.service';
import { imageAuditService } from '../src/services/image-audit.service';
import { imageGenerationService } from '../src/services/image-generation.service';
import { imageProfileService } from '../src/services/image-profile.service';
import { OpenAIImageProvider } from '../src/services/image-providers/openai-provider';
import { yjsService } from '../src/services/yjs.service';
import type { ImageGenerateResponse, ResolvedImageRequest } from '../src/types/image-generation';
import {
  enablePasswordLoginForTests,
  startTestServer,
  stopTestServer,
  TestClient,
} from './server-test-helper';
import { TEST_PASSWORDS } from './test-credentials';

const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/**
 * `POST /api/v1/ai/image/generate` and `generate-stream` load reference images
 * from the project named by the free-form `projectKey` and forward them to the
 * image provider. That project must be readable by the caller; previously any
 * authenticated user could name any `username/slug`.
 */
describe('AI image generation: reference images', () => {
  let baseUrl: string;
  let owner: TestClient;
  let outsider: TestClient;
  const OWNER = 'aiimg-owner';
  const OUTSIDER = 'aiimg-outsider';
  const SLUG = 'aiimg-project';
  const PROFILE_ID = '11111111-1111-4111-8111-111111111111';
  const ENDPOINTS = ['generate', 'generate-stream'];
  const spies: Array<ReturnType<typeof spyOn>> = [];
  let audit: ReturnType<typeof spyOn<typeof imageAuditService, 'create'>>;
  let supportsImageInput: boolean;
  /** What the provider was asked. */
  let ordered: ResolvedImageRequest[];

  const castle = {
    elementId: 'el-1',
    name: 'Castle',
    type: 'location',
    role: 'reference',
    data: {},
  };

  const post = (client: TestClient, endpoint: string, projectKey?: string, elements = [castle]) =>
    client.request(`/api/v1/ai/image/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: 'a castle',
        profileId: PROFILE_ID,
        projectKey,
        worldbuildingContext: elements,
      }),
    });

  const picture: ImageGenerateResponse = {
    created: 0,
    data: [{ b64Json: 'AAAA', index: 0 }],
    provider: 'openai',
    model: 'gpt-image-2.6-flare',
    request: { prompt: 'a castle' },
  };

  beforeAll(async () => {
    ({ baseUrl } = await startTestServer());
    await enablePasswordLoginForTests();
    const db = getDatabase();
    // The AI kill switch (default ON) would answer 403 before the access check.
    await configService.set(db, 'AI_KILL_SWITCH', 'false');
    for (const name of [OWNER, OUTSIDER]) {
      await db.delete(users).where(eq(users.username, name));
      await db.insert(users).values({
        id: crypto.randomUUID(),
        username: name,
        email: `${name}@example.com`,
        password: await bcrypt.hash(TEST_PASSWORDS.DEFAULT, 10),
        approved: true,
        enabled: true,
      });
    }
    owner = new TestClient(baseUrl);
    outsider = new TestClient(baseUrl);
    expect(await owner.login(OWNER, TEST_PASSWORDS.DEFAULT)).toBe(true);
    expect(await outsider.login(OUTSIDER, TEST_PASSWORDS.DEFAULT)).toBe(true);

    const created = await owner.request('/api/v1/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: SLUG, title: 'AI image project' }),
    });
    expect(created.response.status).toBe(201);

    // Get past the provider/profile checks that run before the access check.
    const openai = OpenAIImageProvider.prototype;
    audit = spyOn(imageAuditService, 'create').mockResolvedValue(undefined as never);
    spies.push(
      audit,
      spyOn(imageGenerationService, 'isAvailable').mockResolvedValue(true),
      spyOn(openai, 'isAvailable').mockReturnValue(true),
      spyOn(openai, 'generate').mockImplementation((request) => {
        ordered.push(request);
        return Promise.resolve(picture);
      }),
      spyOn(openai, 'generateStream').mockImplementation(async function* (request) {
        ordered.push(request);
        yield await Promise.resolve({ type: 'completed' as const, result: picture });
      }),
      spyOn(imageProfileService, 'getById').mockImplementation(() =>
        Promise.resolve({
          id: PROFILE_ID,
          name: 'House style',
          enabled: true,
          provider: 'openai',
          modelId: 'gpt-image-2.6-flare',
          modelConfig: null,
          defaultSize: null,
          supportedSizes: null,
          supportsImageInput,
          usesAspectRatioOnly: false,
          creditCost: 1,
        } as never)
      )
    );

    const { doc } = await yjsService.getDocument(`${OWNER}:${SLUG}:el-1/`);
    doc.getMap('identity').set('image', 'media://castle.png');
    await fileStorageService.saveProjectFile(
      OWNER,
      SLUG,
      'castle.png',
      Buffer.from(PIXEL, 'base64')
    );
  });

  beforeEach(() => {
    supportsImageInput = true;
    ordered = [];
    audit.mockClear();
  });

  afterAll(async () => {
    for (const spy of spies) spy.mockRestore();
    const db = getDatabase();
    await db.delete(projects).where(eq(projects.slug, SLUG));
    await configService.delete(db, 'AI_KILL_SWITCH');
    for (const name of [OWNER, OUTSIDER]) {
      await db.delete(users).where(eq(users.username, name));
    }
    await stopTestServer();
  });

  describe.each(ENDPOINTS)('%s', (endpoint) => {
    it('rejects reference images from a project the caller cannot read', async () => {
      const { response } = await post(outsider, endpoint, `${OWNER}/${SLUG}`);
      expect(response.status).toBe(404);
      expect(ordered).toEqual([]);
    });

    it('rejects a projectKey that does not exist', async () => {
      const { response } = await post(owner, endpoint, `${OWNER}/no-such-project`);
      expect(response.status).toBe(404);
      expect(ordered).toEqual([]);
    });

    it('asks for the project of a reference image', async () => {
      const { response, json } = await post(owner, endpoint);
      expect(response.status).toBe(400);
      expect(await json()).toEqual({
        error: 'Reference images need the projectKey of their project',
      });
    });

    it('sends the image along, and says in the log which one it was', async () => {
      const { response } = await post(owner, endpoint, `${OWNER}/${SLUG}`);
      expect(response.status).toBe(200);
      await response.text();

      expect(ordered.map((request) => request.referenceImages)).toEqual([
        [
          {
            name: 'Castle',
            type: 'location',
            data: PIXEL,
            mimeType: 'image/png',
            source: 'media://castle.png',
          },
        ],
      ]);
      expect(audit).toHaveBeenCalledTimes(1);
      expect(audit.mock.calls[0][1]).toMatchObject({ referenceImageUrls: ['media://castle.png'] });
    });

    it('orders nothing when an image cannot go along, and says why', async () => {
      const tower = { ...castle, elementId: 'el-2', name: 'Tower' };
      const { response, json } = await post(owner, endpoint, `${OWNER}/${SLUG}`, [castle, tower]);
      expect(response.status).toBe(400);
      expect(await json()).toEqual({
        error: expect.stringContaining('The image of "Tower" isn\'t on the server.'),
      });
      expect(ordered).toEqual([]);
    });

    it('reads no image for a model that takes none, and says so in the log', async () => {
      supportsImageInput = false;
      const { response } = await post(owner, endpoint, `${OWNER}/${SLUG}`);
      expect(response.status).toBe(200);
      await response.text();

      expect(ordered.map((request) => request.referenceImages)).toEqual([[]]);
      expect(audit.mock.calls[0][1].referenceImageUrls).toBeUndefined();
    });
  });
});
