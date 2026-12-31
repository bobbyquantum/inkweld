import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element, ElementType, type Project } from '@inkweld/index';
import { TRASH_MAP_KEY } from '@models/trash';
import { LoggerService } from '@services/core/logger.service';
import { DocumentStorageService } from '@services/local/document-storage.service';
import { LocalProjectService } from '@services/local/local-project.service';
import { LocalProjectDataService } from '@services/local/local-project-data.service';
import {
  LocalSnapshotService,
  type StoredSnapshot,
} from '@services/local/local-snapshot.service';
import {
  LocalStorageService,
  type MediaInfo,
} from '@services/local/local-storage.service';
import { ProjectCopiesService } from '@services/local/project-copies.service';
import { AUTO_SNAPSHOT_NAME_PREFIX } from '@services/project/auto-snapshot.service';
import { yjsStateDigest } from '@utils/yjs-state-digest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { CloudCopiesService } from './cloud-copies.service';
import {
  documentPath,
  elementsPath,
  savedFilesPath,
  worldbuildingPath,
} from './cloud-sync-layout';
import {
  type CloudFileRecord,
  CloudSyncStateService,
} from './cloud-sync-state.service';
import { type AcquiredDoc, YDocAccessService } from './ydoc-access.service';

describe('CloudCopiesService', () => {
  const NOVEL = 'ada/novel';
  const ASIDE = 'ada/~local-1';
  const novel = {
    id: 'local-1',
    username: 'ada',
    slug: 'novel',
    title: 'The Novel',
    description: 'A long one',
  } as Project;

  /** The documents of this device, by their ids */
  let docs: Map<string, Y.Doc>;
  let records: Map<string, Partial<CloudFileRecord>>;
  let media: string[];
  let versions: Pick<StoredSnapshot, 'id' | 'name'>[];
  let service: CloudCopiesService;

  const moveListed = vi.fn<ProjectCopiesService['moveListed']>();
  const removeListed = vi.fn<ProjectCopiesService['removeListed']>();
  const getProject = vi.fn<LocalProjectService['getProject']>();
  const hasContent = vi.fn<LocalProjectDataService['hasContent']>();
  const storeAll = vi.fn<DocumentStorageService['storeAll']>();
  const release = vi.fn<AcquiredDoc['release']>();
  const warn = vi.fn<LoggerService['warn']>();

  const TREE = 'ada:novel:elements';
  const CHAPTER = 'ada:novel:chapter';
  const DELETED = 'ada:novel:deleted';
  const HERO = 'worldbuilding:ada:novel:hero';

  function acquire(id: string): Promise<AcquiredDoc> {
    const doc = docs.get(id) ?? new Y.Doc();
    return Promise.resolve({ doc, release } as unknown as AcquiredDoc);
  }

  /** Something is written in a document of this device. */
  function write(id: string): void {
    const doc = docs.get(id) ?? new Y.Doc();
    docs.set(id, doc);
    doc.getText('text').insert(0, 'More. ');
  }

  /** The cloud gets a document as it is here. */
  function sync(id: string, path: string): void {
    records.set(path, { path, snapshotDigest: yjsStateDigest(docs.get(id)!) });
  }

  const element = (id: string, type: ElementType) =>
    ({ id, type, name: id }) as Element;

  beforeEach(() => {
    vi.resetAllMocks();
    moveListed.mockResolvedValue(undefined);
    removeListed.mockResolvedValue(undefined);
    getProject.mockReturnValue(null);
    hasContent.mockResolvedValue(false);
    storeAll.mockResolvedValue(undefined);
    release.mockResolvedValue(undefined);

    docs = new Map();
    records = new Map();
    [TREE, CHAPTER, DELETED, HERO].forEach(write);
    const tree = docs.get(TREE)!;
    tree
      .getArray('elements')
      .push([
        element('part', ElementType.Folder),
        element('chapter', ElementType.Item),
        element('never-opened', ElementType.Item),
        element('hero', ElementType.Worldbuilding),
        element('map', ElementType.Canvas),
      ]);
    tree.getMap(TRASH_MAP_KEY).set('deleted', {
      id: 'deleted',
      trashedAt: '2026-12-01T00:00:00.000Z',
      parentId: null,
      previousSiblingId: null,
      siblingIndex: 0,
      elements: [
        { ...element('deleted', ElementType.Item), level: 0, parentId: null },
      ],
    });
    sync(TREE, elementsPath('ada', 'novel'));
    sync(CHAPTER, documentPath('ada', 'novel', 'chapter'));
    sync(DELETED, documentPath('ada', 'novel', 'deleted'));
    sync(HERO, worldbuildingPath('ada', 'novel', 'hero'));
    media = ['picture'];
    versions = [{ id: `${NOVEL}:chapter:draft`, name: 'Draft' }];
    records.set(savedFilesPath('ada', 'novel'), {
      savedIds: ['picture', 'draft', 'elsewhere'],
    });

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: YDocAccessService,
          useValue: {
            acquireElements: () => acquire(TREE),
            acquireDocument: acquire,
            acquireWorldbuilding: (
              ...args: [string, string, Element, string]
            ) => acquire(args[3]),
            documentExists: (id: string) => Promise.resolve(docs.has(id)),
            worldbuildingExists: (id: string) => Promise.resolve(docs.has(id)),
          },
        },
        {
          provide: CloudSyncStateService,
          useValue: {
            get: (path: string) => Promise.resolve(records.get(path) ?? null),
          },
        },
        {
          provide: LocalStorageService,
          useValue: {
            listMedia: () =>
              Promise.resolve(media.map(mediaId => ({ mediaId }) as MediaInfo)),
          },
        },
        {
          provide: LocalSnapshotService,
          useValue: {
            listIdsForProject: () => Promise.resolve(versions.map(v => v.id)),
            getSnapshotById: (id: string) =>
              Promise.resolve(versions.find(v => v.id === id)),
          },
        },
        { provide: DocumentStorageService, useValue: { storeAll } },
        { provide: LocalProjectDataService, useValue: { hasContent } },
        { provide: LocalProjectService, useValue: { getProject } },
        {
          provide: ProjectCopiesService,
          useValue: { moveListed, removeListed },
        },
        { provide: LoggerService, useValue: { warn } },
      ],
    });
    service = TestBed.inject(CloudCopiesService);
  });

  const asideFor = (reason: 'deleted' | 'replaced') => ({
    projectKey: NOVEL,
    title: 'The Novel',
    description: 'A long one',
    reason,
  });

  describe('a project that was deleted on another device', () => {
    it('goes from this one when the cloud had all of it', async () => {
      await service.leave(novel);

      expect(removeListed).toHaveBeenCalledExactlyOnceWith(novel, {
        aside: asideFor('deleted'),
        mayGo: expect.any(Function) as () => Promise<boolean>,
      });
      expect(moveListed).not.toHaveBeenCalled();
      // The tree, two chapters and the hero
      expect(release).toHaveBeenCalledTimes(4);
    });

    describe('is looked at again once its page is closed', () => {
      const mayGo = async () => {
        await service.leave(novel);
        return removeListed.mock.calls[0][1].mayGo;
      };

      it('and goes when nothing was written since', async () => {
        const ask = await mayGo();
        await expect(ask()).resolves.toBe(true);
        expect(storeAll).toHaveBeenCalledOnce();
      });

      it('and stays when something was', async () => {
        const ask = await mayGo();
        storeAll.mockImplementation(() => {
          write(CHAPTER);
          return Promise.resolve();
        });
        await expect(ask()).resolves.toBe(false);
      });

      it('and stays when the browser does not store that', async () => {
        const ask = await mayGo();
        storeAll.mockReturnValue(new Promise(() => undefined));
        vi.useFakeTimers();
        const answer = ask();
        await vi.advanceTimersByTimeAsync(5_000);
        vi.useRealTimers();
        await expect(answer).resolves.toBe(false);
      });
    });

    it.each<[string, () => void]>([
      [
        'a new chapter',
        () => docs.set('ada:novel:never-opened', docs.get(HERO)!),
      ],
      ['a change to the project tree', () => write(TREE)],
      ['a change to a chapter', () => write(CHAPTER)],
      ['a change to a chapter in the Trash', () => write(DELETED)],
      ['a change to a character', () => write(HERO)],
      ['a picture', () => media.push('sketch')],
      [
        'a version',
        () => versions.push({ id: `${NOVEL}:chapter:v2`, name: 'Second' }),
      ],
      [
        'files, but no note of them',
        () => records.delete(savedFilesPath('ada', 'novel')),
      ],
    ])('is kept aside when it holds %s', async (_, add) => {
      add();

      await service.leave(novel);

      expect(removeListed).not.toHaveBeenCalled();
      expect(moveListed).toHaveBeenCalledExactlyOnceWith(
        novel,
        ASIDE,
        asideFor('deleted')
      );
    });

    it('is kept aside when the browser cannot read it', async () => {
      release.mockRejectedValue(new Error('damaged'));

      await service.leave(novel);

      expect(moveListed).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalled();
    });

    it('goes when only the app has made something new in it', async () => {
      versions.push({
        id: `${NOVEL}:chapter:auto`,
        name: `${AUTO_SNAPSHOT_NAME_PREFIX} 31 Dec`,
        description: 'Automatic snapshot: before leaving',
      } as StoredSnapshot);
      docs.set('ada:novel:never-opened', new Y.Doc());

      await service.leave(novel);

      expect(removeListed).toHaveBeenCalledOnce();
    });
  });

  describe('a project whose address another one has', () => {
    it('is set aside when it was synced before', async () => {
      await expect(
        service.makeWay(novel, new Set([NOVEL]))
      ).resolves.toBeNull();

      expect(moveListed).toHaveBeenCalledExactlyOnceWith(
        novel,
        ASIDE,
        asideFor('replaced')
      );
    });

    describe('and that was never synced', () => {
      beforeEach(() => records.clear());

      it('goes on at an address that is free, here and in the cloud', async () => {
        getProject.mockImplementation((_, slug) =>
          slug === 'novel-3' ? novel : null
        );
        hasContent.mockImplementation((_, slug) =>
          Promise.resolve(slug === 'novel-4')
        );

        await expect(
          service.makeWay(novel, new Set([NOVEL, 'ada/novel-2']))
        ).resolves.toBe('ada/novel-5');

        expect(moveListed).toHaveBeenCalledExactlyOnceWith(
          novel,
          'ada/novel-5'
        );
      });

      it('stays where it is when none is', async () => {
        hasContent.mockResolvedValue(true);

        await expect(service.makeWay(novel, new Set())).rejects.toThrow(NOVEL);

        expect(moveListed).not.toHaveBeenCalled();
      });
    });
  });
});
