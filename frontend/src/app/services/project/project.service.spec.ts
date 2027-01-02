import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpErrorResponse, type HttpResponse } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ImagesService } from '@inkweld/api/images.service';
import { ProjectsService } from '@inkweld/api/projects.service';
import { type Project } from '@inkweld/model/project';
import {
  type ProjectAccess,
  ProjectAccessRole,
} from '@inkweld/model/project-access';
import {
  defer,
  firstValueFrom,
  NEVER,
  type Observable,
  of,
  Subject,
  throwError,
} from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type DeepMockProxy, mockDeep } from 'vitest-mock-extended';

import { skipTimerWaits } from '../../../testing/skip-timer-waits';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { apiErr, apiOk } from '../../../testing/utils';
import { SetupService } from '../core/setup.service';
import { LocalProjectService } from '../local/local-project.service';
import { LocalStorageService } from '../local/local-storage.service';
import {
  type CopyMoving,
  ProjectCopiesService,
} from '../local/project-copies.service';
import { ProjectSyncService } from '../local/project-sync.service';
import { StorageService } from '../local/storage.service';
import { type ProjectAccessUpdate, ProjectService } from './project.service';
import { ProjectServiceError } from './project-service-error';

const date = new Date().toISOString();
const BASE: Project[] = [
  {
    id: '1',
    title: 'Project 1',
    slug: 'project-1',
    username: 'alice',
    createdDate: date,
    updatedDate: date,
  },
  {
    id: '2',
    title: 'Project 2',
    slug: 'project-2',
    username: 'alice',
    createdDate: date,
    updatedDate: date,
  },
];
const DB = {} as IDBDatabase;

/* Convenience alias for mock */
type ApiMock = DeepMockProxy<ProjectsService>;
type ImagesMock = DeepMockProxy<ImagesService>;
type StoreMock = DeepMockProxy<StorageService>;
type SetupMock = DeepMockProxy<SetupService>;
type OfflineStorageMock = DeepMockProxy<LocalStorageService>;
type ProjectSyncMock = DeepMockProxy<ProjectSyncService>;
type LocalProjectsMock = DeepMockProxy<LocalProjectService>;

describe('ProjectService', () => {
  let service: ProjectService;
  let api: ApiMock;
  let httpMock: HttpTestingController;
  let imagesApi: ImagesMock;
  let store: StoreMock;
  let setup: SetupMock;
  let localStorage: OfflineStorageMock;
  let projectSync: ProjectSyncMock;
  let localProjects: LocalProjectsMock;
  let moves: Subject<CopyMoving>;
  const copies = {
    asking: vi.fn<ProjectCopiesService['asking']>(),
    check: vi.fn<ProjectCopiesService['check']>(),
    follow: vi.fn<ProjectCopiesService['follow']>(),
    addressNow: vi.fn<ProjectCopiesService['addressNow']>(),
    has: vi.fn<ProjectCopiesService['has']>(),
    isOfAnother: vi.fn<ProjectCopiesService['isOfAnother']>(),
    projectIdAt: vi.fn<ProjectCopiesService['projectIdAt']>(),
  };

  beforeEach(() => {
    vi.resetAllMocks();
    moves = new Subject();
    copies.asking.mockReturnValue({ owner: 'alice', askedAt: date });
    copies.check.mockResolvedValue(true);
    copies.follow.mockResolvedValue(true);
    copies.addressNow.mockImplementation(key => key);
    copies.has.mockReturnValue(true);
    copies.isOfAnother.mockResolvedValue(false);
    api = mockDeep<ProjectsService>();
    imagesApi = mockDeep<ImagesService>();
    store = mockDeep<StorageService>();
    setup = mockDeep<SetupService>();
    localStorage = mockDeep<LocalStorageService>();
    projectSync = mockDeep<ProjectSyncService>();
    localProjects = mockDeep<LocalProjectService>();
    // Cover uploads consult the pending-upload queue; default to "nothing queued".
    projectSync.getLoadedSyncState.mockResolvedValue(
      signal({
        projectKey: 'alice/project-1',
        pendingUploads: [],
        status: 'synced',
      }) as never
    );

    // Storage baseline
    store.initializeDatabase.mockResolvedValue(DB);
    store.isAvailable.mockReturnValue(true);

    // Setup service baseline - default to server mode
    setup.getMode.mockReturnValue('server');

    // Offline storage baseline
    localStorage.saveMedia.mockResolvedValue(undefined);

    // Project sync baseline
    projectSync.markPendingUpload.mockResolvedValue(undefined);
    projectSync.getProjectsWithPendingCreations.mockResolvedValue([]);

    // API baseline
    api.listUserProjects.mockReturnValue(apiOk(BASE));
    api.createProject.mockImplementation(
      (dto: unknown) =>
        apiOk(dto) as unknown as Observable<HttpResponse<Project>> &
          Observable<Project>
    );
    const mockImpl = (_u: string, _s: string, dto?: unknown) =>
      apiOk(dto) as unknown as Observable<HttpResponse<Project>> &
        Observable<Project>;
    api.updateProject.mockImplementation(mockImpl);
    api.deleteProject.mockReturnValue(apiOk({ message: 'Project deleted' }));
    imagesApi.getProjectCover.mockReturnValue(apiOk(new Blob()));
    imagesApi.deleteProjectCover.mockReturnValue(
      apiOk({ message: 'Cover deleted' })
    );
    imagesApi.uploadProjectCover.mockReturnValue(
      apiOk({ message: 'Cover uploaded' })
    );

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        ProjectService,
        { provide: ProjectsService, useValue: api },
        { provide: ImagesService, useValue: imagesApi },
        { provide: StorageService, useValue: store },
        { provide: SetupService, useValue: setup },
        { provide: LocalStorageService, useValue: localStorage },
        { provide: ProjectSyncService, useValue: projectSync },
        {
          provide: ProjectCopiesService,
          useValue: { ...copies, moves$: moves },
        },
        { provide: LocalProjectService, useValue: localProjects },
      ],
    });

    service = TestBed.inject(ProjectService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  /**
   * Put `projects` in the cache without loading them into the session, the
   * state any page that is not the project grid starts in.
   */
  function cacheHolds(projects: Project[]): void {
    store.get.mockImplementation(((
      _db: IDBDatabase,
      storeName: string,
      key: string
    ) => {
      if (storeName === 'projectsList') return Promise.resolve([...projects]);
      const match = projects.find(p => `${p.username}/${p.slug}` === key);
      return Promise.resolve(match ? { ...match } : undefined);
    }) as never);
  }

  /** The access in each write of a project's own cache entry, oldest first. */
  function cachedAccess(cacheKey: string): (ProjectAccess | undefined)[] {
    return store.put.mock.calls
      .filter(call => call[1] === 'projects' && call[3] === cacheKey)
      .map(call => (call[2] as Project).access);
  }

  /** The project list as it was last written to the cache. */
  function cachedList(): Project[] | undefined {
    const writes = store.put.mock.calls.filter(
      call => call[1] === 'projectsList'
    );
    return writes.at(-1)?.[2] as Project[] | undefined;
  }

  it('loads projects from API when cache is empty', async () => {
    store.get.mockResolvedValue(undefined);

    await service.loadAllProjects();

    expect(api.listUserProjects).toHaveBeenCalled();
    expect(store.put).toHaveBeenCalledWith(
      DB,
      'projectsList',
      BASE,
      'allProjects'
    );
    expect(service.projects()).toEqual(BASE);
    expect(service.error()).toBeUndefined();
  });

  it('lets the copies follow the list before it is shown', async () => {
    store.get.mockResolvedValue(undefined);
    copies.asking.mockImplementation(() => {
      // Later, a copy that came meanwhile would look older than the list
      expect(api.listUserProjects).not.toHaveBeenCalled();
      return { owner: 'alice', askedAt: date };
    });
    copies.follow.mockImplementation(() => {
      expect(service.projects()).toEqual([]);
      return Promise.resolve(true);
    });

    await service.loadAllProjects();

    expect(copies.follow).toHaveBeenCalledExactlyOnceWith({
      projects: BASE,
      owner: 'alice',
      askedAt: date,
    });
    expect(service.projects()).toEqual(BASE);
  });

  it('moves no copy without an answer from the server', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    skipTimerWaits();
    cacheHolds(BASE);
    api.listUserProjects.mockReturnValue(
      apiErr(new HttpErrorResponse({ status: 0 }))
    );

    await service.loadAllProjects();

    expect(service.projects()).toEqual(BASE);
    expect(copies.follow).not.toHaveBeenCalled();
  });

  it('uses the cache again after it could not be opened', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    store.initializeDatabase.mockRejectedValueOnce(new Error('no answer'));
    cacheHolds([]);

    await service.loadAllProjects();

    expect(service.projects()).toEqual(BASE);
    expect(cachedList()).toEqual(BASE);
  });

  describe('projects that wait to be created on the server', () => {
    const projectKey = 'alice/night-train';

    beforeEach(() => {
      projectSync.getProjectsWithPendingCreations.mockResolvedValue([
        {
          projectKey,
          creation: {
            projectData: { title: 'Night Train', slug: 'night-train' },
            queuedAt: date,
          },
        },
      ]);
    });

    it('stay in the list, which the server cannot fill in', async () => {
      store.get.mockResolvedValue(undefined);

      await service.loadAllProjects();

      expect(service.projects().map(p => p.title)).toEqual([
        'Project 1',
        'Project 2',
        'Night Train',
      ]);
      // The project page looks a project up under its own key.
      expect(store.put).toHaveBeenCalledWith(
        DB,
        'projects',
        expect.objectContaining({ username: 'alice', title: 'Night Train' }),
        projectKey
      );
    });

    it('keep what is stored about them on this device', async () => {
      const stored = { ...BASE[0], slug: 'night-train', coverImage: 'c.jpg' };
      store.get.mockImplementation(((
        _db: IDBDatabase,
        _store: string,
        key: string
      ) => Promise.resolve(key === projectKey ? stored : undefined)) as never);

      await service.loadAllProjects();

      expect(service.projects().at(-1)).toEqual(stored);
    });

    it('are listed while the server is out of reach', async () => {
      store.get.mockResolvedValue(undefined);
      api.listUserProjects.mockReturnValue(
        apiErr(new HttpErrorResponse({ status: 0, statusText: 'Offline' }))
      );

      await service.loadAllProjects();

      expect(service.projects().map(p => p.title)).toEqual(['Night Train']);
    });

    it('give way to a project of the server at their address', async () => {
      store.get.mockResolvedValue(undefined);
      const taken = { ...BASE[0], slug: 'night-train', title: 'Another one' };
      api.listUserProjects.mockReturnValue(apiOk([taken]));

      await service.loadAllProjects();

      expect(service.projects()).toEqual([taken]);
    });

    it('do not keep the others from being listed', async () => {
      store.get.mockResolvedValue(undefined);
      projectSync.getProjectsWithPendingCreations.mockRejectedValue(
        new Error('storage gone')
      );

      await service.loadAllProjects();

      expect(service.projects()).toEqual(BASE);
    });
  });

  describe('getProjectByUsernameAndSlug', () => {
    beforeEach(() => {
      // Reset mocks before each test
      api.getProject.mockReset();
      store.get.mockReset();
      service.error.set(undefined);
    });

    it('returns a project from cache if available', async () => {
      // Mock cached project
      store.get.mockResolvedValue(BASE[0]);

      const result = await service.getProjectByUsernameAndSlug(
        'alice',
        'project-1'
      );

      // Should check cache first
      expect(store.get).toHaveBeenCalledWith(
        expect.anything(),
        'projects',
        'alice/project-1'
      );

      // API should not be called
      expect(api.getProject).not.toHaveBeenCalled();

      // Result should match the cached project
      expect(result).toEqual(BASE[0]);
    });

    it('fetches from API if not in cache and caches result', async () => {
      // Mock cache miss
      store.get.mockResolvedValue(undefined);

      // Mock API response for the specific project
      api.getProject.mockReturnValue(apiOk(BASE[0]));

      const result = await service.getProjectByUsernameAndSlug(
        'alice',
        'project-1'
      );

      // Should check cache first
      expect(store.get).toHaveBeenCalledWith(
        expect.anything(),
        'projects',
        'alice/project-1'
      );

      // API should be called with token
      expect(api.getProject).toHaveBeenCalledWith('alice', 'project-1');

      // Result should match API response
      expect(result).toEqual(BASE[0]);

      // Result should be cached
      expect(store.put).toHaveBeenCalledWith(
        expect.anything(),
        'projects',
        BASE[0],
        'alice/project-1'
      );
    });

    it('handles network errors correctly', async () => {
      // Mock cache miss
      store.get.mockResolvedValue(undefined);

      // Mock network error
      api.getProject.mockReturnValue(
        apiErr(new HttpErrorResponse({ status: 0 }))
      );

      // Should throw an error
      await expect(
        service.getProjectByUsernameAndSlug('alice', 'project-1')
      ).rejects.toThrow();

      // Error should be set with correct code
      expect(service.error()?.code).toBe('NETWORK_ERROR');
    });
  });

  describe('a project that is not at the address of its copy any more', () => {
    /** What the server answers at the old address of a project. */
    const renamed = new HttpErrorResponse({
      status: 301,
      error: {
        renamed: true,
        oldSlug: 'project-1',
        newSlug: 'novel',
        username: 'alice',
        renamedAt: date,
      },
    });
    const newAddress = {
      renamed: { from: 'alice/project-1', to: 'alice/novel' },
    };
    const other: Project = { ...BASE[0], id: 'other' };
    let updates: ProjectAccessUpdate[];

    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      cacheHolds([]);
      updates = [];
      service.accessUpdates$.subscribe(update => updates.push(update));
    });

    it('is looked for when it is opened', async () => {
      api.getProject.mockReturnValue(apiErr(renamed));

      await expect(
        service.getProjectByUsernameAndSlug('alice', 'project-1')
      ).rejects.toMatchObject({ code: 'PROJECT_RENAMED', canUseCache: false });

      expect(copies.check).toHaveBeenCalledExactlyOnceWith(
        ['alice/project-1'],
        newAddress
      );
    });

    it('is looked for when another one is opened at its address', async () => {
      copies.isOfAnother.mockResolvedValue(true);
      api.getProject.mockReturnValue(apiOk(other));

      await expect(
        service.getProjectByUsernameAndSlug('alice', 'project-1')
      ).resolves.toEqual(other);

      expect(copies.isOfAnother).toHaveBeenCalledWith(
        'alice/project-1',
        'other'
      );
      expect(copies.check).toHaveBeenCalledExactlyOnceWith(
        ['alice/project-1'],
        { found: other }
      );
    });

    it('is not looked for when it is there, or the server gives no answer', async () => {
      api.getProject.mockReturnValueOnce(apiOk(BASE[0]));
      await service.getProjectByUsernameAndSlug('alice', 'project-1');
      await service.refreshProject('alice', 'project-1');

      api.getProject.mockReturnValue(
        apiErr(new HttpErrorResponse({ status: 0 }))
      );
      await expect(
        service.getProjectByUsernameAndSlug('alice', 'project-1')
      ).rejects.toThrow();

      expect(copies.check).not.toHaveBeenCalled();
    });

    it('is looked for once when a refresh finds the old address', async () => {
      cacheHolds([BASE[0]]);
      let tries = 0;
      api.getProject.mockReturnValue(
        defer(() => {
          tries++;
          return throwError(() => renamed);
        })
      );

      await service.refreshProject('alice', 'project-1');

      expect(tries).toBe(1);
      expect(copies.check).toHaveBeenCalledExactlyOnceWith(
        ['alice/project-1'],
        newAddress
      );
      expect(updates).toEqual([]);
      expect(store.put).not.toHaveBeenCalled();
    });

    it('is not overwritten by a refresh with the one at its address', async () => {
      const access = {
        isOwner: true,
        canRead: true,
        canWrite: true,
        canAdmin: true,
        role: null,
      };
      cacheHolds([BASE[0]]);
      copies.isOfAnother.mockResolvedValue(true);
      api.getProject.mockReturnValue(apiOk({ ...other, access }));

      await service.refreshProject('alice', 'project-1');

      expect(copies.check).toHaveBeenCalledExactlyOnceWith(
        ['alice/project-1'],
        { found: { ...other, access } }
      );
      expect(updates).toEqual([]);
      expect(store.put).not.toHaveBeenCalled();
    });

    it('writes nothing over the answer to a later refresh', async () => {
      const older = { ...BASE[0], title: 'Older' };
      const newer = { ...BASE[0], title: 'Newer' };
      let look!: (isOther: boolean) => void;
      copies.isOfAnother.mockReturnValueOnce(
        new Promise(resolve => (look = resolve))
      );
      api.getProject
        .mockReturnValueOnce(apiOk(older))
        .mockReturnValueOnce(apiOk(newer));

      const first = service.refreshProject('alice', 'project-1');
      await vi.waitFor(() => expect(copies.isOfAnother).toHaveBeenCalled());
      await service.refreshProject('alice', 'project-1');
      look(false);
      await first;

      const titles = store.put.mock.calls.flatMap(([, , value]) =>
        (value as Project).title ? [(value as Project).title] : []
      );
      expect(titles).toContain('Newer');
      expect(titles).not.toContain('Older');
    });

    describe('after a refusal', () => {
      const access: ProjectAccess = {
        isOwner: false,
        canRead: true,
        canWrite: true,
        canAdmin: false,
        role: ProjectAccessRole.Editor,
      };

      beforeEach(() => {
        cacheHolds([{ ...BASE[0], access }]);
        api.getProject.mockReturnValue(
          apiErr(
            new HttpErrorResponse({
              status: 404,
              error: { error: 'Refused', message: 'Project not found' },
            })
          )
        );
      });

      it('is looked for before it counts as lost', async () => {
        copies.check.mockImplementation(() => {
          expect(updates).toEqual([]);
          copies.has.mockReturnValue(false);
          return Promise.resolve(true);
        });

        await service.refreshProject('alice', 'project-1');

        expect(copies.check).toHaveBeenCalledExactlyOnceWith(
          ['alice/project-1'],
          {}
        );
        expect(updates).toEqual([]);
        expect(store.put).not.toHaveBeenCalled();
      });

      it.each([
        ['its copy is still here', true],
        ['there was no copy', false],
      ])('counts as lost when %s', async (_case, isHere) => {
        copies.has.mockReturnValue(isHere);

        await service.refreshProject('alice', 'project-1');

        expect(updates).toEqual([
          expect.objectContaining({ slug: 'project-1' }),
        ]);
      });
    });

    describe('while its copy is moved', () => {
      let end: () => void;
      let done: Promise<void>;

      beforeEach(async () => {
        store.get.mockResolvedValue(undefined);
        await service.loadAllProjects();
        cacheHolds(BASE);
        store.put.mockClear();
        done = new Promise(resolve => (end = resolve));
      });

      it('gets its new address in the list as soon as it can be opened', async () => {
        moves.next({ from: 'alice/project-1', to: 'bob/novel', done });
        await new Promise(resolve => setTimeout(resolve));
        expect(service.projects()).toEqual(BASE);

        end();
        await vi.waitFor(() =>
          expect(service.projects()).toEqual([
            { ...BASE[0], username: 'bob', slug: 'novel' },
            BASE[1],
          ])
        );
        expect(cachedList()).toEqual(service.projects());
      });

      it('changes places with another one', async () => {
        end();
        const [first, second] = BASE;
        moves.next({
          projectId: first.id,
          from: 'alice/project-1',
          to: 'alice/~1',
          goal: 'alice/project-2',
          done,
        });
        moves.next({
          projectId: second.id,
          from: 'alice/project-2',
          to: 'alice/project-1',
          done,
        });
        moves.next({
          projectId: first.id,
          from: 'alice/~1',
          to: 'alice/project-2',
          done,
        });

        await vi.waitFor(() =>
          expect(service.projects()).toEqual([
            { ...first, slug: 'project-2' },
            { ...second, slug: 'project-1' },
          ])
        );
      });

      it('leaves the list when its copy is set aside', async () => {
        end();
        moves.next({ from: 'alice/project-1', to: 'alice/~1', done });

        await vi.waitFor(() => expect(service.projects()).toEqual([BASE[1]]));
        expect(cachedList()).toEqual([BASE[1]]);
      });

      it('changes nothing in the list if it is not in there', async () => {
        end();
        moves.next({ from: 'alice/essay', to: 'alice/novel', done });
        moves.next({ from: 'alice/project-2', to: 'alice/~2', done });

        await vi.waitFor(() => expect(service.projects()).toEqual([BASE[0]]));
        expect(
          store.put.mock.calls.filter(call => call[1] === 'projectsList')
        ).toHaveLength(1);
      });

      it('is not brought back by a list that came before', async () => {
        const list = new Subject<Project[]>();
        api.listUserProjects.mockReturnValue(list as never);
        copies.follow.mockImplementation(() => {
          moves.next({ from: 'alice/project-1', to: 'alice/novel', done });
          end();
          return Promise.resolve(true);
        });
        const listed = [{ ...BASE[0], slug: 'novel' }, BASE[1]];

        const loading = service.loadAllProjects();
        await vi.waitFor(() => expect(list.observed).toBe(true));
        list.next(listed);
        list.complete();
        await loading;

        await vi.waitFor(() => expect(service.projects()).toEqual(listed));
        expect(cachedList()).toEqual(listed);
      });
    });
  });

  describe('keepProject', () => {
    const access: ProjectAccess = {
      isOwner: false,
      canRead: true,
      canWrite: true,
      canAdmin: false,
      role: ProjectAccessRole.Editor,
    };

    it('stores a project of somebody else with what the user may do', async () => {
      cacheHolds(BASE);
      const shared = { ...BASE[0], id: '9', username: 'bob', access };

      await service.keepProject(shared);

      expect(store.put).toHaveBeenCalledExactlyOnceWith(
        DB,
        'projects',
        shared,
        'bob/project-1'
      );
    });

    it('brings the list of the own projects up to date', async () => {
      cacheHolds(BASE);
      const renamed = { ...BASE[1], title: 'Another title' };

      await service.keepProject(renamed);

      expect(cachedList()).toEqual([BASE[0], renamed]);
      expect(service.projects()).toEqual([BASE[0], renamed]);
    });
  });

  describe('internal project refresh functionality', () => {
    // Instead of directly testing private methods, we'll test the behavior
    // through the public methods that use the private functionality

    it('updates cache with refreshed project data', async () => {
      const updatedProject: Project = {
        ...BASE[0],
        title: 'Updated Project 1',
        createdDate: date,
        updatedDate: date,
      };
      store.get.mockResolvedValue(BASE[0]);
      api.getProject.mockReturnValue(apiOk(updatedProject));

      // Opening a cached project refreshes it in the background
      await service.getProjectByUsernameAndSlug('alice', 'project-1');

      // Should update cache with the new data
      await vi.waitFor(() =>
        expect(store.put).toHaveBeenCalledWith(
          DB,
          'projects',
          updatedProject,
          'alice/project-1'
        )
      );
      // Should not set error
      expect(service.error()).toBeUndefined();
    });

    it('handles API errors gracefully when refreshing', async () => {
      // Mock the store to always return the BASE[0] project for 'alice/project-1' key
      store.get.mockImplementation((db, storeName, key) => {
        if (storeName === 'projects' && key === 'alice/project-1') {
          return Promise.resolve(BASE[0] as any);
        }
        return Promise.resolve(undefined);
      });

      // Mock the API to fail
      api.getProject.mockReturnValue(apiErr(new Error('Test error')));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      // Should be able to get the project even though the API would fail
      const result = await service.getProjectByUsernameAndSlug(
        'alice',
        'project-1'
      );

      // We should still get data back from cache
      expect(result).toEqual(BASE[0]);

      // The refresh fails without surfacing an error or touching the cache
      await vi.waitFor(() =>
        expect(warn).toHaveBeenCalledWith(
          'Background refresh failed for project alice/project-1:',
          expect.any(Error)
        )
      );
      expect(service.error()).toBeUndefined();
      expect(store.put).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    describe('access', () => {
      const editor: ProjectAccess = {
        isOwner: false,
        canRead: true,
        canWrite: true,
        canAdmin: false,
        role: ProjectAccessRole.Editor,
      };
      const viewer: ProjectAccess = {
        ...editor,
        canWrite: false,
        role: ProjectAccessRole.Viewer,
      };
      const none: ProjectAccess = {
        isOwner: false,
        canRead: false,
        canWrite: false,
        canAdmin: false,
        role: null,
      };
      /** What Inkweld itself answers (error-handler.ts of the backend). */
      const refusal = (status: number) =>
        new HttpErrorResponse({
          status,
          error: { error: 'Refused', message: 'Project not found' },
        });
      let updates: ProjectAccessUpdate[];

      beforeEach(() => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        skipTimerWaits();
        updates = [];
        service.accessUpdates$.subscribe(update => updates.push(update));
      });

      it('reports a role that changed since the project was cached', async () => {
        store.get.mockResolvedValue({ ...BASE[0], access: viewer });
        api.getProject.mockReturnValue(apiOk({ ...BASE[0], access: editor }));

        const opened = await service.getProjectByUsernameAndSlug(
          'alice',
          'project-1'
        );

        expect(opened.access).toEqual(viewer);
        await vi.waitFor(() =>
          expect(updates).toEqual([
            { username: 'alice', slug: 'project-1', access: editor },
          ])
        );
      });

      it.each([403, 404])(
        'makes the local copy read-only after a %i',
        async status => {
          const shared = { ...BASE[0], access: editor };
          store.get.mockImplementation((_db, storeName) =>
            Promise.resolve(
              (storeName === 'projects' ? shared : [shared]) as any
            )
          );
          api.getProject.mockReturnValue(apiErr(refusal(status)));

          await service.refreshProject('alice', 'project-1');

          expect(updates).toEqual([
            { username: 'alice', slug: 'project-1', access: none },
          ]);
          // The list too: writing it later would bring the old access back
          expect(service.projects()).toEqual([{ ...BASE[0], access: none }]);
          expect(store.put).toHaveBeenCalledWith(
            DB,
            'projects',
            { ...BASE[0], access: none },
            'alice/project-1'
          );
        }
      );

      it.each([0, 401, 503])(
        'keeps the known access after a %i',
        async status => {
          store.get.mockResolvedValue({ ...BASE[0], access: editor });
          api.getProject.mockReturnValue(
            apiErr(new HttpErrorResponse({ status }))
          );

          await service.refreshProject('alice', 'project-1');

          expect(updates).toEqual([]);
          expect(store.put).not.toHaveBeenCalled();
        }
      );

      it.each([
        ['text', '404 page not found\n'],
        ['JSON', { status: 'error', message: 'Application not found' }],
      ])(
        'keeps the known access when a proxy answers 404 for a stopped server (%s)',
        async (_kind, error) => {
          store.get.mockResolvedValue({ ...BASE[0], access: editor });
          api.getProject.mockReturnValue(
            apiErr(new HttpErrorResponse({ status: 404, error }))
          );

          await service.refreshProject('alice', 'project-1');

          expect(updates).toEqual([]);
          expect(store.put).not.toHaveBeenCalled();
        }
      );

      it('gets the new role after a short outage', async () => {
        store.get.mockResolvedValue({ ...BASE[0], access: editor });
        const outage = new HttpErrorResponse({ status: 503 });
        let tries = 0;
        api.getProject.mockReturnValue(
          defer(() =>
            ++tries < 4
              ? throwError(() => outage)
              : of({ ...BASE[0], access: viewer })
          ) as unknown as Observable<HttpResponse<Project>>
        );

        await service.refreshProject('alice', 'project-1');

        expect(updates.map(update => update.access)).toEqual([viewer]);
      });

      it.each([401, 403, 404])('asks only once after a %i', async status => {
        store.get.mockResolvedValue(undefined);
        let tries = 0;
        api.getProject.mockReturnValue(
          defer(() => {
            tries++;
            return throwError(() => refusal(status));
          })
        );

        await service.refreshProject('alice', 'project-1');

        expect(tries).toBe(1);
      });

      it("leaves a copy without access info alone, as it may be the owner's", async () => {
        store.get.mockImplementation((_db, storeName) =>
          Promise.resolve(
            (storeName === 'projects' ? BASE[0] : [BASE[0]]) as any
          )
        );
        api.getProject.mockReturnValue(apiErr(refusal(404)));

        await service.refreshProject('alice', 'project-1');

        expect(store.put).not.toHaveBeenCalled();
      });

      it('ignores a slow answer that a newer refresh has overtaken', async () => {
        store.get.mockResolvedValue(undefined);
        const slow = new Subject<Project>();
        api.getProject
          .mockReturnValueOnce(
            slow as unknown as Observable<HttpResponse<Project>>
          )
          .mockReturnValueOnce(apiOk({ ...BASE[0], access: editor }));

        const older = service.refreshProject('alice', 'project-1');
        await service.refreshProject('alice', 'project-1');
        slow.next({ ...BASE[0], access: viewer });
        await older;

        expect(updates.map(update => update.access)).toEqual([editor]);
      });

      it('keeps a newer role when an older refusal is still being recorded', async () => {
        cacheHolds([{ ...BASE[0], access: viewer }]);
        api.getProject
          .mockReturnValueOnce(apiErr(refusal(403)))
          .mockReturnValueOnce(apiOk({ ...BASE[0], access: editor }));

        await Promise.all([
          service.refreshProject('alice', 'project-1'),
          service.refreshProject('alice', 'project-1'),
        ]);

        expect(updates.map(update => update.access)).toEqual([editor]);
        expect(cachedAccess('alice/project-1')).toEqual([editor]);
        expect(service.projects()).toEqual([{ ...BASE[0], access: editor }]);
      });

      it('ends read-only when a refusal comes while an older role is being saved', async () => {
        cacheHolds([{ ...BASE[0], access: editor }]);
        const saving = new Subject<void>();
        store.put.mockImplementationOnce(() => firstValueFrom(saving));
        api.getProject
          .mockReturnValueOnce(apiOk({ ...BASE[0], access: editor }))
          .mockReturnValueOnce(apiErr(refusal(403)));

        const first = service.refreshProject('alice', 'project-1');
        await vi.waitFor(() => expect(store.put).toHaveBeenCalledTimes(1));
        const second = service.refreshProject('alice', 'project-1');
        saving.next();
        await Promise.all([first, second]);

        expect(updates.map(update => update.access)).toEqual([editor, none]);
        expect(cachedAccess('alice/project-1').at(-1)).toEqual(none);
        expect(service.projects()).toEqual([{ ...BASE[0], access: none }]);
      });

      it.each([
        ['a new role', () => apiOk({ ...BASE[0], access: viewer })],
        ['a refusal', () => apiErr<Project>(refusal(403))],
      ])(
        "leaves other projects' own cache entries alone when saving %s",
        async (_kind, answer) => {
          // The saved list may hold an older role than the project's own entry
          cacheHolds([
            { ...BASE[0], access: editor },
            { ...BASE[1], access: editor },
          ]);
          api.getProject.mockReturnValue(answer());

          await service.refreshProject('alice', 'project-1');

          expect(cachedAccess('alice/project-1')).toHaveLength(1);
          expect(cachedAccess('alice/project-2')).toEqual([]);
          expect(cachedList()).toHaveLength(2);
        }
      );

      it("keeps an owner's access when the server has lost the project", async () => {
        store.get.mockResolvedValue({
          ...BASE[0],
          access: { ...editor, isOwner: true, canAdmin: true, role: null },
        });
        api.getProject.mockReturnValue(apiErr(refusal(404)));

        await service.refreshProject('alice', 'project-1');

        expect(updates).toEqual([]);
        expect(store.put).not.toHaveBeenCalled();
      });
    });
  });

  describe('loadAllProjects', () => {
    beforeEach(() => {
      // Reset mocks before each test
      api.listUserProjects.mockReset();
      store.get.mockReset();
      store.put.mockReset();
      service.error.set(undefined);

      // Reset the projects signal
      service.projects.set([]);
    });

    it('resolves to true once the list is that of the server', async () => {
      cacheHolds([BASE[1]]);
      const answer = new Subject<Project[]>();
      api.listUserProjects.mockReturnValue(answer as never);

      const loading = service.loadAllProjects();
      await vi.waitFor(() => expect(answer.observed).toBe(true));
      expect(service.projects()).toEqual([BASE[1]]);
      expect(service.isLoading()).toBe(true);

      answer.next(BASE);
      answer.complete();
      await expect(loading).resolves.toBe(true);
      expect(service.projects()).toEqual(BASE);
      expect(service.isLoading()).toBe(false);
    });

    it.each([
      ['without a connection', { status: 0 }],
      ['while the server is away', { status: 503 }],
      ['while Cloudflare reaches no server', { status: 522 }],
      ['behind a tunnel that is switched off', { status: 530, error: '1033' }],
      ['behind a proxy that knows no server', { status: 404, error: '404 -' }],
      ['after an error of the server', { status: 500, error: { error: '-' } }],
      ['after too many requests', { status: 429, error: { error: '-' } }],
    ])('keeps the list of this device %s', async (_case, answer) => {
      cacheHolds(BASE);
      api.listUserProjects.mockReturnValue(
        apiErr(new HttpErrorResponse(answer))
      );
      vi.spyOn(console, 'warn').mockImplementation(() => {});

      await expect(service.loadAllProjects()).resolves.toBe(false);

      expect(service.projects()).toEqual(BASE);
      expect(service.error()).toBeUndefined();
      expect(cachedList()).toBeUndefined();
    });

    it('keeps a list without any project just the same', async () => {
      cacheHolds([]);
      api.listUserProjects.mockReturnValue(
        apiErr(new HttpErrorResponse({ status: 0 }))
      );
      vi.spyOn(console, 'warn').mockImplementation(() => {});

      await expect(service.loadAllProjects()).resolves.toBe(false);

      expect(service.projects()).toEqual([]);
      expect(service.error()).toBeUndefined();
    });

    it.each([
      [{ status: 0 }, 'NETWORK_ERROR'],
      [{ status: 530, error: '1033' }, 'SERVER_ERROR'],
      [{ status: 500, error: { error: '-' } }, 'SERVER_ERROR'],
    ])(
      'rejects where this device knows no list either (%o)',
      async (answer, code) => {
        store.get.mockResolvedValue(undefined);
        api.listUserProjects.mockReturnValue(
          apiErr(new HttpErrorResponse(answer))
        );

        await expect(service.loadAllProjects()).rejects.toMatchObject({ code });

        expect(service.error()?.code).toBe(code);
        expect(service.projects()).toEqual([]);
        expect(service.isLoading()).toBe(false);
      }
    );

    it.each([
      ['a session that has ended', { status: 401 }, 'SESSION_EXPIRED'],
      [
        'a refusal of the server itself',
        { status: 403, error: { error: 'Forbidden' } },
        'SERVER_ERROR',
      ],
    ])('rejects after %s', async (_case, answer, code) => {
      cacheHolds(BASE);
      api.listUserProjects.mockReturnValue(
        apiErr(new HttpErrorResponse(answer))
      );

      await expect(service.loadAllProjects()).rejects.toMatchObject({ code });

      expect(service.error()?.code).toBe(code);
    });
  });

  /* -------------------------------------------------------------- */
  /* createProject                                                 */
  /* -------------------------------------------------------------- */
  describe('createProject', () => {
    beforeEach(() => {
      // Reset mocks before each test
      api.createProject.mockReset();
      api.listUserProjects.mockReset();
      service.error.set(undefined);
    });

    it('creates a new project and updates cache', async () => {
      const newProject: Project = {
        id: 'test-project-id',
        title: 'New Project',
        slug: 'new-project',
        username: 'alice',
        description: 'A new project description',
        createdDate: date,
        updatedDate: date,
      };

      // Clear previous calls
      api.listUserProjects.mockClear();

      // Mock API response
      api.createProject.mockReturnValue(apiOk(newProject));

      const result = await service.createProject(newProject);

      // Should call API with create request
      expect(api.createProject).toHaveBeenCalledWith({
        slug: newProject.slug,
        title: newProject.title,
        description: newProject.description,
      });

      expect(result).toEqual(newProject);
    });

    it('does not put deleted projects back when the cache write failed', async () => {
      // setProjects only warns when it cannot write the cache, so the signal
      // can be an authoritative empty list while the old cached list lives on.
      // Treating "empty" as "not loaded yet" would read those back.
      cacheHolds(BASE);
      api.listUserProjects.mockReturnValue(apiOk([]));
      store.put.mockRejectedValue(new Error('quota exceeded'));
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await service.loadAllProjects();
      expect(service.projects()).toEqual([]);

      store.put.mockResolvedValue(undefined);
      const newProject: Project = {
        id: 'test-project-id',
        title: 'New Project',
        slug: 'new-project',
        username: 'alice',
        createdDate: date,
        updatedDate: date,
      };
      api.createProject.mockReturnValue(apiOk(newProject));
      await service.createProject(newProject);

      expect(cachedList()).toEqual([
        expect.objectContaining({ slug: 'new-project' }),
      ]);
    });

    it('keeps both changes when two list mutations overlap', async () => {
      // Each mutation rewrites the whole list, so unqueued they would both
      // start from the same snapshot and the last write would win outright.
      cacheHolds(BASE);
      const first: Project = { ...BASE[0], id: 'a', slug: 'first-new' };
      const second: Project = { ...BASE[0], id: 'b', slug: 'second-new' };
      api.createProject.mockImplementation(dto =>
        apiOk(dto?.slug === 'first-new' ? first : second)
      );

      await Promise.all([
        service.createProject(first),
        service.createProject(second),
      ]);

      expect(cachedList()).toEqual([
        expect.objectContaining({ slug: 'project-1' }),
        expect.objectContaining({ slug: 'project-2' }),
        expect.objectContaining({ slug: 'first-new' }),
        expect.objectContaining({ slug: 'second-new' }),
      ]);
    });

    it('adds to the cached list when this session has not loaded it', async () => {
      // Reached straight by URL, so nothing has loaded the grid: appending to
      // that empty snapshot made the new project the only one in the cache.
      const newProject: Project = {
        id: 'test-project-id',
        title: 'New Project',
        slug: 'new-project',
        username: 'alice',
        createdDate: date,
        updatedDate: date,
      };
      api.createProject.mockReturnValue(apiOk(newProject));
      cacheHolds(BASE);

      await service.createProject(newProject);

      expect(cachedList()).toEqual([
        expect.objectContaining({ slug: 'project-1' }),
        expect.objectContaining({ slug: 'project-2' }),
        expect.objectContaining({ slug: 'new-project' }),
      ]);
    });

    it('handles API errors correctly', async () => {
      const newProject: Project = {
        id: 'test-project-id',
        title: 'Error Project',
        slug: 'error-project',
        username: 'alice',
        createdDate: date,
        updatedDate: date,
      };

      // Set up API to fail
      api.createProject.mockReturnValue(
        apiErr(new HttpErrorResponse({ status: 500 }))
      );

      await expect(service.createProject(newProject)).rejects.toThrow(
        ProjectServiceError
      );
      expect(service.error()?.code).toBe('SERVER_ERROR');
    });

    it('handles network errors correctly (throws for local-first fallback)', async () => {
      const newProject: Project = {
        id: 'test-project-id',
        title: 'Offline Project',
        slug: 'offline-project',
        username: 'alice',
        createdDate: date,
        updatedDate: date,
      };

      // Set up API to fail with network error
      api.createProject.mockReturnValue(
        apiErr(new HttpErrorResponse({ status: 0 }))
      );

      // Network errors now throw without setting error() to allow local-first fallback
      await expect(service.createProject(newProject)).rejects.toThrow(
        ProjectServiceError
      );
      // Error is NOT set for network errors - caller should handle local-first fallback
      expect(service.error()).toBeUndefined();
    });

    it.each([
      ['a server that is away', { status: 502 }, 'SERVER_ERROR', true],
      ['a server that does not answer', { status: 504 }, 'SERVER_ERROR', true],
      ['one that Cloudflare cannot use', { status: 520 }, 'SERVER_ERROR', true],
      ['a tunnel that is switched off', { status: 530 }, 'SERVER_ERROR', true],
      ['a fault in the server', { status: 500 }, 'SERVER_ERROR', false],
      ['an answer with another reason', { status: 505 }, 'SERVER_ERROR', false],
      [
        'a taken address',
        { status: 400, error: { error: 'Bad Request', code: 'SLUG_TAKEN' } },
        'SLUG_TAKEN',
        false,
      ],
      [
        'a project the server does not accept for another reason',
        { status: 400, error: { error: 'Bad Request' } },
        'SERVER_ERROR',
        false,
      ],
    ])(
      'asks only once and names %s',
      async (_case, answer, code, canUseCache) => {
        let requests = 0;
        api.createProject.mockReturnValue(
          defer(() => {
            requests++;
            return throwError(() => new HttpErrorResponse(answer));
          })
        );

        await expect(service.createProject(BASE[0])).rejects.toMatchObject({
          code,
          canUseCache,
        });
        expect(requests).toBe(1);
      }
    );
  });

  /* -------------------------------------------------------------- */
  /* createLocalProject                                             */
  /* -------------------------------------------------------------- */
  describe('createLocalProject', () => {
    const projectData = { title: 'Project 1', slug: 'project-1' };

    it('keeps a project here until the server has it', async () => {
      cacheHolds([BASE[1]]);

      const created = await service.createLocalProject(projectData, 'alice');

      expect(created).toMatchObject({ ...projectData, username: 'alice' });
      expect(cachedList()).toEqual([BASE[1], created]);
      expect(service.projects()).toEqual([BASE[1], created]);
    });

    it('refuses the address of a project that is listed here', async () => {
      store.get.mockImplementation((_db: IDBDatabase, storeName: string) =>
        Promise.resolve(storeName === 'projectsList' ? BASE : undefined)
      );

      await expect(
        service.createLocalProject(projectData, 'alice')
      ).rejects.toMatchObject({ code: 'SLUG_TAKEN' });
      expect(store.put).not.toHaveBeenCalled();
    });

    it('refuses the address of a project that was only opened here', async () => {
      store.get.mockImplementation(((
        _db: IDBDatabase,
        _store: string,
        key: string
      ) =>
        Promise.resolve(
          key === 'alice/project-1' ? BASE[0] : undefined
        )) as never);

      await expect(
        service.createLocalProject(projectData, 'alice')
      ).rejects.toMatchObject({ code: 'SLUG_TAKEN' });
      expect(store.put).not.toHaveBeenCalled();
    });

    it('goes by the author as well as by the name', async () => {
      cacheHolds(BASE);

      await service.createLocalProject(projectData, 'bob');

      expect(cachedList()).toHaveLength(3);
    });
  });

  /* -------------------------------------------------------------- */
  /* updateProject                                                  */
  /* -------------------------------------------------------------- */
  describe('updateProject', () => {
    beforeEach(() => {
      // Reset mocks before each test
      api.updateProject.mockReset();
      api.listUserProjects.mockReset();
      service.error.set(undefined);
    });

    it('updates a project and refreshes cache', async () => {
      const updatedProject: Project = {
        ...BASE[0],
        title: 'Updated Title',
        description: 'Updated description',
        createdDate: date,
        updatedDate: date,
      };

      // Setup successful API responses
      api.updateProject.mockReturnValue(apiOk(updatedProject));
      api.listUserProjects.mockReturnValue(apiOk(BASE));

      const result = await service.updateProject(
        'alice',
        'project-1',
        updatedProject
      );

      // Should call API with update request
      expect(api.updateProject).toHaveBeenCalledWith('alice', 'project-1', {
        title: updatedProject.title,
        description: updatedProject.description,
      });

      // Result should match the API response
      expect(result).toEqual(updatedProject);
    });

    it('takes only what it sent out of the queue', async () => {
      projectSync.getLoadedSyncState.mockResolvedValue(
        signal({
          projectKey: 'alice/project-1',
          pendingUploads: [],
          pendingMetadata: { title: 'Queued', description: 'Queued too' },
        } as unknown as ReturnType<
          Awaited<ReturnType<ProjectSyncService['getLoadedSyncState']>>
        >)
      );
      api.updateProject.mockReturnValue(apiOk(BASE[0]));

      await service.updateProject('alice', 'project-1', { title: 'Newer' });

      expect(projectSync.clearPendingMetadata).toHaveBeenCalledExactlyOnceWith(
        'alice/project-1',
        { title: 'Queued' }
      );
    });

    it('goes on when the queue can not be read', async () => {
      projectSync.getLoadedSyncState.mockRejectedValue(new Error('no storage'));
      api.updateProject.mockReturnValue(apiOk(BASE[0]));

      await expect(
        service.updateProject('alice', 'project-1', { title: 'Newer' })
      ).resolves.toEqual(BASE[0]);
    });

    it('handles API errors correctly', async () => {
      const updatedProject: Project = {
        ...BASE[0],
        title: 'Updated Title',
        createdDate: date,
        updatedDate: date,
      };

      // Set up API to fail
      api.updateProject.mockReturnValue(
        apiErr(new HttpErrorResponse({ status: 404 }))
      );

      await expect(
        service.updateProject('alice', 'nonexistent', updatedProject)
      ).rejects.toThrow(ProjectServiceError);
      expect(service.error()?.code).toBe('PROJECT_NOT_FOUND');
    });

    it('handles network errors with offline-first - returns local data', async () => {
      const updatedProject: Project = {
        ...BASE[0],
        title: 'Offline Update',
        createdDate: date,
        updatedDate: date,
      };

      // Set up API to fail with network error
      api.updateProject.mockReturnValue(
        apiErr(new HttpErrorResponse({ status: 0 }))
      );

      // Network error should succeed with offline-first (returns local data)
      const result = await service.updateProject(
        'alice',
        'project-1',
        updatedProject
      );

      // Should return the updated project (from cache)
      expect(result.title).toBe('Offline Update');
      // Error should NOT be set for recoverable network errors
      expect(service.error()).toBeUndefined();
    });

    describe('when the copy moves before the request fails', () => {
      beforeEach(() => {
        copies.projectIdAt.mockReturnValue('1');
        cacheHolds(BASE);
        api.updateProject.mockReturnValue(
          apiErr(new HttpErrorResponse({ status: 0 }))
        );
      });

      it('queues the change at its new address', async () => {
        copies.addressNow.mockReturnValue('alice/novel');

        await expect(
          service.updateProject('alice', 'project-1', { title: 'New' })
        ).resolves.toMatchObject({ title: 'New', slug: 'novel' });

        expect(copies.addressNow).toHaveBeenCalledWith('alice/project-1', '1');
        expect(projectSync.markPendingMetadata).toHaveBeenCalledExactlyOnceWith(
          'alice/novel',
          expect.objectContaining({ title: 'New' })
        );
      });

      it('queues nothing for a copy that has gone', async () => {
        copies.addressNow.mockReturnValue(undefined);

        await expect(
          service.updateProject('alice', 'project-1', { title: 'New' })
        ).rejects.toBeInstanceOf(ProjectServiceError);

        expect(projectSync.markPendingMetadata).not.toHaveBeenCalled();
      });
    });

    it('rejects instead of queueing when asked not to queue', async () => {
      // Turning public access off must not look saved while the server
      // still serves the project publicly.
      api.updateProject.mockReturnValue(
        apiErr(new HttpErrorResponse({ status: 0 }))
      );

      await expect(
        service.updateProject(
          'alice',
          'project-1',
          { isPublic: false },
          { queueIfOffline: false }
        )
      ).rejects.toBeInstanceOf(ProjectServiceError);

      expect(projectSync.markPendingMetadata).not.toHaveBeenCalled();
      expect(service.error()).toBeDefined();
    });

    it('updates the cached list when this session has not loaded it', async () => {
      // Saving from inside a project on a fresh load: nothing has populated
      // the in-memory list yet. Working from that empty snapshot replaced the
      // cached list with nothing, and with the server unreachable the home
      // page was left with no projects and no way to fetch any.
      api.updateProject.mockReturnValue(
        apiErr(new HttpErrorResponse({ status: 0 }))
      );
      cacheHolds(BASE);
      expect(service.projects()).toEqual([]);

      await service.updateProject('alice', 'project-1', {
        ...BASE[0],
        title: 'Offline Update',
      });

      expect(cachedList()).toEqual([
        expect.objectContaining({ slug: 'project-1', title: 'Offline Update' }),
        expect.objectContaining({ slug: 'project-2', title: 'Project 2' }),
      ]);
    });
  });

  /* -------------------------------------------------------------- */
  /* deleteProject                                                 */
  /* -------------------------------------------------------------- */
  describe('deleteProject', () => {
    beforeEach(() => {
      // Reset mocks before each test
      api.deleteProject.mockReset();
      api.listUserProjects.mockReset();
      store.delete.mockReset();
      service.error.set(undefined);
    });

    it('deletes a project and refreshes the project list', async () => {
      // Clear previous calls
      api.listUserProjects.mockClear();

      // Mock API response
      api.deleteProject.mockReturnValue(apiOk({ message: 'Project deleted' }));

      await service.deleteProject('alice', 'project-1');

      // Should call API without token parameter
      expect(api.deleteProject).toHaveBeenCalledWith('alice', 'project-1');

      // Should remove from cache
      expect(store.delete).toHaveBeenCalledWith(
        DB,
        'projects',
        'alice/project-1'
      );
    });

    it('leaves the other cached projects alone when the list was not loaded', async () => {
      // Filtering an empty snapshot and writing it back wiped every other
      // project out of the cache along with the deleted one.
      api.deleteProject.mockReturnValue(apiOk({ message: 'Project deleted' }));
      cacheHolds(BASE);

      await service.deleteProject('alice', 'project-1');

      expect(cachedList()).toEqual([
        expect.objectContaining({ slug: 'project-2' }),
      ]);
    });

    it('takes a project as deleted that the server no longer has', async () => {
      // Deleted on another device, or by a try of which only the answer got lost
      api.deleteProject.mockReturnValue(
        apiErr(
          new HttpErrorResponse({
            status: 404,
            error: { error: 'Project not found' },
          })
        )
      );
      cacheHolds(BASE);

      await service.deleteProject('alice', 'project-1');

      expect(store.delete).toHaveBeenCalledWith(
        DB,
        'projects',
        'alice/project-1'
      );
      expect(cachedList()).toEqual([
        expect.objectContaining({ slug: 'project-2' }),
      ]);
    });

    it('handles API errors correctly', async () => {
      // A proxy answers like this while the server behind it is stopped
      api.deleteProject.mockReturnValue(
        apiErr(new HttpErrorResponse({ status: 404 }))
      );

      await expect(
        service.deleteProject('alice', 'nonexistent')
      ).rejects.toThrow(ProjectServiceError);
      expect(service.error()?.code).toBe('PROJECT_NOT_FOUND');
    });
  });

  describe('forgetCachedProject', () => {
    it('drops the record of a project', async () => {
      await service.forgetCachedProject('alice', 'project-1');

      expect(store.delete).toHaveBeenCalledExactlyOnceWith(
        DB,
        'projects',
        'alice/project-1'
      );
    });

    it('does not fail when the browser storage does', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      store.delete.mockRejectedValue(new Error('no answer'));

      await service.forgetCachedProject('alice', 'project-1');

      expect(warnSpy).toHaveBeenCalled();
    });
  });

  describe('keepsProjectAt', () => {
    /** A project that was at alice/old and isn't in the list any more. */
    const GONE: Project = {
      ...BASE[0],
      id: 'gone',
      slug: 'old',
      createdDate: '2026-03-01T10:00:00.000Z',
    };

    /** A device with a record at alice/old, and this project list. */
    function deviceHas(record: Project | undefined, list: Project[]): void {
      store.get.mockImplementation((_db: IDBDatabase, storeName: string) =>
        Promise.resolve(storeName === 'projectsList' ? [...list] : record)
      );
    }

    /** The deletions that the server knows of at alice/old. */
    function serverKnowsDeletions(...deletedAt: string[]): void {
      api.checkTombstones.mockReturnValue(
        apiOk({
          tombstones: deletedAt.map(date => ({
            username: 'alice',
            slug: 'old',
            deletedAt: date,
          })),
        })
      );
    }

    it('says no when the project was deleted on this device', async () => {
      deviceHas(undefined, BASE);

      expect(await service.keepsProjectAt('alice', 'old')).toBe(false);
      expect(api.checkTombstones).not.toHaveBeenCalled();
    });

    it('says no when the project was deleted elsewhere', async () => {
      deviceHas(GONE, BASE);
      serverKnowsDeletions('2026-04-01T10:00:00.000Z');

      expect(await service.keepsProjectAt('alice', 'old')).toBe(false);
      expect(api.checkTombstones).toHaveBeenCalledExactlyOnceWith({
        projectKeys: ['alice/old'],
      });
    });

    it('says yes when the server has lost the project', async () => {
      deviceHas(GONE, BASE);
      serverKnowsDeletions();

      expect(await service.keepsProjectAt('alice', 'old')).toBe(true);
    });

    it('says yes when only an earlier project at the address was deleted', async () => {
      deviceHas(GONE, BASE);
      serverKnowsDeletions('2026-02-01T10:00:00.000Z');

      expect(await service.keepsProjectAt('alice', 'old')).toBe(true);
    });

    it('rejects when the server does not say whether it was deleted', async () => {
      deviceHas(GONE, BASE);
      vi.useFakeTimers();
      api.checkTombstones.mockReturnValue(NEVER);
      try {
        const answer = expect(
          service.keepsProjectAt('alice', 'old')
        ).rejects.toThrow('Timeout');
        await vi.advanceTimersByTimeAsync(5_000);
        await answer;
      } finally {
        vi.useRealTimers();
      }
    });

    it('says yes when the project has moved to another address', async () => {
      deviceHas({ ...BASE[0], slug: 'old' }, BASE);

      expect(await service.keepsProjectAt('alice', 'old')).toBe(true);
    });

    it('says yes when the project waits to be created on the server', async () => {
      deviceHas(undefined, []);
      const waiting = await service.createLocalProject(
        { title: 'Old', slug: 'old' },
        'alice'
      );
      // Not in the list any more, as earlier versions could drop it there
      deviceHas(waiting, BASE);
      await service.loadAllProjects();

      expect(await service.keepsProjectAt('alice', 'old')).toBe(true);
    });

    it('rejects when the record cannot be read', async () => {
      store.get.mockRejectedValue(new Error('no answer'));

      await expect(service.keepsProjectAt('alice', 'old')).rejects.toThrow(
        'no answer'
      );
    });
  });

  /* -------------------------------------------------------------- */
  /* getProjectCover                                               */
  /* -------------------------------------------------------------- */
  describe('getProjectCover', () => {
    beforeEach(() => {
      // Reset mocks before each test
      imagesApi.getProjectCover.mockReset();
      service.error.set(undefined);
    });

    it('returns the cached cover for a media id', async () => {
      const cached = new Blob(['cached'], { type: 'image/jpeg' });
      localStorage.getMedia.mockResolvedValue(cached);
      imagesApi.getProjectCover.mockReturnValue(apiOk(cached));

      const result = await service.getProjectCover(
        'alice',
        'project-1',
        'cover-1'
      );

      expect(result).toBe(cached);
      expect(localStorage.getMedia).toHaveBeenCalledWith(
        'alice/project-1',
        'cover-1'
      );
    });

    it('caches a fetched cover under its media id', async () => {
      const coverBlob = new Blob(['test'], { type: 'image/jpeg' });
      localStorage.getMedia.mockResolvedValue(null);
      localStorage.saveMedia.mockClear();
      imagesApi.getProjectCover.mockReturnValue(apiOk(coverBlob));

      await service.getProjectCover('alice', 'project-1', 'cover-1');

      expect(localStorage.saveMedia).toHaveBeenCalledWith(
        'alice/project-1',
        'cover-1',
        coverBlob
      );
    });

    it('asks for each cover at an address of its own', async () => {
      const coverBlob = new Blob(['test'], { type: 'image/jpeg' });
      setup.getServerUrl.mockReturnValue('https://ink.example');
      localStorage.getMedia.mockResolvedValue(null);

      const cover = service.getProjectCover('alice', 'project-1', 'cover-2');
      await vi.waitFor(() =>
        httpMock
          .expectOne(
            'https://ink.example/api/v1/projects/alice/project-1/cover?v=cover-2'
          )
          .flush(coverBlob)
      );

      expect(await cover).toBe(coverBlob);
    });

    it('neither reads nor writes the cache without a media id', async () => {
      const coverBlob = new Blob(['test'], { type: 'image/jpeg' });
      localStorage.getMedia.mockClear();
      localStorage.saveMedia.mockClear();
      imagesApi.getProjectCover.mockReturnValue(apiOk(coverBlob));

      await service.getProjectCover('alice', 'project-1');

      expect(localStorage.getMedia).not.toHaveBeenCalled();
      expect(localStorage.saveMedia).not.toHaveBeenCalled();
    });

    it('retrieves project cover blob from API', async () => {
      const coverBlob = new Blob(['test'], { type: 'image/jpeg' });
      imagesApi.getProjectCover.mockReturnValue(apiOk(coverBlob));

      const result = await service.getProjectCover('alice', 'project-1');

      // Should call API without token parameter (cover controller doesn't use token)
      expect(imagesApi.getProjectCover).toHaveBeenCalledWith(
        'alice',
        'project-1'
      );
      expect(result).toEqual(coverBlob);
    });

    it('handles API errors correctly', async () => {
      // Set up API to fail with 404
      imagesApi.getProjectCover.mockReturnValue(
        apiErr(new HttpErrorResponse({ status: 404 }))
      );

      // The service seems to handle this error internally rather than throwing
      await expect(
        service.getProjectCover('alice', 'nonexistent')
      ).rejects.toThrow();
      expect(service.error()?.code).toBe('PROJECT_NOT_FOUND');
    });

    it('handles network errors correctly', async () => {
      // Set up API to fail with network error
      imagesApi.getProjectCover.mockReturnValue(
        apiErr(new HttpErrorResponse({ status: 0 }))
      );

      // The service seems to handle this error internally rather than throwing
      await expect(
        service.getProjectCover('alice', 'project-1')
      ).rejects.toThrow();
      expect(service.error()?.code).toBe('NETWORK_ERROR');
    });
  });

  /* -------------------------------------------------------------- */
  /* deleteProjectCover                                            */
  /* -------------------------------------------------------------- */
  describe('deleteProjectCover', () => {
    beforeEach(() => {
      // Reset mocks before each test
      imagesApi.deleteProjectCover.mockReset();
      api.listUserProjects.mockReset();
      store.delete.mockReset();
      service.error.set(undefined);
    });

    it('deletes a project cover and refreshes project', async () => {
      // Set up API to succeed
      imagesApi.deleteProjectCover.mockReturnValue(
        apiOk({ message: 'Cover deleted' })
      );
      api.listUserProjects.mockReturnValue(apiOk(BASE));

      await service.deleteProjectCover('alice', 'project-1');

      // Should call API without token parameter (cover controller doesn't use token)
      expect(imagesApi.deleteProjectCover).toHaveBeenCalledWith(
        'alice',
        'project-1'
      );
    });

    it('handles API errors correctly', async () => {
      // Set up API to fail with 404
      imagesApi.deleteProjectCover.mockReturnValue(
        apiErr(new HttpErrorResponse({ status: 404 }))
      );

      // The service throws the error
      await expect(
        service.deleteProjectCover('alice', 'nonexistent')
      ).rejects.toThrow();

      // Verify error was set with correct code
      expect(service.error()?.code).toBe('PROJECT_NOT_FOUND');
    });

    it.each(['local', 'cloud'] as const)(
      "clears the project's record in %s mode, which no server does",
      async mode => {
        setup.getMode.mockReturnValue(mode);

        await service.deleteProjectCover('alice', 'project-1');

        expect(localProjects.updateProject).toHaveBeenCalledWith(
          'alice',
          'project-1',
          { coverImage: null }
        );
        expect(imagesApi.deleteProjectCover).not.toHaveBeenCalled();
      }
    );
  });

  // uploadProjectCover tests removed - the method uses http.post() directly instead of
  // the imagesApi service, making proper mocking complex. This functionality is already
  // thoroughly tested in component tests (home-tab.component.spec.ts and
  // edit-project-dialog.component.spec.ts) which properly mock the service method.

  /* -------------------------------------------------------------- */
  /* uploadProjectCover - offline mode                              */
  /* -------------------------------------------------------------- */
  describe('syncPendingCoverUpload', () => {
    it('sends the newest pending cover and clears the queue', async () => {
      setup.getMode.mockReturnValue('server');
      projectSync.getLoadedSyncState.mockResolvedValue(
        signal({
          projectKey: 'alice/project-1',
          pendingUploads: ['cover-100', 'img-1', 'cover-200'],
          status: 'pending',
        }) as never
      );
      const blob = new Blob(['cover'], { type: 'image/jpeg' });
      localStorage.getMedia.mockResolvedValue(blob);
      localStorage.saveMedia.mockResolvedValue(undefined);
      projectSync.clearPendingUpload.mockResolvedValue(undefined);

      const pending = service.syncPendingCoverUpload('alice/project-1');
      // The blob is read from IndexedDB before the request goes out.
      for (let i = 0; i < 5; i++) await Promise.resolve();
      const req = httpMock.expectOne(
        r =>
          r.url.includes('/api/v1/projects/alice/project-1/cover') &&
          r.method === 'POST'
      );
      req.flush({ message: 'ok', coverImage: 'cover-300.jpg' });

      await expect(pending).resolves.toBe('cover-300.jpg');
      // The newest local cover was the one sent.
      expect(localStorage.getMedia).toHaveBeenCalledWith(
        'alice/project-1',
        'cover-200'
      );
      // Cached under the server's id so home cards resolve it.
      expect(localStorage.saveMedia).toHaveBeenCalledWith(
        'alice/project-1',
        'cover-300',
        blob
      );
      expect(projectSync.clearPendingUpload).toHaveBeenCalledWith(
        'alice/project-1',
        'cover-100'
      );
      expect(projectSync.clearPendingUpload).toHaveBeenCalledWith(
        'alice/project-1',
        'cover-200'
      );
      expect(projectSync.clearPendingUpload).not.toHaveBeenCalledWith(
        'alice/project-1',
        'img-1'
      );
    });

    it('returns null when nothing is pending', async () => {
      await expect(
        service.syncPendingCoverUpload('alice/project-1')
      ).resolves.toBeNull();
      httpMock.expectNone(() => true);
    });

    it('drops the queue entry when the local blob is gone', async () => {
      projectSync.getLoadedSyncState.mockResolvedValue(
        signal({
          projectKey: 'alice/project-1',
          pendingUploads: ['cover-100'],
          status: 'pending',
        }) as never
      );
      localStorage.getMedia.mockResolvedValue(null);
      projectSync.clearPendingUpload.mockResolvedValue(undefined);

      await expect(
        service.syncPendingCoverUpload('alice/project-1')
      ).resolves.toBeNull();
      expect(projectSync.clearPendingUpload).toHaveBeenCalledWith(
        'alice/project-1',
        'cover-100'
      );
      httpMock.expectNone(() => true);
    });
  });

  describe('uploadProjectCover (offline mode)', () => {
    beforeEach(() => {
      // Reset mocks
      setup.getMode.mockReset();
      localStorage.saveMedia.mockReset();
      projectSync.markPendingUpload.mockReset();
    });

    it('saves cover to IndexedDB when in offline mode', async () => {
      // Configure offline mode
      setup.getMode.mockReturnValue('local');
      localStorage.saveMedia.mockResolvedValue(undefined);
      projectSync.markPendingUpload.mockResolvedValue(undefined);

      const coverBlob = new Blob(['test cover'], { type: 'image/png' });

      const result = await service.uploadProjectCover(
        'alice',
        'project-1',
        coverBlob
      );

      // Should return a cover filename
      expect(result).toMatch(/^cover-\d+\.jpg$/);

      // Should save to offline storage using filename stem as mediaId
      expect(localStorage.saveMedia).toHaveBeenCalledWith(
        'alice/project-1',
        expect.stringMatching(/^cover-\d+$/),
        coverBlob
      );

      // Should mark for sync
      expect(projectSync.markPendingUpload).toHaveBeenCalledWith(
        'alice/project-1',
        expect.stringMatching(/^cover-\d+$/)
      );

      // Should not set error
      expect(service.error()).toBeUndefined();

      // Should not call the API, to upload or to reload the projects
      expect(api.listUserProjects).not.toHaveBeenCalled();
      httpMock.expectNone(() => true);
    });

    it('saves to IndexedDB after successful server upload', async () => {
      // Configure server mode (default)
      setup.getMode.mockReturnValue('server');
      localStorage.saveMedia.mockResolvedValue(undefined);

      const coverBlob = new Blob(['test cover'], { type: 'image/png' });

      // Start the upload (don't await yet)
      const uploadPromise = service.uploadProjectCover(
        'alice',
        'project-1',
        coverBlob
      );

      // Mock the HTTP response with coverImage filename
      const req = httpMock.expectOne(
        req =>
          req.url.includes('/api/v1/projects/alice/project-1/cover') &&
          req.method === 'POST'
      );
      req.flush({
        message: 'Cover uploaded',
        coverImage: 'cover-1234567890.jpg',
      });

      // Now await the upload to complete
      const result = await uploadPromise;

      // Should return the server-assigned filename
      expect(result).toBe('cover-1234567890.jpg');

      // Should save to IndexedDB with filename stem as mediaId
      expect(localStorage.saveMedia).toHaveBeenCalledWith(
        'alice/project-1',
        'cover-1234567890',
        coverBlob
      );

      // markPendingUpload should NOT be called (that's offline-only)
      expect(projectSync.markPendingUpload).not.toHaveBeenCalled();
    });

    it('counts a cover that the server has, though this browser has no room', async () => {
      setup.getMode.mockReturnValue('server');
      localStorage.saveMedia.mockRejectedValue(new Error('The disk is full'));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const uploadPromise = service.uploadProjectCover(
        'alice',
        'project-1',
        new Blob(['test cover'], { type: 'image/png' })
      );
      httpMock
        .expectOne(req => req.url.endsWith('/cover') && req.method === 'POST')
        .flush({ message: 'ok', coverImage: 'cover-1.jpg' });

      await expect(uploadPromise).resolves.toBe('cover-1.jpg');
      expect(warn).toHaveBeenCalledOnce();
      expect(service.error()).toBeUndefined();
    });

    it('keeps the username and slug in their own path segments', async () => {
      setup.getMode.mockReturnValue('server');
      localStorage.saveMedia.mockResolvedValue(undefined);

      const uploadPromise = service.uploadProjectCover(
        'a/b',
        'x?y',
        new Blob(['test cover'], { type: 'image/png' })
      );

      const req = httpMock.expectOne(
        req =>
          req.url.endsWith('/api/v1/projects/a%2Fb/x%3Fy/cover') &&
          req.method === 'POST'
      );
      req.flush({ message: 'ok', coverImage: 'cover-1.jpg' });
      await expect(uploadPromise).resolves.toBe('cover-1.jpg');
    });

    it('falls back to local save + queued sync when the server 404s the cover upload', async () => {
      // The "server lost the project record" incident: the upload endpoint
      // 404s. Local-first means the cover blob (the user's data) must be
      // kept locally with a pending sync — never discarded over a
      // server-side problem.
      setup.getMode.mockReturnValue('server');
      localStorage.saveMedia.mockResolvedValue(undefined);
      projectSync.markPendingUpload.mockResolvedValue(undefined);
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => {});

      const coverBlob = new Blob(['test cover'], { type: 'image/png' });
      const uploadPromise = service.uploadProjectCover(
        'alice',
        'project-1',
        coverBlob
      );

      // The pipe retries MAX_RETRIES (3) times, so flush the 404 for the
      // initial attempt plus each retry.
      for (let attempt = 0; attempt < 4; attempt++) {
        const req = httpMock.expectOne(
          r =>
            r.url.includes('/api/v1/projects/alice/project-1/cover') &&
            r.method === 'POST'
        );
        req.flush(
          { error: 'Project not found' },
          { status: 404, statusText: 'Not Found' }
        );
        // Let the retry re-subscribe before expecting the next request.
        await Promise.resolve();
      }

      const result = await uploadPromise;

      // Local fallback filename returned, blob saved, sync queued.
      expect(result).toMatch(/^cover-\d+\.jpg$/);
      expect(localStorage.saveMedia).toHaveBeenCalledWith(
        'alice/project-1',
        expect.stringMatching(/^cover-\d+$/),
        coverBlob
      );
      expect(projectSync.markPendingUpload).toHaveBeenCalledWith(
        'alice/project-1',
        expect.stringMatching(/^cover-\d+$/)
      );

      consoleWarnSpy.mockRestore();
    });
  });

  /* -------------------------------------------------------------- */
  /* cover saved with no server to take it                          */
  /* -------------------------------------------------------------- */

  describe('recording a cover the server never received', () => {
    const coverBlob = new Blob(['test cover'], { type: 'image/png' });

    /** Kill the cover upload the way an unreachable server does. */
    async function serverUnreachable(): Promise<void> {
      // The pipe retries MAX_RETRIES (3) times on top of the first attempt.
      for (let attempt = 0; attempt < 4; attempt++) {
        const req = httpMock.expectOne(
          r =>
            r.url.includes('/api/v1/projects/alice/project-1/cover') &&
            r.method === 'POST'
        );
        req.error(new ProgressEvent('error'));
        await Promise.resolve();
      }
    }

    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    it('stamps the cover onto the cached project list in server mode', async () => {
      // The home grid resolves covers from the project record, which only the
      // server normally fills in — so without this the cover shows inside the
      // project (from Yjs) and nowhere else.
      setup.getMode.mockReturnValue('server');
      await service.loadAllProjects();

      const upload = service.uploadProjectCover(
        'alice',
        'project-1',
        coverBlob
      );
      await serverUnreachable();
      const filename = await upload;

      expect(
        service.projects().find(p => p.slug === 'project-1')?.coverImage
      ).toBe(filename);
      expect(store.put).toHaveBeenCalledWith(
        DB,
        'projectsList',
        expect.arrayContaining([
          expect.objectContaining({ slug: 'project-1', coverImage: filename }),
        ]),
        'allProjects'
      );
    });

    it('leaves the other projects alone', async () => {
      setup.getMode.mockReturnValue('server');
      await service.loadAllProjects();

      const upload = service.uploadProjectCover(
        'alice',
        'project-1',
        coverBlob
      );
      await serverUnreachable();
      await upload;

      expect(
        service.projects().find(p => p.slug === 'project-2')?.coverImage
      ).toBeUndefined();
    });

    it('stamps the cached project when the list was never loaded', async () => {
      // Opened straight into a project on a fresh load: there is no list in
      // memory yet, but the per-project cache entry is still worth correcting.
      setup.getMode.mockReturnValue('server');
      store.get.mockImplementation(((
        _db: IDBDatabase,
        storeName: string,
        key: string
      ) =>
        Promise.resolve(
          storeName === 'projects' && key === 'alice/project-1'
            ? { ...BASE[0] }
            : undefined
        )) as never);

      const upload = service.uploadProjectCover(
        'alice',
        'project-1',
        coverBlob
      );
      await serverUnreachable();
      const filename = await upload;

      expect(store.put).toHaveBeenCalledWith(
        DB,
        'projects',
        expect.objectContaining({ slug: 'project-1', coverImage: filename }),
        'alice/project-1'
      );
    });

    it('updates the local project record in local mode', async () => {
      setup.getMode.mockReturnValue('local');

      const filename = await service.uploadProjectCover(
        'alice',
        'project-1',
        coverBlob
      );

      expect(localProjects.updateProject).toHaveBeenCalledWith(
        'alice',
        'project-1',
        { coverImage: filename }
      );
    });

    it('keeps the cover even when the record cannot be stamped', async () => {
      setup.getMode.mockReturnValue('local');
      localProjects.updateProject.mockImplementation(() => {
        throw new Error('no such project');
      });

      const filename = await service.uploadProjectCover(
        'alice',
        'project-1',
        coverBlob
      );

      expect(filename).toMatch(/^cover-\d+\.jpg$/);
      expect(localStorage.saveMedia).toHaveBeenCalledWith(
        'alice/project-1',
        expect.stringMatching(/^cover-\d+$/),
        coverBlob
      );
      expect(projectSync.markPendingUpload).toHaveBeenCalled();
    });
  });

  /* -------------------------------------------------------------- */
  /* clearCache                                                    */
  /* -------------------------------------------------------------- */
  describe('clearCache', () => {
    beforeEach(() => {
      // Reset mocks
      store.delete.mockReset();
      store.isAvailable.mockReset();
    });

    it('clears all project caches when storage is available', async () => {
      // Mock storage is available
      store.isAvailable.mockReturnValue(true);
      // Mock the current projects
      service.projects.set(BASE);

      await service.clearCache();

      // Should check if storage is available
      expect(store.isAvailable).toHaveBeenCalled();

      // Should try to clear the projects list
      expect(store.delete).toHaveBeenCalledWith(
        expect.anything(),
        'projectsList',
        'allProjects'
      );

      // Should clear each project cache
      for (const project of BASE) {
        expect(store.delete).toHaveBeenCalledWith(
          expect.anything(),
          'projects',
          `${project.username}/${project.slug}`
        );
      }

      // Should reset the projects signal
      expect(service.projects()).toEqual([]);
    });

    it('handles case when storage is unavailable', async () => {
      // Mock storage is unavailable
      store.isAvailable.mockReturnValue(false);
      // Mock the current projects
      service.projects.set(BASE);

      await service.clearCache();

      // Should check if storage is available
      expect(store.isAvailable).toHaveBeenCalled();

      // Should not try to clear any caches
      expect(store.delete).not.toHaveBeenCalled();

      // Should still reset the projects signal
      expect(service.projects()).toEqual([]);
    });

    it('handles errors when clearing cache', async () => {
      // Mock storage is available but delete fails
      store.isAvailable.mockReturnValue(true);
      store.delete.mockRejectedValue(new Error('Storage error'));

      // Mock the current projects
      service.projects.set(BASE);

      // Should not throw even if cache clearing fails
      await expect(service.clearCache()).resolves.not.toThrow();

      // Should still reset the projects signal
      expect(service.projects()).toEqual([]);
    });
  });

  /* -------------------------------------------------------------- */
  /* Error mapping                                                  */
  /* -------------------------------------------------------------- */
  it.each`
    status | code
    ${0}   | ${'NETWORK_ERROR'}
    ${401} | ${'SESSION_EXPIRED'}
    ${404} | ${'PROJECT_NOT_FOUND'}
    ${500} | ${'SERVER_ERROR'}
  `('formats HTTP $status → $code', ({ status, code }) => {
    const err = new HttpErrorResponse({ status });
    const out = (service as any).formatError(err) as ProjectServiceError;
    expect(out.code).toBe(code);
  });

  it('handles non-HttpErrorResponse errors', () => {
    const err = new Error('Generic error');
    const out = (service as any).formatError(err) as ProjectServiceError;
    expect(out.code).toBe('SERVER_ERROR');
    expect(out.message).toBe('Generic error');
  });

  it('refreshes cache in background', async () => {
    const fresh: Project[] = [
      ...BASE,
      {
        id: '3',
        title: 'Project 3',
        slug: 'project-3',
        username: 'alice',
        createdDate: date,
        updatedDate: date,
      },
    ];

    store.get.mockResolvedValue(BASE);
    api.listUserProjects.mockReturnValue(apiOk(fresh));

    await service.loadAllProjects(); // wait until the method resolves

    expect(service.projects()).toEqual(fresh);
  });

  describe('cache error handling', () => {
    it('should handle getCachedProjectsList storage error', async () => {
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      // Make storage throw when getting cached projects list
      store.get.mockRejectedValueOnce(new Error('Storage read error'));
      api.listUserProjects.mockReturnValue(apiOk(BASE));

      await service.loadAllProjects();

      expect(consoleSpy).toHaveBeenCalledWith(
        'Failed to get cached projects:',
        expect.any(Error)
      );
      expect(service.projects()).toEqual(BASE);
      consoleSpy.mockRestore();
    });
  });
});
