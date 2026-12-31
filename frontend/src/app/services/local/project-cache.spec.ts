import 'fake-indexeddb/auto';

import { type Project } from '@inkweld/index';
import { afterEach, describe, expect, it } from 'vitest';

import { type StorageContextService } from '../core/storage-context.service';
import {
  projectCacheConfig,
  PROJECTS_LIST_CACHE_KEY,
  readCachedProjects,
} from './project-cache';
import { StorageService } from './storage.service';

describe('readCachedProjects', () => {
  const storage = new StorageService();
  const storageContext = {
    prefixDbName: (name: string) => `cache-spec:${name}`,
  } as StorageContextService;

  const project = (id: string, slug: string) =>
    ({ id, username: 'alice', slug }) as Project;
  const read = () => readCachedProjects(storage, storageContext, 'alice/novel');

  async function cache(visited?: Project, list?: Project[]): Promise<void> {
    const db = await storage.initializeDatabase(
      projectCacheConfig(storageContext)
    );
    if (visited) await storage.put(db, 'projects', visited, 'alice/novel');
    if (!list) return;
    await storage.put(db, 'projectsList', list, PROJECTS_LIST_CACHE_KEY);
  }

  afterEach(async () => {
    storage.closeAll();
    await new Promise(resolve => {
      const request = indexedDB.deleteDatabase('cache-spec:projectCache');
      request.onsuccess = resolve;
    });
  });

  it('finds nothing about a project that was never seen', async () => {
    await expect(read()).resolves.toEqual([]);
    await cache(undefined, [project('p2', 'novels')]);
    await expect(read()).resolves.toEqual([]);
  });

  it('puts the last visit before the list, which can name another project', async () => {
    const [visited, listed] = [project('p1', 'novel'), project('p2', 'novel')];
    await cache(visited, [project('p3', 'other'), listed]);

    await expect(read()).resolves.toEqual([visited, listed]);
  });

  it('knows a project that was never opened from the list', async () => {
    const listed = project('p1', 'novel');
    await cache(undefined, [listed]);

    await expect(read()).resolves.toEqual([listed]);
  });
});
