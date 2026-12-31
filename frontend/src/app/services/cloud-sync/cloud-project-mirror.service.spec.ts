import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ElementType, type Project } from '@inkweld/index';
import { TRASH_MAP_KEY } from '@models/trash';
import { LoggerService } from '@services/core/logger.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { LocalProjectService } from '@services/local/local-project.service';
import {
  LocalSnapshotService,
  type StoredSnapshot,
} from '@services/local/local-snapshot.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import {
  CLOUD_SYNC_ORIGIN,
  CloudProjectMirrorService,
  type RemoteMediaIndex,
} from './cloud-project-mirror.service';
import {
  documentDocId,
  documentPath,
  elementsPath,
  mediaIndexPath,
  mediaPath,
  projectFolder,
  projectJsonPath,
  savedFilesPath,
  snapshotPath,
  syncCompletePath,
} from './cloud-sync-layout';
import {
  type CloudFileRecord,
  CloudSyncStateService,
} from './cloud-sync-state.service';
import { OtherProjectError } from './project-origin';
import {
  RemoteConflictError,
  RemoteFileError,
  RemoteFileNotFoundError,
  RemoteRateLimitError,
} from './remote-store.interface';
import { InMemoryRemoteStore } from './testing/in-memory-remote-store';
import { type AcquiredDoc, YDocAccessService } from './ydoc-access.service';

/** In-memory Yjs docs standing in for IndexedDB-backed ones */
class FakeDocs {
  readonly docs = new Map<string, Y.Doc>();
  readonly released: string[] = [];

  doc(id: string): Y.Doc {
    let doc = this.docs.get(id);
    if (!doc) {
      doc = new Y.Doc();
      this.docs.set(id, doc);
    }
    return doc;
  }

  acquire(id: string): Promise<AcquiredDoc> {
    const doc = this.doc(id);
    return Promise.resolve({
      doc,
      live: false,
      flush: () => Promise.resolve(),
      release: () => {
        this.released.push(id);
        return Promise.resolve();
      },
    });
  }
}

describe('CloudProjectMirrorService', () => {
  let service: CloudProjectMirrorService;
  let store: InMemoryRemoteStore;
  let docs: FakeDocs;
  let records: Map<string, CloudFileRecord>;
  let mediaBlobs: Map<string, { blob: Blob; filename?: string }>;
  let projects: Project[];
  let profileId: string;
  let mediaSyncVersion: ReturnType<typeof signal<number>>;
  let snapshotStore: Map<string, StoredSnapshot>;
  let localProjects: {
    getProject: ReturnType<typeof vi.fn>;
    importProjects: ReturnType<typeof vi.fn>;
  };

  const username = 'bobby';
  const slug = 'novel';
  const elementsId = `local:${username}:${slug}:elements`;

  function makeProject(overrides: Partial<Project> = {}): Project {
    return {
      id: 'p1',
      slug,
      username,
      title: 'My Novel',
      description: 'A story',
      coverImage: null,
      createdDate: '2026-01-01T00:00:00.000Z',
      updatedDate: '2026-01-02T00:00:00.000Z',
      ...overrides,
    };
  }

  beforeEach(() => {
    store = new InMemoryRemoteStore();
    docs = new FakeDocs();
    records = new Map();
    mediaBlobs = new Map();
    projects = [makeProject()];
    profileId = 'cloud-1';
    mediaSyncVersion = signal(0);
    snapshotStore = new Map();

    localProjects = {
      getProject: vi.fn(
        (u: string, s: string) =>
          projects.find(p => p.username === u && p.slug === s) ?? null
      ),
      importProjects: vi.fn((imported: Project[]) => {
        for (const p of imported) {
          const idx = projects.findIndex(
            x => x.username === p.username && x.slug === p.slug
          );
          if (idx >= 0) projects[idx] = p;
          else projects.push(p);
        }
      }),
    };

    const stateMock = {
      get: vi.fn((path: string) => Promise.resolve(records.get(path) ?? null)),
      set: vi.fn((rec: CloudFileRecord) => {
        records.set(rec.path, rec);
        return Promise.resolve();
      }),
      delete: vi.fn((path: string) => {
        records.delete(path);
        return Promise.resolve();
      }),
      deleteByPrefix: vi.fn((prefix: string) => {
        for (const k of [...records.keys()]) {
          if (k.startsWith(prefix)) records.delete(k);
        }
        return Promise.resolve();
      }),
      listByPrefix: vi.fn(),
    };

    const docAccessMock = {
      elementsDocId: () => elementsId,
      documentExists: vi.fn((docId: string) =>
        Promise.resolve(docs.docs.has(docId))
      ),
      worldbuildingExists: vi.fn((docId: string) =>
        Promise.resolve(docs.docs.has(docId))
      ),
      acquireElements: vi.fn(() => docs.acquire(elementsId)),
      acquireDocument: vi.fn((docId: string) => docs.acquire(docId)),
      acquireWorldbuilding: vi.fn(
        (_u: string, _s: string, _e: unknown, docId: string) =>
          docs.acquire(docId)
      ),
    };

    const mediaMock = {
      listMedia: vi.fn((projectKey: string) =>
        Promise.resolve(
          [...mediaBlobs.entries()]
            .filter(([k]) => k.startsWith(`${projectKey}:`))
            .map(([k, v]) => ({
              mediaId: k.slice(projectKey.length + 1),
              mimeType: v.blob.type || 'application/octet-stream',
              size: v.blob.size,
              createdAt: '2026-01-01T00:00:00.000Z',
              filename: v.filename,
            }))
        )
      ),
      getMedia: vi.fn((projectKey: string, id: string) =>
        Promise.resolve(mediaBlobs.get(`${projectKey}:${id}`)?.blob ?? null)
      ),
      hasMedia: vi.fn((projectKey: string, id: string) =>
        Promise.resolve(mediaBlobs.has(`${projectKey}:${id}`))
      ),
      saveMedia: vi.fn(
        (projectKey: string, id: string, blob: Blob, filename?: string) => {
          mediaBlobs.set(`${projectKey}:${id}`, { blob, filename });
          return Promise.resolve();
        }
      ),
    };

    const snapshotsMock = {
      listIdsForProject: vi.fn((projectKey: string) =>
        Promise.resolve(
          [...snapshotStore.values()]
            .filter(s => s.projectKey === projectKey)
            .map(s => s.id)
        )
      ),
      getSnapshotById: vi.fn((id: string) =>
        Promise.resolve(snapshotStore.get(id))
      ),
      importSnapshot: vi.fn(
        (
          projectKey: string,
          snap: {
            documentId: string;
            name: string;
            xmlContent?: string;
            createdAt: string;
          },
          options: { snapshotId?: string } = {}
        ) => {
          const snapshotId = options.snapshotId ?? crypto.randomUUID();
          const stored = {
            id: `${projectKey}:${snap.documentId}:${snapshotId}`,
            projectKey,
            documentId: snap.documentId,
            name: snap.name,
            xmlContent: snap.xmlContent ?? '',
            createdAt: snap.createdAt,
            synced: false,
          } as StoredSnapshot;
          snapshotStore.set(stored.id, stored);
          return Promise.resolve(stored);
        }
      ),
    };

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        CloudProjectMirrorService,
        { provide: LocalSnapshotService, useValue: snapshotsMock },
        { provide: CloudSyncStateService, useValue: stateMock },
        { provide: YDocAccessService, useValue: docAccessMock },
        {
          provide: StorageContextService,
          useValue: { getActiveConfig: () => ({ id: profileId }) },
        },
        { provide: LocalProjectService, useValue: localProjects },
        { provide: LocalStorageService, useValue: mediaMock },
        { provide: MediaSyncService, useValue: { mediaSyncVersion } },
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
    service = TestBed.inject(CloudProjectMirrorService);
  });

  function seedElements(
    items: { id: string; type: ElementType; name?: string }[]
  ): void {
    const doc = docs.doc(elementsId);
    doc.transact(() => {
      const arr = doc.getArray('elements');
      for (const item of items) {
        arr.push([{ name: item.id, ...item }]);
      }
      doc.getMap<string>('projectMeta').set('coverMediaId', 'cover-1');
    });
  }

  /** The ids in the tree of this device, or in the one in the cloud */
  function idsOf(doc: Y.Doc): string[] {
    return doc
      .getArray<{ id: string }>('elements')
      .toArray()
      .map(element => element.id)
      .sort();
  }

  function treeInCloud(): Y.Doc {
    const doc = new Y.Doc();
    const file = store.files.get(elementsPath(username, slug))!;
    Y.applyUpdate(doc, file.content);
    return doc;
  }

  it('pushes a fresh project: elements, documents, media, project.json', async () => {
    seedElements([
      { id: 'e1', type: ElementType.Item },
      { id: 'f1', type: ElementType.Folder },
    ]);
    const d1 = docs.doc(documentDocId(username, slug, 'e1'));
    d1.getXmlFragment('prosemirror').insert(0, [new Y.XmlText('Hello')]);
    mediaBlobs.set(`${username}/${slug}:img1`, {
      blob: new Blob(['png'], { type: 'image/png' }),
      filename: 'img1.png',
    });

    const summary = await service.syncProject(store, username, slug);

    expect(store.files.has(elementsPath(username, slug))).toBe(true);
    expect(store.files.has(documentPath(username, slug, 'e1'))).toBe(true);
    expect(store.files.has(documentPath(username, slug, 'f1'))).toBe(false);
    expect(store.files.has(mediaPath(username, slug, 'img1'))).toBe(true);
    const index = JSON.parse(store.text(mediaIndexPath(username, slug))!);
    expect(index.items.img1).toMatchObject({
      mimeType: 'image/png',
      filename: 'img1.png',
    });
    const projectJson = JSON.parse(
      store.text(projectJsonPath(username, slug))!
    );
    expect(projectJson.title).toBe('My Novel');
    expect(summary.coverMediaId).toBe('cover-1');
    expect(summary.title).toBe('My Novel');
    expect(summary.pushed).toBe(4);
    expect(summary.pulled).toBe(0);
    // every acquired doc was released
    expect(docs.released).toEqual(
      expect.arrayContaining([elementsId, documentDocId(username, slug, 'e1')])
    );
  });

  it('pushes a chapter in the Trash, which can be restored', async () => {
    seedElements([]);
    const chapter = {
      id: 'e1',
      type: ElementType.Item,
      name: 'One',
      level: 0,
      parentId: null,
    };
    docs
      .doc(elementsId)
      .getMap<unknown>(TRASH_MAP_KEY)
      .set('e1', {
        id: 'e1',
        elements: [chapter],
        parentId: null,
        previousSiblingId: null,
        siblingIndex: 0,
        trashedAt: '2026-01-02T00:00:00.000Z',
      });
    docs
      .doc(documentDocId(username, slug, 'e1'))
      .getXmlFragment('prosemirror')
      .insert(0, [new Y.XmlText('Written offline')]);

    await service.syncProject(store, username, slug);

    expect(store.files.has(documentPath(username, slug, 'e1'))).toBe(true);
  });

  describe('the sync-complete marker', () => {
    const marker = syncCompletePath(username, slug);

    it('is written when a pass finishes', async () => {
      seedElements([{ id: 'e1', type: ElementType.Item }]);

      await service.syncProject(store, username, slug);

      expect(records.has(marker)).toBe(true);
    });

    it('is cleared by a later pass that fails part-way, until one finishes', async () => {
      seedElements([{ id: 'e1', type: ElementType.Item }]);
      await service.syncProject(store, username, slug);
      expect(records.has(marker)).toBe(true);

      // Another device adds an element and its document; this device pulls
      // the elements, then fails to download the new document
      const remote = new Y.Doc();
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(docs.doc(elementsId)));
      remote.getArray('elements').push([{ id: 'e2', type: 'ITEM' }]);
      store.seed(elementsPath(username, slug), Y.encodeStateAsUpdate(remote));
      const newDoc = new Y.Doc();
      newDoc.getXmlFragment('prosemirror').insert(0, [new Y.XmlText('New')]);
      store.seed(
        documentPath(username, slug, 'e2'),
        Y.encodeStateAsUpdate(newDoc)
      );
      const get = store.get.bind(store);
      const failing = vi
        .spyOn(store, 'get')
        .mockImplementation((path: string) =>
          path === documentPath(username, slug, 'e2')
            ? Promise.reject(new Error('Answer 500'))
            : get(path)
        );

      const { failures } = await service.syncProject(store, username, slug);

      expect(failures).toMatchObject([
        { kind: 'text', path: documentPath(username, slug, 'e2') },
      ]);
      expect(records.has(marker)).toBe(false);

      failing.mockRestore();
      await service.syncProject(store, username, slug);
      expect(records.has(marker)).toBe(true);
    });

    it('is forgotten with the rest of the project when it is deleted', async () => {
      seedElements([{ id: 'e1', type: ElementType.Item }]);
      await service.syncProject(store, username, slug);

      await service.deleteRemoteProject(store, username, slug);

      expect(records.has(marker)).toBe(false);
    });
  });

  it('is idempotent: a second pass with no changes pushes nothing', async () => {
    seedElements([{ id: 'e1', type: ElementType.Item }]);
    docs
      .doc(documentDocId(username, slug, 'e1'))
      .getXmlFragment('prosemirror')
      .insert(0, [new Y.XmlText('Hello')]);
    await service.syncProject(store, username, slug);
    store.log.length = 0;

    const summary = await service.syncProject(store, username, slug);

    expect(summary.pushed).toBe(0);
    expect(summary.pulled).toBe(0);
    expect(store.log.filter(l => l.startsWith('put'))).toEqual([]);
  });

  describe('edits that only delete text', () => {
    const path = documentPath(username, slug, 'e1');
    const remoteText = () => {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, store.files.get(path)!.content);
      return doc.getText('t').toJSON();
    };
    let local: Y.Doc;

    beforeEach(async () => {
      seedElements([{ id: 'e1', type: ElementType.Item }]);
      local = docs.doc(documentDocId(username, slug, 'e1'));
      local.getText('t').insert(0, 'keep, remove');
      await service.syncProject(store, username, slug);
    });

    it('are pushed, once', async () => {
      local.getText('t').delete(4, 8);

      expect((await service.syncProject(store, username, slug)).pushed).toBe(1);
      expect(remoteText()).toBe('keep');
      expect((await service.syncProject(store, username, slug)).pushed).toBe(0);
    });

    it('are pushed after an update from a version that did not record them', async () => {
      local.getText('t').delete(4, 8);
      const { snapshotDigest: _, ...older } = records.get(path)!;
      records.set(path, older);

      await service.syncProject(store, username, slug);

      expect(remoteText()).toBe('keep');
    });

    it('are pulled from another device without being pushed back', async () => {
      const other = new Y.Doc();
      Y.applyUpdate(other, Y.encodeStateAsUpdate(local));
      other.getText('t').delete(4, 8);
      store.seed(path, Y.encodeStateAsUpdate(other));

      const summary = await service.syncProject(store, username, slug);

      expect(local.getText('t').toJSON()).toBe('keep');
      expect(summary).toMatchObject({ pulled: 1, pushed: 0 });
    });
  });

  it('does not create a local database for a document that exists nowhere', async () => {
    seedElements([{ id: 'ghost', type: ElementType.Item }]);

    await service.syncProject(store, username, slug);

    expect(docs.docs.has(documentDocId(username, slug, 'ghost'))).toBe(false);
    expect(store.files.has(documentPath(username, slug, 'ghost'))).toBe(false);
  });

  it('merges a remote elements doc from another device and pushes the union', async () => {
    seedElements([]);
    await service.syncProject(store, username, slug);
    // Device A has added something since
    const remoteDoc = treeInCloud();
    remoteDoc.getArray('elements').push([{ id: 'remote-1', type: 'ITEM' }]);
    store.seed(elementsPath(username, slug), Y.encodeStateAsUpdate(remoteDoc));
    // Device B (us) has its own element
    seedElements([{ id: 'local-1', type: ElementType.Folder }]);

    const summary = await service.syncProject(store, username, slug);

    expect(idsOf(docs.doc(elementsId))).toEqual(['local-1', 'remote-1']);
    expect(summary.pulled).toBeGreaterThanOrEqual(1);
    // The union went back up so device A converges
    expect(idsOf(treeInCloud())).toEqual(['local-1', 'remote-1']);
  });

  describe('a folder that has another project by now', () => {
    const chapterPath = documentPath(username, slug, 'theirs');

    /** Another device has made a project, and uploaded it. */
    function seedOther(): void {
      const tree = new Y.Doc();
      const element = { id: 'theirs', type: ElementType.Item, name: 'Theirs' };
      tree.getArray('elements').push([element]);
      store.seed(elementsPath(username, slug), Y.encodeStateAsUpdate(tree));
      const chapter = new Y.Doc();
      chapter
        .getXmlFragment('prosemirror')
        .insert(0, [new Y.XmlText('Their text')]);
      store.seed(chapterPath, Y.encodeStateAsUpdate(chapter));
      store.log.length = 0;
    }

    const uploads = () => store.log.filter(line => line.startsWith('put'));

    it.each([
      ['was synced before', true],
      ['never was', false],
    ])('is left alone by one here that %s', async (_, isSynced) => {
      seedElements([{ id: 'ours', type: ElementType.Item }]);
      docs
        .doc(documentDocId(username, slug, 'ours'))
        .getXmlFragment('prosemirror')
        .insert(0, [new Y.XmlText('Our text')]);
      if (isSynced) await service.syncProject(store, username, slug);
      const noted = new Map(records);
      await store.delete(projectFolder(username, slug));
      seedOther();

      await expect(
        service.syncProject(store, username, slug)
      ).rejects.toBeInstanceOf(OtherProjectError);

      expect(uploads()).toEqual([]);
      expect(idsOf(docs.doc(elementsId))).toEqual(['ours']);
      expect(docs.docs.has(documentDocId(username, slug, 'theirs'))).toBe(
        false
      );
      expect(docs.released.at(-1)).toBe(elementsId);
      // Whether everything here was saved is asked after this
      noted.delete(syncCompletePath(username, slug));
      expect(records).toEqual(noted);
    });

    it('also by one that another window has just removed', async () => {
      seedElements([{ id: 'ours', type: ElementType.Item }]);
      seedOther();
      projects = [];

      await expect(
        service.syncProject(store, username, slug)
      ).rejects.toBeInstanceOf(OtherProjectError);

      expect(uploads()).toEqual([]);
    });

    it('also when another device is faster by a moment', async () => {
      seedElements([{ id: 'ours', type: ElementType.Item }]);
      const path = elementsPath(username, slug);
      const put = vi.spyOn(store, 'put');
      put.mockImplementationOnce(() => {
        seedOther();
        return Promise.reject(new RemoteConflictError(path));
      });

      await expect(
        service.syncProject(store, username, slug)
      ).rejects.toBeInstanceOf(OtherProjectError);

      expect(uploads()).toEqual([]);
      expect(idsOf(treeInCloud())).toEqual(['theirs']);
    });

    it('takes what was added to its card before it was downloaded', async () => {
      projects = [makeProject({ id: 'cloud-1' })];
      seedElements([{ id: 'ours', type: ElementType.Item }]);
      seedOther();

      await service.syncProject(store, username, slug);

      expect(idsOf(docs.doc(elementsId))).toEqual(['ours', 'theirs']);

      // Once it was downloaded, it can't be taken for the next one either
      await store.delete(projectFolder(username, slug));
      seedOther();
      await expect(
        service.syncProject(store, username, slug)
      ).rejects.toBeInstanceOf(OtherProjectError);
    });

    it('is no other when only the copy here is a new one', async () => {
      seedElements([{ id: 'before', type: ElementType.Folder }]);
      await service.syncProject(store, username, slug);
      // The browser lost the tree, and something was added after that
      docs.docs.set(elementsId, new Y.Doc());
      seedElements([{ id: 'after', type: ElementType.Folder }]);

      await service.syncProject(store, username, slug);

      expect(idsOf(docs.doc(elementsId))).toEqual(['after', 'before']);
    });
  });

  describe('an address that is listed in the cloud, without any files', () => {
    const fromNow = (ms: number) => new Date(Date.now() + ms).toISOString();
    const sync = (listedAt?: string) =>
      service.syncProject(store, username, slug, undefined, listedAt);

    beforeEach(() => {
      seedElements([{ id: 'ours', type: ElementType.Item }]);
    });

    /** What was synced before was deleted on another device. */
    async function loseFolder(): Promise<void> {
      await sync();
      await store.delete(projectFolder(username, slug));
      store.log.length = 0;
    }

    it('was taken by another device for a new project', async () => {
      await loseFolder();

      await expect(sync(fromNow(60_000))).rejects.toBeInstanceOf(
        OtherProjectError
      );

      expect(store.files.size).toBe(0);
    });

    it.each<[string, () => string | undefined]>([
      ['was listed before the last sync', () => fromNow(-60_000)],
      ['is not listed', () => undefined],
      [
        'was changed here after that',
        () => {
          projects = [makeProject({ updatedDate: fromNow(120_000) })];
          return fromNow(60_000);
        },
      ],
      [
        'has nothing here that could get into the new one',
        () => {
          docs.docs.set(elementsId, new Y.Doc());
          return fromNow(60_000);
        },
      ],
    ])('is still that of the one here when it %s', async (_, listedAt) => {
      await loseFolder();

      await expect(sync(listedAt())).resolves.toMatchObject({ failures: [] });
    });

    it('is that of one here that was never synced', async () => {
      await sync(fromNow(60_000));

      expect(idsOf(treeInCloud())).toEqual(['ours']);
    });
  });

  describe('the files and versions that are both here and in the cloud', () => {
    const projectKey = `${username}/${slug}`;
    const path = savedFilesPath(username, slug);
    const noted = () => [...(records.get(path)?.savedIds ?? [])].sort();

    function seedVersion(id: string): void {
      snapshotStore.set(`${projectKey}:e1:${id}`, {
        id: `${projectKey}:e1:${id}`,
        projectKey,
        documentId: 'e1',
        name: 'Draft',
        xmlContent: '<doc/>',
        createdAt: '2026-02-01T00:00:00.000Z',
      } as StoredSnapshot);
    }

    beforeEach(() => {
      seedElements([{ id: 'e1', type: ElementType.Item }]);
      mediaBlobs.set(`${projectKey}:our-map`, { blob: new Blob(['x']) });
      seedVersion('our-draft');
      store.seed(mediaPath(username, slug, 'their-map'), 'y');
      store.seed(
        snapshotPath(username, slug, 'e1', 'their-draft'),
        JSON.stringify({
          version: 1,
          snapshotId: 'their-draft',
          documentId: 'e1',
          name: 'From device A',
          xmlContent: '<doc/>',
          createdAt: '2026-01-15T00:00:00.000Z',
        })
      );
    });

    const all = ['our-draft', 'our-map', 'their-draft', 'their-map'];

    it('are noted, whichever way they went', async () => {
      await service.syncProject(store, username, slug);
      expect(noted()).toEqual(all);

      // Now each of them is on both sides from the start
      records.delete(path);
      await service.syncProject(store, username, slug);
      expect(noted()).toEqual(all);
    });

    it('do not include what the storage has refused', async () => {
      const map = mediaPath(username, slug, 'our-map');
      const draft = snapshotPath(username, slug, 'e1', 'our-draft');
      store.errors.set(`put ${map}`, new RemoteFileError(map, 'tooLarge'));
      store.errors.set(`put ${draft}`, new RemoteFileError(draft, 'tooLarge'));

      await service.syncProject(store, username, slug);

      expect(noted()).toEqual(['their-draft', 'their-map']);
    });

    it('do not include what came after the last sync', async () => {
      await service.syncProject(store, username, slug);
      const first = records.get(path);
      await service.syncProject(store, username, slug);
      expect(records.get(path)).toBe(first);

      seedVersion('new-draft');
      expect(noted()).toEqual(all);
      await service.syncProject(store, username, slug);
      expect(noted()).toEqual([...all, 'new-draft'].sort());
    });
  });

  it('applies remote updates with the cloud-sync origin', async () => {
    const remoteDoc = new Y.Doc();
    remoteDoc.getArray('elements').push([{ id: 'r', type: 'ITEM' }]);
    store.seed(elementsPath(username, slug), Y.encodeStateAsUpdate(remoteDoc));
    const origins: unknown[] = [];
    docs.doc(elementsId).on('update', (_u, origin) => origins.push(origin));

    await service.syncProject(store, username, slug);

    expect(origins).toContain(CLOUD_SYNC_ORIGIN);
  });

  it('pulls a document created on another device and downloads its media', async () => {
    const remoteElements = new Y.Doc();
    remoteElements.getArray('elements').push([{ id: 'e9', type: 'ITEM' }]);
    store.seed(
      elementsPath(username, slug),
      Y.encodeStateAsUpdate(remoteElements)
    );
    const remoteDoc = new Y.Doc();
    remoteDoc
      .getXmlFragment('prosemirror')
      .insert(0, [new Y.XmlText('From A')]);
    store.seed(
      documentPath(username, slug, 'e9'),
      Y.encodeStateAsUpdate(remoteDoc)
    );
    store.seed(mediaPath(username, slug, 'm9'), new Uint8Array([1, 2, 3]));
    store.seed(
      mediaIndexPath(username, slug),
      JSON.stringify({
        version: 1,
        items: {
          m9: {
            mimeType: 'image/jpeg',
            size: 3,
            filename: 'm9.jpg',
            createdAt: 'x',
          },
        },
      })
    );

    await service.syncProject(store, username, slug);

    const pulled = docs.doc(documentDocId(username, slug, 'e9'));
    expect(pulled.getXmlFragment('prosemirror').toJSON()).toContain('From A');
    const saved = mediaBlobs.get(`${username}/${slug}:m9`);
    expect(saved?.blob.type).toBe('image/jpeg');
    expect(saved?.filename).toBe('m9.jpg');
    expect(mediaSyncVersion()).toBe(1);
  });

  describe('a local copy missing what was already synced', () => {
    const path = documentPath(username, slug, 'e9');
    const docId = documentDocId(username, slug, 'e9');

    beforeEach(async () => {
      const remoteElements = new Y.Doc();
      remoteElements.getArray('elements').push([{ id: 'e9', type: 'ITEM' }]);
      store.seed(
        elementsPath(username, slug),
        Y.encodeStateAsUpdate(remoteElements)
      );
      const remoteDoc = new Y.Doc();
      remoteDoc
        .getXmlFragment('prosemirror')
        .insert(0, [new Y.XmlText('From A')]);
      store.seed(path, Y.encodeStateAsUpdate(remoteDoc));
      await service.syncProject(store, username, slug);
      store.log.length = 0;
    });

    it('reads the remote again although its version has not moved', async () => {
      // An editor that loaded IndexedDB before the pull was flushed, or a
      // project removed from this device and downloaded again
      docs.docs.set(docId, new Y.Doc());
      docs.docs.set(elementsId, new Y.Doc());

      const summary = await service.syncProject(store, username, slug);

      expect(store.log).toContain(`get ${path}`);
      expect(docs.doc(docId).getXmlFragment('prosemirror').toJSON()).toContain(
        'From A'
      );
      expect(
        docs.doc(elementsId).getArray<{ id: string }>('elements').toArray()
      ).toEqual([expect.objectContaining({ id: 'e9' })]);
      expect(summary.pulled).toBe(2);
    });

    it('goes by the version alone when its note is damaged', async () => {
      records.set(path, { ...records.get(path)!, localDigest: '%' });

      await expect(
        service.syncProject(store, username, slug)
      ).resolves.toMatchObject({ failures: [] });

      expect(store.log).not.toContain(`get ${path}`);
    });

    it('does not read it again for a local edit, which only adds state', async () => {
      docs
        .doc(docId)
        .getXmlFragment('prosemirror')
        .insert(0, [new Y.XmlText('More ')]);

      await service.syncProject(store, username, slug);

      expect(store.log).not.toContain(`get ${path}`);
      expect(store.log).toContain(`put ${path}`);
    });
  });

  it('adopts newer remote project metadata and pushes newer local metadata', async () => {
    store.seed(
      projectJsonPath(username, slug),
      JSON.stringify({
        version: 1,
        id: 'p1',
        slug,
        title: 'Renamed Elsewhere',
        description: 'A story',
        createdDate: '2026-01-01T00:00:00.000Z',
        updatedDate: '2026-02-01T00:00:00.000Z',
      })
    );

    let summary = await service.syncProject(store, username, slug);
    expect(localProjects.importProjects).toHaveBeenCalledTimes(1);
    expect(summary.title).toBe('Renamed Elsewhere');

    // Now the local copy moves ahead
    projects[0] = makeProject({
      title: 'Local Wins',
      updatedDate: '2026-03-01T00:00:00.000Z',
    });
    summary = await service.syncProject(store, username, slug);
    const remote = JSON.parse(store.text(projectJsonPath(username, slug))!);
    expect(remote.title).toBe('Local Wins');
    expect(summary.title).toBe('Local Wins');
  });

  describe('a project.json that another device wrote', () => {
    const path = projectJsonPath(username, slug);

    function writtenElsewhere(overrides: Record<string, unknown> = {}): void {
      store.seed(
        path,
        JSON.stringify({
          version: 1,
          id: 'other',
          slug,
          title: 'My Novel',
          description: 'A story',
          createdDate: '2026-01-01T00:00:00.000Z',
          updatedDate: '2026-01-02T00:00:00.000Z',
          ...overrides,
        })
      );
    }

    it('is downloaded once when it says the same', async () => {
      writtenElsewhere();
      await service.syncProject(store, username, slug);
      store.log.length = 0;

      await service.syncProject(store, username, slug);

      expect(store.log).not.toContain(`get ${path}`);
      expect(store.log).not.toContain(`put ${path}`);
    });

    it('is replaced when it holds an older version', async () => {
      await service.syncProject(store, username, slug);
      writtenElsewhere({
        title: 'Older title',
        updatedDate: '2026-01-01T12:00:00.000Z',
      });

      await service.syncProject(store, username, slug);

      expect(projects[0].title).toBe('My Novel');
      expect(JSON.parse(store.text(path)!).title).toBe('My Novel');
    });

    it.each([
      ['A title', 'My Novel'],
      ['Zebra', 'Zebra'],
    ])(
      'with the same date and the title "%s" ends as "%s" on both sides',
      async (title, expected) => {
        writtenElsewhere({ title });

        await service.syncProject(store, username, slug);

        expect(projects[0].title).toBe(expected);
        expect(JSON.parse(store.text(path)!).title).toBe(expected);
      }
    );

    it('passes on its date when nothing else has changed', async () => {
      const updatedDate = '2026-02-01T00:00:00.000Z';
      writtenElsewhere({ updatedDate });

      const summary = await service.syncProject(store, username, slug);

      expect(projects[0]).toMatchObject({ id: 'p1', updatedDate });
      expect(summary.pulled).toBe(0);
    });
  });

  describe('the cover on the bookshelf', () => {
    function shareCover(coverMediaId: string): void {
      docs
        .doc(elementsId)
        .getMap('projectMeta')
        .set('coverMediaId', coverMediaId);
    }

    it('is the one that was set on another device', async () => {
      shareCover('cover-2');

      const summary = await service.syncProject(store, username, slug);

      expect(projects[0]).toMatchObject({
        coverImage: 'cover-2',
        updatedDate: '2026-01-02T00:00:00.000Z',
      });
      expect(summary.coverMediaId).toBe('cover-2');
    });

    it('goes when it was removed on another device', async () => {
      projects[0] = makeProject({ coverImage: 'cover-1.jpg' });
      shareCover('');

      const summary = await service.syncProject(store, username, slug);

      expect(projects[0].coverImage).toBeNull();
      expect(summary.coverMediaId).toBe('');
    });

    it.each([
      ['the project shares the same one', () => shareCover('cover-1')],
      ['the project shares none, as in old projects', () => undefined],
    ])('stays when %s', async (_, share) => {
      projects[0] = makeProject({ coverImage: 'cover-1.jpg' });
      share();

      await service.syncProject(store, username, slug);

      expect(projects[0].coverImage).toBe('cover-1.jpg');
      expect(localProjects.importProjects).not.toHaveBeenCalled();
    });

    it('stays when it is set during the sync', async () => {
      projects[0] = makeProject({ coverImage: 'cover-1.jpg' });
      shareCover('cover-1');
      const put = store.put.bind(store);
      vi.spyOn(store, 'put').mockImplementation((path, content, options) => {
        projects[0] = { ...projects[0], coverImage: 'cover-2.jpg' };
        return put(path, content, options);
      });

      await service.syncProject(store, username, slug);

      expect(projects[0].coverImage).toBe('cover-2.jpg');
    });
  });

  it('pullCover stores nothing in a profile that became active meanwhile', async () => {
    store.seed(mediaPath(username, slug, 'cover-1'), new Uint8Array([9]));
    const slice = vi.spyOn(Blob.prototype, 'slice').mockImplementation(() => {
      profileId = 'local';
      return new Blob([]);
    });

    await service.pullCover(store, username, slug, 'cover-1');
    slice.mockRestore();

    expect(profileId).toBe('local');
    expect(mediaBlobs.size).toBe(0);
  });

  it('pullCover stores only the cover blob and bumps the media version', async () => {
    store.seed(mediaPath(username, slug, 'cover-1'), new Uint8Array([9]));
    store.seed(
      mediaIndexPath(username, slug),
      JSON.stringify({
        version: 1,
        items: {
          'cover-1': { mimeType: 'image/webp', size: 1, createdAt: 'x' },
        },
      })
    );

    expect(await service.pullCover(store, username, slug, 'cover-1')).toBe(
      true
    );
    expect(mediaBlobs.get(`${username}/${slug}:cover-1`)?.blob.type).toBe(
      'image/webp'
    );
    expect(mediaSyncVersion()).toBe(1);
    // Already present: no-op
    expect(await service.pullCover(store, username, slug, 'cover-1')).toBe(
      false
    );
    // Missing remotely: false, not an error
    expect(await service.pullCover(store, username, slug, 'nope')).toBe(false);
  });

  describe('media and the list that describes it', () => {
    const PNG = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const key = `${username}/${slug}:img-1`;
    const indexPath = mediaIndexPath(username, slug);

    function seedIndex(entry: { mimeType: string; filename?: string }): void {
      store.seed(
        indexPath,
        JSON.stringify({
          version: 1,
          items: {
            'img-1': {
              size: PNG.length,
              createdAt: '2026-01-01T00:00:00.000Z',
              ...entry,
            },
          },
        })
      );
    }

    function indexEntry(): { mimeType: string; filename?: string } {
      const { items } = JSON.parse(store.text(indexPath)!) as {
        items: Record<string, { mimeType: string; filename?: string }>;
      };
      return items['img-1'];
    }

    it('knows a picture by its bytes until its entry arrives', async () => {
      // Another device is still uploading: the list comes last
      store.seed(mediaPath(username, slug, 'img-1'), PNG);
      await service.syncProject(store, username, slug);
      expect(mediaBlobs.get(key)?.blob.type).toBe('image/png');
      expect(mediaBlobs.get(key)?.filename).toBeUndefined();

      seedIndex({ mimeType: 'image/png', filename: 'map.png' });
      const shown = mediaSyncVersion();
      await service.syncProject(store, username, slug);

      expect(mediaBlobs.get(key)?.filename).toBe('map.png');
      expect(mediaSyncVersion()).toBeGreaterThan(shown);
    });

    it('puts right what an earlier version stored without a type', async () => {
      mediaBlobs.set(key, {
        blob: new Blob(['????'], { type: 'application/octet-stream' }),
      });
      store.seed(mediaPath(username, slug, 'img-1'), '????');
      seedIndex({ mimeType: 'image/avif', filename: 'map.avif' });

      await service.syncProject(store, username, slug);

      const stored = mediaBlobs.get(key);
      expect(stored?.blob.type).toBe('image/avif');
      expect(stored?.filename).toBe('map.avif');
      expect(await stored?.blob.text()).toBe('????');
    });

    it('describes no picture of a profile that became active meanwhile', async () => {
      mediaBlobs.set(key, { blob: new Blob([PNG]) });
      store.seed(mediaPath(username, slug, 'img-1'), PNG);
      seedIndex({ mimeType: 'image/png', filename: 'map.png' });
      vi.mocked(
        TestBed.inject(LocalStorageService).getMedia
      ).mockImplementationOnce(() => {
        profileId = 'local';
        return Promise.resolve(mediaBlobs.get(key)!.blob);
      });

      await service.syncProject(store, username, slug);

      expect(profileId).toBe('local');
      expect(mediaBlobs.get(key)?.filename).toBeUndefined();
    });

    it('completes an entry that another device wrote without knowing', async () => {
      mediaBlobs.set(key, {
        blob: new Blob([PNG], { type: 'image/png' }),
        filename: 'map.png',
      });
      store.seed(mediaPath(username, slug, 'img-1'), PNG);
      seedIndex({ mimeType: 'application/octet-stream' });

      await service.syncProject(store, username, slug);

      expect(indexEntry()).toMatchObject({
        mimeType: 'image/png',
        filename: 'map.png',
      });
    });

    it('leaves both alone when neither knows more', async () => {
      mediaBlobs.set(key, { blob: new Blob([PNG], { type: 'image/png' }) });
      store.seed(mediaPath(username, slug, 'img-1'), PNG);
      seedIndex({ mimeType: 'image/png' });
      const stored = mediaBlobs.get(key);

      await service.syncProject(store, username, slug);

      expect(mediaBlobs.get(key)).toBe(stored);
      expect(store.log).not.toContain(`put ${indexPath}`);
    });

    it('ends the sync when the list cannot be read', async () => {
      mediaBlobs.set(key, { blob: new Blob([PNG], { type: 'image/png' }) });
      seedIndex({ mimeType: 'image/png', filename: 'map.png' });
      const before = store.text(indexPath);
      const get = store.get.bind(store);
      vi.spyOn(store, 'get').mockImplementation(path =>
        path === indexPath
          ? Promise.reject(new RemoteRateLimitError(5000))
          : get(path)
      );

      await expect(
        service.syncProject(store, username, slug)
      ).rejects.toBeInstanceOf(RemoteRateLimitError);
      expect(store.text(indexPath)).toBe(before);
    });
  });

  describe('a document that another device uploads during the sync', () => {
    const path = elementsPath(username, slug);

    /** Another device uploads its state just before this one does */
    function uploadBetween(times: number, words: string[]): void {
      const put = store.put.bind(store);
      let left = times;
      vi.spyOn(store, 'put').mockImplementation(async (target, content, o) => {
        if (target === path && left > 0) {
          left--;
          const other = new Y.Doc();
          Y.applyUpdate(other, store.files.get(path)!.content);
          other.getText('note').insert(0, words[left]);
          store.seed(path, Y.encodeStateAsUpdate(other));
        }
        return put(target, content, o);
      });
    }

    function remoteText(): string {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, store.files.get(path)!.content);
      return doc.getText('note').toJSON();
    }

    beforeEach(async () => {
      docs.doc(elementsId).getText('note').insert(0, 'start ');
      await service.syncProject(store, username, slug);
      docs.doc(elementsId).getText('note').insert(6, 'mine ');
    });

    it('is merged, and goes up with both changes', async () => {
      uploadBetween(1, ['theirs ']);

      await service.syncProject(store, username, slug);

      expect(remoteText()).toContain('theirs ');
      expect(remoteText()).toContain('mine ');
      expect(docs.doc(elementsId).getText('note').toJSON()).toContain(
        'theirs '
      );
      store.log.length = 0;
      const next = await service.syncProject(store, username, slug);
      expect(next.pushed + next.pulled).toBe(0);
    });

    it('is merged when it is the first upload of a text', async () => {
      const chapter = documentPath(username, slug, 'e1');
      docs
        .doc(elementsId)
        .getArray('elements')
        .push([
          {
            id: 'e1',
            name: 'Chapter 1',
            type: ElementType.Item,
            level: 0,
            order: 0,
            expandable: false,
            version: 0,
            metadata: {},
          },
        ]);
      const mine = docs.doc(documentDocId(username, slug, 'e1'));
      mine.getText('t').insert(0, 'mine ');
      const put = store.put.bind(store);
      vi.spyOn(store, 'put').mockImplementation(async (target, content, o) => {
        if (target === chapter && !store.files.has(chapter)) {
          const other = new Y.Doc();
          other.getText('t').insert(0, 'theirs ');
          store.seed(chapter, Y.encodeStateAsUpdate(other));
        }
        return put(target, content, o);
      });

      const { failures } = await service.syncProject(store, username, slug);

      expect(failures).toEqual([]);
      const inCloud = new Y.Doc();
      Y.applyUpdate(inCloud, store.files.get(chapter)!.content);
      expect(inCloud.getText('t').toJSON()).toContain('mine ');
      expect(inCloud.getText('t').toJSON()).toContain('theirs ');
    });

    it('is merged when the storage hides the version of a download', async () => {
      const get = store.get.bind(store);
      vi.spyOn(store, 'get').mockImplementation(async target => ({
        ...(await get(target)),
        version: '',
      }));
      const early = new Y.Doc();
      Y.applyUpdate(early, store.files.get(path)!.content);
      early.getText('note').insert(0, 'early ');
      store.seed(path, Y.encodeStateAsUpdate(early));
      uploadBetween(1, ['late ']);

      await service.syncProject(store, username, slug);

      expect(remoteText()).toContain('early ');
      expect(remoteText()).toContain('late ');
      expect(remoteText()).toContain('mine ');
    });

    it('is a newer title, which stays', async () => {
      const json = projectJsonPath(username, slug);
      const put = store.put.bind(store);
      const theirs = {
        ...(JSON.parse(store.text(json)!) as object),
        title: 'Theirs',
        updatedDate: '2026-02-02T00:00:00.000Z',
      };
      let isFirst = true;
      vi.spyOn(store, 'put').mockImplementation(async (target, content, o) => {
        if (target === json && isFirst) {
          isFirst = false;
          store.seed(json, JSON.stringify(theirs));
        }
        return put(target, content, o);
      });
      projects = [
        makeProject({
          title: 'Mine',
          updatedDate: '2026-02-01T00:00:00.000Z',
        }),
      ];

      await service.syncProject(store, username, slug);

      expect(JSON.parse(store.text(json)!)).toMatchObject({ title: 'Theirs' });
      expect(projects[0].title).toBe('Theirs');
    });

    it('is left out when it keeps changing', async () => {
      uploadBetween(3, ['a ', 'b ', 'c ']);

      const { failures } = await service.syncProject(store, username, slug);

      expect(failures).toMatchObject([{ kind: 'tree', isUpload: false }]);
      expect(failures[0].error).toBeInstanceOf(RemoteConflictError);
      expect(records.has(syncCompletePath(username, slug))).toBe(false);
    });

    it('is not put back when it was deleted meanwhile', async () => {
      const put = store.put.bind(store);
      vi.spyOn(store, 'put').mockImplementation(async (target, content, o) => {
        await store.delete(`/projects/${username}/${slug}`);
        return put(target, content, o);
      });

      await expect(
        service.syncProject(store, username, slug)
      ).rejects.toBeInstanceOf(RemoteFileNotFoundError);
      expect(store.files.size).toBe(0);
    });
  });

  describe('a file that fails while the storage works', () => {
    const projectKey = `${username}/${slug}`;
    const marker = syncCompletePath(username, slug);
    const chapterPath = documentPath(username, slug, 'e1');

    function write(elementId: string, text: string): void {
      docs
        .doc(documentDocId(username, slug, elementId))
        .getXmlFragment('prosemirror')
        .insert(0, [new Y.XmlText(text)]);
    }

    beforeEach(() => {
      seedElements([
        { id: 'e1', type: ElementType.Item, name: 'Chapter 1' },
        { id: 'e2', type: ElementType.Item, name: 'Chapter 2' },
      ]);
      write('e1', 'One');
      write('e2', 'Two');
    });

    it('keeps nothing else from being uploaded', async () => {
      store.errors.set(
        `put ${chapterPath}`,
        new RemoteFileError(chapterPath, 'tooLarge')
      );

      const { failures } = await service.syncProject(store, username, slug);

      expect(failures).toMatchObject([
        { kind: 'text', name: 'Chapter 1', isUpload: true },
      ]);
      expect([...store.files.keys()]).toEqual([
        elementsPath(username, slug),
        documentPath(username, slug, 'e2'),
        projectJsonPath(username, slug),
      ]);
      // Everything that the storage has is here
      expect(records.has(marker)).toBe(true);
    });

    it('keeps nothing else from being downloaded', async () => {
      await service.syncProject(store, username, slug);
      docs.docs.clear();
      records.clear();
      store.errors.set(`get ${chapterPath}`, new Error('Answer 500'));

      const { failures } = await service.syncProject(store, username, slug);

      expect(failures).toMatchObject([
        { kind: 'text', name: 'Chapter 1', isUpload: false },
      ]);
      const second = docs.doc(documentDocId(username, slug, 'e2'));
      expect(second.getXmlFragment('prosemirror').toJSON()).toContain('Two');
      expect(records.has(marker)).toBe(false);
    });

    it('can be the tree: the texts that are listed here still go up', async () => {
      const path = elementsPath(username, slug);
      store.seed(path, Y.encodeStateAsUpdate(new Y.Doc()));
      store.errors.set(`get ${path}`, new Error('Answer 500'));

      const summary = await service.syncProject(store, username, slug);

      expect(summary.failures).toMatchObject([{ kind: 'tree' }]);
      expect(summary.coverMediaId).toBeUndefined();
      expect(store.files.has(chapterPath)).toBe(true);
    });

    it('can be a picture, in either direction', async () => {
      const png = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
      mediaBlobs.set(`${projectKey}:own`, { blob: png, filename: 'map.png' });
      mediaBlobs.set(`${projectKey}:own-2`, { blob: png, filename: 'b.png' });
      const own = mediaPath(username, slug, 'own');
      const theirs = mediaPath(username, slug, 'theirs');
      store.seed(theirs, 'x');
      store.errors.set(`put ${own}`, new RemoteFileError(own, 'storageFull'));
      store.errors.set(`get ${theirs}`, new Error('Answer 500'));

      const { failures } = await service.syncProject(store, username, slug);

      expect(failures).toMatchObject([
        { kind: 'file', name: 'map.png', path: own, isUpload: true },
        { kind: 'file', path: theirs, isDownload: true },
      ]);
      const index = JSON.parse(
        store.text(mediaIndexPath(username, slug))!
      ) as RemoteMediaIndex;
      expect(Object.keys(index.items)).toEqual(['own-2']);
    });

    it('is called the cover if it is that', async () => {
      mediaBlobs.set(`${projectKey}:cover-1`, { blob: new Blob(['x']) });
      const path = mediaPath(username, slug, 'cover-1');
      store.errors.set(`put ${path}`, new RemoteFileError(path, 'tooLarge'));

      const { failures } = await service.syncProject(store, username, slug);

      expect(failures).toMatchObject([{ kind: 'cover', path }]);
    });

    it('can be the title: the list keeps the one that is here', async () => {
      const path = projectJsonPath(username, slug);
      store.errors.set(`put ${path}`, new RemoteFileError(path, 'storageFull'));

      const summary = await service.syncProject(store, username, slug);

      expect(summary.failures).toMatchObject([{ kind: 'details' }]);
      expect(summary.title).toBe('My Novel');
    });

    it('ends the sync when the storage has gone', async () => {
      store.errors.set(`get ${chapterPath}`, new TypeError('Failed to fetch'));
      store.seed(chapterPath, 'x');
      store.errors.set('list /', new TypeError('Failed to fetch'));

      await expect(
        service.syncProject(store, username, slug)
      ).rejects.toBeInstanceOf(TypeError);
      expect(store.files.has(documentPath(username, slug, 'e2'))).toBe(false);
    });

    it('ends the sync when the storage wants a pause', async () => {
      store.errors.set(`put ${chapterPath}`, new RemoteRateLimitError(5000));

      await expect(
        service.syncProject(store, username, slug)
      ).rejects.toBeInstanceOf(RemoteRateLimitError);
    });
  });

  describe('a damaged file in the storage', () => {
    const path = documentPath(username, slug, 'e1');

    beforeEach(() => {
      seedElements([{ id: 'e1', type: ElementType.Item, name: 'Chapter 1' }]);
    });

    it('is replaced with what this device has', async () => {
      const doc = docs.doc(documentDocId(username, slug, 'e1'));
      doc.getText('t').insert(0, 'Still here');
      await service.syncProject(store, username, slug);
      store.seed(path, new Uint8Array());

      const { failures } = await service.syncProject(store, username, slug);

      expect(failures).toEqual([]);
      const remote = new Y.Doc();
      Y.applyUpdate(remote, store.files.get(path)!.content);
      expect(remote.getText('t').toJSON()).toBe('Still here');
      store.log.length = 0;
      await service.syncProject(store, username, slug);
      expect(store.log.filter(entry => entry.endsWith(path))).toEqual([]);
    });

    it('is named when this device has nothing to replace it with', async () => {
      store.seed(path, new Uint8Array([255, 1]));

      const { failures } = await service.syncProject(store, username, slug);

      expect(failures).toMatchObject([
        { name: 'Chapter 1', error: { problem: 'damaged' } },
      ]);
      expect(store.files.get(path)?.content).toEqual(new Uint8Array([255, 1]));
    });

    it('can be the title, which is written again', async () => {
      const jsonPath = projectJsonPath(username, slug);
      await service.syncProject(store, username, slug);
      store.seed(jsonPath, '');

      const { failures } = await service.syncProject(store, username, slug);

      expect(failures).toEqual([]);
      expect(JSON.parse(store.text(jsonPath)!)).toMatchObject({
        title: 'My Novel',
      });
    });

    it('can be an earlier version, which is skipped', async () => {
      store.seed(snapshotPath(username, slug, 'e1', 'cut'), '{"version":1,');

      const { failures } = await service.syncProject(store, username, slug);

      expect(failures).toEqual([]);
      expect(snapshotStore.size).toBe(0);
    });
  });

  it('deleteRemoteProject removes the folder and forgets local records', async () => {
    seedElements([{ id: 'e1', type: ElementType.Item }]);
    await service.syncProject(store, username, slug);
    expect(records.size).toBeGreaterThan(0);

    await service.deleteRemoteProject(store, username, slug);

    expect(store.files.size).toBe(0);
    expect(records.size).toBe(0);
  });

  it('knows a project from its first sync until it is deleted', async () => {
    seedElements([{ id: 'e1', type: ElementType.Item }]);
    await expect(service.isKnownToCloud(username, slug)).resolves.toBe(false);

    await service.syncProject(store, username, slug);
    await expect(service.isKnownToCloud(username, slug)).resolves.toBe(true);

    await service.deleteRemoteProject(store, username, slug);
    await expect(service.isKnownToCloud(username, slug)).resolves.toBe(false);
  });

  describe('snapshots', () => {
    const projectKey = `${username}/${slug}`;

    function seedLocalSnapshot(snapshotId: string, documentId = 'e1'): void {
      snapshotStore.set(`${projectKey}:${documentId}:${snapshotId}`, {
        id: `${projectKey}:${documentId}:${snapshotId}`,
        projectKey,
        documentId,
        name: `Snap ${snapshotId}`,
        xmlContent: '<doc><p>v1</p></doc>',
        wordCount: 1,
        createdAt: '2026-02-01T00:00:00.000Z',
        synced: false,
      });
    }

    it('pushes local snapshots as immutable files', async () => {
      seedLocalSnapshot('s1');

      await service.syncProject(store, username, slug);

      const text = store.text(snapshotPath(username, slug, 'e1', 's1'));
      expect(text).toBeDefined();
      const remote = JSON.parse(text!);
      expect(remote).toMatchObject({
        version: 1,
        snapshotId: 's1',
        documentId: 'e1',
        name: 'Snap s1',
        xmlContent: '<doc><p>v1</p></doc>',
      });
      // synced/serverId bookkeeping must not leak into the cloud copy
      expect(remote.synced).toBeUndefined();
    });

    it('names the folder after the element alone', async () => {
      // Windows, and a Nextcloud set to suit it, allow no colon in a name
      seedLocalSnapshot('s1', `${username}:${slug}:e1`);

      await service.syncProject(store, username, slug);

      const text = store.text(snapshotPath(username, slug, 'e1', 's1'));
      expect(JSON.parse(text!)).toMatchObject({
        documentId: `${username}:${slug}:e1`,
      });
      expect([...store.files.keys()].filter(p => p.includes(':'))).toEqual([]);
    });

    it('does not upload an entry again that an earlier version filed', async () => {
      seedLocalSnapshot('s1', `${username}:${slug}:e1`);
      store.seed(
        `/projects/${username}/${slug}/snapshots/${username}:${slug}:e1/s1.json`,
        '{}'
      );

      await service.syncProject(store, username, slug);

      expect(store.files.has(snapshotPath(username, slug, 'e1', 's1'))).toBe(
        false
      );
    });

    it('pulls remote snapshots under their original id and is idempotent', async () => {
      store.seed(
        snapshotPath(username, slug, 'e2', 'remote-1'),
        JSON.stringify({
          version: 1,
          snapshotId: 'remote-1',
          documentId: 'e2',
          name: 'From device A',
          xmlContent: '<doc><p>A</p></doc>',
          createdAt: '2026-01-15T00:00:00.000Z',
        })
      );

      const first = await service.syncProject(store, username, slug);
      expect(first.pulled).toBeGreaterThanOrEqual(1);
      expect(snapshotStore.has(`${projectKey}:e2:remote-1`)).toBe(true);
      expect(snapshotStore.get(`${projectKey}:e2:remote-1`)?.name).toBe(
        'From device A'
      );

      store.log.length = 0;
      const second = await service.syncProject(store, username, slug);
      expect(second.pulled).toBe(0);
      expect(second.pushed).toBe(0);
      expect(store.log.filter(l => l.startsWith('put'))).toEqual([]);
    });

    it('skips unreadable remote snapshot files', async () => {
      store.seed(snapshotPath(username, slug, 'e2', 'bad'), '{"version":2}');

      const summary = await service.syncProject(store, username, slug);

      expect(summary.pulled).toBe(0);
      expect(snapshotStore.size).toBe(0);
    });
  });
});
