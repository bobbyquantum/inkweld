import { type Project } from '@inkweld/index';

import { type StorageContextService } from '../core/storage-context.service';
import { addressKey } from './copy-plan';
import { type StorageService } from './storage.service';

/** What the server last said about the projects, by profile. */
const PROJECT_CACHE_DB_BASE_NAME = 'projectCache';

/** The key of the user's own projects in the `projectsList` store. */
export const PROJECTS_LIST_CACHE_KEY = 'allProjects';

/** The key of those that others share, in the same store. */
export const SHARED_PROJECTS_CACHE_KEY = 'sharedProjects';

/**
 * The active profile's cache of projects: `projects` has each by its address,
 * `projectsList` the list of the signed-in user's own and that of the projects
 * that others share with them.
 */
export function projectCacheConfig(storageContext: StorageContextService) {
  return {
    dbName: storageContext.prefixDbName(PROJECT_CACHE_DB_BASE_NAME),
    version: 1,
    stores: {
      projects: null,
      projectsList: null,
    },
  } as const;
}

/**
 * What is known here about the project at an address: from the last visit, and
 * from the last list of the user's own projects. The two can be of different
 * projects.
 */
export async function readCachedProjects(
  storage: StorageService,
  storageContext: StorageContextService,
  projectKey: string
): Promise<Project[]> {
  const db = await storage.initializeDatabase(
    projectCacheConfig(storageContext)
  );
  const visited = await storage.get<Project>(db, 'projects', projectKey);
  const list = await storage.get<Project[]>(
    db,
    'projectsList',
    PROJECTS_LIST_CACHE_KEY
  );
  const listed = list?.find(project => addressKey(project) === projectKey);
  return [visited, listed].filter(project => project !== undefined);
}
