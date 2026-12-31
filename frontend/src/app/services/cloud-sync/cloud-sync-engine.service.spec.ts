import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Project } from '@inkweld/index';
import {
  CLOUD_MANIFEST_PATH,
  type CloudManifest,
  type CloudManifestProject,
  createCloudManifest,
  parseCloudManifest,
} from '@models/cloud-manifest';
import { LoggerService } from '@services/core/logger.service';
import { SetupService } from '@services/core/setup.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { LocalProjectService } from '@services/local/local-project.service';
import { LocalProjectDataService } from '@services/local/local-project-data.service';
import { LocalProjectElementsService } from '@services/local/local-project-elements.service';
import { ProjectActivationService } from '@services/local/project-activation.service';
import { ProjectCopiesService } from '@services/local/project-copies.service';
import { ProjectSyncService } from '@services/local/project-sync.service';
import { LiveDocumentRegistryService } from '@services/project/live-document-registry.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { Subject } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';
import { mock, type MockProxy } from 'vitest-mock-extended';
import * as Y from 'yjs';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { onSyncVersionMismatch } from '../core/sync-protocol';
import { CloudCopiesService } from './cloud-copies.service';
import {
  CloudProjectMirrorService,
  type ProjectSyncSummary,
} from './cloud-project-mirror.service';
import { CloudSyncAttemptsService } from './cloud-sync-attempts.service';
import { CloudSyncConnectService } from './cloud-sync-connect.service';
import { CloudSyncEngineService } from './cloud-sync-engine.service';
import { type SyncFailure } from './cloud-sync-failures';
import { CLOUD_SYNC_PROTOCOL_PATH } from './cloud-sync-protocol';
import { GoogleDriveAuthService } from './google-drive/google-drive-auth.service';
import { OtherProjectError } from './project-origin';
import {
  RemoteAuthError,
  RemoteFileError,
  type RemoteFileInfo,
  RemoteFileNotFoundError,
  RemoteRateLimitError,
  RemoteReauthRequiredError,
  type RemoteStore,
} from './remote-store.interface';
import { InMemoryRemoteStore } from './testing/in-memory-remote-store';
import { YDocAccessService } from './ydoc-access.service';

const DONE = { isDone: true, failures: [] };
const NOT_DONE = { isDone: false, failures: [] };

describe('CloudSyncEngineService', () => {
  let engine: CloudSyncEngineService;
  let store: InMemoryRemoteStore;
  let mode: 'local' | 'cloud' | 'server';
  let hasCredentials: boolean;
  let projects: ReturnType<typeof signal<Project[]>>;
  let currentProject: ReturnType<typeof signal<Project | undefined>>;
  let openProjectKey: string | null;
  let activated: Set<string>;
  let tombstones: { projectKey: string; deletedAt: string }[];
  let localEdit$: Subject<string>;
  let wbEdit$: Subject<string>;
  let elementsDoc: Y.Doc;

  let mirror: {
    syncProject: Mock<
      (
        store: unknown,
        username: string,
        slug: string,
        files?: unknown,
        listedAt?: string
      ) => Promise<ProjectSyncSummary>
    >;
    indexFiles: (list: RemoteFileInfo[]) => Map<string, RemoteFileInfo>;
    pullCover: ReturnType<typeof vi.fn>;
    isKnownToCloud: Mock<() => Promise<boolean>>;
    deleteRemoteProject: Mock<
      (store: RemoteStore, username: string, slug: string) => Promise<void>
    >;
  };
  let googleAuth: {
    renewals: ReturnType<typeof signal<number>>;
    renewWithPopup: ReturnType<typeof vi.fn>;
  };
  let connect: {
    hasCredentials: ReturnType<typeof vi.fn>;
    createStore: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  };
  let localProjects: {
    projects: ReturnType<typeof signal<Project[]>>;
    deleted$: Subject<string>;
    getProject: (username: string, slug: string) => Project | null;
    importProjects: ReturnType<typeof vi.fn>;
    deleteProject: ReturnType<typeof vi.fn>;
    reloadProjects: Mock<() => void>;
  };
  let localProjectData: MockProxy<LocalProjectDataService>;
  let activation: {
    initialize: Mock<() => Promise<void>>;
    isActivated: ReturnType<typeof vi.fn>;
  };
  let projectSync: {
    getAllTombstones: Mock<() => Promise<typeof tombstones>>;
    removeTombstone: Mock<(key: string) => Promise<void>>;
  };
  let activeConfigId: string;

  const leave = vi.fn<CloudCopiesService['leave']>();
  const makeWay = vi.fn<CloudCopiesService['makeWay']>();
  const finishMoves = vi.fn<ProjectCopiesService['finishMoves']>();
  const isRemoved = vi.fn<YDocAccessService['isRemoved']>();

  const config = {
    id: 'cloud-dropbox-abc',
    type: 'cloud' as const,
    cloudProvider: 'dropbox' as const,
    cloudAccountId: 'dbid:abc',
    userProfile: { name: 'Bobby', username: 'bobby' },
    addedAt: '',
    lastUsedAt: '',
  };

  function project(slug: string, overrides: Partial<Project> = {}): Project {
    return {
      id: `p-${slug}`,
      slug,
      username: 'bobby',
      title: `Title ${slug}`,
      description: null,
      coverImage: null,
      createdDate: '2026-01-01T00:00:00.000Z',
      updatedDate: '2026-01-02T00:00:00.000Z',
      ...overrides,
    };
  }

  function summaryFor(key: string): ProjectSyncSummary {
    return {
      projectKey: key,
      pushed: 1,
      pulled: 0,
      failures: [],
      title: `Title ${key.split('/')[1]}`,
      coverMediaId: 'cover-1',
      updatedAt: '2026-01-02T00:00:00.000Z',
    };
  }

  function remoteManifest(): CloudManifest | null {
    const text = store.text(CLOUD_MANIFEST_PATH);
    return text ? parseCloudManifest(text) : null;
  }

  let onLineSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    // Other spec files (shared environment) may leave navigator.onLine
    // stubbed false; the engine treats that as offline and skips syncing.
    onLineSpy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    store = new InMemoryRemoteStore();
    mode = 'cloud';
    hasCredentials = true;
    activeConfigId = config.id;
    projects = signal<Project[]>([project('novel')]);
    currentProject = signal<Project | undefined>(undefined);
    openProjectKey = null;
    activated = new Set(['bobby/novel']);
    tombstones = [];
    localEdit$ = new Subject<string>();
    wbEdit$ = new Subject<string>();
    elementsDoc = new Y.Doc();
    leave.mockReset().mockResolvedValue(undefined);
    makeWay.mockReset().mockResolvedValue(null);
    finishMoves.mockReset().mockResolvedValue(new Map());
    isRemoved.mockReset().mockReturnValue(false);

    mirror = {
      syncProject: vi.fn((_s, username: string, slug: string) =>
        Promise.resolve(summaryFor(`${username}/${slug}`))
      ),
      indexFiles: list => new Map(list.map(f => [f.path, f])),
      pullCover: vi.fn().mockResolvedValue(true),
      isKnownToCloud: vi.fn().mockResolvedValue(true),
      deleteRemoteProject: vi.fn().mockResolvedValue(undefined),
    };
    googleAuth = {
      renewals: signal(0),
      renewWithPopup: vi.fn().mockResolvedValue(true),
    };
    connect = {
      hasCredentials: vi.fn(() => hasCredentials),
      createStore: vi.fn(() => store),
      disconnect: vi.fn(),
    };
    localProjects = {
      projects,
      deleted$: new Subject<string>(),
      getProject: (username, slug) =>
        projects().find(p => p.username === username && p.slug === slug) ??
        null,
      importProjects: vi.fn((imported: Project[]) =>
        projects.update(list => [
          ...list.filter(p => !imported.some(({ slug }) => slug === p.slug)),
          ...imported,
        ])
      ),
      deleteProject: vi.fn((_u: string, slug: string) =>
        projects.update(list => list.filter(p => p.slug !== slug))
      ),
      reloadProjects: vi.fn<() => void>(),
    };
    localProjectData = mock<LocalProjectDataService>();
    localProjectData.removeDeleted.mockResolvedValue(undefined);
    activation = {
      initialize: vi.fn().mockResolvedValue(undefined),
      isActivated: vi.fn((key: string) => activated.has(key)),
    };
    projectSync = {
      getAllTombstones: vi.fn(() => Promise.resolve(tombstones)),
      removeTombstone: vi.fn().mockResolvedValue(undefined),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        CloudSyncEngineService,
        { provide: SetupService, useValue: { getMode: () => mode } },
        {
          provide: StorageContextService,
          useValue: {
            getActiveConfig: () => ({ ...config, id: activeConfigId }),
            getPrefix: () => 'cloud-dropbox-abc:',
          },
        },
        { provide: CloudSyncConnectService, useValue: connect },
        { provide: GoogleDriveAuthService, useValue: googleAuth },
        { provide: CloudProjectMirrorService, useValue: mirror },
        { provide: LocalProjectService, useValue: localProjects },
        {
          provide: LocalProjectElementsService,
          useValue: {
            getYjsDocument: vi.fn().mockResolvedValue(elementsDoc),
          },
        },
        { provide: LocalProjectDataService, useValue: localProjectData },
        { provide: ProjectActivationService, useValue: activation },
        { provide: ProjectSyncService, useValue: projectSync },
        { provide: ProjectCopiesService, useValue: { finishMoves } },
        { provide: CloudCopiesService, useValue: { leave, makeWay } },
        { provide: YDocAccessService, useValue: { isRemoved } },
        {
          provide: ProjectStateService,
          useValue: {
            project: currentProject,
            openProjectKey: () => openProjectKey,
          },
        },
        { provide: LiveDocumentRegistryService, useValue: { localEdit$ } },
        {
          provide: WorldbuildingService,
          useValue: { localEdit$: wbEdit$ },
        },
        {
          provide: LoggerService,
          useValue: {
            info: vi.fn(),
            warn: vi.fn(),
            error: vi.fn(),
            debug: vi.fn(),
          },
        },
      ],
    });
    engine = TestBed.inject(CloudSyncEngineService);
  });

  afterEach(() => {
    onLineSpy.mockRestore();
    vi.useRealTimers();
  });

  it('stays disabled outside cloud mode', () => {
    mode = 'local';
    engine.initialize();
    expect(engine.status()).toBe('disabled');
    expect(engine.isActive()).toBe(false);
    expect(connect.createStore).not.toHaveBeenCalled();
  });

  it('reports disconnected when cloud mode has no credentials', () => {
    hasCredentials = false;
    engine.initialize();
    expect(engine.status()).toBe('disconnected');
    expect(connect.createStore).not.toHaveBeenCalled();
  });

  it('can defer the startup pass to the caller', async () => {
    engine.initialize({ runStartupPass: false });
    await vi.advanceTimersByTimeAsync(0);

    expect(engine.status()).toBe('idle');
    expect(mirror.syncProject).not.toHaveBeenCalled();

    await engine.syncNow();
    expect(mirror.syncProject).toHaveBeenCalledTimes(1);
  });

  it('runs a startup pass: mirrors activated projects and writes the manifest', async () => {
    engine.initialize();
    await engine.syncNow();

    expect(connect.createStore).toHaveBeenCalledWith(
      'dropbox',
      'cloud-dropbox-abc'
    );
    expect(mirror.syncProject).toHaveBeenCalledWith(
      expect.anything(),
      'bobby',
      'novel',
      expect.any(Map),
      expect.any(String)
    );
    const manifest = remoteManifest();
    expect(manifest).not.toBeNull();
    expect(manifest!.profiles).toEqual([{ name: 'Bobby', username: 'bobby' }]);
    expect(manifest!.projects).toHaveLength(1);
    expect(manifest!.projects[0]).toMatchObject({
      key: 'bobby/novel',
      title: 'Title novel',
      coverMediaId: 'cover-1',
    });
    expect(engine.status()).toBe('synced');
    expect(engine.lastSyncAt()).not.toBeNull();
    expect(engine.lastError()).toBeNull();
  });

  it('skips projects that are not activated on this device', async () => {
    projects.set([project('novel'), project('dormant')]);
    engine.initialize();
    await engine.syncNow();

    const synced = new Set(mirror.syncProject.mock.calls.map(c => c[2]));
    expect([...synced]).toEqual(['novel']);
  });

  it('adopts projects listed in a remote manifest and fetches their covers', async () => {
    const manifest = createCloudManifest(
      { provider: 'dropbox', accountId: 'dbid:abc' },
      { name: 'Bobby', username: 'bobby' }
    );
    manifest.projects.push({
      key: 'bobby/from-phone',
      slug: 'from-phone',
      title: 'Written on the phone',
      description: 'notes',
      coverMediaId: 'cover-9',
      createdAt: '2026-02-01T00:00:00.000Z',
      updatedAt: '2026-02-02T00:00:00.000Z',
    });
    store.seed(CLOUD_MANIFEST_PATH, JSON.stringify(manifest));
    store.seed('/projects/bobby/from-phone/project.json', '{}');

    engine.initialize();
    await engine.syncNow();

    expect(localProjects.importProjects).toHaveBeenCalledTimes(1);
    const imported = localProjects.importProjects.mock
      .calls[0][0][0] as Project;
    expect(imported).toMatchObject({
      slug: 'from-phone',
      username: 'bobby',
      title: 'Written on the phone',
      description: 'notes',
      coverImage: 'cover-9',
    });
    expect(mirror.pullCover).toHaveBeenCalledWith(
      expect.anything(),
      'bobby',
      'from-phone',
      'cover-9'
    );
    // Not activated here, so its content is not mirrored yet
    expect([...new Set(mirror.syncProject.mock.calls.map(c => c[2]))]).toEqual([
      'novel',
    ]);
    // The merged manifest keeps both entries
    expect(
      remoteManifest()!
        .projects.map(p => p.key)
        .sort()
    ).toEqual(['bobby/from-phone', 'bobby/novel']);
  });

  describe('a project that is only listed on this device', () => {
    const listedHere = (overrides: Partial<Project> = {}) =>
      project('storm', { title: 'Untitled Project', ...overrides });

    function changedElsewhere(
      overrides: Partial<CloudManifestProject> = {}
    ): void {
      const manifest = createCloudManifest(
        { provider: 'dropbox', accountId: 'dbid:abc' },
        { name: 'Bobby', username: 'bobby' }
      );
      manifest.projects.push({
        key: 'bobby/storm',
        slug: 'storm',
        title: 'The Storm',
        coverMediaId: 'cover-9',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-03T00:00:00.000Z',
        ...overrides,
      });
      store.seed(CLOUD_MANIFEST_PATH, JSON.stringify(manifest));
      store.seed('/projects/bobby/storm/project.json', '{}');
    }

    beforeEach(() => {
      localProjects.importProjects.mockImplementation((imported: Project[]) =>
        projects.update(list => [
          ...list.filter(p => !imported.some(i => i.slug === p.slug)),
          ...imported,
        ])
      );
      engine.initialize({ runStartupPass: false });
    });

    it('shows the title and cover it got on another device', async () => {
      projects.set([listedHere()]);
      changedElsewhere();

      await engine.syncNow();

      expect(projects()).toEqual([
        {
          ...listedHere(),
          title: 'The Storm',
          coverImage: 'cover-9',
          updatedDate: '2026-01-03T00:00:00.000Z',
        },
      ]);
      expect(mirror.pullCover).toHaveBeenCalledWith(
        expect.anything(),
        'bobby',
        'storm',
        'cover-9'
      );

      await engine.syncNow();
      expect(localProjects.importProjects).toHaveBeenCalledOnce();
    });

    it('loses a cover that was removed on another device', async () => {
      projects.set([listedHere({ coverImage: 'cover-9' })]);
      changedElsewhere({ coverMediaId: '' });

      await engine.syncNow();

      expect(projects()[0].coverImage).toBeNull();
      expect(mirror.pullCover).not.toHaveBeenCalled();
    });

    it('keeps what is newer here', async () => {
      const newer = listedHere({ updatedDate: '2026-01-04T00:00:00.000Z' });
      projects.set([newer]);
      changedElsewhere();

      await engine.syncNow();

      expect(projects()).toEqual([newer]);
    });

    it('is left to its own files once it is downloaded', async () => {
      projects.set([listedHere()]);
      activated.add('bobby/storm');
      changedElsewhere();

      await engine.syncNow();

      expect(localProjects.importProjects).not.toHaveBeenCalled();
      expect(mirror.syncProject).toHaveBeenCalled();
    });
  });

  it('lists a cover that got into the project after the date of the change', async () => {
    engine.initialize({ runStartupPass: false });
    mirror.syncProject.mockResolvedValueOnce({
      ...summaryFor('bobby/novel'),
      coverMediaId: undefined,
    });
    await engine.syncNow();
    expect(remoteManifest()!.projects[0].coverMediaId).toBeUndefined();

    await engine.syncNow();
    expect(remoteManifest()!.projects[0]).toMatchObject({
      coverMediaId: 'cover-1',
      updatedAt: '2026-01-02T00:00:00.001Z',
    });
  });

  it('lists its new projects before it uploads them', async () => {
    projects.set([project('novel'), project('dormant')]);
    const during: unknown[] = [];
    mirror.syncProject.mockImplementation((_s, username, slug) => {
      during.push(remoteManifest()?.projects.map(p => [p.key, p.title]));
      return Promise.resolve(summaryFor(`${username}/${slug}`));
    });

    engine.initialize();
    await engine.syncNow();

    // The one that isn't activated here isn't uploaded either
    expect(during[0]).toEqual([['bobby/novel', 'Title novel']]);
    // What only the upload knows still gets in afterwards
    expect(remoteManifest()!.projects[0]).toMatchObject({
      coverMediaId: 'cover-1',
      updatedAt: '2026-01-02T00:00:00.000Z',
    });
  });

  it('shows no card for a project another device is still uploading', async () => {
    const manifest = createCloudManifest(
      { provider: 'dropbox', accountId: 'dbid:abc' },
      { name: 'Bobby', username: 'bobby' }
    );
    manifest.projects.push({
      key: 'bobby/from-laptop',
      slug: 'from-laptop',
      title: 'On its way',
      createdAt: '2026-02-01T00:00:00.000Z',
      updatedAt: '2026-02-02T00:00:00.000Z',
    });
    store.seed(CLOUD_MANIFEST_PATH, JSON.stringify(manifest));
    store.seed('/projects/bobby/from-laptop/elements.yjs', 'tree');

    engine.initialize();
    await engine.syncNow();
    expect(localProjects.importProjects).not.toHaveBeenCalled();

    store.seed('/projects/bobby/from-laptop/project.json', '{}');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(localProjects.importProjects).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ slug: 'from-laptop', title: 'On its way' }),
    ]);
  });

  it('propagates local deletions as tombstones and removes the remote folder', async () => {
    tombstones = [
      { projectKey: 'bobby/old', deletedAt: '2026-03-01T00:00:00.000Z' },
    ];

    engine.initialize();
    await engine.syncNow();

    expect(mirror.deleteRemoteProject).toHaveBeenCalledWith(
      expect.anything(),
      'bobby',
      'old'
    );
    expect(projectSync.removeTombstone).toHaveBeenCalledWith('bobby/old');
    const entry = remoteManifest()!.projects.find(p => p.key === 'bobby/old');
    expect(entry?.deletedAt).toBe('2026-03-01T00:00:00.000Z');
  });

  describe('a project that was deleted', () => {
    const deletedAt = '2026-03-01T00:00:00.000Z';

    function listed(
      slug: string,
      overrides: Partial<CloudManifestProject> = {}
    ): CloudManifestProject {
      return {
        key: `bobby/${slug}`,
        slug,
        title: `Title ${slug}`,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
        ...overrides,
      };
    }

    function seedCloud(...entries: CloudManifestProject[]): void {
      const manifest = createCloudManifest(
        { provider: 'dropbox', accountId: 'dbid:abc' },
        { name: 'Bobby', username: 'bobby' }
      );
      manifest.projects.push(...entries);
      store.seed(CLOUD_MANIFEST_PATH, JSON.stringify(manifest));
      for (const { slug } of entries) {
        store.seed(`/projects/bobby/${slug}/project.json`, '{}');
      }
    }

    function deleteHere(slug: string): void {
      projects.update(list => list.filter(p => p.slug !== slug));
      tombstones.push({ projectKey: `bobby/${slug}`, deletedAt });
    }

    beforeEach(() => {
      mirror.deleteRemoteProject.mockImplementation((cloud, _username, slug) =>
        cloud.delete(`/projects/bobby/${slug}`)
      );
      projectSync.removeTombstone.mockImplementation(key => {
        store.log.push(`forget the deletion of ${key}`);
        tombstones = tombstones.filter(t => t.projectKey !== key);
        return Promise.resolve();
      });
      engine.initialize({ runStartupPass: false });
    });

    it('is marked in the list before its files go, and before anything else', async () => {
      seedCloud(listed('old'));
      deleteHere('old');

      await engine.syncNow();

      const steps = store.log.filter(step => !step.startsWith('get'));
      expect(steps.slice(0, 4)).toEqual([
        `put ${CLOUD_MANIFEST_PATH}`,
        'delete /projects/bobby/old',
        'forget the deletion of bobby/old',
        'list /projects -r',
      ]);
      // What a sync stored of it while it was being deleted goes as well
      expect(localProjectData.removeDeleted).toHaveBeenCalledExactlyOnceWith(
        'bobby',
        'old'
      );
    });

    it('stays deleted when the sync ends before its files are gone', async () => {
      seedCloud(listed('old'));
      deleteHere('old');
      mirror.deleteRemoteProject.mockRejectedValueOnce(
        new RemoteRateLimitError(5_000)
      );

      await engine.syncNow();
      expect(remoteManifest()!.projects[0]).toMatchObject({
        key: 'bobby/old',
        deletedAt,
      });
      expect(projectSync.removeTombstone).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(5_100);
      expect(store.files.has('/projects/bobby/old/project.json')).toBe(false);
      expect(projectSync.removeTombstone).toHaveBeenCalledOnce();
      expect(localProjects.importProjects).not.toHaveBeenCalled();
    });

    it('comes back with its files when it was changed on another device later', async () => {
      seedCloud(listed('old', { updatedAt: '2026-03-02T00:00:00.000Z' }));
      deleteHere('old');

      await engine.syncNow();

      expect(store.files.has('/projects/bobby/old/project.json')).toBe(true);
      expect(projectSync.removeTombstone).toHaveBeenCalledOnce();
      expect(localProjects.importProjects).toHaveBeenCalledExactlyOnceWith([
        expect.objectContaining({ slug: 'old' }),
      ]);
    });

    it('leaves nothing in the folder for a new project with its address', async () => {
      seedCloud(listed('novel'));
      deleteHere('novel');
      projects.set([
        project('novel', { updatedDate: '2026-03-02T00:00:00.000Z' }),
      ]);
      mirror.syncProject.mockImplementation(() => {
        store.log.push('sync the new one');
        return Promise.resolve({
          ...summaryFor('bobby/novel'),
          updatedAt: '2026-03-02T00:00:00.000Z',
        });
      });

      await expect(engine.syncProject('bobby/novel')).resolves.toEqual(DONE);

      expect(store.log.indexOf('delete /projects/bobby/novel')).toBeLessThan(
        store.log.indexOf('sync the new one')
      );
      expect(localProjectData.removeDeleted).not.toHaveBeenCalled();
      expect(remoteManifest()!.projects[0].deletedAt).toBeUndefined();
    });

    it('waits for a full pass while another project is synced', async () => {
      seedCloud(listed('novel'), listed('old'));
      deleteHere('old');

      await engine.syncProject('bobby/novel');

      expect(mirror.deleteRemoteProject).not.toHaveBeenCalled();
      expect(tombstones).toHaveLength(1);
    });

    it('is not synced when that happens before its turn', async () => {
      projects.set([project('novel'), project('second')]);
      activated.add('bobby/second');
      mirror.syncProject.mockImplementation((_s, username, slug) => {
        deleteHere('second');
        return Promise.resolve(summaryFor(`${username}/${slug}`));
      });

      await engine.syncNow();

      expect(mirror.syncProject.mock.calls.map(c => c[2])).toEqual(['novel']);
      expect(engine.status()).toBe('synced');
    });

    it('is not uploaded any further when that happens during its sync', async () => {
      const chapter = '/projects/bobby/novel/documents/one.yjs';
      projects.set([project('novel'), project('second')]);
      activated.add('bobby/second');
      mirror.syncProject.mockImplementation(async (cloud, username, slug) => {
        if (slug === 'novel') {
          deleteHere('novel');
          await (cloud as RemoteStore).put(chapter, 'text');
        }
        return summaryFor(`${username}/${slug}`);
      });

      await engine.syncNow();

      expect(store.files.has(chapter)).toBe(false);
      // The others are still synced, and none of it counts as an error
      expect(mirror.syncProject.mock.calls.map(c => c[2])).toEqual([
        'novel',
        'second',
      ]);
      expect(engine.status()).toBe('synced');
      expect(
        remoteManifest()!.projects.find(p => p.slug === 'novel')
      ).not.toHaveProperty('coverMediaId');
    });

    it('is not taken over again when that happens during a pass', async () => {
      seedCloud(listed('novel'));
      const list = store.list.bind(store);
      vi.spyOn(store, 'list').mockImplementationOnce((folder, options) => {
        deleteHere('novel');
        return list(folder, options);
      });

      await engine.syncNow();

      expect(localProjects.importProjects).not.toHaveBeenCalled();
    });

    it('is not uploaded by a device that has not heard of it yet', async () => {
      seedCloud(listed('novel', { updatedAt: deletedAt, deletedAt }));

      await expect(engine.syncProject('bobby/novel')).resolves.toEqual(
        NOT_DONE
      );

      expect(mirror.syncProject).not.toHaveBeenCalled();
      expect(engine.status()).toBe('synced');
      expect(remoteManifest()!.projects[0].deletedAt).toBe(deletedAt);
    });
  });

  it('applies a remote tombstone that is newer than the local project', async () => {
    projects.set([
      project('novel'),
      project('gone', { updatedDate: '2026-01-05T00:00:00.000Z' }),
    ]);
    const manifest = createCloudManifest(
      { provider: 'dropbox', accountId: 'dbid:abc' },
      { name: 'Bobby', username: 'bobby' }
    );
    manifest.projects.push({
      key: 'bobby/gone',
      slug: 'gone',
      title: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-10T00:00:00.000Z',
      deletedAt: '2026-01-10T00:00:00.000Z',
    });
    store.seed(CLOUD_MANIFEST_PATH, JSON.stringify(manifest));

    engine.initialize();
    await engine.syncNow();

    expect(localProjects.deleteProject).toHaveBeenCalledWith('bobby', 'gone', {
      createTombstone: false,
    });
    expect(localProjectData.removeDeleted).toHaveBeenCalledWith(
      'bobby',
      'gone'
    );
    expect(mirror.syncProject.mock.calls.map(c => c[2])).not.toContain('gone');
  });

  it('waits at the start of the app until it knows what is on the device', async () => {
    activated.clear();
    activation.initialize.mockImplementation(() => {
      activated.add('bobby/novel');
      return Promise.resolve();
    });

    engine.initialize();
    await engine.syncNow();

    expect(mirror.syncProject.mock.calls[0]?.[2]).toBe('novel');
  });

  describe('a new project at the address of one that a fast clock deleted', () => {
    const updatedDate = '2026-02-01T00:00:00.000Z';
    // The other device's clock was ahead
    const deletedAt = '2026-02-01T01:00:00.000Z';

    beforeEach(() => {
      projects.set([project('novel', { id: 'local-1', updatedDate })]);
      const manifest = createCloudManifest(
        { provider: 'dropbox', accountId: 'dbid:abc' },
        { name: 'Bobby', username: 'bobby' }
      );
      manifest.projects.push({
        key: 'bobby/novel',
        slug: 'novel',
        title: '',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: deletedAt,
        deletedAt,
      });
      store.seed(CLOUD_MANIFEST_PATH, JSON.stringify(manifest));
      mirror.isKnownToCloud.mockResolvedValue(false);
      mirror.syncProject.mockImplementation((_s, username, slug) =>
        Promise.resolve({
          ...summaryFor(`${username}/${slug}`),
          updatedAt: projects()[0].updatedDate,
        })
      );
      engine.initialize({ runStartupPass: false });
    });

    it('stays, and is listed in the cloud after the first sync', async () => {
      await engine.syncNow();

      expect(localProjects.deleteProject).not.toHaveBeenCalled();
      expect(localProjectData.removeDeleted).not.toHaveBeenCalled();
      expect(projects()[0].updatedDate > deletedAt).toBe(true);
      expect(mirror.syncProject.mock.calls.map(c => c[2])).toEqual(['novel']);
      const [entry] = remoteManifest()!.projects;
      expect(entry).toMatchObject({ slug: 'novel', title: 'Title novel' });
      expect(entry.deletedAt).toBeUndefined();
    });

    it.each<[string, () => void]>([
      [
        'was synced before',
        () => mirror.isKnownToCloud.mockResolvedValue(true),
      ],
      [
        'came from the cloud and was not downloaded yet',
        () => projects.set([project('novel', { id: 'cloud-1', updatedDate })]),
      ],
    ])('leaves when it %s, so the deletion means it', async (_, change) => {
      change();
      const [copy] = projects();

      await engine.syncNow();

      expect(leave).toHaveBeenCalledExactlyOnceWith(copy);
      expect(localProjects.deleteProject).not.toHaveBeenCalled();
      expect(remoteManifest()!.projects[0].deletedAt).toBe(deletedAt);
    });

    it('goes from the list when it is not on this device', async () => {
      activated.clear();

      await engine.syncNow();

      expect(localProjects.deleteProject).toHaveBeenCalledOnce();
      expect(leave).not.toHaveBeenCalled();
      expect(remoteManifest()!.projects[0].deletedAt).toBe(deletedAt);
    });
  });

  describe('another project at the address of one that is here', () => {
    const entry: CloudManifestProject = {
      key: 'bobby/novel',
      slug: 'novel',
      title: 'The other one',
      coverMediaId: 'cover-9',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-02T00:00:00.000Z',
    };

    beforeEach(() => {
      projects.set([project('novel'), project('road')]);
      activated.add('bobby/road');
      const manifest = createCloudManifest(
        { provider: 'dropbox', accountId: 'dbid:abc' },
        { name: 'Bobby', username: 'bobby' }
      );
      manifest.projects.push(entry);
      store.seed(CLOUD_MANIFEST_PATH, JSON.stringify(manifest));
      store.seed('/projects/bobby/novel/project.json', '{}');
      mirror.syncProject.mockImplementation((_s, username, slug) =>
        slug === 'novel'
          ? Promise.reject(new OtherProjectError(`${username}/${slug}`))
          : Promise.resolve(summaryFor(`${username}/${slug}`))
      );
      makeWay.mockImplementation(({ slug }) => {
        projects.update(list => list.filter(p => p.slug !== slug));
        activated.delete('bobby/novel');
        return Promise.resolve(null);
      });
      engine.initialize({ runStartupPass: false });
    });

    const listedAsNovel = () =>
      projects().filter(({ slug }) => slug === 'novel');

    it.each<[string, () => Promise<unknown>]>([
      ['all projects', () => engine.syncNow()],
      ['only this one', () => engine.syncProject('bobby/novel')],
    ])('is listed there once ours has left, syncing %s', async (_, sync) => {
      const [ours] = projects();
      engine.markDirty('bobby/novel');

      await sync();

      expect(makeWay).toHaveBeenCalledExactlyOnceWith(
        ours,
        new Set(remoteManifest()!.projects.map(({ key }) => key))
      );
      const [listed, ...others] = listedAsNovel();
      expect(listed).toMatchObject({ title: 'The other one' });
      expect(listed.id).toMatch(/^cloud-/);
      expect(others).toEqual([]);
      expect(mirror.pullCover).toHaveBeenCalledWith(
        expect.anything(),
        'bobby',
        'novel',
        'cover-9'
      );
      expect(engine.status()).toBe('synced');
      expect(engine.pendingProjects().size).toBe(0);
      expect(
        remoteManifest()!.projects.find(({ key }) => key === 'bobby/novel')
      ).toEqual(entry);
    });

    it('does not count as synced for whoever asked for ours', async () => {
      await expect(engine.syncProject('bobby/novel')).resolves.toEqual(
        NOT_DONE
      );
    });

    it('waits for its last file before it is listed', async () => {
      await store.delete('/projects/bobby/novel/project.json');

      await engine.syncNow();
      expect(makeWay).toHaveBeenCalledOnce();
      expect(listedAsNovel()).toEqual([]);

      store.seed('/projects/bobby/novel/project.json', '{}');
      await engine.syncNow();
      expect(listedAsNovel()).toMatchObject([{ title: 'The other one' }]);
    });

    it('lets ours go on at a free address if the cloud never had it', async () => {
      makeWay.mockImplementation(() => {
        projects.set([project('novel-2'), project('road')]);
        activated = new Set(['bobby/novel-2', 'bobby/road']);
        return Promise.resolve('bobby/novel-2');
      });

      await engine.syncNow();
      expect([...engine.pendingProjects()]).toEqual(['bobby/novel-2']);
      mirror.syncProject.mockClear();
      await vi.advanceTimersByTimeAsync(4_500);

      expect(mirror.syncProject.mock.calls.map(c => c[2])).toEqual(['novel-2']);
      expect(listedAsNovel()).toMatchObject([{ title: 'The other one' }]);
    });

    it('is not listed over one that another window made there meanwhile', async () => {
      const newest = { ...project('novel'), id: 'local-newest' };
      localProjects.reloadProjects.mockImplementation(() => {
        if (makeWay.mock.calls.length === 0) return;
        projects.update(list => [...list, newest]);
      });

      await engine.syncProject('bobby/novel');

      expect(listedAsNovel()).toEqual([newest]);
    });

    it('does not drive a project out that was deleted here meanwhile', async () => {
      mirror.syncProject.mockImplementation(() => {
        projects.set([]);
        return Promise.reject(new OtherProjectError('bobby/novel'));
      });

      await engine.syncProject('bobby/novel');

      expect(makeWay).not.toHaveBeenCalled();
    });

    it('holds nothing else up when ours cannot leave', async () => {
      const error = new Error('disk is full');
      makeWay.mockRejectedValue(error);

      await engine.syncNow();

      expect(engine.failures().get('bobby/novel')).toEqual([
        { path: 'bobby/novel', kind: 'wholeProject', error, isUpload: false },
      ]);
      expect(mirror.syncProject.mock.calls.map(c => c[2])).toEqual([
        'novel',
        'road',
      ]);
      expect(listedAsNovel()).toMatchObject([{ title: 'Title novel' }]);
    });
  });

  it('says since when the cloud lists an address, unless that was deleted', async () => {
    const listedAt = () => mirror.syncProject.mock.lastCall?.[4];
    engine.initialize({ runStartupPass: false });
    await engine.syncProject('bobby/novel');
    expect(listedAt()).toBeUndefined();

    const manifest = remoteManifest()!;
    manifest.projects[0].createdAt = '2026-02-03T00:00:00.000Z';
    store.seed(CLOUD_MANIFEST_PATH, JSON.stringify(manifest));
    await engine.syncNow();
    expect(listedAt()).toBe('2026-02-03T00:00:00.000Z');
    await engine.syncProject('bobby/novel');
    expect(listedAt()).toBe('2026-02-03T00:00:00.000Z');

    // Before the project here was changed, so it isn't meant
    manifest.projects[0].deletedAt = '2026-01-01T00:00:00.000Z';
    store.seed(CLOUD_MANIFEST_PATH, JSON.stringify(manifest));
    await engine.syncProject('bobby/novel');
    expect(listedAt()).toBeUndefined();
  });

  describe('a copy of which some is still at its old address', () => {
    const error = new Error('disk is full');

    beforeEach(() => {
      projects.set([project('novel-2'), project('road')]);
      activated = new Set(['bobby/novel-2', 'bobby/road']);
      const manifest = createCloudManifest(
        { provider: 'dropbox', accountId: 'dbid:abc' },
        { name: 'Bobby', username: 'bobby' }
      );
      manifest.projects.push({
        key: 'bobby/novel',
        slug: 'novel',
        title: 'The other one',
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-02T00:00:00.000Z',
      });
      store.seed(CLOUD_MANIFEST_PATH, JSON.stringify(manifest));
      store.seed('/projects/bobby/novel/project.json', '{}');
      engine.initialize({ runStartupPass: false });
    });

    it('is synced at neither until all of it is there', async () => {
      finishMoves.mockResolvedValue(
        new Map([
          ['bobby/novel', error],
          ['bobby/novel-2', error],
        ])
      );

      await engine.syncNow();
      await expect(engine.syncProject('bobby/novel-2')).resolves.toMatchObject({
        isDone: false,
        failures: [{ kind: 'wholeProject', error }],
      });

      expect(mirror.syncProject.mock.calls.map(c => c[2])).toEqual(['road']);
      expect(projects().map(({ slug }) => slug)).toEqual(['novel-2', 'road']);
      expect(remoteManifest()!.projects.map(({ slug }) => slug)).toEqual([
        'novel',
        'road',
      ]);
      expect(engine.status()).toBe('error');

      finishMoves.mockResolvedValue(new Map());
      mirror.syncProject.mockClear();
      await engine.syncNow();

      expect(mirror.syncProject.mock.calls.map(c => c[2])).toEqual([
        'novel-2',
        'road',
      ]);
      expect(projects().map(({ slug }) => slug)).toContain('novel');
      expect(engine.status()).toBe('synced');
    });

    it('is not named after a place that nobody can open', async () => {
      finishMoves.mockResolvedValue(
        new Map([
          ['bobby/novel', error],
          ['bobby/~p-novel', error],
        ])
      );

      await engine.syncNow();

      expect([...engine.failures().keys()]).toEqual(['bobby/novel']);
    });

    it('is not looked for in another profile', async () => {
      finishMoves.mockImplementation(() => {
        activeConfigId = 'local';
        return Promise.resolve(new Map());
      });

      await engine.syncNow();

      expect(engine.status()).toBe('disabled');
      expect(mirror.syncProject).not.toHaveBeenCalled();
    });
  });

  describe('a project that another window removed, with a new one there', () => {
    beforeEach(() => {
      isRemoved.mockReturnValue(true);
      engine.initialize({ runStartupPass: false });
    });

    it('is closed before the new one is synced', async () => {
      localProjectData.close.mockImplementation(() => {
        expect(mirror.syncProject).not.toHaveBeenCalled();
        return Promise.resolve();
      });

      await engine.syncNow();

      expect(isRemoved).toHaveBeenCalledWith('bobby', 'novel');
      expect(localProjectData.close).toHaveBeenCalledWith('bobby', 'novel');
      expect(mirror.syncProject).toHaveBeenCalledOnce();
    });

    it('is not taken for the new one while this page shows it', async () => {
      openProjectKey = 'bobby/novel';

      await engine.syncNow();

      expect(mirror.syncProject).not.toHaveBeenCalled();
      expect(localProjectData.close).not.toHaveBeenCalled();
    });
  });

  it('downloads nothing for an edit from before a project left this device', async () => {
    engine.initialize({ runStartupPass: false });
    engine.markDirty('bobby/novel');
    activated.clear();

    await engine.flushDirty();

    expect(mirror.syncProject).not.toHaveBeenCalled();
    expect(engine.pendingProjects().size).toBe(0);
  });

  it('keeps a local project edited after the remote deletion', async () => {
    projects.set([
      project('kept', { updatedDate: '2026-02-01T00:00:00.000Z' }),
    ]);
    activated = new Set(['bobby/kept']);
    const manifest = createCloudManifest(
      { provider: 'dropbox', accountId: 'dbid:abc' },
      { name: 'Bobby', username: 'bobby' }
    );
    manifest.projects.push({
      key: 'bobby/kept',
      slug: 'kept',
      title: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-10T00:00:00.000Z',
      deletedAt: '2026-01-10T00:00:00.000Z',
    });
    store.seed(CLOUD_MANIFEST_PATH, JSON.stringify(manifest));

    engine.initialize();
    await engine.syncNow();

    expect(localProjects.deleteProject).not.toHaveBeenCalled();
  });

  // A Browser profile keeps its books after "Connect to sync", under the
  // same addresses as the Cloud Sync profile they were copied into.
  describe('when the page switches to another profile', () => {
    const deletedAt = '2026-03-01T00:00:00.000Z';

    beforeEach(() => {
      const manifest = createCloudManifest(
        { provider: 'dropbox', accountId: 'dbid:abc' },
        { name: 'Bobby', username: 'bobby' }
      );
      manifest.projects.push({
        key: 'bobby/novel',
        slug: 'novel',
        title: '',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: deletedAt,
        deletedAt,
      });
      store.seed(CLOUD_MANIFEST_PATH, JSON.stringify(manifest));
      engine.initialize({ runStartupPass: false });
    });

    it('starts no sync there', async () => {
      activeConfigId = 'local';
      await engine.syncNow();
      await engine.syncProject('bobby/novel');

      expect(store.log).toEqual([]);
    });

    it.each([
      [
        'a deletion of that profile in the cloud',
        [{ projectKey: 'bobby/novel', deletedAt }],
      ],
      ['a deletion from the cloud in that profile', []],
    ])('does not carry out %s', async (_, deletedThere) => {
      projectSync.getAllTombstones.mockImplementation(() => {
        activeConfigId = 'local';
        return Promise.resolve(deletedThere);
      });
      mirror.deleteRemoteProject.mockImplementation(cloud =>
        cloud.delete('/projects/bobby/novel')
      );
      await engine.syncNow();

      expect(store.log).not.toContain('delete /projects/bobby/novel');
      expect(localProjects.deleteProject).not.toHaveBeenCalled();
    });

    it('stops in the middle of a project', async () => {
      store.seed(
        CLOUD_MANIFEST_PATH,
        JSON.stringify(
          createCloudManifest(
            { provider: 'dropbox', accountId: 'dbid:abc' },
            { name: 'Bobby', username: 'bobby' }
          )
        )
      );
      const received: string[] = [];
      mirror.syncProject.mockImplementation(async cloud => {
        const answer = (cloud as RemoteStore).get(CLOUD_MANIFEST_PATH);
        activeConfigId = 'local';
        received.push((await answer).path);
        return summaryFor('bobby/novel');
      });
      await engine.syncProject('bobby/novel');

      expect(mirror.syncProject).toHaveBeenCalled();
      expect(received).toEqual([]);
    });
  });

  it('debounces local edits into a single project sync', async () => {
    engine.initialize();
    await engine.syncNow();
    mirror.syncProject.mockClear();

    localEdit$.next('bobby:novel:e1');
    localEdit$.next('bobby:novel:e2');
    wbEdit$.next('bobby:novel:w1');
    expect(engine.pendingProjects().has('bobby/novel')).toBe(true);
    expect(mirror.syncProject).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(4_500);

    expect(mirror.syncProject).toHaveBeenCalledTimes(1);
    expect(mirror.syncProject).toHaveBeenCalledWith(
      expect.anything(),
      'bobby',
      'novel',
      undefined,
      remoteManifest()?.projects[0].createdAt
    );
    expect(engine.pendingProjects().size).toBe(0);
  });

  it('sends a deletion as soon as an edit, not with the next full pass', async () => {
    engine.initialize();
    await engine.syncNow();
    projects.set([]);
    activated.clear();
    tombstones = [
      { projectKey: 'bobby/novel', deletedAt: '2026-03-01T00:00:00.000Z' },
    ];

    localProjects.deleted$.next('bobby/novel');
    expect(mirror.deleteRemoteProject).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(4_500);

    expect(mirror.deleteRemoteProject).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      'bobby',
      'novel'
    );
    expect(remoteManifest()?.projects).toMatchObject([
      { key: 'bobby/novel', deletedAt: '2026-03-01T00:00:00.000Z' },
    ]);
    expect(engine.pendingProjects().size).toBe(0);
  });

  it('listens to nothing any more once it has ended', () => {
    const sources = [localEdit$, wbEdit$, localProjects.deleted$];
    engine.initialize({ runStartupPass: false });
    expect(sources.every(source => source.observed)).toBe(true);

    TestBed.resetTestingModule();

    expect(sources.some(source => source.observed)).toBe(false);
  });

  it('sends what is typed while a sync is running', async () => {
    engine.initialize({ runStartupPass: false });
    // The chapter was uploaded already when the last words are typed
    mirror.syncProject.mockImplementationOnce(() => {
      localEdit$.next('bobby:novel:e1');
      return Promise.resolve(summaryFor('bobby/novel'));
    });
    await engine.syncNow();
    expect(mirror.syncProject).toHaveBeenCalledOnce();
    expect(engine.pendingProjects().has('bobby/novel')).toBe(true);

    await vi.advanceTimersByTimeAsync(4_500);

    expect(mirror.syncProject).toHaveBeenCalledTimes(2);
    expect(engine.pendingProjects().size).toBe(0);
  });

  it('still knows after a failed sync what was edited before it', async () => {
    engine.initialize({ runStartupPass: false });
    localEdit$.next('bobby:novel:e1');
    vi.spyOn(store, 'list').mockRejectedValue(new TypeError('Failed to fetch'));

    await engine.syncNow();

    expect(engine.pendingProjects().has('bobby/novel')).toBe(true);
  });

  it('follows the open project: syncs it and watches its elements doc', async () => {
    engine.initialize();
    await engine.syncNow();
    mirror.syncProject.mockClear();

    currentProject.set(project('novel'));
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(0);
    expect(mirror.syncProject).toHaveBeenCalledWith(
      expect.anything(),
      'bobby',
      'novel',
      undefined,
      expect.any(String)
    );

    mirror.syncProject.mockClear();
    elementsDoc.getArray('elements').push([{ id: 'new' }]);
    expect(engine.pendingProjects().has('bobby/novel')).toBe(true);
    await vi.advanceTimersByTimeAsync(4_500);
    expect(mirror.syncProject).toHaveBeenCalledTimes(1);
  });

  it('ignores elements-doc updates that came from the cloud itself', async () => {
    engine.initialize();
    await engine.syncNow();
    currentProject.set(project('novel'));
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(0);

    elementsDoc.transact(() => {
      elementsDoc.getArray('elements').push([{ id: 'remote' }]);
    }, 'cloud-sync');

    expect(engine.pendingProjects().has('bobby/novel')).toBe(false);
  });

  it('goes disconnected and drops credentials on an auth error', async () => {
    mirror.syncProject.mockRejectedValue(new RemoteAuthError());
    engine.initialize();
    await engine.syncNow();

    expect(engine.status()).toBe('disconnected');
    expect(connect.disconnect).toHaveBeenCalledWith('cloud-dropbox-abc');
    expect(engine.lastError()).toMatch(/authorization/i);
  });

  it('pauses without dropping credentials when the sign-in needs renewing', async () => {
    mirror.syncProject.mockRejectedValue(new RemoteReauthRequiredError());
    engine.initialize();
    await engine.syncNow();

    expect(engine.status()).toBe('paused');
    expect(engine.isActive()).toBe(true);
    expect(connect.disconnect).not.toHaveBeenCalled();
  });

  it('renews from "Sync now" while paused and resumes after the renewal', async () => {
    mirror.syncProject.mockRejectedValueOnce(new RemoteReauthRequiredError());
    engine.initialize({ runStartupPass: false });
    await engine.syncNow();
    expect(engine.status()).toBe('paused');
    const callsBefore = mirror.syncProject.mock.calls.length;

    await engine.syncNow();

    expect(googleAuth.renewWithPopup).toHaveBeenCalledTimes(1);
    expect(mirror.syncProject.mock.calls).toHaveLength(callsBefore);

    mirror.syncProject.mockImplementation(
      (_s, username: string, slug: string) =>
        Promise.resolve(summaryFor(`${username}/${slug}`))
    );
    googleAuth.renewals.set(1);
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(0);

    expect(mirror.syncProject.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(engine.status()).toBe('synced');
  });

  it('backs off and retries when the provider rate limits', async () => {
    mirror.syncProject
      .mockRejectedValueOnce(new RemoteRateLimitError(5_000))
      .mockImplementation((_s, username: string, slug: string) =>
        Promise.resolve(summaryFor(`${username}/${slug}`))
      );
    engine.initialize({ runStartupPass: false });
    await engine.syncNow();

    expect(engine.status()).toBe('idle');
    expect(engine.lastError()).toBeNull();
    expect(connect.disconnect).not.toHaveBeenCalled();
    const callsBefore = mirror.syncProject.mock.calls.length;

    await vi.advanceTimersByTimeAsync(5_100);

    expect(mirror.syncProject.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(engine.status()).toBe('synced');
  });

  it('stops before reading a folder a newer sync protocol wrote, and stays stopped', async () => {
    store.seed(CLOUD_SYNC_PROTOCOL_PATH, JSON.stringify({ protocol: 999 }));
    const mismatch = vi.fn();
    const stopListening = onSyncVersionMismatch(mismatch);
    try {
      engine.initialize({ runStartupPass: false });
      await engine.syncNow();

      expect(engine.status()).toBe('outdated');
      expect(engine.isActive()).toBe(true);
      // Explained by the UI from folderOutdated; the English text only logs.
      expect(engine.folderOutdated()).toBe(true);
      expect(engine.lastError()).toBeNull();
      expect(mismatch).toHaveBeenCalledTimes(1);
      // Nothing listed, pulled or written.
      expect(
        store.log.filter(l => !l.endsWith(CLOUD_SYNC_PROTOCOL_PATH))
      ).toEqual([]);
      expect(mirror.syncProject).not.toHaveBeenCalled();
      expect(connect.disconnect).not.toHaveBeenCalled();

      // Timers and edits don't retry it; only "Sync now" checks again.
      engine.markDirty('bobby/novel');
      await vi.advanceTimersByTimeAsync(120_000);
      expect(mirror.syncProject).not.toHaveBeenCalled();
      expect(engine.status()).toBe('outdated');
    } finally {
      stopListening();
    }
  });

  it('checks the folder again before a project sync once a refusal was recorded', async () => {
    engine.initialize({ runStartupPass: false });
    await engine.syncNow();
    expect(engine.status()).toBe('synced');
    const callsBefore = mirror.syncProject.mock.calls.length;

    store.seed(CLOUD_SYNC_PROTOCOL_PATH, JSON.stringify({ protocol: 999 }));
    await engine.syncNow();
    expect(engine.status()).toBe('outdated');

    // Coming back online replaces 'outdated'; the project sync that follows
    // within the minute must not trust the check from before the refusal.
    globalThis.dispatchEvent(new Event('online'));
    await engine.syncProject('bobby/novel');

    expect(mirror.syncProject.mock.calls).toHaveLength(callsBefore);
    expect(engine.status()).toBe('outdated');
  });

  it('keeps the folder marked outdated through network changes until a check passes', async () => {
    store.seed(CLOUD_SYNC_PROTOCOL_PATH, JSON.stringify({ protocol: 999 }));
    engine.initialize({ runStartupPass: false });
    await engine.syncNow();
    expect(engine.folderOutdated()).toBe(true);

    globalThis.dispatchEvent(new Event('offline'));
    expect(engine.status()).toBe('offline');
    expect(engine.folderOutdated()).toBe(true);

    // The app was updated elsewhere and the folder is readable again.
    store.seed(CLOUD_SYNC_PROTOCOL_PATH, JSON.stringify({ protocol: 1 }));
    await engine.syncNow();
    expect(engine.folderOutdated()).toBe(false);
    expect(engine.status()).toBe('synced');
  });

  it('leaves no protocol message behind when a later check passes but the pass fails', async () => {
    store.seed(CLOUD_SYNC_PROTOCOL_PATH, JSON.stringify({ protocol: 999 }));
    engine.initialize({ runStartupPass: false });
    await engine.syncNow();
    expect(engine.folderOutdated()).toBe(true);

    store.seed(CLOUD_SYNC_PROTOCOL_PATH, JSON.stringify({ protocol: 1 }));
    mirror.syncProject.mockImplementationOnce(() => {
      // The connection drops mid-pass, after the protocol check passed.
      globalThis.dispatchEvent(new Event('offline'));
      return Promise.reject(new Error('network down'));
    });
    await engine.syncNow();

    expect(engine.folderOutdated()).toBe(false);
    expect(engine.lastError() ?? '').not.toMatch(/newer version of Inkweld/);
  });

  it('reports other failures without giving up credentials', async () => {
    mirror.syncProject.mockRejectedValue(new Error('timed out'));
    store.errors.set('list /', new Error('timed out'));
    engine.initialize();
    await engine.syncNow();

    expect(engine.status()).toBe('error');
    expect(engine.lastError()).toBe('timed out');
    expect(engine.failures().size).toBe(0);
    expect(connect.disconnect).not.toHaveBeenCalled();
  });

  it('says whether a project went through', async () => {
    expect(await engine.syncProject('bobby/novel')).toEqual(NOT_DONE);

    engine.initialize({ runStartupPass: false });
    expect(await engine.syncProject('bobby/novel')).toEqual(DONE);

    // Calls for a pause aren't an error for the status, but nothing is saved.
    mirror.syncProject.mockRejectedValueOnce(new RemoteRateLimitError(60_000));
    expect(await engine.syncProject('bobby/novel')).toEqual(NOT_DONE);
    expect(engine.status()).toBe('synced');

    // Without its entry in the manifest no other device finds the project.
    store.errors.set(
      `put ${CLOUD_MANIFEST_PATH}`,
      new RemoteFileError(CLOUD_MANIFEST_PATH, 'storageFull')
    );
    mirror.syncProject.mockResolvedValueOnce({
      ...summaryFor('bobby/novel'),
      updatedAt: '2026-01-03T00:00:00.000Z',
    });
    expect(await engine.syncProject('bobby/novel')).toEqual(NOT_DONE);
    expect(engine.status()).toBe('error');
    expect(engine.lastError()).toBe('Your cloud storage is full.');
  });

  describe('a file that a sync went on without', () => {
    const picture: SyncFailure = {
      path: '/projects/bobby/novel/media/map',
      kind: 'file',
      name: 'map.png',
      error: new RemoteFileError('/x', 'tooLarge'),
      isUpload: true,
    };

    function leaveOut(...failures: SyncFailure[]): void {
      mirror.syncProject.mockImplementation((_s, username, slug) =>
        Promise.resolve({
          ...summaryFor(`${username}/${slug}`),
          failures: slug === 'novel' ? failures : [],
        })
      );
    }

    beforeEach(() => {
      projects.set([project('novel'), project('second')]);
      activated.add('bobby/second');
      engine.initialize({ runStartupPass: false });
    });

    it('is named, and everything else goes on', async () => {
      leaveOut(picture);

      await engine.syncNow();

      expect(engine.status()).toBe('error');
      expect(engine.lastError()).toBe(
        'Title novel: map.png. The file is too large for your cloud storage.'
      );
      expect([...engine.failures()]).toEqual([['bobby/novel', [picture]]]);
      expect(remoteManifest()!.projects.map(p => p.key)).toEqual([
        'bobby/novel',
        'bobby/second',
      ]);
    });

    it('stays named until it is synced, whatever else is', async () => {
      leaveOut(picture);
      await engine.syncNow();

      expect(await engine.syncProject('bobby/second')).toEqual(DONE);
      expect(engine.status()).toBe('error');
      expect(engine.failures().has('bobby/novel')).toBe(true);

      leaveOut();
      expect(await engine.syncProject('bobby/novel')).toEqual(DONE);
      expect(engine.status()).toBe('synced');
      expect(engine.lastError()).toBeNull();
      expect(engine.failures().size).toBe(0);
    });

    it('is given to whoever asked for the sync', async () => {
      leaveOut(picture);

      expect(await engine.syncProject('bobby/novel')).toEqual({
        isDone: true,
        failures: [picture],
      });
    });

    it('stays named while the storage wants a pause', async () => {
      leaveOut(picture);
      await engine.syncNow();
      mirror.syncProject.mockRejectedValueOnce(new RemoteRateLimitError(5000));

      await engine.syncProject('bobby/second');

      expect(engine.status()).toBe('error');
      expect(engine.lastError()).toContain('map.png');
    });

    it('is tried again at once after "Sync now"', async () => {
      const retry = vi.spyOn(
        TestBed.inject(CloudSyncAttemptsService),
        'retryAll'
      );

      await engine.syncProject('bobby/novel');
      expect(retry).not.toHaveBeenCalled();
      await engine.syncNow();
      expect(retry).toHaveBeenCalledOnce();
    });

    it('can be a whole project', async () => {
      mirror.syncProject.mockImplementation((_s, username, slug) =>
        slug === 'novel'
          ? Promise.reject(new Error('Unsafe name'))
          : Promise.resolve(summaryFor(`${username}/${slug}`))
      );

      await engine.syncNow();

      expect(engine.lastError()).toBe(
        'Title novel: the whole project. Unsafe name'
      );
      expect(mirror.syncProject.mock.calls.map(c => c[2])).toEqual([
        'novel',
        'second',
      ]);
      expect(await engine.syncProject('bobby/novel')).toEqual(NOT_DONE);
    });

    it('keeps the entry of a project whose tree cannot be read', async () => {
      await engine.syncNow();
      const before = remoteManifest()!.projects;
      mirror.syncProject.mockResolvedValue({
        ...summaryFor('bobby/novel'),
        title: 'Older title',
        coverMediaId: undefined,
        updatedAt: '2026-01-09T00:00:00.000Z',
        failures: [{ ...picture, kind: 'tree', isUpload: false }],
      });

      await engine.syncProject('bobby/novel');

      expect(remoteManifest()!.projects).toEqual(before);
    });

    it('can be the cover of a project that is only listed here', async () => {
      await engine.syncNow();
      activated.delete('bobby/second');
      const error = new RemoteFileError('/x', 'forbidden');
      mirror.pullCover.mockRejectedValue(error);

      await engine.syncNow();

      expect(engine.lastError()).toBe(
        'Title second: cover. Your cloud storage doesn’t allow it.'
      );
      expect(engine.failures().get('bobby/second')).toMatchObject([
        { kind: 'cover', isDownload: true, error },
      ]);
    });

    it('does not mean that the project was deleted on another device', async () => {
      mirror.syncProject.mockRejectedValueOnce(
        new RemoteFileNotFoundError('/projects/bobby/novel/elements.yjs')
      );

      await engine.syncNow();

      expect(engine.status()).toBe('synced');
      expect(remoteManifest()!.projects.map(p => p.key)).toContain(
        'bobby/second'
      );
    });
  });

  describe('a deletion that the storage refuses', () => {
    const refusal = new RemoteFileError('/projects/bobby/gone', 'forbidden');

    beforeEach(() => {
      tombstones = [
        {
          projectKey: 'bobby/gone',
          deletedAt: '2026-03-01T00:00:00.000Z',
        },
      ];
      mirror.deleteRemoteProject.mockRejectedValue(refusal);
      engine.initialize({ runStartupPass: false });
    });

    it('is tried again later and holds nothing else back', async () => {
      await engine.syncNow();

      expect(projectSync.removeTombstone).not.toHaveBeenCalled();
      expect(localProjectData.removeDeleted).toHaveBeenCalledWith(
        'bobby',
        'gone'
      );
      expect(mirror.syncProject).toHaveBeenCalled();
      expect(engine.status()).toBe('synced');

      mirror.deleteRemoteProject.mockResolvedValue(undefined);
      await engine.syncNow();
      expect(projectSync.removeTombstone).toHaveBeenCalledWith('bobby/gone');
    });

    it('holds only a new project with the address back', async () => {
      projects.update(list => [
        ...list,
        project('gone', { updatedDate: '2026-03-02T00:00:00.000Z' }),
      ]);
      activated.add('bobby/gone');

      await engine.syncNow();

      expect(mirror.syncProject.mock.calls.map(c => c[2])).toEqual(['novel']);
      expect(engine.problemsOf('bobby/gone')).toBe(
        'Title gone: the whole project. Your cloud storage doesn’t allow it.'
      );
      const entry = remoteManifest()!.projects.find(
        p => p.key === 'bobby/gone'
      );
      expect(entry?.deletedAt).toBeDefined();
      expect(await engine.syncProject('bobby/gone')).toMatchObject({
        isDone: false,
        failures: [{ kind: 'wholeProject' }],
      });

      mirror.deleteRemoteProject.mockResolvedValue(undefined);
      await engine.syncNow();
      expect(mirror.syncProject.mock.calls.map(c => c[2])).toContain('gone');
      expect(engine.status()).toBe('synced');
    });
  });

  describe('a project list that the storage does not take', () => {
    const write = `put ${CLOUD_MANIFEST_PATH}`;

    beforeEach(async () => {
      engine.initialize({ runStartupPass: false });
      await engine.syncNow();
      mirror.syncProject.mockClear();
      tombstones = [
        {
          projectKey: 'bobby/gone',
          deletedAt: '2026-03-01T00:00:00.000Z',
        },
      ];
    });

    it('is written once a deletion has made room for it', async () => {
      store.errors.set(
        write,
        new RemoteFileError(CLOUD_MANIFEST_PATH, 'storageFull')
      );
      mirror.deleteRemoteProject.mockImplementation(() => {
        store.errors.clear();
        return Promise.resolve();
      });

      await engine.syncNow();

      expect(mirror.syncProject).toHaveBeenCalled();
      const entry = remoteManifest()!.projects.find(
        p => p.key === 'bobby/gone'
      );
      expect(entry?.deletedAt).toBeDefined();
      expect(projectSync.removeTombstone).not.toHaveBeenCalled();
      expect(engine.status()).toBe('synced');

      await engine.syncNow();
      expect(projectSync.removeTombstone).toHaveBeenCalledWith('bobby/gone');
    });

    it('leaves the files of a deleted project there for any other reason', async () => {
      const manifest = remoteManifest()!;
      manifest.projects.push({
        ...manifest.projects[0],
        key: 'bobby/gone',
        slug: 'gone',
      });
      store.seed(CLOUD_MANIFEST_PATH, JSON.stringify(manifest));
      store.seed('/projects/bobby/gone/project.json', '{}');
      store.errors.set(
        write,
        new RemoteFileError(CLOUD_MANIFEST_PATH, 'forbidden')
      );

      await engine.syncNow();

      expect(mirror.deleteRemoteProject).not.toHaveBeenCalled();
      expect(projectSync.removeTombstone).not.toHaveBeenCalled();
      expect(mirror.syncProject).toHaveBeenCalled();
      // The list in the cloud still has it, but it isn't taken over from there
      expect(projects().map(p => p.slug)).toEqual(['novel']);
      expect(engine.status()).toBe('error');
    });

    it('holds only projects back that are not listed yet', async () => {
      tombstones = [];
      projects.update(list => [...list, project('second')]);
      activated.add('bobby/second');
      store.errors.set(
        write,
        new RemoteFileError(CLOUD_MANIFEST_PATH, 'storageFull')
      );

      await engine.syncNow();

      expect(mirror.syncProject.mock.calls.map(c => c[2])).toEqual(['novel']);
      expect(engine.lastError()).toBe(
        'Title second: the whole project. Your cloud storage is full.'
      );
    });
  });

  it('spares a new project that was created while the old files were deleted', async () => {
    tombstones = [
      { projectKey: 'bobby/again', deletedAt: '2026-03-01T00:00:00.000Z' },
    ];
    mirror.deleteRemoteProject.mockImplementation(() => {
      projects.update(list => [
        ...list,
        project('again', { updatedDate: '2026-03-02T00:00:00.000Z' }),
      ]);
      return Promise.resolve();
    });
    engine.initialize({ runStartupPass: false });

    await engine.syncNow();

    expect(mirror.deleteRemoteProject).toHaveBeenCalledOnce();
    expect(localProjectData.removeDeleted).not.toHaveBeenCalled();
    expect(projectSync.removeTombstone).toHaveBeenCalledWith('bobby/again');
  });

  it('goes on when one project from the cloud cannot be stored here', async () => {
    engine.initialize({ runStartupPass: false });
    await engine.syncNow();
    const manifest = remoteManifest()!;
    manifest.projects.push({
      ...manifest.projects[0],
      key: 'bobby/other',
      slug: 'other',
    });
    store.seed(CLOUD_MANIFEST_PATH, JSON.stringify(manifest));
    store.seed('/projects/bobby/other/project.json', '{}');
    localProjects.importProjects.mockImplementation(() => {
      throw new Error('No room');
    });
    mirror.syncProject.mockClear();

    await engine.syncNow();

    expect(mirror.syncProject.mock.calls.map(c => c[2])).toEqual(['novel']);
    expect(engine.failures().get('bobby/other')).toMatchObject([
      { kind: 'wholeProject', isDownload: true },
    ]);
  });

  it.each([
    ['another profile', () => (activeConfigId = 'local')],
    [
      'a new project',
      () => projects.set([project('novel', { id: 'p-another' })]),
    ],
  ])(
    'carries a remote deletion out on the project it meant, not on %s',
    async (_name, change) => {
      engine.initialize({ runStartupPass: false });
      await engine.syncNow();
      const manifest = remoteManifest()!;
      manifest.projects[0].deletedAt = '2026-03-01T00:00:00.000Z';
      store.seed(CLOUD_MANIFEST_PATH, JSON.stringify(manifest));
      mirror.isKnownToCloud.mockImplementationOnce(() => {
        change();
        return Promise.resolve(true);
      });

      await engine.syncNow();

      expect(mirror.isKnownToCloud).toHaveBeenCalled();
      expect(localProjects.deleteProject).not.toHaveBeenCalled();
      expect(localProjectData.removeDeleted).not.toHaveBeenCalled();
    }
  );

  it('remembers an edit whose file the storage refused', async () => {
    engine.initialize({ runStartupPass: false });
    mirror.syncProject.mockResolvedValue({
      ...summaryFor('bobby/novel'),
      failures: [
        {
          path: '/x',
          kind: 'text',
          name: 'Chapter 1',
          error: new RemoteFileError('/x', 'storageFull'),
          isUpload: true,
        },
      ],
    });

    engine.markDirty('bobby/novel');
    await engine.syncNow();
    expect([...engine.pendingProjects()]).toEqual(['bobby/novel']);
    await engine.flushDirty();
    expect([...engine.pendingProjects()]).toEqual(['bobby/novel']);

    mirror.syncProject.mockResolvedValue(summaryFor('bobby/novel'));
    await engine.flushDirty();
    expect(engine.pendingProjects().size).toBe(0);
  });

  it('sends an edit when the page hides, after its sync has failed', async () => {
    engine.initialize({ runStartupPass: false });
    await engine.syncNow();
    mirror.syncProject.mockRejectedValueOnce(new RemoteRateLimitError(60_000));
    engine.markDirty('bobby/novel');
    await engine.flushDirty();
    expect([...engine.pendingProjects()]).toEqual(['bobby/novel']);

    mirror.syncProject.mockClear();
    await engine.flushDirty();

    expect(mirror.syncProject).toHaveBeenCalledOnce();
    expect(engine.pendingProjects().size).toBe(0);
  });

  it('does not push an unchanged manifest twice', async () => {
    engine.initialize();
    await engine.syncNow();
    const puts = () =>
      store.log.filter(l => l === `put ${CLOUD_MANIFEST_PATH}`);
    // Once to list the new project, once with what its upload brought
    expect(puts()).toHaveLength(2);

    await engine.syncNow();
    expect(puts()).toHaveLength(2);
  });

  it('merges with a manifest written concurrently by another device', async () => {
    engine.initialize();
    await engine.syncNow();

    // Another device adds a project between our read and our write
    mirror.syncProject.mockImplementation(
      (_s, username: string, slug: string) => {
        const other = parseCloudManifest(store.text(CLOUD_MANIFEST_PATH)!)!;
        other.projects.push({
          key: 'bobby/elsewhere',
          slug: 'elsewhere',
          title: 'Elsewhere',
          createdAt: '2026-04-01T00:00:00.000Z',
          updatedAt: '2026-04-01T00:00:00.000Z',
        });
        other.revision += 1;
        store.seed(CLOUD_MANIFEST_PATH, JSON.stringify(other));
        return Promise.resolve({
          ...summaryFor(`${username}/${slug}`),
          title: 'Renamed locally',
          updatedAt: '2026-04-02T00:00:00.000Z',
        });
      }
    );

    await engine.syncNow();

    const manifest = remoteManifest()!;
    expect(manifest.projects.map(p => p.key).sort()).toEqual([
      'bobby/elsewhere',
      'bobby/novel',
    ]);
    expect(manifest.projects.find(p => p.key === 'bobby/novel')?.title).toBe(
      'Renamed locally'
    );
    expect(engine.status()).toBe('synced');
  });

  it('reports offline instead of syncing when the browser is offline', async () => {
    onLineSpy.mockReturnValue(false);
    engine.initialize();
    await engine.syncNow();

    expect(engine.status()).toBe('offline');
    expect(mirror.syncProject).not.toHaveBeenCalled();
  });
});
