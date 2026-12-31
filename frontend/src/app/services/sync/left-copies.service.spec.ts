import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  type CheckTombstonesResponse,
  type Project,
  ProjectsService,
  type User,
  UsersService,
} from '@inkweld/index';
import { CloudSyncEngineService } from '@services/cloud-sync/cloud-sync-engine.service';
import { LoggerService } from '@services/core/logger.service';
import { SetupService } from '@services/core/setup.service';
import {
  type CopyMove,
  type ProjectCopy,
  type SetAside,
} from '@services/local/copy-plan';
import { LocalProjectDataService } from '@services/local/local-project-data.service';
import {
  LocalSnapshotService,
  type StoredSnapshot,
} from '@services/local/local-snapshot.service';
import { ProjectActivationService } from '@services/local/project-activation.service';
import {
  type AsideCopy,
  CopyGoneError,
  ProjectCopiesService,
} from '@services/local/project-copies.service';
import {
  ProjectSyncService,
  type ProjectSyncState,
} from '@services/local/project-sync.service';
import { UnifiedProjectService } from '@services/local/unified-project.service';
import { AUTO_SNAPSHOT_NAME_PREFIX } from '@services/project/auto-snapshot.service';
import { ProjectService } from '@services/project/project.service';
import { ProjectServiceError } from '@services/project/project-service-error';
import { UnifiedSnapshotService } from '@services/project/unified-snapshot.service';
import { PublishedFilesService } from '@services/publish/published-files.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { NEVER, type Observable, of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { LeftCopiesService } from './left-copies.service';
import { ProjectUploadService } from './project-upload.service';

describe('LeftCopiesService', () => {
  const ROAD = 'ada/road';
  const ASIDE = 'ada/~p1';
  const CREATED = '2026-03-01T10:00:00.000Z';
  const DELETED = '2026-10-01T10:00:00.000Z';

  let mode: 'server' | 'cloud';
  let service: LeftCopiesService;
  let copies: ProjectCopy[];
  let cached: Partial<Project>[];
  let state: Partial<ProjectSyncState> | null;
  let ownProjects: Partial<Project>[];

  const getCurrentUser = vi.fn<() => Observable<User>>();
  const checkTombstones =
    vi.fn<
      (request: {
        projectKeys: string[];
      }) => Observable<CheckTombstonesResponse>
    >();
  const createProject = vi.fn<ProjectService['createProject']>();
  const createCloudProject = vi.fn<UnifiedProjectService['createProject']>();
  const deleteProject = vi.fn<UnifiedProjectService['deleteProject']>();
  const syncProject = vi.fn<CloudSyncEngineService['syncProject']>();
  const countDeviceOnly = vi.fn<PublishedFilesService['countDeviceOnly']>();
  const findUnsentSnapshots =
    vi.fn<UnifiedSnapshotService['findUnsentSnapshots']>();
  const findUnsentDocuments =
    vi.fn<ProjectUploadService['findUnsentDocuments']>();
  const readStored = vi.fn<ProjectSyncService['readStored']>();
  const markPendingUpload = vi.fn<ProjectSyncService['markPendingUpload']>();
  const markAllUnsent = vi.fn<LocalSnapshotService['markAllUnsent']>();
  const bringBack = vi.fn<ProjectCopiesService['bringBack']>();
  const hasContent = vi.fn<LocalProjectDataService['hasContent']>();
  const send = vi.fn<ProjectUploadService['send']>();

  function deletedAt(...tombstones: [string, string][]): void {
    checkTombstones.mockReturnValue(
      of({
        tombstones: tombstones.map(([key, date]) => {
          const [username, slug] = key.split('/');
          return { username, slug, deletedAt: date };
        }),
      })
    );
  }

  const absent = (from = ROAD): CopyMove => ({
    projectId: 'p1',
    from,
    to: ASIDE,
    reason: 'absent',
  });

  /** What becomes of the copy at ada/road. */
  async function judged(move = absent()) {
    const left = await service.judge([move], 'ada');
    expect([...left.keys()]).toEqual([move.from]);
    return left.get(move.from)!;
  }

  beforeEach(() => {
    vi.resetAllMocks();
    mode = 'server';
    copies = [{ projectKey: ROAD, activatedAt: CREATED, notesEdits: true }];
    cached = [
      {
        id: 'p1',
        title: 'The Road',
        description: 'Long and winding',
        createdDate: CREATED,
      },
    ];
    ownProjects = [];
    state = { projectKey: ROAD, pendingUploads: [] };
    getCurrentUser.mockReturnValue(of({ username: 'ada' } as User));
    deletedAt([ROAD, DELETED]);
    readStored.mockImplementation(() =>
      Promise.resolve(state as ProjectSyncState | null)
    );
    countDeviceOnly.mockReturnValue(0);
    findUnsentSnapshots.mockResolvedValue([]);
    findUnsentDocuments.mockResolvedValue([]);
    hasContent.mockResolvedValue(false);
    bringBack.mockResolvedValue(undefined);
    createProject.mockImplementation(({ title, slug }) =>
      Promise.resolve({ id: 'p5', username: 'ada', title, slug } as Project)
    );
    createCloudProject.mockImplementation(({ title, slug }) =>
      Promise.resolve({
        id: 'local-5',
        username: 'ada',
        title,
        slug,
      } as Project)
    );
    syncProject.mockResolvedValue({ isDone: true, failures: [] });

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: UsersService, useValue: { getCurrentUser } },
        { provide: ProjectsService, useValue: { checkTombstones } },
        {
          provide: ProjectActivationService,
          useValue: { copies: () => copies },
        },
        { provide: CloudSyncEngineService, useValue: { syncProject } },
        { provide: SetupService, useValue: { getMode: () => mode } },
        {
          provide: UnifiedProjectService,
          useValue: {
            createProject: createCloudProject,
            deleteProject,
            projects: () => ownProjects,
          },
        },
        { provide: LocalProjectDataService, useValue: { hasContent } },
        { provide: LocalSnapshotService, useValue: { markAllUnsent } },
        {
          provide: ProjectCopiesService,
          useValue: {
            bringBack,
            cachedProjects: () => Promise.resolve(cached),
          },
        },
        { provide: ProjectService, useValue: { createProject } },
        {
          provide: ProjectSyncService,
          useValue: { readStored, markPendingUpload },
        },
        {
          provide: ProjectUploadService,
          useValue: { findUnsentDocuments, send },
        },
        { provide: PublishedFilesService, useValue: { countDeviceOnly } },
        { provide: UnifiedSnapshotService, useValue: { findUnsentSnapshots } },
        {
          provide: UnifiedUserService,
          useValue: { currentUser: () => ({ username: 'ada' }) },
        },
        { provide: LoggerService, useValue: { warn: vi.fn() } },
      ],
    });
    service = TestBed.inject(LeftCopiesService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const description = 'Long and winding';

  describe('a copy whose project was deleted', () => {
    it('may go when the server had all that is in it', async () => {
      await expect(judged()).resolves.toEqual({
        aside: {
          projectKey: ROAD,
          title: 'The Road',
          description,
          reason: 'deleted',
        },
        mayGo: true,
      });

      expect(checkTombstones).toHaveBeenCalledExactlyOnceWith({
        projectKeys: [ROAD],
      });
      // Nothing has to be compared: it's noted when something was not sent
      expect(findUnsentDocuments).not.toHaveBeenCalled();
    });

    it('may go when nothing was ever noted about it', async () => {
      state = null;

      await expect(judged()).resolves.toMatchObject({ mayGo: true });
    });

    it.each<[string, () => void]>([
      ['text', () => (state!.contentPending = true)],
      [
        'the project itself',
        () =>
          (state!.pendingCreation = {
            projectData: { title: 'The Road', slug: 'road' },
            queuedAt: CREATED,
          }),
      ],
      ['a title', () => (state!.pendingMetadata = { title: 'New' })],
      ['a cover', () => (state!.pendingUploads = ['cover-1'])],
      ['a published file', () => countDeviceOnly.mockReturnValue(1)],
      [
        'a snapshot',
        () =>
          findUnsentSnapshots.mockResolvedValue([
            { name: 'Before the cut' } as StoredSnapshot,
          ]),
      ],
      [
        'what the browser cannot read',
        () => readStored.mockRejectedValue(new Error('damaged')),
      ],
    ])('stays when it may hold %s that was never sent', async (_, hold) => {
      hold();

      const { aside, mayGo } = await judged();

      expect(mayGo).toBe(false);
      expect(aside.reason).toBe('deleted');
    });

    it('does not stay for snapshots that the app made by itself', async () => {
      findUnsentSnapshots.mockResolvedValue([
        {
          name: `${AUTO_SNAPSHOT_NAME_PREFIX} 1 Oct`,
          description: 'Automatic snapshot: before leaving',
        } as StoredSnapshot,
      ]);

      await expect(judged()).resolves.toMatchObject({ mayGo: true });
    });

    it('is compared with what was synced if an earlier version made it', async () => {
      copies = [{ projectKey: ROAD, activatedAt: CREATED }];
      findUnsentDocuments.mockResolvedValue(['ada:road:chapter']);
      await expect(judged()).resolves.toMatchObject({ mayGo: false });
      expect(findUnsentDocuments).toHaveBeenCalledExactlyOnceWith(ROAD);

      findUnsentDocuments.mockResolvedValue([]);
      await expect(judged()).resolves.toMatchObject({ mayGo: true });
    });
  });

  describe('a copy whose project is gone without a word', () => {
    const missing = {
      projectKey: ROAD,
      title: 'The Road',
      description,
      reason: 'missing',
    };

    it.each<[string, () => void]>([
      ['the server knows of no deletion', () => deletedAt()],
      [
        'an earlier project at the address was deleted',
        () => deletedAt([ROAD, '2026-02-01T00:00:00.000Z']),
      ],
    ])('stays when %s', async (_, given) => {
      given();

      await expect(judged()).resolves.toEqual({ aside: missing, mayGo: false });
    });

    it('stays when nothing here says when the project was made', async () => {
      cached = [{ id: 'p2', title: 'Another', createdDate: CREATED }];

      await expect(judged()).resolves.toEqual({
        aside: { ...missing, title: 'road', description: undefined },
        mayGo: false,
      });
    });
  });

  it('keeps a copy whose address another project has', async () => {
    cached.unshift({ id: 'p2', title: 'New Road', createdDate: DELETED });

    await expect(judged({ ...absent(), reason: 'replaced' })).resolves.toEqual({
      aside: {
        projectKey: ROAD,
        title: 'The Road',
        description,
        reason: 'replaced',
      },
      mayGo: false,
    });
    expect(checkTombstones).not.toHaveBeenCalled();
    expect(getCurrentUser).not.toHaveBeenCalled();
  });

  it('asks about many projects in several questions', async () => {
    const moves = Array.from({ length: 130 }, (_, n) => absent(`ada/n${n}`));

    const left = await service.judge(moves, 'ada');

    expect(left.size).toBe(130);
    expect(
      checkTombstones.mock.calls.map(([{ projectKeys }]) => projectKeys.length)
    ).toEqual([100, 30]);
  });

  describe('says nothing', () => {
    it('about the projects of somebody who is not signed in any more', async () => {
      getCurrentUser.mockReturnValue(of({ username: 'bob' } as User));

      await expect(service.judge([absent()], 'ada')).rejects.toThrow('ada');

      expect(checkTombstones).not.toHaveBeenCalled();
    });

    it('when the server gives no answer', async () => {
      checkTombstones.mockReturnValue(throwError(() => new Error('offline')));
      await expect(service.judge([absent()], 'ada')).rejects.toThrow('offline');

      vi.useFakeTimers();
      checkTombstones.mockReturnValue(NEVER);
      const silent = expect(service.judge([absent()], 'ada')).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(15_000);
      await silent;
    });
  });

  describe('keeping a copy as a project of its own', () => {
    const copy: AsideCopy = {
      projectKey: ASIDE,
      projectId: 'p1',
      activatedAt: DELETED,
      aside: {
        projectKey: ROAD,
        title: 'The Road',
        description,
        reason: 'deleted',
      },
    };
    const slugs = () => createProject.mock.calls.map(([{ slug }]) => slug);

    it('gives it the old name and address if they are free', async () => {
      const project = await service.keep(copy);

      expect(createProject).toHaveBeenCalledExactlyOnceWith({
        title: 'The Road',
        slug: 'road',
        description,
      });
      expect(project).toMatchObject({ id: 'p5', slug: 'road' });
      expect(bringBack).toHaveBeenCalledExactlyOnceWith(copy, project);
      expect(markPendingUpload).not.toHaveBeenCalled();
    });

    it('has everything sent, the snapshots and the cover too', async () => {
      cached = [{ ...cached[0], coverImage: 'cover-abc.jpg' }];

      await service.keep(copy);

      const order = [markAllUnsent, createProject, bringBack, send].map(
        step => step.mock.invocationCallOrder[0]
      );
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(markAllUnsent).toHaveBeenCalledExactlyOnceWith(ASIDE);
      expect(markPendingUpload).toHaveBeenCalledExactlyOnceWith(
        ROAD,
        'cover-abc'
      );
      expect(send).toHaveBeenCalledExactlyOnceWith(ROAD);
    });

    it('finds another address when something else is there', async () => {
      hasContent.mockImplementation((_, slug) =>
        Promise.resolve(slug === 'road')
      );
      createProject.mockRejectedValueOnce(
        new ProjectServiceError('SLUG_TAKEN', 'taken')
      );

      await expect(service.keep(copy)).resolves.toMatchObject({
        slug: 'road-3',
      });

      expect(slugs()).toEqual(['road-2', 'road-3']);
      expect(hasContent).toHaveBeenCalledWith('ada', 'road');
    });

    it.each<[string, SetAside['reason'], string[]]>([
      ['a project with the same name', 'deleted', ['The Road']],
      ['the one at its address, listed or not', 'replaced', []],
    ])('can be told apart from %s', async (_, reason, titles) => {
      ownProjects = titles.map(title => ({ title }));

      await service.keep({ ...copy, aside: { ...copy.aside, reason } });

      expect(createProject.mock.calls[0][0].title).toBe(
        'The Road (older copy)'
      );
    });

    it('leaves everything as it is when the server cannot be reached', async () => {
      createProject.mockRejectedValue(
        new ProjectServiceError('NETWORK_ERROR', 'offline')
      );

      await expect(service.keep(copy)).rejects.toThrow('offline');

      expect(createProject).toHaveBeenCalledOnce();
      expect(bringBack).not.toHaveBeenCalled();
    });

    it('creates no project for a copy that it can not read', async () => {
      markAllUnsent.mockRejectedValue(new Error('disk is full'));

      await expect(service.keep(copy)).rejects.toThrow('disk is full');

      expect(createProject).not.toHaveBeenCalled();
    });

    it.each([
      ['removes the project again', () => Promise.resolve()],
      [
        'says so also when that fails',
        () => Promise.reject(new Error('offline')),
      ],
    ])('%s when the copy has gone meanwhile', async (_, answer) => {
      bringBack.mockRejectedValue(new CopyGoneError(ASIDE));
      deleteProject.mockImplementation(answer);

      await expect(service.keep(copy)).rejects.toThrow(CopyGoneError);

      expect(deleteProject).toHaveBeenCalledExactlyOnceWith('ada', 'road');
      expect(send).not.toHaveBeenCalled();
    });

    it('goes on with its project later when the copy is only stuck', async () => {
      bringBack.mockRejectedValue(new Error('disk is full'));

      await expect(service.keep(copy)).rejects.toThrow('disk is full');

      expect(deleteProject).not.toHaveBeenCalled();
    });

    it('gives up when no address is free', async () => {
      hasContent.mockResolvedValue(true);

      await expect(service.keep(copy)).rejects.toThrow(ROAD);

      expect(createProject).not.toHaveBeenCalled();
    });

    describe('that could not be brought there at once', () => {
      const created = { id: 'p5', username: 'ada', slug: 'road-2' };

      beforeEach(() => {
        ownProjects = [{ id: 'p4', username: 'ada', slug: 'road' }, created];
      });

      it('goes on with the project that was created for it', async () => {
        copies = [
          copy,
          {
            projectKey: 'ada/road-2',
            activatedAt: DELETED,
            movedFrom: ASIDE,
            isArriving: true,
          },
        ];

        await expect(service.keep(copy)).resolves.toBe(created);

        expect(createProject).not.toHaveBeenCalled();
        expect(bringBack).toHaveBeenCalledExactlyOnceWith(copy, created);
      });

      it('takes no project for it that another copy has come to', async () => {
        copies = [
          copy,
          {
            projectKey: 'ada/road-2',
            activatedAt: DELETED,
            movedFrom: ASIDE,
          },
        ];

        await service.keep(copy);

        expect(createProject).toHaveBeenCalledOnce();
      });
    });

    describe('in Cloud Sync', () => {
      beforeEach(() => (mode = 'cloud'));

      it('adds it to the list here, and syncs it from there', async () => {
        const project = await service.keep(copy);

        expect(createCloudProject).toHaveBeenCalledExactlyOnceWith({
          title: 'The Road',
          slug: 'road',
          description,
        });
        expect(project).toMatchObject({ id: 'local-5', slug: 'road' });
        expect(bringBack).toHaveBeenCalledExactlyOnceWith(copy, project);
        expect(syncProject).toHaveBeenCalledExactlyOnceWith(ROAD);
        expect(bringBack.mock.invocationCallOrder[0]).toBeLessThan(
          syncProject.mock.invocationCallOrder[0]
        );
        // There is no server that has to get it
        expect(createProject).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
      });

      it('does not sync what could not be brought there', async () => {
        bringBack.mockRejectedValue(new Error('disk is full'));

        await expect(service.keep(copy)).rejects.toThrow('disk is full');

        expect(syncProject).not.toHaveBeenCalled();
      });
    });
  });
});
