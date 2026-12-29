/**
 * Routes that read elements, on Cloudflare Workers.
 *
 * `yjsService` keeps its documents on the disk of a Bun server and can't run
 * there: the first request that reached for it never ended, and later ones
 * failed. A fake namespace stands in for the project's Durable Object.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { Hono } from 'hono';
import * as Y from 'yjs';
import aiImageRoutes from '../src/routes/ai-image.routes';
import documentRoutes from '../src/routes/document.routes';
import elementRoutes from '../src/routes/element.routes';
import { authService } from '../src/services/auth.service';
import { collaborationService } from '../src/services/collaboration.service';
import { configService } from '../src/services/config.service';
import { imageAuditService } from '../src/services/image-audit.service';
import { imageGenerationService } from '../src/services/image-generation.service';
import { imageProfileService } from '../src/services/image-profile.service';
import { projectService } from '../src/services/project.service';
import * as storageModule from '../src/services/storage.service';
import { userService } from '../src/services/user.service';
import { yjsService } from '../src/services/yjs.service';
import type { AppContext } from '../src/types/context';

const PROFILE_ID = '22222222-2222-4222-8222-222222222222';
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

const chapter = { id: 'ch-1', name: 'Chapter 1', type: 'ITEM', level: 0 };
const folder = { id: 'f-1', name: 'Part 1', type: 'FOLDER', level: 0 };

describe('Reading elements on Cloudflare Workers', () => {
  const spies: ReturnType<typeof spyOn>[] = [];
  /** What the Durable Object was asked, and with whose token. */
  let asked: string[];
  let atOnce: number;
  let mostAtOnce: number;

  const durableObject = {
    async fetch(request: Request): Promise<Response> {
      const { pathname, searchParams } = new URL(request.url);
      const documentId = searchParams.get('documentId') ?? '';
      asked.push(`${pathname} ${documentId} ${request.headers.get('Authorization')}`);
      mostAtOnce = Math.max(mostAtOnce, ++atOnce);
      await Bun.sleep(1);
      atOnce--;
      if (pathname === '/api/elements') return Response.json({ elements: [folder, chapter] });

      const doc = new Y.Doc();
      if (documentId.includes(':elara')) doc.getMap('identity').set('image', 'media://elara.png');
      return new Response(Y.encodeStateAsUpdate(doc));
    },
  };

  const request = (path: string, body?: object) => {
    const app = new Hono<AppContext>();
    app.route('/projects', elementRoutes);
    app.route('/projects', documentRoutes);
    app.route('/images', aiImageRoutes);
    return app.request(
      path,
      {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer token-1', 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
      },
      { YJS_PROJECTS: { idFromName: (name: string) => name, get: () => durableObject } }
    );
  };

  beforeEach(() => {
    asked = [];
    atOnce = 0;
    mostAtOnce = 0;
    const user = { id: 'u-1', username: 'ann' };
    spies.push(
      spyOn(yjsService, 'getDocument').mockRejectedValue(new Error('yjsService used on Workers')),
      spyOn(yjsService, 'getElements').mockRejectedValue(new Error('yjsService used on Workers')),
      spyOn(authService, 'getSession').mockResolvedValue(null as never),
      spyOn(authService, 'getUserFromSession').mockResolvedValue(user as never),
      spyOn(userService, 'canLogin').mockReturnValue(true),
      spyOn(projectService, 'findByUsernameAndSlug').mockResolvedValue({
        id: 'p-1',
        userId: 'u-1',
      } as never),
      spyOn(collaborationService, 'checkAccess').mockResolvedValue({ canRead: true } as never)
    );
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  it('lists the elements of a project', async () => {
    const response = await request('/projects/ann/novel/elements');
    expect(await response.json()).toEqual([folder, chapter]);
    expect(asked).toEqual(['/api/elements ann:novel:elements Bearer token-1']);
  });

  it('lists its documents, and finds one', async () => {
    const list = await request('/projects/ann/novel/docs');
    expect(await list.json()).toEqual([chapter]);
    const one = await request('/projects/ann/novel/docs/ch-1');
    expect(await one.json()).toEqual(chapter);
  });

  it('reads the images of many elements, some at a time', async () => {
    const elementIds = ['elara', ...Array.from({ length: 24 }, (_, index) => `other-${index}`)];

    const response = await request('/projects/ann/novel/element-images', { elementIds });

    const { images } = (await response.json()) as { images: Record<string, string | null> };
    expect(Object.keys(images).sort()).toEqual([...elementIds].sort());
    expect(images.elara).toBe('media://elara.png');
    expect(images['other-7']).toBeNull();
    expect(asked[0]).toBe('/api/document-state ann:novel:elara/ Bearer token-1');
    expect(mostAtOnce).toBe(10);
  });

  it('sends the image of an element along with a prompt', async () => {
    const generate = spyOn(imageGenerationService, 'generate').mockResolvedValue({
      created: 0,
      data: [{ b64Json: 'AAAA', index: 0 }],
      provider: 'openai',
      model: 'm-1',
      request: { prompt: 'a lighthouse' },
    });
    spies.push(
      generate,
      spyOn(configService, 'get').mockResolvedValue({ value: 'false' } as never),
      spyOn(imageGenerationService, 'isAvailable').mockResolvedValue(true),
      spyOn(imageAuditService, 'create').mockResolvedValue(undefined as never),
      spyOn(imageProfileService, 'getById').mockResolvedValue({
        id: PROFILE_ID,
        enabled: true,
        provider: 'openai',
        modelId: 'm-1',
        supportsImageInput: true,
      } as never),
      spyOn(storageModule, 'getStorageService').mockReturnValue({
        projectFileExists: (_user: string, _slug: string, name: string) =>
          Promise.resolve(name === 'elara.png'),
        readProjectFile: () => Promise.resolve(PIXEL),
      } as never)
    );

    const response = await request('/images/generate', {
      prompt: 'a lighthouse',
      profileId: PROFILE_ID,
      projectKey: 'ann/novel',
      worldbuildingContext: [
        { elementId: 'elara', name: 'Elara', type: 'Character', role: 'reference', data: {} },
      ],
    });

    expect(response.status).toBe(200);
    expect(asked).toEqual(['/api/document-state ann:novel:elara/ Bearer token-1']);
    expect(generate.mock.calls[0][1].referenceImages).toEqual([
      {
        name: 'Elara',
        type: 'Character',
        data: PIXEL.toString('base64'),
        mimeType: 'image/png',
        source: 'media://elara.png',
      },
    ]);
  });
});
