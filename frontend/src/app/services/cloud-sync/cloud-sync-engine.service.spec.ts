import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Project } from '@inkweld/index';
import {
  CLOUD_MANIFEST_PATH,
  type CloudManifest,
  createCloudManifest,
  parseCloudManifest,
} from '@models/cloud-manifest';
import { LoggerService } from '@services/core/logger.service';
import { SetupService } from '@services/core/setup.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { LocalProjectService } from '@services/local/local-project.service';
import { LocalProjectElementsService } from '@services/local/local-project-elements.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { ProjectActivationService } from '@services/local/project-activation.service';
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
import * as Y from 'yjs';

import {
  CLIENT_PROTOCOL_VERSION,
  onSyncVersionMismatch,
} from '../core/sync-protocol';
import {
  CloudProjectMirrorService,
  type ProjectSyncSummary,
} from './cloud-project-mirror.service';
import { CloudSyncConnectService } from './cloud-sync-connect.service';
import { CloudSyncEngineService } from './cloud-sync-engine.service';
import { CLOUD_SYNC_PROTOCOL_PATH } from './cloud-sync-protocol';
import { CloudSyncStateService } from './cloud-sync-state.service';
import { GoogleDriveAuthService } from './google-drive/google-drive-auth.service';
import {
  RemoteAuthError,
  type RemoteFileInfo,
  RemoteRateLimitError,
  RemoteReauthRequiredError,
  type RemoteStore,
} from './remote-store.interface';
import { InMemoryRemoteStore } from './testing/in-memory-remote-store';

describe('CloudSyncEngineService', () => {
  let engine: CloudSyncEngineService;
  let store: InMemoryRemoteStore;
  let mode: 'local' | 'cloud' | 'server';
  let hasCredentials: boolean;
  let projects: ReturnType<typeof signal<Project[]>>;
  let currentProject: ReturnType<typeof signal<Project | undefined>>;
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
        files?: unknown
      ) => Promise<ProjectSyncSummary>
    >;
    indexFiles: (list: RemoteFileInfo[]) => Map<string, RemoteFileInfo>;
    pullCover: ReturnType<typeof vi.fn>;
    deleteRemoteProject: Mock<(store: RemoteStore) => Promise<void>>;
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
    importProjects: ReturnType<typeof vi.fn>;
    deleteProject: ReturnType<typeof vi.fn>;
  };
  let media: { deleteProjectMedia: ReturnType<typeof vi.fn> };
  let activation: {
    isActivated: ReturnType<typeof vi.fn>;
    deactivate: ReturnType<typeof vi.fn>;
  };
  let projectSync: {
    getAllTombstones: Mock<() => Promise<typeof tombstones>>;
    removeTombstone: ReturnType<typeof vi.fn>;
  };
  let state: { deleteByPrefix: ReturnType<typeof vi.fn> };
  let activeConfigId: string;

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
    activated = new Set(['bobby/novel']);
    tombstones = [];
    localEdit$ = new Subject<string>();
    wbEdit$ = new Subject<string>();
    elementsDoc = new Y.Doc();

    mirror = {
      syncProject: vi.fn((_s, username: string, slug: string) =>
        Promise.resolve(summaryFor(`${username}/${slug}`))
      ),
      indexFiles: list => new Map(list.map(f => [f.path, f])),
      pullCover: vi.fn().mockResolvedValue(true),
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
      importProjects: vi.fn((imported: Project[]) =>
        projects.update(list => [...list, ...imported])
      ),
      deleteProject: vi.fn((_u: string, slug: string) =>
        projects.update(list => list.filter(p => p.slug !== slug))
      ),
    };
    media = { deleteProjectMedia: vi.fn().mockResolvedValue(undefined) };
    activation = {
      isActivated: vi.fn((key: string) => activated.has(key)),
      deactivate: vi.fn().mockResolvedValue(undefined),
    };
    projectSync = {
      getAllTombstones: vi.fn(() => Promise.resolve(tombstones)),
      removeTombstone: vi.fn().mockResolvedValue(undefined),
    };
    state = { deleteByPrefix: vi.fn().mockResolvedValue(undefined) };

    TestBed.configureTestingModule({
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
        { provide: CloudSyncStateService, useValue: state },
        { provide: LocalProjectService, useValue: localProjects },
        {
          provide: LocalProjectElementsService,
          useValue: {
            getYjsDocument: vi.fn().mockResolvedValue(elementsDoc),
            closeConnection: vi.fn().mockResolvedValue(undefined),
          },
        },
        { provide: LocalStorageService, useValue: media },
        { provide: ProjectActivationService, useValue: activation },
        { provide: ProjectSyncService, useValue: projectSync },
        { provide: ProjectStateService, useValue: { project: currentProject } },
        { provide: LiveDocumentRegistryService, useValue: { localEdit$ } },
        {
          provide: WorldbuildingService,
          useValue: {
            localEdit$: wbEdit$,
            closeProject: vi.fn().mockResolvedValue(undefined),
          },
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
      expect.any(Map)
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
    expect(media.deleteProjectMedia).toHaveBeenCalledWith('bobby/gone');
    expect(activation.deactivate).toHaveBeenCalledWith('bobby/gone');
    expect(state.deleteByPrefix).toHaveBeenCalledWith('/projects/bobby/gone/');
    expect(mirror.syncProject.mock.calls.map(c => c[2])).not.toContain('gone');
    // Or the documents kept in memory would answer when it comes back
    expect(
      TestBed.inject(LocalProjectElementsService).closeConnection
    ).toHaveBeenCalledWith('bobby', 'gone');
    expect(
      TestBed.inject(WorldbuildingService).closeProject
    ).toHaveBeenCalledWith('bobby', 'gone');
  });

  it('forgets what it synced for a project removed from this device', async () => {
    await engine.forgetProject('bobby', 'novel');

    expect(state.deleteByPrefix).toHaveBeenCalledWith('/projects/bobby/novel/');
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
      'novel'
    );
    expect(engine.pendingProjects().size).toBe(0);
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
      'novel'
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
    store.seed(
      CLOUD_SYNC_PROTOCOL_PATH,
      JSON.stringify({ protocol: CLIENT_PROTOCOL_VERSION })
    );
    await engine.syncNow();
    expect(engine.folderOutdated()).toBe(false);
    expect(engine.status()).toBe('synced');
  });

  it('leaves no protocol message behind when a later check passes but the pass fails', async () => {
    store.seed(CLOUD_SYNC_PROTOCOL_PATH, JSON.stringify({ protocol: 999 }));
    engine.initialize({ runStartupPass: false });
    await engine.syncNow();
    expect(engine.folderOutdated()).toBe(true);

    store.seed(
      CLOUD_SYNC_PROTOCOL_PATH,
      JSON.stringify({ protocol: CLIENT_PROTOCOL_VERSION })
    );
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
    mirror.syncProject.mockRejectedValue(new Error('rate limited'));
    engine.initialize();
    await engine.syncNow();

    expect(engine.status()).toBe('error');
    expect(engine.lastError()).toBe('rate limited');
    expect(connect.disconnect).not.toHaveBeenCalled();
  });

  it('says whether a project went through', async () => {
    expect(await engine.syncProject('bobby/novel')).toBe(false);

    engine.initialize({ runStartupPass: false });
    expect(await engine.syncProject('bobby/novel')).toBe(true);

    // Calls for a pause aren't an error for the status, but nothing is saved.
    mirror.syncProject.mockRejectedValueOnce(new RemoteRateLimitError(60_000));
    expect(await engine.syncProject('bobby/novel')).toBe(false);
    expect(engine.status()).toBe('synced');

    // Without its entry in the manifest no other device finds the project.
    vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('folder full'));
    mirror.syncProject.mockResolvedValueOnce({
      ...summaryFor('bobby/novel'),
      updatedAt: '2026-01-03T00:00:00.000Z',
    });
    expect(await engine.syncProject('bobby/novel')).toBe(false);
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
