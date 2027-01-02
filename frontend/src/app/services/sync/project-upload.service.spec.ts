import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element, ElementType, ProjectsService } from '@inkweld/index';
import { LoggerService } from '@services/core/logger.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { BackgroundSyncService } from '@services/local/background-sync.service';
import { LocalSnapshotService } from '@services/local/local-snapshot.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import {
  MediaQuotaExceededError,
  MediaSyncService,
} from '@services/local/media-sync.service';
import { ProjectActivationService } from '@services/local/project-activation.service';
import {
  ProjectSyncService,
  type ProjectSyncState,
} from '@services/local/project-sync.service';
import { DocumentService } from '@services/project/document.service';
import { UnifiedSnapshotService } from '@services/project/unified-snapshot.service';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  type DocumentSyncManifest,
  DocumentSyncManifestService,
} from './document-sync-manifest.service';
import {
  DocumentSyncPlannerService,
  type ServerProject,
} from './document-sync-planner.service';
import { ProjectUploadService } from './project-upload.service';
import { NotKeptError } from './server-copy';

const KEY = 'ada/road';
const TREE = 'ada:road:elements';
const TREE_NAME = 'the project tree with its canvases and timelines';

describe('ProjectUploadService', () => {
  let service: ProjectUploadService;
  /** What the server project holds as it is here */
  let held: Set<string>;
  /** What the server project may lack, as the planner finds it */
  let doubtful: Set<string>;
  /** Documents with a connection of their own */
  let connected: string[];
  /** Documents the server doesn't take */
  let refused: Set<string>;
  /** Names of the databases on this device */
  let databases: string[];
  const state = signal({} as ProjectSyncState);

  const projectsApi = { getProject: vi.fn() };
  const backgroundSync = { syncPendingItems: vi.fn() };
  const media = { checkSyncStatus: vi.fn(), uploadToServer: vi.fn() };
  const snapshots = {
    sendPendingSnapshots: vi.fn(),
    findUnsentSnapshots: vi.fn(),
  };
  const localStorage = { listMedia: vi.fn() };
  const localSnapshots = { listIdsForProject: vi.fn() };
  const manifest = { getManifest: vi.fn() };
  const activation = {
    initialize: vi.fn<ProjectActivationService['initialize']>(),
    projectIdOf: vi.fn<ProjectActivationService['projectIdOf']>(),
  };
  const sendDocuments = vi.fn();
  const compareChapter = vi.fn<DocumentService['syncDocumentToServer']>();
  const compareEntry = vi.fn<DocumentService['syncWorldbuildingToServer']>();
  /** Documents that were edited here since the server confirmed them */
  let edited: Set<string>;
  const readServerCopy = vi.fn();
  /** Whether the server project is known to have held the tree */
  let wasHeld: boolean;
  /** What the server said when it was noted that something is safe there */
  let confirmedBy: ServerProject[];

  const element = (id: string, name: string, type = ElementType.Item) =>
    ({ id, name, type, level: 0, parentId: null }) as unknown as Element;
  const document = (id: string) => `ada:road:${id}`;
  const entry = (id: string) => `worldbuilding:ada:road:${id}`;

  /** Give this device a database for a document. */
  function storeDocument(id: string, hasStores = true): Promise<void> {
    const request = indexedDB.open(`srv:x:${id}`);
    databases.push(`srv:x:${id}`);
    return new Promise((resolve, reject) => {
      request.onupgradeneeded = () => {
        if (hasStores) request.result.createObjectStore('updates');
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(new Error(`Could not store ${id}`));
    });
  }

  /** Give this device a project with these elements and their documents. */
  async function storeProject(...elements: Element[]): Promise<void> {
    vi.spyOn(service as any, 'readElements').mockResolvedValue(elements);
    const ids = elements.map(({ id, type }) =>
      type === ElementType.Worldbuilding ? entry(id) : document(id)
    );
    await Promise.all([TREE, ...ids].map(id => storeDocument(id)));
  }

  function serverAnswers(status: number): void {
    projectsApi.getProject.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status }))
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    held = new Set();
    doubtful = new Set();
    connected = [];
    refused = new Set();
    edited = new Set();
    databases = [];
    wasHeld = true;
    confirmedBy = [];
    state.set({ pendingUploads: [] } as unknown as ProjectSyncState);
    projectsApi.getProject.mockReturnValue(of({ id: 'p1' }));
    backgroundSync.syncPendingItems.mockResolvedValue(true);
    media.checkSyncStatus.mockResolvedValue({ items: [] });
    media.uploadToServer.mockResolvedValue(undefined);
    snapshots.sendPendingSnapshots.mockResolvedValue([]);
    snapshots.findUnsentSnapshots.mockResolvedValue([]);
    localStorage.listMedia.mockResolvedValue([]);
    localSnapshots.listIdsForProject.mockResolvedValue([]);
    manifest.getManifest.mockResolvedValue({ documents: [], unsaved: [] });
    activation.initialize.mockResolvedValue();
    activation.projectIdOf.mockReset();
    sendDocuments.mockImplementation((ids: string[]) => {
      const kept = ids.filter(id => !refused.has(id));
      return Promise.resolve({ digests: new Map(kept.map(id => [id, 'd'])) });
    });
    const compare = (id: string) =>
      refused.has(id)
        ? Promise.reject(new NotKeptError(id))
        : Promise.resolve('d');
    compareChapter.mockImplementation(compare);
    compareEntry.mockImplementation(compare);

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: StorageContextService,
          useValue: {
            prefixDocumentId: (id: string) => `srv:x:${id}`,
            prefixDbName: (name: string) => `srv:x:${name}`,
            databaseRemoval$: new Subject(),
          },
        },
        { provide: ProjectsService, useValue: projectsApi },
        { provide: ProjectActivationService, useValue: activation },
        {
          provide: ProjectSyncService,
          useValue: {
            getLoadedSyncState: () => Promise.resolve(state),
            getSyncState: () => state,
            hasPendingChanges: () =>
              !!state().pendingCreation ||
              !!state().pendingMetadata ||
              state().pendingUploads.length > 0,
            setContentPending: (_key: string, contentPending: boolean) => {
              state.update(s => ({ ...s, contentPending }));
              return Promise.resolve();
            },
          },
        },
        { provide: BackgroundSyncService, useValue: backgroundSync },
        {
          provide: DocumentSyncPlannerService,
          useValue: {
            findUnconfirmed: (ids: string[]) =>
              Promise.resolve(ids.filter(id => !held.has(id))),
            findDoubtful: (ids: string[]) =>
              Promise.resolve(ids.filter(id => doubtful.has(id))),
            findEdited: (ids: string[]) =>
              Promise.resolve(ids.filter(id => edited.has(id))),
            confirm: (server: ServerProject, digests: Map<string, string>) => {
              confirmedBy.push(server);
              for (const id of digests.keys()) held.add(id);
              return Promise.resolve();
            },
            wasHeldBy: () => Promise.resolve(wasHeld),
          },
        },
        { provide: DocumentSyncManifestService, useValue: manifest },
        {
          provide: DocumentService,
          useValue: {
            getConnectedDocumentIds: () => connected,
            readServerCopy,
            syncDocumentToServer: compareChapter,
            syncWorldbuildingToServer: compareEntry,
            syncDocumentsToServer: sendDocuments,
            syncWorldbuildingToServerBatch: sendDocuments,
          },
        },
        { provide: MediaSyncService, useValue: media },
        { provide: UnifiedSnapshotService, useValue: snapshots },
        { provide: LocalStorageService, useValue: localStorage },
        { provide: LocalSnapshotService, useValue: localSnapshots },
        { provide: LoggerService, useValue: { info: vi.fn(), warn: vi.fn() } },
      ],
    });
    service = TestBed.inject(ProjectUploadService);
  });

  afterEach(async () => {
    await Promise.all(
      databases.map(
        name =>
          new Promise<void>(resolve => {
            indexedDB.deleteDatabase(name).onsuccess = () => resolve();
          })
      )
    );
  });

  const sent = () => sendDocuments.mock.calls.flatMap(([ids]) => ids);

  it('sends the tree and every chapter and entry that this device has', async () => {
    vi.spyOn(service as any, 'readElements').mockResolvedValue([
      element('one', 'Chapter One'),
      element('hero', 'Mira', ElementType.Worldbuilding),
      element('coast', 'The Coast', ElementType.Canvas),
      element('two', 'Never opened here'),
      element('three', 'Stored without anything in it'),
    ]);
    await storeDocument(TREE);
    await storeDocument(document('one'));
    await storeDocument(entry('hero'));
    await storeDocument(document('three'), false);

    const result = await service.send(KEY);

    expect(result).toEqual({ reached: true, missing: [] });
    expect(sent()).toHaveLength(3);
    expect(held).toEqual(new Set([TREE, document('one'), entry('hero')]));
  });

  it('sends the names of entries along, so that a displaced one can be told apart', async () => {
    await storeProject(element('hero', 'Mira', ElementType.Worldbuilding));

    await service.send(KEY);

    const names = sendDocuments.mock.calls.map(([, , , , names]) => names);
    expect(names.map(n => n?.get(entry('hero')))).toContain('Mira');
  });

  it('sends chapters in the Trash too, which can be restored', async () => {
    await storeDocument(TREE);
    await storeDocument(document('old'));
    // The storage of documents is mocked, so the Trash is filled when read.
    const getMap = Y.Doc.prototype.getMap;
    vi.spyOn(Y.Doc.prototype, 'getMap').mockImplementationOnce(function (
      this: Y.Doc,
      name
    ) {
      const trash = getMap.call(this, name);
      trash.set('old', {
        id: 'old',
        trashedAt: '2026-12-01T00:00:00.000Z',
        parentId: null,
        previousSiblingId: null,
        siblingIndex: 0,
        elements: [element('old', 'Old Chapter')],
      });
      return trash;
    });

    await service.send(KEY);

    expect(held).toContain(document('old'));
  });

  it('opens nothing when the server is known to hold everything', async () => {
    await storeProject(element('one', 'Chapter One'));
    held = new Set([TREE, document('one')]);

    expect(await service.send(KEY)).toEqual({ reached: true, missing: [] });
    expect(sent()).toEqual([]);
    expect(manifest.getManifest).toHaveBeenCalledOnce();
  });

  it('sends a document once when it is called twice', async () => {
    await storeProject(element('one', 'Chapter One'));

    const results = await Promise.all([service.send(KEY), service.send(KEY)]);

    expect(results.map(({ missing }) => missing)).toEqual([[], []]);
    expect(sent()).toHaveLength(2);
  });

  it('waits for another window that sends the same project', async () => {
    await storeProject(element('one', 'Chapter One'));
    let finishOther = () => {};
    const otherWindow = new Promise<void>(resolve => (finishOther = resolve));
    const request = vi.fn((_name: string, run: () => Promise<unknown>) =>
      otherWindow.then(run)
    );
    Object.defineProperty(navigator, 'locks', {
      value: { request },
      configurable: true,
    });

    try {
      const sending = service.send(KEY);
      await vi.waitFor(() =>
        expect(request).toHaveBeenCalledWith(
          'inkweld-send-project:srv:x:ada/road',
          expect.any(Function)
        )
      );
      expect(projectsApi.getProject).not.toHaveBeenCalled();

      held = new Set([TREE, document('one')]);
      finishOther();
      expect(await sending).toEqual({ reached: true, missing: [] });
      expect(sent()).toEqual([]);
    } finally {
      Reflect.deleteProperty(navigator, 'locks');
    }
  });

  it('goes on where a line that broke left it', async () => {
    await storeProject(
      ...Array.from({ length: 40 }, (_, n) => element(`c${n}`, `Chapter ${n}`))
    );
    const unsaved = [document('c3')];
    manifest.getManifest.mockResolvedValue({ documents: [], unsaved });
    const send = sendDocuments.getMockImplementation()!;
    sendDocuments.mockImplementation((ids: string[]) => {
      if (!ids.includes(document('c32'))) return send(ids);
      serverAnswers(0);
      return Promise.resolve({ digests: new Map() });
    });

    const { reached, missing } = await service.send(KEY);

    expect(reached).toBe(false);
    // The tree and 29 chapters were noted, but not the one it couldn't store.
    expect(held.size).toBe(29);
    expect(missing).toHaveLength(12);
    expect(missing[0]).toBe('Chapter 3');
    expect(missing).not.toContain('Chapter 28');
  });

  it('sends and names only documents for whoever leaves the rest here', async () => {
    await storeProject(element('one', 'Chapter One'));
    refused.add(document('one'));
    state.update(s => ({ ...s, pendingUploads: ['cover-1'] }));

    const result = await service.send(KEY, undefined, 'documents');

    expect(result).toEqual({ reached: true, missing: ['Chapter One'] });
    expect(media.checkSyncStatus).not.toHaveBeenCalled();
    expect(snapshots.sendPendingSnapshots).not.toHaveBeenCalled();
    // Not all of it was looked at, so nothing is known about the rest.
    expect(state().contentPending).toBeUndefined();

    serverAnswers(0);
    const away = await service.send(KEY, undefined, 'documents');
    expect(away).toEqual({ reached: false, missing: ['Chapter One'] });
  });

  it('names the chapter the server did not keep, and sends the others', async () => {
    await storeProject(
      ...[1, 2, 3, 4, 5, 6].map(n => element(`c${n}`, `Chapter ${n}`))
    );
    refused.add(document('c5'));

    const result = await service.send(KEY);

    expect(result).toEqual({ reached: true, missing: ['Chapter 5'] });
    expect(held.size).toBe(6);
  });

  describe('a tree the server project is not known to have held', () => {
    const treeWith = (name: string) => {
      const doc = new Y.Doc();
      doc.getArray('elements').push([element('one', name)]);
      return doc;
    };

    beforeEach(async () => {
      wasHeld = false;
      await storeProject(element('one', 'Chapter One'));
    });

    it('keeps everything back when the server has another project', async () => {
      vi.spyOn(service as any, 'readTree').mockResolvedValue(treeWith('Old'));
      readServerCopy.mockResolvedValue(treeWith('New'));

      const result = await service.send(KEY);

      expect(result).toEqual({ reached: true, missing: ['the whole project'] });
      expect(readServerCopy).toHaveBeenCalledWith(TREE);
      expect(sendDocuments).not.toHaveBeenCalled();
      expect(media.checkSyncStatus).not.toHaveBeenCalled();
      expect(snapshots.sendPendingSnapshots).not.toHaveBeenCalled();
    });

    it('sends no title or cover to another project either', async () => {
      state.update(s => ({ ...s, pendingMetadata: { title: 'Old title' } }));
      vi.spyOn(service as any, 'readTree').mockResolvedValue(treeWith('Old'));
      readServerCopy.mockResolvedValue(treeWith('New'));

      const { missing } = await service.send(KEY);

      expect(missing).toEqual(['the whole project']);
      expect(backgroundSync.syncPendingItems).not.toHaveBeenCalled();
    });

    it('is sent to the project that was created from it, whoever wrote there since', async () => {
      state.update(s => ({ ...s, createdAs: 'p1' }));
      vi.spyOn(service as any, 'readTree').mockResolvedValue(treeWith('Old'));
      readServerCopy.mockResolvedValue(treeWith('New'));

      await expect(service.send(KEY)).resolves.toEqual({
        reached: true,
        missing: [],
      });
      expect(sent()).toEqual([TREE, document('one')]);
    });

    it('goes by the project that this is noted to be a copy of', async () => {
      const readTree = vi.spyOn(service as any, 'readTree');
      readTree.mockResolvedValue(treeWith('Old'));
      readServerCopy.mockResolvedValue(treeWith('New'));
      activation.initialize.mockImplementation(() => {
        activation.projectIdOf.mockReturnValue('p1');
        return Promise.resolve();
      });

      const { missing } = await service.send(KEY);

      expect(missing).toEqual([]);
      expect(activation.projectIdOf).toHaveBeenCalledWith(KEY);
      expect(sent()).toEqual([TREE, document('one')]);
      expect(readServerCopy).not.toHaveBeenCalled();
    });

    it('is sent to a project that shares its first edits', async () => {
      const local = treeWith('Chapter One');
      const remote = new Y.Doc();
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(local));
      vi.spyOn(service as any, 'readTree').mockResolvedValue(local);
      readServerCopy.mockResolvedValue(remote);

      await expect(service.send(KEY)).resolves.toEqual({
        reached: true,
        missing: [],
      });
      expect(sent()).toEqual([TREE, document('one')]);
    });

    it('is sent to a project that has nothing yet', async () => {
      vi.spyOn(service as any, 'readTree').mockResolvedValue(treeWith('One'));
      readServerCopy.mockResolvedValue(new Y.Doc());

      await service.send(KEY);

      expect(sent()).toEqual([TREE, document('one')]);
    });

    it.each([
      ['still empty', 'Novel', null, true],
      ['of another title', 'Another Novel', null, false],
      ['with another tree', 'Novel', 'New', false],
    ])(
      'tells whether the project there was created from it: %s',
      async (_, title, there, isCreated) => {
        const project = { id: 'p1', title };
        projectsApi.getProject.mockReturnValue(of(project));
        vi.spyOn(service as any, 'readTree').mockResolvedValue(treeWith('Old'));
        readServerCopy.mockResolvedValue(
          there === null ? new Y.Doc() : treeWith(there)
        );

        await expect(service.findCreated(KEY, 'Novel')).resolves.toBe(
          isCreated ? project : null
        );
      }
    );
  });

  it('names what the server took but could not store', async () => {
    await storeProject(
      element('one', 'Chapter One'),
      element('two', 'Chapter Two'),
      element('hero', 'Mira', ElementType.Worldbuilding)
    );
    held.add(document('two'));
    const unsaved = [document('two'), document('hero')];
    manifest.getManifest.mockResolvedValue({ documents: [], unsaved });

    const missing = ['Chapter Two', 'Mira'];
    expect(await service.send(KEY)).toEqual({ reached: true, missing });
    // Not noted, so it is sent again the next time.
    expect(held).not.toContain(entry('hero'));
  });

  it('goes by what arrived when an older server does not say what it stored', async () => {
    await storeProject(element('one', 'Chapter One'));
    manifest.getManifest.mockResolvedValue({ documents: [] });

    expect(await service.send(KEY)).toEqual({ reached: true, missing: [] });
    expect(held).toEqual(new Set([TREE, document('one')]));
  });

  it('notes what the server says after it got everything', async () => {
    await storeProject(element('one', 'Chapter One'));
    const list = (revision: string): DocumentSyncManifest => ({
      documents: [{ documentId: document('one'), revision }],
    });
    manifest.getManifest
      .mockResolvedValueOnce(list('before'))
      .mockResolvedValueOnce(list('after'));

    await service.send(KEY);

    expect(manifest.getManifest).toHaveBeenCalledWith('ada', 'road');
    expect(confirmedBy).toEqual([{ projectId: 'p1', manifest: list('after') }]);
  });

  it.each([
    ['at first', []],
    ['in the end', [{ documents: [] }]],
  ])('calls nothing safe when the server has no list %s', async (_, lists) => {
    await storeProject(element('one', 'Chapter One'));
    manifest.getManifest.mockResolvedValue(null);
    for (const list of lists) manifest.getManifest.mockResolvedValueOnce(list);

    const { reached, missing } = await service.send(KEY);

    expect(reached).toBe(false);
    expect(missing).toContain('Chapter One');
    expect(held.size).toBe(0);
    expect(state().contentPending).toBe(true);
  });

  it('names a cover that waits when the server has no such project', async () => {
    projectsApi.getProject.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 404 }))
    );
    state.update(s => ({ ...s, pendingUploads: ['cover-1'] }));

    const { missing } = await service.send(KEY);

    expect(missing).toHaveLength(1);
    expect(state().contentPending).toBe(true);
  });

  it('remembers a project until the server has all of it', async () => {
    await storeProject(element('one', 'Chapter One'));
    refused.add(document('one'));
    sendDocuments.mockImplementationOnce(() => {
      expect(state().contentPending).toBe(true);
      return Promise.resolve({ digests: new Map() });
    });

    await service.send(KEY);
    expect(state().contentPending).toBe(true);

    refused.clear();
    await service.send(KEY);
    expect(state().contentPending).toBe(false);
  });

  it('stops opening documents when none arrives, and names them all', async () => {
    await storeProject(
      ...Array.from({ length: 20 }, (_, n) => element(`c${n}`, `Chapter ${n}`))
    );
    sendDocuments.mockResolvedValue({ digests: new Map() });

    const { missing } = await service.send(KEY);

    expect(missing).toHaveLength(21);
    expect(sent()).toHaveLength(6);
  });

  it('says that the server is away, and what it is not known to have', async () => {
    await storeProject(
      element('one', 'Chapter One'),
      element('two', 'Chapter Two')
    );
    held = new Set([TREE, document('one')]);
    serverAnswers(0);

    expect(await service.send(KEY)).toEqual({
      reached: false,
      missing: ['Chapter Two'],
    });
    expect(sent()).toEqual([]);
  });

  it('notices when the server goes away in the middle', async () => {
    await storeProject(
      ...[1, 2, 3, 4].map(n => element(`c${n}`, `Chapter ${n}`))
    );
    sendDocuments.mockImplementationOnce(() =>
      Promise.resolve({ digests: new Map() })
    );
    sendDocuments.mockImplementationOnce(() => {
      serverAnswers(503);
      return Promise.resolve({ digests: new Map() });
    });

    expect(await service.send(KEY)).toEqual({
      reached: false,
      missing: [TREE_NAME, 'Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4'],
    });
  });

  it('keeps everything back from another project than the noted one', async () => {
    await storeProject(element('one', 'Chapter One'));
    state.update(s => ({ ...s, pendingMetadata: { title: 'Old title' } }));
    activation.projectIdOf.mockReturnValue('p0');

    const result = await service.send(KEY);

    expect(result).toEqual({ reached: true, missing: ['the whole project'] });
    expect(sent()).toEqual([]);
    expect(backgroundSync.syncPendingItems).not.toHaveBeenCalled();
    expect(media.checkSyncStatus).not.toHaveBeenCalled();
    expect(snapshots.sendPendingSnapshots).not.toHaveBeenCalled();
  });

  describe('sendChanges', () => {
    const NOTHING = { refused: [], unknown: [] };

    beforeEach(async () => {
      await storeProject(
        element('one', 'Chapter One'),
        element('two', 'Chapter Two'),
        element('open', 'On the screen'),
        element('hero', 'Mira', ElementType.Worldbuilding)
      );
    });

    it('sends what the server lacks, by name', async () => {
      doubtful = new Set([document('two'), entry('hero')]);

      await expect(service.sendChanges(KEY)).resolves.toEqual(NOTHING);

      expect(sent()).toEqual([entry('hero'), document('two')]);
      expect(sendDocuments.mock.calls[0][4].get(entry('hero'))).toBe('Mira');
      expect(held).toEqual(new Set([document('two'), entry('hero')]));
    });

    it('leaves the tree and open chapters to their own connections', async () => {
      doubtful = new Set([TREE, document('one'), document('open')]);
      connected = [document('open')];

      await service.sendChanges(KEY);

      expect(sent()).toEqual([document('one')]);
    });

    it('passes over what is not on this device either', async () => {
      vi.spyOn(service as any, 'readElements').mockResolvedValue([
        element('elsewhere', 'Never opened here'),
      ]);
      doubtful = new Set([document('elsewhere')]);

      await service.sendChanges(KEY);

      expect(sent()).toEqual([]);
    });

    describe('for somebody who may only read', () => {
      beforeEach(() => {
        const access = { canRead: true, canWrite: false };
        projectsApi.getProject.mockReturnValue(of({ id: 'p1', access }));
      });

      it('asks for nothing when they wrote nothing', async () => {
        doubtful = new Set([document('one')]);

        await expect(service.sendChanges(KEY)).resolves.toEqual(NOTHING);

        expect(manifest.getManifest).not.toHaveBeenCalled();
        expect(compareChapter).not.toHaveBeenCalled();
        expect(sent()).toEqual([]);
        expect(snapshots.sendPendingSnapshots).not.toHaveBeenCalled();
      });

      it('names what they wrote and the server refuses', async () => {
        edited = new Set([entry('hero'), document('one'), document('two')]);
        refused = new Set([entry('hero'), document('two')]);

        await expect(service.sendChanges(KEY)).resolves.toEqual({
          refused: [
            { documentId: document('two'), name: 'Chapter Two' },
            { documentId: entry('hero'), name: 'Mira' },
          ],
          unknown: [],
        });

        // The server has all of it, so it isn't asked again
        expect(held).toEqual(new Set([document('one')]));
        expect(compareChapter.mock.calls.every(call => call[4])).toBe(true);
        expect(compareEntry.mock.calls[0][4]).toBe('Mira');
      });

      it('looks at the tree as well when an edit may not have been sent', async () => {
        refused = new Set([TREE]);
        await expect(service.sendChanges(KEY)).resolves.toEqual(NOTHING);

        state.update(s => ({ ...s, contentPending: true }));
        await expect(service.sendChanges(KEY)).resolves.toEqual({
          refused: [{ documentId: TREE, name: TREE_NAME }],
          unknown: [],
        });
      });

      it('tells what could not be compared from what was not refused', async () => {
        edited = new Set([document('one'), document('two')]);
        refused = new Set([document('two')]);
        compareChapter.mockRejectedValueOnce(new Error('Sync timeout'));

        await expect(service.sendChanges(KEY)).resolves.toEqual({
          refused: [{ documentId: document('two'), name: 'Chapter Two' }],
          unknown: [document('one')],
        });
        expect(held).toEqual(new Set());
      });

      it('knows nothing of a chapter when it could not be asked about', async () => {
        edited = new Set([document('one')]);
        compareChapter.mockResolvedValueOnce(null);

        await expect(service.sendChanges(KEY)).resolves.toEqual({
          refused: [],
          unknown: [document('one')],
        });
      });
    });

    it('gives no answer when the notes on what was edited are unreadable', async () => {
      const access = { canRead: true, canWrite: false };
      projectsApi.getProject.mockReturnValue(of({ id: 'p1', access }));
      vi.spyOn(
        TestBed.inject(DocumentSyncPlannerService),
        'findEdited'
      ).mockRejectedValueOnce(new Error('unreadable'));

      await expect(service.sendChanges(KEY)).resolves.toBeNull();
    });

    it('sends nothing to another project than the one this is a copy of', async () => {
      doubtful = new Set([document('one')]);
      activation.projectIdOf.mockReturnValue('p0');

      await service.sendChanges(KEY);

      expect(manifest.getManifest).not.toHaveBeenCalled();
      expect(sent()).toEqual([]);
      expect(snapshots.sendPendingSnapshots).not.toHaveBeenCalled();
    });

    it('takes two requests when the server has everything', async () => {
      await service.sendChanges(KEY);

      expect(projectsApi.getProject).toHaveBeenCalledOnce();
      expect(manifest.getManifest).toHaveBeenCalledOnce();
      expect(sent()).toEqual([]);
    });

    it.each([404, 0])(
      'sends nothing when the server answers with %i',
      async status => {
        doubtful = new Set([document('one')]);
        serverAnswers(status);

        await expect(service.sendChanges(KEY)).resolves.toBeNull();
        expect(sent()).toEqual([]);
      }
    );

    it('sends nothing when the server has no list', async () => {
      doubtful = new Set([document('one')]);
      manifest.getManifest.mockResolvedValue(null);

      await expect(service.sendChanges(KEY)).resolves.toBeNull();
      expect(sent()).toEqual([]);
    });

    it('sends the snapshots that wait here too', async () => {
      await service.sendChanges(KEY);

      expect(snapshots.sendPendingSnapshots).toHaveBeenCalledWith(KEY);
    });

    it("keeps a collaborator's snapshots, which the server refuses", async () => {
      doubtful = new Set([document('one')]);
      const access = { canRead: true, canWrite: true, isOwner: false };
      projectsApi.getProject.mockReturnValue(of({ id: 'p1', access }));

      await service.sendChanges(KEY);

      expect(sent()).toEqual([document('one')]);
      expect(snapshots.sendPendingSnapshots).not.toHaveBeenCalled();
    });

    it('waits until the whole project was sent', async () => {
      doubtful = new Set([document('one')]);

      await Promise.all([service.send(KEY), service.sendChanges(KEY)]);

      expect(sent().filter(id => id === document('one'))).toHaveLength(1);
    });
  });

  describe('a project that waits to be created', () => {
    const waiting = { pendingCreation: {} } as Partial<ProjectSyncState>;

    beforeEach(async () => {
      await storeProject(element('one', 'Chapter One'));
      state.update(s => ({ ...s, ...waiting }));
    });

    it('is created first', async () => {
      serverAnswers(404);
      backgroundSync.syncPendingItems.mockImplementation(() => {
        projectsApi.getProject.mockReturnValue(of({ id: 'p1' }));
        state.update(s => ({ ...s, pendingCreation: undefined }));
        return Promise.resolve(true);
      });

      expect(await service.send(KEY)).toEqual({ reached: true, missing: [] });
      expect(held).toEqual(new Set([TREE, document('one')]));
    });

    it('is missing as a whole when another one has its address', async () => {
      const result = await service.send(KEY);

      expect(result).toEqual({ reached: true, missing: ['the whole project'] });
      expect(sent()).toEqual([]);
    });

    it('is missing as a whole while the server is away', async () => {
      serverAnswers(0);

      expect(await service.send(KEY)).toEqual({
        reached: false,
        missing: ['the whole project'],
      });
    });
  });

  it.each([301, 403, 404])(
    'counts a project as missing when the server answers %d for it',
    async status => {
      await storeProject(element('one', 'Chapter One'));
      serverAnswers(status);

      expect(await service.send(KEY)).toEqual({
        reached: true,
        missing: ['the whole project'],
      });
    }
  );

  it('misses nothing of a project that is gone and not stored here', async () => {
    await storeDocument('ada:other:elements');
    serverAnswers(404);

    expect(await service.send(KEY)).toEqual({ reached: true, missing: [] });
  });

  it('names what a reset left of a project that is gone', async () => {
    serverAnswers(404);
    localStorage.listMedia.mockResolvedValue([
      { mediaId: 'img-1', mimeType: 'image/png' },
      { mediaId: 'published-zg94uERvDsg8', mimeType: 'application/pdf' },
    ]);
    localSnapshots.listIdsForProject.mockResolvedValue(['a', 'b']);

    const { missing } = await service.send(KEY);
    expect(missing).toEqual(['pictures and files (1)', 'snapshots (2)']);

    const reset = await service.send(KEY, undefined, 'documents');
    expect(reset.missing).toEqual([]);
  });

  it('names details and a cover that are still waiting afterwards', async () => {
    state.update(s => ({
      ...s,
      pendingMetadata: { title: 'New title' },
      pendingUploads: ['cover-1'],
    }));
    media.checkSyncStatus.mockResolvedValue({
      items: [{ mediaId: 'cover-1', status: 'local-only' }],
    });

    const { missing } = await service.send(KEY);

    expect(missing).toEqual(['title and description', 'cover']);
    // As a file it would no longer wait to become the project's cover.
    expect(media.uploadToServer).not.toHaveBeenCalled();
  });

  describe('files', () => {
    beforeEach(() => {
      media.checkSyncStatus.mockResolvedValue({
        items: [
          { mediaId: 'a', status: 'local-only' },
          { mediaId: 'b', status: 'synced' },
          { mediaId: 'c', status: 'local-only' },
          { mediaId: 'd', status: 'local-only' },
        ],
      });
    });

    it('go on after one that failed, which is counted', async () => {
      media.uploadToServer.mockRejectedValueOnce(new Error('503'));

      const { missing } = await service.send(KEY);

      expect(missing).toEqual(['pictures and files (1)']);
      expect(media.uploadToServer.mock.calls.map(([, id]) => id)).toEqual([
        'a',
        'c',
        'd',
      ]);
    });

    it('leave out published books and pages, which are no media', async () => {
      const file = (mediaId: string, mimeType: string) => ({
        mediaId,
        mimeType,
        status: 'local-only',
      });
      media.checkSyncStatus.mockResolvedValue({
        items: [
          file('published-zg94uERvDsg8', 'text/markdown;charset=utf-8'),
          file(
            'published-8f14e45f-ceea-467f-9d2c-2f5c1f0a7b31',
            'application/zip'
          ),
          // Files of the project that only have such a name
          file('published-poems', 'application/pdf'),
          file('published-map-of-coast', 'image/png'),
        ],
      });

      expect((await service.send(KEY)).missing).toEqual([]);
      expect(media.uploadToServer.mock.calls.map(([, id]) => id)).toEqual([
        'published-poems',
        'published-map-of-coast',
      ]);
    });

    it('stop when the storage on the server is full', async () => {
      media.uploadToServer
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new MediaQuotaExceededError('c'));

      const { missing } = await service.send(KEY);

      expect(missing).toEqual([
        'pictures and files (2, the storage space on the server is full)',
      ]);
      expect(media.uploadToServer).toHaveBeenCalledTimes(2);
    });
  });

  it('counts the snapshots the server did not take', async () => {
    snapshots.sendPendingSnapshots.mockResolvedValue([{}, {}]);

    expect((await service.send(KEY)).missing).toEqual(['snapshots (2)']);
  });

  it('says how many snapshots it has sent', async () => {
    snapshots.sendPendingSnapshots.mockImplementation(
      (_key: string, onProgress: (done: number, total: number) => void) => {
        onProgress(120, 400);
        return Promise.resolve([]);
      }
    );
    const onProgress = vi.fn();

    await service.send(KEY, onProgress);

    expect(onProgress).toHaveBeenLastCalledWith(
      'Sending snapshots: 120 of 400'
    );
  });

  it("names a collaborator's snapshots without sending them, which the server refuses", async () => {
    projectsApi.getProject.mockReturnValue(
      of({ id: 'p1', access: { isOwner: false } })
    );
    snapshots.findUnsentSnapshots.mockResolvedValue([
      { name: 'Before the rewrite' },
      // Made by the app itself whenever somebody leaves a chapter
      {
        name: 'Auto-save — Chapter 1 — Dec 26',
        description: 'Automatic snapshot of 26 December',
      },
    ]);

    expect((await service.send(KEY)).missing).toEqual(['snapshots (1)']);
    expect(snapshots.sendPendingSnapshots).not.toHaveBeenCalled();
  });

  it('names a few missing things and counts the rest', () => {
    expect(service.describe('The Road', ['One', 'Two'])).toBe(
      'The Road: One, Two'
    );
    expect(
      service.describe('The Road', ['1', '2', '3', '4', '5', '6', '7'])
    ).toBe('The Road: 1, 2, 3, 4, 5 and 2 more');
  });
});
