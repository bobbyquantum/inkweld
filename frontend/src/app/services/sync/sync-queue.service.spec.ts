import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  type Element,
  ElementType,
  type Project,
  ProjectsService,
} from '@inkweld/index';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import * as Y from 'yjs';

import { skipTimerWaits } from '../../../testing/skip-timer-waits';
import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { type ProjectCopy } from '../local/copy-plan';
import { DocumentStorageService } from '../local/document-storage.service';
import { LocalProjectDataService } from '../local/local-project-data.service';
import {
  type MediaSyncItem,
  MediaSyncService,
  type MediaSyncState,
} from '../local/media-sync.service';
import { ProjectActivationService } from '../local/project-activation.service';
import { DocumentService } from '../project/document.service';
import { ProjectService } from '../project/project.service';
import {
  type DocumentSyncPlan,
  DocumentSyncPlannerService,
} from './document-sync-planner.service';
import {
  type ProjectSyncStatus,
  type QueuedProject,
  SyncQueueService,
  SyncStage,
} from './sync-queue.service';

const PREFIX = 'srv:abc12345:';

type DocumentsResult = Awaited<
  ReturnType<DocumentService['syncDocumentsToServer']>
>;

const planOf = (plan: Partial<DocumentSyncPlan>): DocumentSyncPlan => ({
  toSync: [],
  skipped: [],
  before: null,
  plannedAt: '2026-12-24T12:00:00.000Z',
  ...plan,
});

/** Resolves once everything stands still: pauses are skipped, see below. */
const settled = (): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, 1000));

describe('SyncQueueService', () => {
  let service: SyncQueueService;

  /** The projects that the server has, by slug */
  let onServer: Map<string, Partial<Project>>;
  /** The trees on this device, by the name of their database */
  let trees: Map<string, Y.Doc>;
  /** Documents that the server doesn't take or give */
  let refused: Set<string>;
  /** What was asked for, one after the other */
  let log: string[];
  const copies = signal<ProjectCopy[]>([]);
  const mediaState = signal<Partial<MediaSyncState>>({});

  const projectsApi = { getProject: vi.fn() };
  const documents = {
    syncElementsToServer: vi.fn<DocumentService['syncElementsToServer']>(),
    syncDocumentsToServer: vi.fn<DocumentService['syncDocumentsToServer']>(),
    syncWorldbuildingToServerBatch:
      vi.fn<DocumentService['syncWorldbuildingToServerBatch']>(),
  };
  const planner = {
    plan: vi.fn<DocumentSyncPlannerService['plan']>(),
    record: vi.fn<DocumentSyncPlannerService['record']>(),
  };
  const media = {
    checkSyncStatus: vi.fn<MediaSyncService['checkSyncStatus']>(),
    downloadAllFromServer: vi.fn<MediaSyncService['downloadAllFromServer']>(),
    getSyncState: () => mediaState,
  };
  const activation = {
    copies,
    isActivated: (key: string) =>
      copies().some(({ projectKey }) => projectKey === key),
    isBeingLeft: (key: string) =>
      copies().some(copy => copy.isArriving && copy.movedFrom === key),
    endDownload: vi.fn<ProjectActivationService['endDownload']>(),
  };
  const localProjectData = {
    removeContent: vi.fn<LocalProjectDataService['removeContent']>(),
  };
  const projects = { keepProject: vi.fn<ProjectService['keepProject']>() };
  const getMode: Mock<SetupService['getMode']> = vi.fn();
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

  /** A project that the server has under this address. */
  function project(id: string, slug = id): QueuedProject {
    onServer.set(slug, { id, slug, username: 'ada' });
    return { id, username: 'ada', slug };
  }

  /** Puts a project on this device. */
  function onDevice(
    { id, slug }: QueuedProject,
    { at = slug, ...copy }: Partial<ProjectCopy> & { at?: string } = {}
  ): void {
    copies.update(others => [
      ...others,
      { projectKey: `ada/${at}`, projectId: id, activatedAt: 'now', ...copy },
    ]);
  }

  /** Stores the tree of a project on this device. */
  function storeTree(
    slug: string,
    elements: Partial<Element>[],
    trashed: Partial<Element>[] = []
  ): void {
    const tree = new Y.Doc();
    tree.getArray('elements').push(elements);
    if (trashed.length > 0) {
      tree.getMap('trash').set(trashed[0].id!, {
        id: trashed[0].id,
        trashedAt: '2026-12-24T12:00:00.000Z',
        parentId: null,
        previousSiblingId: null,
        siblingIndex: 0,
        elements: trashed,
      });
    }
    trees.set(`${PREFIX}ada:${slug}:elements`, tree);
  }

  const chapters = (count: number): Partial<Element>[] =>
    Array.from({ length: count }, (_, index) => ({
      id: `ch-${index + 1}`,
      name: `Chapter ${index + 1}`,
      type: ElementType.Item,
      level: 0,
    }));

  const stageOf = (id: string): SyncStage | undefined =>
    service.getProjectStatus(id)?.stage;

  /** What the server makes of documents: a digest of each that it takes. */
  function answer(ids: string[]): DocumentsResult {
    const success = ids.filter(id => !refused.has(id));
    return {
      success,
      failed: ids.filter(id => refused.has(id)),
      digests: new Map(success.map(id => [id, `digest of ${id}`])),
    };
  }

  /** Holds up what `mock` is asked for next, until `finish` is called. */
  function hold<A extends unknown[], R>(
    mock: Mock<(...args: A) => Promise<R>>
  ): { finish: () => void } {
    const go = mock.getMockImplementation()!;
    let finish = (): void => {};
    const gate = new Promise<void>(resolve => (finish = resolve));
    mock.mockImplementationOnce(async (...args: A) => {
      await gate;
      return go(...args);
    });
    return { finish: () => finish() };
  }

  beforeEach(() => {
    vi.resetAllMocks();
    onServer = new Map();
    trees = new Map();
    refused = new Set();
    log = [];
    copies.set([]);
    mediaState.set({});
    getMode.mockReturnValue('server');

    projectsApi.getProject.mockImplementation((_: string, slug: string) =>
      of(onServer.get(slug) ?? { id: 'unknown' })
    );
    documents.syncElementsToServer.mockImplementation((_, slug) => {
      log.push(`tree of ${slug}`);
      return Promise.resolve();
    });
    documents.syncDocumentsToServer.mockImplementation(ids => {
      log.push(...ids);
      return Promise.resolve(answer(ids));
    });
    documents.syncWorldbuildingToServerBatch.mockImplementation(ids => {
      log.push(...ids);
      return Promise.resolve(answer(ids));
    });
    planner.plan.mockImplementation((_, _slug, documentIds) =>
      Promise.resolve(planOf({ toSync: [...documentIds] }))
    );
    planner.record.mockResolvedValue(undefined);
    media.checkSyncStatus.mockImplementation(key => {
      log.push(`files of ${key}`);
      const { needsDownload = 0 } = mediaState();
      return Promise.resolve({ needsDownload } as MediaSyncState);
    });
    media.downloadAllFromServer.mockResolvedValue(undefined);
    activation.endDownload.mockResolvedValue(undefined);
    localProjectData.removeContent.mockResolvedValue(undefined);
    projects.keepProject.mockResolvedValue(undefined);

    TestBed.configureTestingModule({
      providers: [
        { provide: ProjectsService, useValue: projectsApi },
        { provide: MediaSyncService, useValue: media },
        { provide: DocumentService, useValue: documents },
        { provide: DocumentSyncPlannerService, useValue: planner },
        { provide: ProjectActivationService, useValue: activation },
        { provide: LocalProjectDataService, useValue: localProjectData },
        { provide: ProjectService, useValue: projects },
        { provide: SetupService, useValue: { getMode } },
        { provide: LoggerService, useValue: logger },
        {
          provide: StorageContextService,
          useValue: { getPrefix: () => PREFIX },
        },
        {
          provide: DocumentStorageService,
          useValue: {
            use: (
              name: string,
              doc: Y.Doc,
              work: (stored: { doc: Y.Doc }) => Element[]
            ) => Promise.resolve(work({ doc: trees.get(name) ?? doc })),
          },
        },
      ],
    });
    service = TestBed.inject(SyncQueueService);

    // The service pauses between projects; don't wait for real.
    skipTimerWaits();
  });

  describe('one project', () => {
    it('is synced with its tree, its texts and then its files', async () => {
      storeTree('novel', [
        ...chapters(2),
        { id: 'parts', name: 'Parts', type: ElementType.Folder, level: 0 },
        {
          id: 'mira',
          name: 'Mira',
          type: ElementType.Worldbuilding,
          level: 0,
        },
      ]);

      await service.syncAllProjects([project('novel')]);

      expect(log).toEqual([
        'tree of novel',
        'ada:novel:ch-1',
        'ada:novel:ch-2',
        'worldbuilding:ada:novel:mira',
        'files of ada/novel',
      ]);
      expect(service.getProjectStatus('novel')).toEqual({
        stage: SyncStage.Completed,
      });
      expect(service.overallProgress()).toBe(100);
      expect(service.isSyncing()).toBe(false);
    });

    it('shows what is being synced', async () => {
      storeTree('novel', [
        ...chapters(1),
        { id: 'mira', type: ElementType.Worldbuilding, level: 0 },
      ]);
      const seen: (SyncStage | undefined)[] = [];
      const look = () => {
        seen.push(stageOf('novel'));
        expect(service.isSyncing()).toBe(true);
      };
      const noteFirst = <A extends unknown[], R>(
        mock: Mock<(...args: A) => R>
      ) => {
        const go = mock.getMockImplementation()!;
        mock.mockImplementation((...args: A) => {
          look();
          return go(...args);
        });
      };
      noteFirst(projectsApi.getProject);
      noteFirst(documents.syncElementsToServer);
      noteFirst(documents.syncDocumentsToServer);
      noteFirst(documents.syncWorldbuildingToServerBatch);
      noteFirst(media.checkSyncStatus);

      const sync = service.syncAllProjects([project('novel')]);
      look();
      await sync;

      expect(seen).toEqual([
        SyncStage.Queued,
        SyncStage.Metadata,
        SyncStage.Elements,
        SyncStage.Documents,
        SyncStage.Worldbuilding,
        SyncStage.Media,
      ]);
    });

    it('has no status before it was synced', () => {
      expect(service.getProjectStatus('novel')).toBeUndefined();
      expect(service.overallProgress()).toBe(0);
      expect(service.isSyncing()).toBe(false);
    });

    it('is synced at the address that it has by now', async () => {
      const novel = project('p1', 'new');
      onServer.set('old', { id: 'p2' });
      onDevice(novel);

      await service.syncAllProjects([{ ...novel, slug: 'old' }]);

      expect(documents.syncElementsToServer).toHaveBeenCalledExactlyOnceWith(
        'ada',
        'new'
      );
      expect(stageOf('p1')).toBe(SyncStage.Completed);
    });

    it('is known afterwards as the server has it', async () => {
      const novel = project('novel');
      const answer = { ...onServer.get('novel'), title: 'The Novel' };
      onServer.set('novel', answer);

      await service.syncAllProjects([novel]);

      expect(projects.keepProject).toHaveBeenCalledExactlyOnceWith(answer);
    });

    it('leaves alone another project that is at its address by now', async () => {
      const novel = project('p1', 'novel');
      onServer.set('novel', { id: 'p2' });

      await service.syncAllProjects([novel]);

      expect(projects.keepProject).not.toHaveBeenCalled();
      expect(documents.syncElementsToServer).not.toHaveBeenCalled();
      expect(service.getProjectStatus('p1')).toEqual({
        stage: SyncStage.Failed,
      });
      expect(service.getProjectStatus('p2')).toBeUndefined();
    });

    it('is synced although this device gave it its id', async () => {
      const novel = project('p1', 'novel');

      await service.syncAllProjects([{ ...novel, id: 'local-1' }]);

      expect(stageOf('local-1')).toBe(SyncStage.Completed);
    });

    it('fetches documents three at a time', async () => {
      storeTree('novel', [
        ...chapters(4),
        ...['mira', 'elara', 'thereon', 'marcus'].map(id => ({
          id,
          name: `The name of ${id}`,
          type: ElementType.Worldbuilding,
          level: 0,
        })),
      ]);

      await service.syncAllProjects([project('novel')]);

      expect(documents.syncDocumentsToServer.mock.calls).toEqual([
        [['ada:novel:ch-1', 'ada:novel:ch-2', 'ada:novel:ch-3'], 3],
        [['ada:novel:ch-4'], 3],
      ]);
      const names = new Map(
        ['mira', 'elara', 'thereon', 'marcus'].map(id => [
          `worldbuilding:ada:novel:${id}`,
          `The name of ${id}`,
        ])
      );
      const ids = [...names.keys()];
      expect(documents.syncWorldbuildingToServerBatch.mock.calls).toEqual([
        [ids.slice(0, 3), 3, undefined, undefined, names],
        [ids.slice(3), 3, undefined, undefined, names],
      ]);
    });

    it('fetches only chapters that changed, and notes them as synced', async () => {
      storeTree('novel', chapters(3));
      const plan = planOf({
        toSync: ['ada:novel:ch-2'],
        skipped: ['ada:novel:ch-1', 'ada:novel:ch-3'],
      });
      planner.plan.mockResolvedValue(plan);

      // Kept with the id of the server's project, not only its address
      await service.syncAllProjects([
        { ...project('p1', 'novel'), id: 'local-1' },
      ]);

      expect(planner.plan).toHaveBeenCalledExactlyOnceWith('ada', 'novel', [
        'ada:novel:ch-1',
        'ada:novel:ch-2',
        'ada:novel:ch-3',
      ]);
      expect(documents.syncDocumentsToServer).toHaveBeenCalledExactlyOnceWith(
        ['ada:novel:ch-2'],
        3
      );
      expect(planner.record).toHaveBeenCalledExactlyOnceWith(
        'ada',
        'novel',
        plan,
        new Map([['ada:novel:ch-2', 'digest of ada:novel:ch-2']]),
        'p1'
      );
      expect(stageOf('local-1')).toBe(SyncStage.Completed);
    });

    it('is through when no chapter changed', async () => {
      storeTree('novel', chapters(3));
      planner.plan.mockResolvedValue(
        planOf({
          skipped: ['ada:novel:ch-1', 'ada:novel:ch-2', 'ada:novel:ch-3'],
        })
      );

      await service.syncAllProjects([project('novel')]);

      expect(documents.syncDocumentsToServer).not.toHaveBeenCalled();
      expect(stageOf('novel')).toBe(SyncStage.Completed);
    });

    it.each([
      ['an editor', true, ['ada:novel:ch-1', 'ada:novel:cut']],
      ['a viewer', false, ['ada:novel:ch-1']],
    ])(
      'is fetched for %s with what they can restore from the Trash',
      async (_, canWrite, expected) => {
        storeTree('novel', chapters(1), [
          {
            id: 'cut',
            name: 'Cut',
            type: ElementType.Item,
            level: 0,
            parentId: null,
          },
        ]);
        const novel = project('novel');
        onServer.set('novel', {
          id: 'novel',
          access: { canWrite } as Project['access'],
        });

        await service.syncAllProjects([novel]);

        expect(documents.syncDocumentsToServer.mock.calls[0][0]).toEqual(
          expected
        );
      }
    );
  });

  describe('a project that could not be synced', () => {
    it('has failed for the reason of a step that broke off', async () => {
      documents.syncElementsToServer.mockRejectedValue(
        new Error('Sync timeout for the tree')
      );

      await service.syncAllProjects([project('novel')]);

      expect(service.getProjectStatus('novel')).toEqual({
        stage: SyncStage.Failed,
        error: 'Sync timeout for the tree',
      });
      expect(media.checkSyncStatus).not.toHaveBeenCalled();
    });

    it('keeps to itself why the server refused the connection', async () => {
      const denial = new Error(
        'WebSocket authentication denied: other-project'
      );
      documents.syncElementsToServer.mockRejectedValue(denial);

      await service.syncAllProjects([project('novel')]);

      expect(service.getProjectStatus('novel')).toEqual({
        stage: SyncStage.Failed,
        error: undefined,
      });
      expect(logger.error).toHaveBeenCalledWith(
        'SyncQueueService',
        'Failed to sync project: ada/novel',
        denial
      );
    });

    it.each([
      [{ message: 'Project is archived' }, 'Project is archived'],
      [{ error: 'Forbidden' }, 'Forbidden'],
      [null, undefined],
    ])(
      'gives the reason in a server answer of %j as %j',
      async (body, reason) => {
        projectsApi.getProject.mockReturnValue(
          throwError(() => new HttpErrorResponse({ status: 500, error: body }))
        );

        await service.syncAllProjects([project('novel')]);

        expect(service.getProjectStatus('novel')).toEqual({
          stage: SyncStage.Failed,
          error: reason,
        });
      }
    );

    it('does not hold up the next one', async () => {
      const [first, second] = [project('first'), project('second')];
      documents.syncElementsToServer.mockRejectedValueOnce(new Error('No'));

      await service.syncAllProjects([first, second]);

      expect(stageOf('first')).toBe(SyncStage.Failed);
      expect(stageOf('second')).toBe(SyncStage.Completed);
      expect(service.overallProgress()).toBe(100);
    });
  });

  describe('a project that lacks something after its sync', () => {
    beforeEach(() => {
      storeTree('novel', [
        ...chapters(4),
        { id: 'mira', type: ElementType.Worldbuilding, level: 0 },
        { id: 'elara', type: ElementType.Worldbuilding, level: 0 },
      ]);
    });

    const lacks = (
      documentCount: number,
      files: number | null
    ): ProjectSyncStatus => ({
      stage: SyncStage.Failed,
      unsynced: { documents: documentCount, files },
    });

    it('says how many chapters and entries are missing', async () => {
      refused.add('ada:novel:ch-2').add('ada:novel:ch-4');
      refused.add('worldbuilding:ada:novel:mira');

      await service.syncAllProjects([project('novel')]);

      expect(service.getProjectStatus('novel')).toEqual(lacks(3, 0));
      // The others are here
      expect(planner.record.mock.calls[0][3]).toEqual(
        new Map([
          ['ada:novel:ch-1', 'digest of ada:novel:ch-1'],
          ['ada:novel:ch-3', 'digest of ada:novel:ch-3'],
        ])
      );
      expect(log).toContain('worldbuilding:ada:novel:elara');
      expect(log).toContain('files of ada/novel');
    });

    it('counts a chapter that was skipped without a word', async () => {
      // What the document service does once nobody is signed in any more
      documents.syncDocumentsToServer.mockImplementation(ids =>
        Promise.resolve({ success: ids, failed: [], digests: new Map() })
      );

      await service.syncAllProjects([project('novel')]);

      expect(service.getProjectStatus('novel')).toEqual(lacks(4, 0));
    });

    it('says how many files are missing', async () => {
      const item = (mediaId: string, status: MediaSyncItem['status']) =>
        ({ mediaId, status }) as MediaSyncItem;
      mediaState.set({
        needsDownload: 3,
        items: [
          item('here', 'synced'),
          item('only-here', 'local-only'),
          item('map', 'server-only'),
          item('portrait', 'server-only'),
        ],
      });
      media.downloadAllFromServer.mockRejectedValue(new Error('No room'));

      await service.syncAllProjects([project('novel')]);

      expect(service.getProjectStatus('novel')).toEqual(lacks(0, 2));
    });

    it('says when nobody knows which files are missing', async () => {
      media.checkSyncStatus.mockRejectedValue(new Error('No answer'));

      await service.syncAllProjects([project('novel')]);

      expect(service.getProjectStatus('novel')).toEqual(lacks(0, null));
      expect(media.downloadAllFromServer).not.toHaveBeenCalled();
    });

    it('is not asked for more once the connection is lost', async () => {
      const online = vi.spyOn(navigator, 'onLine', 'get');
      online.mockReturnValue(true);
      const first = hold(documents.syncDocumentsToServer);

      const sync = service.syncAllProjects([project('novel')]);
      await settled();
      online.mockReturnValue(false);
      first.finish();
      await sync;

      expect(documents.syncDocumentsToServer).toHaveBeenCalledOnce();
      expect(documents.syncWorldbuildingToServerBatch).not.toHaveBeenCalled();
      expect(service.getProjectStatus('novel')).toEqual(lacks(3, 0));
    });
  });

  describe('files', () => {
    it('are downloaded when some are only on the server', async () => {
      mediaState.set({ needsDownload: 3 });

      await service.syncAllProjects([project('novel')]);

      expect(media.downloadAllFromServer).toHaveBeenCalledExactlyOnceWith(
        'ada/novel',
        expect.any(Function)
      );
      expect(stageOf('novel')).toBe(SyncStage.Completed);
    });

    it('are left alone when all of them are here', async () => {
      await service.syncAllProjects([project('novel')]);

      expect(media.downloadAllFromServer).not.toHaveBeenCalled();
    });

    it('are wanted until somebody cancels the sync', async () => {
      mediaState.set({ needsDownload: 3 });
      const download = hold(media.downloadAllFromServer);

      const sync = service.syncAllProjects([project('novel')]);
      await settled();
      const isWanted = media.downloadAllFromServer.mock.calls[0][1]!;
      expect(isWanted()).toBe(true);
      service.cancelSync();

      expect(isWanted()).toBe(false);
      download.finish();
      await sync;
      expect(service.getProjectStatus('novel')?.isCancelled).toBe(true);
    });
  });

  describe('several projects', () => {
    it('are synced one after the other', async () => {
      const first = hold(documents.syncElementsToServer);

      const sync = service.syncAllProjects([
        project('first'),
        project('second'),
      ]);
      await settled();
      expect(stageOf('first')).toBe(SyncStage.Elements);
      expect(stageOf('second')).toBe(SyncStage.Queued);
      expect(service.overallProgress()).toBe(0);
      first.finish();
      await sync;

      expect(log).toEqual([
        'tree of first',
        'files of ada/first',
        'tree of second',
        'files of ada/second',
      ]);
    });

    it('can be added while others are synced', async () => {
      const first = hold(documents.syncElementsToServer);
      const sync = service.syncAllProjects([project('first')]);
      await settled();

      const later = service.syncAllProjects([project('second')]);
      expect(stageOf('second')).toBe(SyncStage.Queued);
      first.finish();
      await later;

      expect(stageOf('first')).toBe(SyncStage.Completed);
      expect(stageOf('second')).toBe(SyncStage.Completed);
      await sync;
    });

    it('count as half done when one of two is through', async () => {
      const first = hold(documents.syncElementsToServer);
      void service.syncAllProjects([project('first'), project('second')]);
      const second = hold(documents.syncElementsToServer);
      await settled();
      first.finish();
      await settled();

      expect(service.overallProgress()).toBe(50);
      second.finish();
      await settled();
      expect(service.overallProgress()).toBe(100);
    });

    it('are not added twice', async () => {
      const first = hold(documents.syncElementsToServer);
      const both = [project('first'), project('second')];
      const sync = service.syncAllProjects(both);
      await settled();

      let isOver = false;
      const again = service.syncAllProjects(both).then(() => (isOver = true));
      await settled();
      // It resolves when they are through all the same
      expect(isOver).toBe(false);
      first.finish();
      await Promise.all([sync, again]);

      expect(documents.syncElementsToServer).toHaveBeenCalledTimes(2);
    });

    it('can be synced again once all are through', async () => {
      const novel = project('novel');
      await service.syncAllProjects([novel]);
      // At the same moment
      await service.syncAllProjects([novel]);

      expect(documents.syncElementsToServer).toHaveBeenCalledTimes(2);
    });

    it('show what became of them until something new begins', async () => {
      const [first, second] = [project('first'), project('second')];
      await service.syncAllProjects([first]);

      await service.syncAllProjects([]);
      expect(stageOf('first')).toBe(SyncStage.Completed);

      await service.syncAllProjects([second]);
      expect(stageOf('first')).toBeUndefined();
      expect(stageOf('second')).toBe(SyncStage.Completed);
    });

    it('go on saying what they lack while others are synced', async () => {
      const [first, second] = [project('first'), project('second')];
      storeTree('first', chapters(2));
      refused.add('ada:first:ch-2');
      await service.syncAllProjects([first]);
      const lacking = {
        stage: SyncStage.Failed,
        unsynced: { documents: 1, files: 0 },
      };
      expect(service.getProjectStatus('first')).toEqual(lacking);

      const later = hold(documents.syncElementsToServer);
      const sync = service.syncAllProjects([second]);
      await settled();
      expect(service.getProjectStatus('first')).toEqual(lacking);
      // It isn't part of what is synced now
      expect(service.overallProgress()).toBe(0);
      later.finish();
      await sync;
      expect(service.getProjectStatus('first')).toEqual(lacking);

      refused.clear();
      await service.syncAllProjects([first]);
      expect(stageOf('first')).toBe(SyncStage.Completed);
      await service.syncAllProjects([second]);
      expect(stageOf('first')).toBeUndefined();
    });

    it('are shown once when one is synced again beside another', async () => {
      const [first, second] = [project('first'), project('second')];
      const other = hold(documents.syncElementsToServer);
      const sync = service.syncAllProjects([second, first]);
      await settled();
      const own = hold(documents.syncElementsToServer);
      other.finish();
      await settled();

      // The second one is through, and is asked for anew
      const again = service.syncAllProjects([second]);
      expect(stageOf('second')).toBe(SyncStage.Queued);
      expect(service.overallProgress()).toBe(0);
      own.finish();
      await Promise.all([sync, again]);

      expect(stageOf('second')).toBe(SyncStage.Completed);
      expect(service.overallProgress()).toBe(100);
    });
  });

  describe('cancelling', () => {
    it('stops before the next documents', async () => {
      storeTree('first', [
        ...chapters(7),
        { id: 'mira', type: ElementType.Worldbuilding, level: 0 },
      ]);
      const batch = hold(documents.syncDocumentsToServer);
      const [first, second] = [project('first'), project('second')];
      onDevice(first);

      const sync = service.syncAllProjects([first, second]);
      await settled();
      service.cancelSync();

      expect(service.isSyncing()).toBe(false);
      const cancelled = { stage: SyncStage.Failed, isCancelled: true };
      expect(service.getProjectStatus('first')).toEqual(cancelled);
      expect(service.getProjectStatus('second')).toEqual(cancelled);

      batch.finish();
      await sync;
      expect(documents.syncDocumentsToServer).toHaveBeenCalledOnce();
      expect(documents.syncWorldbuildingToServerBatch).not.toHaveBeenCalled();
      expect(media.checkSyncStatus).not.toHaveBeenCalled();
      expect(documents.syncElementsToServer).toHaveBeenCalledOnce();
      expect(service.getProjectStatus('first')).toEqual(cancelled);
      // What has arrived needn't be fetched again
      expect(planner.record.mock.calls[0][3].size).toBe(3);
      expect(localProjectData.removeContent).not.toHaveBeenCalled();
    });

    it('lets the next sync begin only after that', async () => {
      const first = hold(documents.syncElementsToServer);
      const novel = project('novel');
      const sync = service.syncAllProjects([novel]);
      await settled();
      service.cancelSync();

      const again = service.syncAllProjects([novel]);
      await settled();
      expect(documents.syncElementsToServer).toHaveBeenCalledOnce();
      expect(stageOf('novel')).toBe(SyncStage.Queued);
      expect(service.overallProgress()).toBe(0);

      first.finish();
      await Promise.all([sync, again]);
      expect(documents.syncElementsToServer).toHaveBeenCalledTimes(2);
      expect(media.checkSyncStatus).toHaveBeenCalledOnce();
      expect(stageOf('novel')).toBe(SyncStage.Completed);
      expect(service.overallProgress()).toBe(100);
    });

    it('removes nothing of a project that it knows no copy of', async () => {
      const tree = hold(documents.syncElementsToServer);
      const sync = service.syncAllProjects([project('novel')]);
      await settled();

      service.cancelSync();
      tree.finish();
      await sync;

      expect(documents.syncElementsToServer).toHaveBeenCalledOnce();
      expect(localProjectData.removeContent).not.toHaveBeenCalled();
    });

    it('is forgotten when something new begins', async () => {
      const [first, second] = [project('first'), project('second')];
      const sync = service.syncAllProjects([first]);
      service.cancelSync();

      const later = service.syncAllProjects([second]);

      expect(stageOf('first')).toBeUndefined();
      await Promise.all([sync, later]);
    });

    it('gives up downloads, or the next start would go on with them', async () => {
      const novel = project('p1', 'new');
      onDevice(novel, { incompleteSince: 'today' });
      void service.syncAllProjects([{ ...novel, slug: 'old' }]);

      service.cancelSync();
      await settled();

      expect(activation.endDownload).toHaveBeenCalledExactlyOnceWith(
        'ada/new',
        'today'
      );
    });

    it('does nothing when nothing is synced', async () => {
      await service.syncAllProjects([project('novel')]);
      activation.endDownload.mockClear();

      service.cancelSync();

      expect(stageOf('novel')).toBe(SyncStage.Completed);
      expect(activation.endDownload).not.toHaveBeenCalled();
    });
  });

  describe('a download', () => {
    it('has ended when nothing is missing', async () => {
      const novel = project('novel');
      onDevice(novel, { incompleteSince: 'today' });

      await service.syncAllProjects([novel]);

      expect(activation.endDownload).toHaveBeenCalledExactlyOnceWith(
        'ada/novel',
        'today'
      );
    });

    it('that is asked for during a sync does not end with it', async () => {
      const novel = project('novel');
      onDevice(novel);
      media.checkSyncStatus.mockImplementation(() => {
        copies.update(all =>
          all.map(copy => ({ ...copy, incompleteSince: 'now' }))
        );
        return Promise.resolve({ needsDownload: 0 } as never);
      });

      await service.syncAllProjects([novel]);

      expect(stageOf('novel')).toBe(SyncStage.Completed);
      expect(activation.endDownload).toHaveBeenCalledExactlyOnceWith(
        'ada/novel',
        undefined
      );
    });

    it('goes on another time when something is', async () => {
      storeTree('novel', chapters(2));
      refused.add('ada:novel:ch-2');
      const novel = project('novel');
      onDevice(novel, { incompleteSince: 'today' });

      await service.syncAllProjects([novel]);

      expect(activation.endDownload).not.toHaveBeenCalled();
    });
  });

  describe('a project that leaves this device', () => {
    it('is not synced when its turn comes', async () => {
      const [first, second] = [project('first'), project('second')];
      onDevice(first);
      onDevice(second);
      const tree = hold(documents.syncElementsToServer);
      const sync = service.syncAllProjects([first, second]);
      await settled();

      copies.update(all => all.filter(copy => copy.projectId !== 'second'));
      expect(service.getProjectStatus('second')).toBeUndefined();
      tree.finish();
      await sync;

      expect(log).not.toContain('tree of second');
      expect(stageOf('first')).toBe(SyncStage.Completed);
      expect(localProjectData.removeContent).not.toHaveBeenCalled();
    });

    it('is not fetched any further, and what came too late is removed', async () => {
      storeTree('novel', chapters(4));
      const novel = project('novel');
      onDevice(novel);
      const batch = hold(documents.syncDocumentsToServer);
      const sync = service.syncAllProjects([novel]);
      await settled();

      copies.set([]);
      expect(service.getProjectStatus('novel')).toBeUndefined();
      expect(service.isSyncing()).toBe(false);
      expect(localProjectData.removeContent).not.toHaveBeenCalled();
      batch.finish();
      await sync;

      expect(documents.syncDocumentsToServer).toHaveBeenCalledOnce();
      expect(planner.record).not.toHaveBeenCalled();
      expect(media.checkSyncStatus).not.toHaveBeenCalled();
      expect(localProjectData.removeContent).toHaveBeenCalledExactlyOnceWith(
        'ada',
        'novel'
      );
      expect(service.getProjectStatus('novel')).toBeUndefined();
    });

    it.each<[string, ProjectCopy]>([
      [
        'another project has its address',
        { projectKey: 'ada/novel', projectId: 'p2', activatedAt: 'later' },
      ],
      [
        'its copy is being set aside',
        {
          projectKey: 'ada/~p1',
          projectId: 'p1',
          activatedAt: 'later',
          aside: { projectKey: 'ada/novel', title: 'Novel', reason: 'deleted' },
          movedFrom: 'ada/novel',
          isArriving: true,
        },
      ],
    ])('leaves its address alone when %s', async (_, copy) => {
      const novel = project('p1', 'novel');
      onDevice(novel);
      const tree = hold(documents.syncElementsToServer);
      const sync = service.syncAllProjects([novel]);
      await settled();

      copies.set([copy]);
      tree.finish();
      await sync;

      expect(localProjectData.removeContent).not.toHaveBeenCalled();
      expect(projectsApi.getProject).toHaveBeenCalledOnce();
    });

    it('is synced at its new address when it moved while it waited', async () => {
      const [first, second] = [project('first'), project('p2', 'old')];
      onDevice(first);
      onDevice(second);
      const tree = hold(documents.syncElementsToServer);
      const sync = service.syncAllProjects([first, second]);
      await settled();

      onServer.set('new', { id: 'p2' });
      copies.update(all => all.filter(copy => copy.projectId !== 'p2'));
      onDevice(second, { at: 'new', activatedAt: 'later' });
      expect(stageOf('p2')).toBe(SyncStage.Queued);
      tree.finish();
      await sync;

      expect(documents.syncElementsToServer.mock.calls).toEqual([
        ['ada', 'first'],
        ['ada', 'new'],
      ]);
      expect(stageOf('p2')).toBe(SyncStage.Completed);
    });

    it('leaves nothing either when it had come while it waited', async () => {
      const [first, second] = [project('first'), project('second')];
      onDevice(first);
      const tree = hold(documents.syncElementsToServer);
      const sync = service.syncAllProjects([first, second]);
      await settled();
      onDevice(second);
      const later = hold(documents.syncElementsToServer);
      tree.finish();
      await vi.waitFor(() => {
        expect(stageOf('second')).toBe(SyncStage.Elements);
      });

      copies.update(all => all.filter(copy => copy.projectId !== 'second'));
      later.finish();
      await sync;

      expect(localProjectData.removeContent).toHaveBeenCalledExactlyOnceWith(
        'ada',
        'second'
      );
    });

    it('is synced again at its new address when it only moved', async () => {
      const novel = project('p1', 'old');
      onDevice(novel);
      const tree = hold(documents.syncElementsToServer);
      const sync = service.syncAllProjects([novel]);
      await settled();

      onServer.set('new', { id: 'p1' });
      copies.set([]);
      onDevice(novel, { at: 'new', activatedAt: 'later' });
      tree.finish();
      await sync;

      expect(documents.syncElementsToServer.mock.calls).toEqual([
        ['ada', 'old'],
        ['ada', 'new'],
      ]);
      expect(stageOf('p1')).toBe(SyncStage.Completed);
      expect(localProjectData.removeContent).not.toHaveBeenCalled();
    });

    it('is synced once more when it was downloaded again', async () => {
      const novel = project('novel');
      onDevice(novel);
      const tree = hold(documents.syncElementsToServer);
      const sync = service.syncAllProjects([novel]);
      await settled();

      copies.set([]);
      onDevice(novel, { activatedAt: 'later' });
      void service.syncAllProjects([novel]);
      expect(stageOf('novel')).toBe(SyncStage.Queued);
      tree.finish();
      await sync;

      expect(documents.syncElementsToServer).toHaveBeenCalledTimes(2);
      expect(media.checkSyncStatus).toHaveBeenCalledOnce();
      expect(stageOf('novel')).toBe(SyncStage.Completed);
    });

    it('stays cancelled when it moves after that', async () => {
      const novel = project('p1', 'old');
      onDevice(novel);
      const tree = hold(documents.syncElementsToServer);
      const sync = service.syncAllProjects([novel]);
      await settled();

      service.cancelSync();
      copies.set([]);
      onDevice(novel, { at: 'new', activatedAt: 'later' });
      tree.finish();
      await sync;

      expect(documents.syncElementsToServer).toHaveBeenCalledOnce();
    });
  });

  describe('nothing is synced', () => {
    it.each(['local', 'cloud'] as const)('in a %s profile', async mode => {
      getMode.mockReturnValue(mode);

      await service.syncAllProjects([project('novel')]);

      expect(projectsApi.getProject).not.toHaveBeenCalled();
      expect(service.getProjectStatus('novel')).toBeUndefined();
    });

    it('without a connection', async () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

      await service.syncAllProjects([project('novel')]);

      expect(projectsApi.getProject).not.toHaveBeenCalled();
      expect(service.getProjectStatus('novel')).toBeUndefined();
    });
  });
});
