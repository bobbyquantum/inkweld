import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { forEachSequential } from '@inkweld/async';
import {
  ImagesService,
  type Project,
  type ProjectAccess,
  ProjectsService,
} from '@inkweld/index';
import { addressKey, addressOf, isAside } from '@services/local/copy-plan';
import {
  projectCacheConfig,
  PROJECTS_LIST_CACHE_KEY,
} from '@services/local/project-cache';
import {
  type CopyMoving,
  ProjectCopiesService,
  readNewAddress,
} from '@services/local/project-copies.service';
import { projectCoverUrl } from '@utils/project-cover-url';
import { encodePathSegment } from '@utils/url-path';
import {
  catchError,
  firstValueFrom,
  type Observable,
  of,
  retry,
  Subject,
  throwError,
  timeout,
  timer,
} from 'rxjs';

import { PublicProjectContextService } from '../core/public-project-context.service';
import { SetupService } from '../core/setup.service';
import {
  isLocalOrCloudMode,
  StorageContextService,
} from '../core/storage-context.service';
import { LocalProjectService } from '../local/local-project.service';
import { LocalStorageService } from '../local/local-storage.service';
import {
  type PendingMetadata,
  ProjectSyncService,
} from '../local/project-sync.service';
import { StorageService } from '../local/storage.service';
import { getQuotaExceeded } from '../user/storage-usage.service';
import {
  isSlugTaken,
  ProjectServiceError,
  slugTakenError,
} from './project-service-error';

/**
 * Determines if an HTTP error is recoverable using cached data.
 * Auth errors (401/403) should NOT use cache - user needs to re-authenticate.
 * Network/server errors CAN use cache for offline resilience.
 */
function isRecoverableWithCache(error: unknown): boolean {
  if (error instanceof HttpErrorResponse) {
    // Network failures (status 0) or server unavailable errors - use cache
    if (
      error.status === 0 ||
      error.status === 502 ||
      error.status === 503 ||
      error.status === 504
    ) {
      return true;
    }
    // Auth errors - do NOT use cache, let interceptor handle redirect
    if (error.status === 401 || error.status === 403) {
      return false;
    }
  }
  return false;
}

/** What the server says the current user may do in a project. */
export interface ProjectAccessUpdate {
  username: string;
  slug: string;
  access: ProjectAccess;
}

/** Access of someone the server no longer lets into a project. */
const NO_ACCESS: Readonly<ProjectAccess> = {
  isOwner: false,
  canRead: false,
  canWrite: false,
  canAdmin: false,
  role: null,
};

/**
 * Whether the server itself refused a request: its errors are JSON with an
 * `error` text. A proxy may answer 404 as well, with a page of its own, while
 * the server behind it is stopped; that is an outage like any other.
 */
function isRefusal(error: unknown): boolean {
  if (!(error instanceof HttpErrorResponse)) return false;
  const body = error.error as { error?: unknown } | null | undefined;
  return (
    (error.status === 403 || error.status === 404) &&
    typeof body?.error === 'string'
  );
}

/** Whether the server says that it has no such project. */
function isMissing(error: unknown): boolean {
  return isRefusal(error) && (error as HttpErrorResponse).status === 404;
}

/** Why the server takes no new project, if it's one of the reasons it names. */
function creationRefusal(error: HttpErrorResponse): ProjectServiceError | null {
  if (getQuotaExceeded(error)) {
    return new ProjectServiceError(
      'QUOTA_EXCEEDED',
      'Your sync capacity is full, so no new projects can be created.',
      false
    );
  }
  return isSlugTaken(error) ? slugTakenError() : null;
}

/**
 * Wait longer before each new try, so a refresh outlasts a short outage: 1 s,
 * 2 s, up to 16 s. An answer that trying again can't change ends it.
 */
function refreshRetryDelay(
  error: unknown,
  retryCount: number
): Observable<number> {
  const mayRecover =
    error instanceof HttpErrorResponse &&
    error.status !== 401 &&
    !isRefusal(error) &&
    !readNewAddress(error);
  return mayRecover
    ? timer(1000 * 2 ** (retryCount - 1))
    : throwError(() => error);
}

const PLACEHOLDER_ID_PREFIX = 'local-pending-';

/** How long to wait for what the server says about a deleted project. */
const DELETION_WAIT_MS = 5_000;

/** Stands for a project until the server has it. */
function localPlaceholder(
  projectData: { title: string; slug: string; description?: string },
  username: string,
  createdDate: string
): Project {
  return {
    id: `${PLACEHOLDER_ID_PREFIX}${crypto.randomUUID()}`,
    username,
    slug: projectData.slug,
    title: projectData.title,
    description: projectData.description ?? '',
    createdDate,
    updatedDate: createdDate,
  };
}

const MAX_RETRIES = 3;
/** Tries after the first one of a background refresh. */
const REFRESH_RETRIES = 5;

@Injectable({
  providedIn: 'root',
})
export class ProjectService {
  private readonly publicContext = inject(PublicProjectContextService);
  private readonly projectApi = inject(ProjectsService);
  private readonly imagesApi = inject(ImagesService);
  private readonly http = inject(HttpClient);
  private readonly storage = inject(StorageService);
  private readonly setupService = inject(SetupService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly projectSync = inject(ProjectSyncService);
  private readonly projectCopies = inject(ProjectCopiesService);
  private readonly localProjectService = inject(LocalProjectService);
  private readonly storageContext = inject(StorageContextService);

  readonly projects = signal<Project[]>([]);
  readonly isLoading = signal(false);
  readonly error = signal<ProjectServiceError | undefined>(undefined);
  readonly hasProjects = computed(() => this.projects().length > 0);
  readonly initialized = signal(false);

  private readonly accessUpdatesSubject = new Subject<ProjectAccessUpdate>();

  /**
   * Access levels found by {@link refreshProject}. A project opens from the
   * cache, so its access can be out of date until this reports the server's.
   */
  readonly accessUpdates$ = this.accessUpdatesSubject.asObservable();

  /** Numbers the refreshes, so a slow one can't undo a newer answer. */
  private refreshCount = 0;
  private readonly lastAnswered = new Map<string, number>();

  /** Whether `projects()` holds a real list yet. See {@link projectList}. */
  private listLoaded = false;

  /** Tail of the project-list mutation queue. See {@link mutateProjectList}. */
  private listMutations: Promise<unknown> = Promise.resolve();

  constructor() {
    this.projectCopies.moves$
      .pipe(takeUntilDestroyed())
      .subscribe(move => void this.followMove(move));
  }

  /** The active profile's cache. StorageService keeps the connection. */
  private projectCache(): Promise<IDBDatabase> {
    return this.storage.initializeDatabase(
      projectCacheConfig(this.storageContext)
    );
  }

  async loadAllProjects(): Promise<void> {
    if (!this.initialized()) {
      this.initialized.set(true);
    }

    this.isLoading.set(true);
    this.error.set(undefined);

    try {
      let cachedProjects: Project[] | undefined;

      // Get cached projects if available to display immediately
      if (this.storage.isAvailable()) {
        cachedProjects = await this.withWaitingProjects(
          (await this.getCachedProjects()) ?? []
        );
        if (cachedProjects.length > 0) {
          this.projects.set(cachedProjects);
          this.listLoaded = true;
          // Don't return - continue to fetch fresh data
        }
      }

      await this.fetchAndCacheProjects(cachedProjects);
    } catch (err) {
      const error =
        err instanceof ProjectServiceError
          ? err
          : new ProjectServiceError(
              'SERVER_ERROR',
              'Failed to load projects data'
            );
      this.error.set(error);
      console.error('Projects loading error:', error);
      throw error;
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Fetch projects from the API and fall back to cache on recoverable errors.
   */
  private async fetchAndCacheProjects(
    cachedProjects: Project[] | undefined
  ): Promise<void> {
    try {
      const asking = this.projectCopies.asking();
      const projects = await firstValueFrom(
        this.projectApi.listUserProjects().pipe(
          retry(MAX_RETRIES),
          catchError((error: unknown) => {
            if (
              isRecoverableWithCache(error) &&
              cachedProjects &&
              cachedProjects.length > 0
            ) {
              console.warn(
                'Network/server error, using cached projects:',
                error instanceof HttpErrorResponse ? `${error.status}` : error
              );
              return throwError(() => new Error('Refresh failed, using cache'));
            }

            const projectError = this.formatError(error);
            this.error.set(projectError);
            return throwError(() => projectError);
          })
        )
      );

      if (projects) {
        // Before the list is shown: it tells which projects are here
        await this.projectCopies.follow({ projects, ...asking });
        await this.queueListMutation(async () =>
          this.setProjects(await this.withWaitingProjects(projects))
        );
      }
    } catch (err) {
      const canRecover =
        err instanceof Error && err.message === 'Refresh failed, using cache';

      if (canRecover && cachedProjects && cachedProjects.length > 0) {
        console.info('Using cached projects due to network/server error');
      } else if (!canRecover) {
        throw err;
      }
    }
  }

  /**
   * Add the projects that still wait to be created on the server. Its list
   * can't name them, and this device may hold the only copy.
   */
  private async withWaitingProjects(projects: Project[]): Promise<Project[]> {
    const listed = new Set(projects.map(p => `${p.username}/${p.slug}`));
    try {
      const waiting = await this.projectSync.getProjectsWithPendingCreations();
      const added = await Promise.all(
        waiting
          .filter(({ projectKey }) => !listed.has(projectKey))
          .map(
            async ({ projectKey, creation }) =>
              (await this.getCachedProject(projectKey)) ??
              localPlaceholder(
                creation.projectData,
                projectKey.split('/')[0],
                creation.queuedAt
              )
          )
      );
      return [...projects, ...added];
    } catch (error) {
      console.warn('Failed to read the projects waiting for creation:', error);
      return projects;
    }
  }

  async getProjectByUsernameAndSlug(
    username: string,
    slug: string
  ): Promise<Project> {
    this.isLoading.set(true);
    this.error.set(undefined);

    const cacheKey = `${username}/${slug}`;
    let cachedProject: Project | undefined;

    try {
      // Try to find project in cached projects first
      if (this.storage.isAvailable()) {
        cachedProject = await this.getCachedProject(cacheKey);
        if (cachedProject) {
          // Return cached project immediately for fast UI response
          // But continue fetching fresh data in the background
          setTimeout(() => void this.refreshProject(username, slug), 0);
          this.isLoading.set(false);
          return cachedProject;
        }
      }

      // No cache available, fetch from API with retry mechanism
      const project = await this.fetchProject(username, slug);

      if (project) {
        // Cache the individual project
        await this.setCachedProject(cacheKey, project);
      }
      return project;
    } catch (err: unknown) {
      const error =
        err instanceof ProjectServiceError
          ? err
          : new ProjectServiceError('SERVER_ERROR', 'Failed to load project');
      this.error.set(error);
      console.error('Project loading error:', error);
      throw error;
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Get a project from the server. If the copy here turns out to be of one that
   * isn't at this address any more, it follows that one.
   */
  private async fetchProject(username: string, slug: string): Promise<Project> {
    const projectKey = `${username}/${slug}`;
    try {
      const project = await firstValueFrom(
        this.projectApi.getProject(username, slug).pipe(retry(MAX_RETRIES))
      );
      const isOther =
        project &&
        (await this.projectCopies.isOfAnother(projectKey, project.id));
      if (isOther) {
        await this.projectCopies.check([projectKey], { found: project });
      }
      return project;
    } catch (error) {
      const to = readNewAddress(error);
      if (to) {
        const renamed = { from: projectKey, to };
        await this.projectCopies.check([projectKey], { renamed });
      }
      throw this.formatError(error);
    }
  }

  /**
   * Refreshes a project in the background without blocking UI
   * This helps keep cached data fresh without disrupting the user experience.
   * The user's current access goes out on {@link accessUpdates$}. If the
   * project isn't at this address any more, its copy here follows it. Never
   * rejects.
   */
  async refreshProject(username: string, slug: string): Promise<void> {
    const cacheKey = `${username}/${slug}`;
    const refresh = ++this.refreshCount;

    try {
      const project = await firstValueFrom(
        this.projectApi.getProject(username, slug).pipe(
          retry({ count: REFRESH_RETRIES, delay: refreshRetryDelay }),
          catchError((error: unknown) => {
            console.warn(
              `Background refresh failed for project ${cacheKey}:`,
              error
            );
            // Don't re-throw, just complete the observable chain
            return throwError(() => error); // Or return EMPTY
          })
        )
      );

      if (!project || !this.isLatestAnswer(cacheKey, refresh)) return;
      if (await this.projectCopies.isOfAnother(cacheKey, project.id)) {
        await this.projectCopies.check([cacheKey], { found: project });
        return;
      }
      // A later refresh may have answered while the copy was looked up
      if (!this.isLatestAnswer(cacheKey, refresh)) return;
      if (project.access) {
        this.accessUpdatesSubject.next({
          username,
          slug,
          access: project.access,
        });
      }

      // Queued, so an access lost later can't be written before this
      await this.queueListMutation(() =>
        this.storeRefreshedProject(cacheKey, project)
      );
    } catch (error: unknown) {
      // Just log errors for background operations
      console.warn(`Background refresh failed for project ${cacheKey}:`, error);
      await this.followRefusal(username, slug, refresh, error);
    }
  }

  /** The server has no such project at this address, or not for this user. */
  private async followRefusal(
    username: string,
    slug: string,
    refresh: number,
    error: unknown
  ): Promise<void> {
    const cacheKey = `${username}/${slug}`;
    const newAddress = readNewAddress(error);
    if (!newAddress && !isRefusal(error)) return;
    if (!this.isLatestAnswer(cacheKey, refresh)) return;

    const wasHere = this.projectCopies.has(cacheKey);
    await this.projectCopies.check(
      [cacheKey],
      newAddress ? { renamed: { from: cacheKey, to: newAddress } } : {}
    );
    const hasLeft = wasHere && !this.projectCopies.has(cacheKey);
    if (newAddress || hasLeft) return;
    await this.queueListMutation(() =>
      this.recordAccessLost(username, slug, refresh)
    );
  }

  /** The list has the old address until the server is asked again. */
  private async followMove(move: CopyMoving): Promise<void> {
    const { projectId, from, done } = move;
    const to = move.goal ?? move.to;
    await this.queueListMutation(async () => {
      await done;
      const projects = await this.projectList();
      // By its id if possible: when projects exchange their addresses, two of
      // them are listed at the same one for a moment
      const isMoved = ({ id, username, slug }: Project) =>
        id && projectId ? id === projectId : `${username}/${slug}` === from;
      if (!projects.some(isMoved)) return;
      const moved = isAside(to)
        ? projects.filter(project => !isMoved(project))
        : projects.map(project =>
            isMoved(project) ? { ...project, ...addressOf(to) } : project
          );
      await this.setProjects(moved, []);
    });
  }

  /** What waits to be sent of the fields that an update contains. */
  private async queuedAmong(
    projectKey: string,
    update: Partial<Pick<Project, keyof PendingMetadata>>
  ): Promise<PendingMetadata> {
    try {
      const state = await this.projectSync.getLoadedSyncState(projectKey);
      const queued = state().pendingMetadata ?? {};
      return {
        ...(update.title !== undefined && { title: queued.title }),
        ...(update.description !== undefined && {
          description: queued.description,
        }),
        ...(update.isPublic !== undefined && { isPublic: queued.isPublic }),
      };
    } catch {
      // The browser can't read its notes. The update can be sent all the same
      return {};
    }
  }

  /** False when a refresh that started later has already been answered. */
  private isLatestAnswer(cacheKey: string, refresh: number): boolean {
    if (refresh < (this.lastAnswered.get(cacheKey) ?? 0)) return false;
    this.lastAnswered.set(cacheKey, refresh);
    return true;
  }
  /**
   * Keep what the server has just said about a project: its title, and what
   * the user may do in it. Without that, a project that was downloaded but
   * never opened could only be read once the server can't be asked.
   */
  keepProject(project: Project): Promise<void> {
    return this.queueListMutation(() =>
      this.storeRefreshedProject(addressKey(project), project)
    );
  }

  /**
   * Save what a refresh found: the project's own cache entry, and its place in
   * the list if it has one. Other projects' entries are left alone, as the
   * list may hold older copies of them. Call it from the mutation queue.
   */
  private async storeRefreshedProject(
    cacheKey: string,
    project: Project
  ): Promise<void> {
    await this.setCachedProject(cacheKey, project);

    const isThisProject = (candidate: Project): boolean =>
      `${candidate.username}/${candidate.slug}` === cacheKey;
    const projects = await this.projectList();
    if (projects.some(isThisProject)) {
      await this.setProjects(
        projects.map(candidate =>
          isThisProject(candidate) ? project : candidate
        ),
        []
      );
    }
  }

  /**
   * The server refused the project: the user was removed from it, or it is
   * gone. The local copy stays, but read-only, as edits could never sync.
   * An owner keeps full access to their own copy. Call it from the mutation
   * queue.
   */
  private async recordAccessLost(
    username: string,
    slug: string,
    refresh: number
  ): Promise<void> {
    const cacheKey = `${username}/${slug}`;
    const cached = await this.getCachedProject(cacheKey);
    if (cached?.access?.isOwner) return;
    // A newer refresh was answered while this one waited for its turn
    if (this.lastAnswered.get(cacheKey) !== refresh) return;

    this.accessUpdatesSubject.next({ username, slug, access: NO_ACCESS });

    // A copy without access info is read-only for everyone but its owner, who
    // may not have created it on the server yet: leave it as it is.
    if (cached?.access) {
      await this.storeRefreshedProject(cacheKey, {
        ...cached,
        access: NO_ACCESS,
      });
    }
  }

  /**
   * Create a project on the server.
   *
   * For local-first creation with offline fallback, use UnifiedProjectService.createProject()
   * which wraps this method and handles network failures gracefully.
   */
  async createProject(
    projectData: Pick<Project, 'title' | 'slug' | 'description'>
  ): Promise<Project> {
    this.isLoading.set(true);
    this.error.set(undefined);

    const createRequest = {
      slug: projectData.slug,
      title: projectData.title,
      description: projectData.description || undefined,
    };

    try {
      // Sent only once: when just the answer gets lost, the server refuses a
      // second try, because the project of the first has the address by then.
      const project = await firstValueFrom(
        this.projectApi.createProject(createRequest).pipe(
          catchError((error: unknown) => {
            const projectError = this.formatError(error);
            return throwError(() => projectError);
          })
        )
      );

      // Update cached projects list with the new project
      await this.mutateProjectList(projects => [...projects, project]);
      return project;
    } catch (err: unknown) {
      const error =
        err instanceof ProjectServiceError
          ? err
          : new ProjectServiceError('SERVER_ERROR', 'Failed to create project');

      // Check if this is a recoverable network error
      if (error.canUseCache || error.code === 'NETWORK_ERROR') {
        // Don't set error - let the caller handle local-first fallback
        throw error;
      }

      this.error.set(error);
      console.error('Project creation error:', error);
      throw error;
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Create a local-only project placeholder for offline-first creation.
   * This stores the project in the local cache without syncing to server.
   * Call markPendingCreation on ProjectSyncService to queue for sync.
   *
   * Rejects with `SLUG_TAKEN` when this device knows a project at the address.
   * No server refuses it here, and the two would share their databases: the
   * template of the new one would replace the tree of the other.
   *
   * @param projectData - The project data to create
   * @param username - The username for the project owner
   * @returns The created local project
   */
  async createLocalProject(
    projectData: { title: string; slug: string; description?: string },
    username: string
  ): Promise<Project> {
    const localProject = localPlaceholder(
      projectData,
      username,
      new Date().toISOString()
    );

    // Add to local cache and projects list. The list alone can't tell that the
    // address is free: it misses projects that were only opened by a link.
    const cacheKey = `${username}/${projectData.slug}`;
    const isCached = (await this.getCachedProject(cacheKey)) !== undefined;
    await this.mutateProjectList(projects => {
      const isListed = projects.some(
        project => `${project.username}/${project.slug}` === cacheKey
      );
      if (isCached || isListed) throw slugTakenError();
      return [...projects, localProject];
    });

    // Also cache individually
    await this.setCachedProject(cacheKey, localProject);

    console.info(
      `Created local project placeholder: ${cacheKey} (will sync when online)`
    );

    return localProject;
  }

  /**
   * Update a local project after successful server sync.
   * Replaces the local placeholder with the server-provided project data.
   */
  async updateLocalProjectWithServerData(
    username: string,
    slug: string,
    serverProject: Project
  ): Promise<void> {
    const cacheKey = `${username}/${slug}`;

    // Update cache
    await this.setCachedProject(cacheKey, serverProject);

    // Update projects list
    await this.replaceInProjectList(username, slug, serverProject);
  }

  /**
   * Saves project metadata. A recoverable network or server error normally
   * keeps the change locally and queues it for later (offline-first). Pass
   * `queueIfOffline: false` for changes that must not look saved before the
   * server has them, such as turning public access off: those reject instead.
   */
  async updateProject(
    username: string,
    slug: string,
    Project: Partial<
      Pick<
        Project,
        | 'title'
        | 'description'
        | 'isPublic'
        | 'publicComments'
        | 'publicActivity'
      >
    >,
    options: { queueIfOffline?: boolean } = {}
  ): Promise<Project> {
    const queueIfOffline = options.queueIfOffline ?? true;
    this.isLoading.set(true);
    this.error.set(undefined);
    const projectId = this.projectCopies.projectIdAt(`${username}/${slug}`);

    try {
      const updateRequest = {
        title: Project.title,
        description: Project.description || undefined,
        isPublic: Project.isPublic,
        publicComments: Project.publicComments,
        publicActivity: Project.publicActivity,
      };
      const sent = await this.queuedAmong(`${username}/${slug}`, Project);
      try {
        const project = await firstValueFrom(
          this.projectApi.updateProject(username, slug, updateRequest).pipe(
            retry(MAX_RETRIES),
            catchError((error: unknown) => {
              const projectError = this.formatError(error);
              return throwError(() => projectError);
            })
          )
        );

        // Update the project in cache
        await this.setCachedProject(`${username}/${slug}`, project);

        // Update the project in the projects list if it exists
        await this.replaceInProjectList(username, slug, project);

        // What was queued since, or isn't part of this, still has to be sent
        await this.projectSync.clearPendingMetadata(
          `${username}/${slug}`,
          sent
        );
        return project;
      } catch (e) {
        const formatted =
          e instanceof ProjectServiceError ? e : this.formatError(e);

        // The copy may have moved since the request was sent, and what waits at
        // its old address could get into another project
        const cacheKey = this.projectCopies.addressNow(
          `${username}/${slug}`,
          projectId
        );

        // For recoverable network/server errors, update cache locally and queue metadata sync
        if (queueIfOffline && formatted.canUseCache && cacheKey) {
          await this.projectSync.markPendingMetadata(cacheKey, {
            title: updateRequest.title,
            description: updateRequest.description,
            isPublic: updateRequest.isPublic,
          });

          const address = addressOf(cacheKey);
          const existing =
            (await this.getCachedProject(cacheKey)) ??
            (await this.getCachedProject(`${username}/${slug}`));
          const updated: Project = {
            ...(existing ??
              ({
                id: projectId ?? '',
                createdDate: '',
                updatedDate: '',
              } as Project)),
            ...address,
            title: updateRequest.title ?? existing?.title ?? '',
            description:
              updateRequest.description ?? existing?.description ?? undefined,
            isPublic: updateRequest.isPublic ?? existing?.isPublic ?? false,
          };

          await this.setCachedProject(cacheKey, updated);
          await this.replaceInProjectList(
            address.username,
            address.slug,
            updated
          );

          // Do not set error to allow UI to proceed with local changes
          return updated;
        }

        // Non-recoverable errors should propagate
        this.error.set(formatted);
        console.error('Project update error:', formatted);
        throw formatted;
      }
    } finally {
      this.isLoading.set(false);
    }
  }

  async deleteProject(username: string, slug: string): Promise<void> {
    this.isLoading.set(true);
    this.error.set(undefined);

    try {
      await firstValueFrom(
        this.projectApi.deleteProject(username, slug).pipe(
          // Deleted before: on another device, or by a try of which only the
          // answer got lost.
          catchError((error: unknown) =>
            isMissing(error) ? of(null) : throwError(() => error)
          ),
          retry(MAX_RETRIES),
          catchError((error: unknown) => {
            const projectError = this.formatError(error);
            this.error.set(projectError);
            return throwError(() => projectError);
          })
        )
      );

      await this.forgetCachedProject(username, slug);

      // Remove the project from the projects list
      await this.mutateProjectList(projects =>
        projects.filter(p => !(p.slug === slug && p.username === username))
      );
    } catch (err: unknown) {
      const error =
        err instanceof ProjectServiceError
          ? err
          : new ProjectServiceError('SERVER_ERROR', 'Failed to delete project');
      this.error.set(error);
      console.error('Project deletion error:', error);
      throw error;
    } finally {
      this.isLoading.set(false);
    }
  }

  /** Drop the copy of a project's record that opening it here has kept. */
  async forgetCachedProject(username: string, slug: string): Promise<void> {
    if (!this.storage.isAvailable()) return;
    try {
      const db = await this.projectCache();
      await this.storage.delete(db, 'projects', `${username}/${slug}`);
    } catch (error) {
      console.warn('Failed to remove cached project:', error);
    }
  }

  /**
   * Whether this device has a project at an address that wasn't deleted,
   * although the address is free on the server: it waits to be created there,
   * it has moved, or the server has lost it. Rejects when that can't be found
   * out.
   */
  async keepsProjectAt(username: string, slug: string): Promise<boolean> {
    const projectKey = `${username}/${slug}`;
    const kept = await this.storage.get<Project>(
      await this.projectCache(),
      'projects',
      projectKey
    );
    // Deleting a project on this device drops its record.
    if (!kept) return false;
    if (kept.id.startsWith(PLACEHOLDER_ID_PREFIX)) return true;
    const projects = await this.projectList();
    if (projects.some(({ id }) => id === kept.id)) return true;

    const { tombstones } = await firstValueFrom(
      this.projectApi
        .checkTombstones({ projectKeys: [projectKey] })
        .pipe(timeout(DELETION_WAIT_MS))
    );
    // An older deletion was of an earlier project at the address.
    const createdAt = Date.parse(kept.createdDate);
    return !tombstones.some(
      ({ deletedAt }) => Date.parse(deletedAt) > createdAt
    );
  }

  /**
   * Fetch the project cover, offline-first.
   *
   * `coverMediaId` is the cache key (the `coverImage` filename stem). Covers
   * are versioned by filename, so a fresh cover is never shadowed by a stale
   * blob. Without an id the cover is fetched but not cached.
   */
  async getProjectCover(
    username: string,
    slug: string,
    coverMediaId?: string
  ): Promise<Blob> {
    if (this.publicContext.active()) {
      return firstValueFrom(this.imagesApi.getProjectCover(username, slug));
    }
    this.error.set(undefined);
    const projectKey = `${username}/${slug}`;
    const cacheId = coverMediaId;

    // Offline-first: if we have a cached cover, return it immediately
    const cachedCover = cacheId
      ? await this.localStorage.getMedia(projectKey, cacheId)
      : null;
    if (cacheId && cachedCover) {
      // If in server mode, try a background refresh to update cache
      if (!isLocalOrCloudMode(this.setupService.getMode())) {
        void (async () => {
          try {
            const freshBlob = await firstValueFrom(
              this.fetchCover(username, slug, cacheId).pipe(retry(MAX_RETRIES))
            );
            await this.localStorage.saveMedia(projectKey, cacheId, freshBlob);
          } catch {
            // Ignore refresh errors silently
          }
        })();
      }
      return cachedCover;
    }

    // If fully offline mode, and no cached cover, surface not found
    if (isLocalOrCloudMode(this.setupService.getMode())) {
      throw new ProjectServiceError(
        'PROJECT_NOT_FOUND',
        'Cover image not found'
      );
    }

    try {
      const blob = await firstValueFrom(
        this.fetchCover(username, slug, cacheId).pipe(
          retry(MAX_RETRIES),
          catchError((error: unknown) => {
            const projectError = this.formatError(error);
            // Don't set error here if it's a 404, let the outer catch handle it
            if (projectError.code !== 'PROJECT_NOT_FOUND') {
              this.error.set(projectError);
            }
            return throwError(() => projectError); // Always rethrow formatted error
          })
        )
      );

      // Cache the cover for offline access
      if (cacheId) {
        try {
          await this.localStorage.saveMedia(projectKey, cacheId, blob);
        } catch (cacheError) {
          console.warn('Failed to cache project cover:', cacheError);
        }
      }

      return blob;
    } catch (err: unknown) {
      return this.handleCoverFetchError(err);
    }
  }

  private fetchCover(
    username: string,
    slug: string,
    coverId: string | undefined
  ): Observable<Blob> {
    const serverUrl = this.setupService.getServerUrl();
    if (!coverId || !serverUrl) {
      return this.imagesApi.getProjectCover(username, slug);
    }
    return this.http.get(projectCoverUrl(serverUrl, username, slug, coverId), {
      responseType: 'blob',
      withCredentials: true,
    });
  }

  /** Record and rethrow an error from cover image fetching. */
  private handleCoverFetchError(err: unknown): never {
    if (
      err instanceof ProjectServiceError &&
      err.code === 'PROJECT_NOT_FOUND'
    ) {
      this.error.set(err);
      console.warn('Project cover image not found:', err);
      throw err;
    }

    const error =
      err instanceof ProjectServiceError
        ? err
        : new ProjectServiceError(
            'SERVER_ERROR',
            'Failed to get project cover image'
          );
    this.error.set(error);
    console.error('Project cover image loading error:', error);
    throw error;
  }

  async deleteProjectCover(username: string, slug: string): Promise<void> {
    this.isLoading.set(true);
    this.error.set(undefined);

    try {
      // In offline mode the caller has already removed the local blob
      if (isLocalOrCloudMode(this.setupService.getMode())) {
        await this.recordCoverFilename(username, slug, null);
        return;
      }

      // Assume delete returns void or similar
      await firstValueFrom(
        this.imagesApi.deleteProjectCover(username, slug).pipe(
          retry(MAX_RETRIES),
          catchError(err => throwError(() => this.formatError(err)))
        )
      );

      // Update the project in the projects list if it exists to reflect no cover
      const currentProjects = this.projects();
      const projectIndex = currentProjects.findIndex(
        p => p.slug === slug && p.username === username
      );

      if (projectIndex >= 0) {
        await this.loadAllProjects();
      }
    } catch (err: unknown) {
      const error =
        err instanceof ProjectServiceError
          ? err
          : new ProjectServiceError(
              'SERVER_ERROR',
              'Failed to delete project cover image'
            );
      this.error.set(error);
      console.error('Project cover deletion error:', error);
      throw error;
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Upload a cover image. Returns the server-assigned cover filename
   * (e.g. 'cover-1707900000000.jpg') which should be used as the coverMediaId.
   * In offline mode, generates a local filename and returns it.
   */
  async uploadProjectCover(
    username: string,
    slug: string,
    coverImage: Blob
  ): Promise<string> {
    this.isLoading.set(true);
    this.error.set(undefined);

    try {
      const projectKey = `${username}/${slug}`;

      // In offline mode, generate a local filename and save to IndexedDB
      if (isLocalOrCloudMode(this.setupService.getMode())) {
        return this.saveCoverLocally(username, slug, coverImage);
      }

      const formData = new FormData();
      formData.append('cover', coverImage);

      const url = `${this.imagesApi.configuration.basePath}/api/v1/projects/${encodePathSegment(username)}/${encodePathSegment(slug)}/cover`;
      let coverFilename: string;
      try {
        const response = await firstValueFrom(
          this.http
            .post<{ message: string; coverImage: string }>(url, formData, {
              withCredentials: true,
            })
            .pipe(
              retry(MAX_RETRIES),
              catchError(err => throwError(() => this.formatError(err)))
            )
        );
        coverFilename = response.coverImage;
      } catch (e) {
        const formatted = this.formatError(e);
        // Local-first: the cover blob is the user's data, so ANY server
        // failure falls back to saving it locally and queueing a sync —
        // including 404 (the server no longer has the project record; losing
        // the cover over that would punish the user for a server-side
        // problem) and 401 (the pending upload syncs after re-auth).
        console.warn(
          `Cover upload to server failed (${formatted.message}); saving locally and queueing sync`
        );
        return this.saveCoverLocally(username, slug, coverImage);
      }

      // Cache the cover image to IndexedDB using the server filename as mediaId
      const mediaId = coverFilename.replace(/\.[^.]+$/, '');
      try {
        await this.localStorage.saveMedia(projectKey, mediaId, coverImage);
      } catch (e) {
        // The server has it, so a browser without room can load it again
        console.warn('Could not keep the uploaded cover in this browser', e);
      }
      // A successful upload supersedes any cover still waiting to be sent.
      await this.clearPendingCoverUploads(projectKey);

      // Refresh projects to get updated data
      await this.loadAllProjects();

      return coverFilename;
    } catch (err: unknown) {
      const error =
        err instanceof ProjectServiceError
          ? err
          : new ProjectServiceError(
              'SERVER_ERROR',
              'Failed to upload project cover image'
            );
      this.error.set(error);
      console.error('Project cover upload error:', error);
      throw error;
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Store a cover that could not (or need not) reach the server.
   *
   * The blob is saved under a timestamped id and that id — not a fixed
   * `'cover'` key — is queued for upload, so the sync can find the blob
   * again. The project record's `coverImage` is updated too: home cards
   * resolve covers from that filename, and with no server to set it nothing
   * else would.
   */
  private async saveCoverLocally(
    username: string,
    slug: string,
    coverImage: Blob
  ): Promise<string> {
    const projectKey = `${username}/${slug}`;
    const localFilename = `cover-${Date.now()}.jpg`;
    const mediaId = localFilename.replace(/\.[^.]+$/, '');
    await this.localStorage.saveMedia(projectKey, mediaId, coverImage);
    await this.projectSync.markPendingUpload(projectKey, mediaId);
    await this.recordCoverFilename(username, slug, localFilename);
    return localFilename;
  }

  /**
   * Point the project record at a cover that only exists on this device, or at
   * none.
   *
   * Which record that is depends on the mode. In local and cloud mode it is
   * the local project store. In server mode it is the cached copy of the
   * server's project list — normally only the server fills `coverImage` in,
   * so without this a cover saved while the server was unreachable shows
   * inside the project, where the cover comes from Yjs, and nowhere the
   * record is the only source: the home grid and the side nav.
   *
   * A successful upload (now or when the queued one drains) overwrites this
   * with the server's own filename.
   */
  private async recordCoverFilename(
    username: string,
    slug: string,
    coverImage: string | null
  ): Promise<void> {
    try {
      if (isLocalOrCloudMode(this.setupService.getMode())) {
        this.localProjectService.updateProject(username, slug, { coverImage });
        return;
      }

      // Stamped inside the queued mutation rather than looked up first, so
      // the read and the write cannot be split by another change to the list.
      // Writes the list, the per-project cache entries and the signal the
      // grid renders from, so the cover appears without a reload.
      const isThisProject = (project: Project): boolean =>
        project.username === username && project.slug === slug;
      const updated = await this.mutateProjectList(projects =>
        projects.map(project =>
          isThisProject(project) ? { ...project, coverImage } : project
        )
      );
      if (updated.some(isThisProject)) {
        return;
      }

      // Not in the list at all (a project the cache has never seen). The
      // per-project entry is still worth stamping; the list picks the cover
      // up whenever it is next fetched or read back.
      const key = `${username}/${slug}`;
      const cached = await this.getCachedProject(key);
      if (cached) {
        await this.setCachedProject(key, { ...cached, coverImage });
      }
    } catch (error) {
      // The blob and the queued upload are what matter; a record that could
      // not be stamped costs a cover thumbnail, not the user's image.
      console.warn(
        `Failed to record cover filename for ${username}/${slug}:`,
        error
      );
    }
  }

  /**
   * Upload a cover saved while offline (see {@link saveCoverLocally}).
   * Sends the newest pending cover and clears the queue. Returns the server
   * filename, or null when there was nothing to send.
   */
  async syncPendingCoverUpload(projectKey: string): Promise<string | null> {
    const state = await this.projectSync.getLoadedSyncState(projectKey);
    const pendingCovers = state()
      .pendingUploads.filter(id => id.startsWith('cover'))
      .sort((a, b) => coverTimestamp(b) - coverTimestamp(a));
    if (pendingCovers.length === 0) return null;

    const newest = pendingCovers[0];
    const blob = await this.localStorage.getMedia(projectKey, newest);
    if (!blob) {
      // Blob vanished (storage cleared); nothing left to send.
      await this.clearPendingCoverUploads(projectKey);
      return null;
    }

    const [username, slug] = projectKey.split('/');
    if (!username || !slug) return null;

    const formData = new FormData();
    formData.append('cover', blob, `${newest}.jpg`);
    const url = `${this.imagesApi.configuration.basePath}/api/v1/projects/${encodePathSegment(username)}/${encodePathSegment(slug)}/cover`;
    const response = await firstValueFrom(
      this.http
        .post<{ message: string; coverImage: string }>(url, formData, {
          withCredentials: true,
        })
        .pipe(catchError(err => throwError(() => this.formatError(err))))
    );

    const serverMediaId = response.coverImage.replace(/\.[^.]+$/, '');
    if (serverMediaId !== newest) {
      await this.localStorage.saveMedia(projectKey, serverMediaId, blob);
    }
    await this.clearPendingCoverUploads(projectKey);
    return response.coverImage;
  }

  private async clearPendingCoverUploads(projectKey: string): Promise<void> {
    const state = await this.projectSync.getLoadedSyncState(projectKey);
    // Sequential: each call read-modifies-writes the same sync state.
    await forEachSequential(state().pendingUploads, async id => {
      if (id.startsWith('cover')) {
        await this.projectSync.clearPendingUpload(projectKey, id);
      }
    });
  }

  async clearCache(): Promise<void> {
    if (this.storage.isAvailable()) {
      try {
        const db = await this.projectCache();
        await this.storage.delete(db, 'projectsList', PROJECTS_LIST_CACHE_KEY);

        // Clear all projects from the 'projects' store
        // This is a simplification - in a real app you might want to implement a more
        // sophisticated approach to clear all keys from the store
        const currentProjects = this.projects();
        // Sequential: one IndexedDB transaction at a time on the same database.
        await forEachSequential(currentProjects, async project => {
          if (project.username && project.slug) {
            await this.storage.delete(
              db,
              'projects',
              `${project.username}/${project.slug}`
            );
          }
        });
      } catch (error: unknown) {
        // Keep type annotation
        console.warn('Failed to clear project cache:', error);
      }
    }
    this.projects.set([]);
    this.listLoaded = false;
  }

  /**
   * Replace the project list, in the cache and on the page. Also writes the
   * own cache entry of each project in `changed`: all of them, unless told.
   */
  private async setProjects(
    projects: Project[],
    changed: Project[] = projects
  ): Promise<void> {
    if (this.storage.isAvailable()) {
      try {
        const db = await this.projectCache();
        await this.storage.put(
          db,
          'projectsList',
          projects,
          PROJECTS_LIST_CACHE_KEY
        );

        // Also cache individual projects for faster access
        // Sequential: one IndexedDB transaction at a time on the same database.
        await forEachSequential(changed, async project => {
          if (project.username && project.slug) {
            await this.setCachedProject(
              `${project.username}/${project.slug}`,
              project
            );
          }
        });
      } catch (error) {
        console.warn('Failed to cache projects:', error);
      }
    }
    this.projects.set(projects);
    // Even when the cache write above failed, this list is now the truth —
    // which is exactly when reading the stale cache back would be wrong.
    this.listLoaded = true;
  }

  /**
   * The project list to work from: the one this session holds, or the one in
   * the cache when it holds none yet.
   *
   * Every edit that maps, filters or appends to the list and writes the
   * result back has to start from a real list. `projects()` is empty until
   * something fills it, so building on it unloaded replaces the whole cached
   * list with that edit's own view of the world: harmless with a reachable
   * server, which refills it on the next load, and not at all harmless
   * without one — the home page is then left with no projects and no way to
   * fetch any.
   *
   * Whether it is filled is tracked rather than inferred from its length. A
   * user with no projects has an authoritative empty list, and a cache write
   * that fails leaves the signal empty while the old cached list survives;
   * reading that back would put deleted projects on the home page again.
   */
  private async projectList(): Promise<Project[]> {
    return this.listLoaded
      ? this.projects()
      : ((await this.getCachedProjects()) ?? []);
  }

  /**
   * Apply a change to the project list, one at a time.
   *
   * Each change is a read-modify-write of the whole list, so two running
   * together — an offline rename and a cover saved locally, say — would both
   * start from the same snapshot and the later write would drop the earlier
   * one's change. Queueing them keeps each change building on the last.
   *
   * Resolves with the list that was written. See {@link projectList}.
   */
  private mutateProjectList(
    change: (projects: Project[]) => Project[]
  ): Promise<Project[]> {
    return this.queueListMutation(async () => {
      const updated = change(await this.projectList());
      await this.setProjects(updated);
      return updated;
    });
  }

  /** Run a mutation once the ones queued before it are done. */
  private queueListMutation<T>(mutate: () => Promise<T>): Promise<T> {
    const mutation = this.listMutations.then(mutate);
    // A failed mutation must not wedge the ones behind it.
    this.listMutations = mutation.catch(() => undefined);
    return mutation;
  }

  /** Swap one project in the list for a newer copy of itself. */
  private async replaceInProjectList(
    username: string,
    slug: string,
    project: Project
  ): Promise<void> {
    await this.mutateProjectList(projects =>
      projects.map(candidate =>
        candidate.username === username && candidate.slug === slug
          ? project
          : candidate
      )
    );
  }

  private async setCachedProject(key: string, project: Project): Promise<void> {
    if (!this.storage.isAvailable()) return;

    try {
      const db = await this.projectCache();
      await this.storage.put(db, 'projects', project, key);
    } catch (error) {
      console.warn(`Failed to cache project ${key}:`, error);
    }
  }

  private async getCachedProjects(): Promise<Project[] | undefined> {
    try {
      const db = await this.projectCache();
      return await this.storage.get<Project[]>(
        db,
        'projectsList',
        PROJECTS_LIST_CACHE_KEY
      );
    } catch (error) {
      console.warn('Failed to get cached projects:', error);
      return undefined;
    }
  }

  private async getCachedProject(key: string): Promise<Project | undefined> {
    try {
      const db = await this.projectCache();
      return await this.storage.get<Project>(db, 'projects', key);
    } catch (error) {
      console.warn(`Failed to get cached project ${key}:`, error);
      return undefined;
    }
  }

  private formatError(error: unknown): ProjectServiceError {
    if (error instanceof HttpErrorResponse) {
      const canUseCache = isRecoverableWithCache(error);

      const newAddress = readNewAddress(error);
      if (newAddress) {
        return new ProjectServiceError(
          'PROJECT_RENAMED',
          `The project is at ${newAddress} now`,
          false
        );
      }

      const refusal = creationRefusal(error);
      if (refusal) return refusal;

      if (error.status === 0) {
        return new ProjectServiceError(
          'NETWORK_ERROR',
          'Server unavailable',
          canUseCache
        );
      }
      if (error.status === 401) {
        return new ProjectServiceError(
          'SESSION_EXPIRED',
          'Session expired',
          false
        );
      }
      if (error.status === 404) {
        return new ProjectServiceError(
          'PROJECT_NOT_FOUND',
          'Project not found',
          false
        );
      }
      // 502, 503, 504 - server errors that can use cache
      if (
        error.status === 502 ||
        error.status === 503 ||
        error.status === 504
      ) {
        return new ProjectServiceError(
          'SERVER_ERROR',
          'Server temporarily unavailable',
          canUseCache
        );
      }
    }
    return new ProjectServiceError(
      'SERVER_ERROR',
      error instanceof Error ? error.message : 'An unexpected error occurred',
      false
    );
  }
}

/** Timestamp embedded in a `cover-<ms>` media id (0 if there is none). */
function coverTimestamp(mediaId: string): number {
  const match = /^cover-(\d+)/.exec(mediaId);
  return match ? Number(match[1]) : 0;
}
