import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Project } from '@inkweld/index';
import { StorageContextService } from '@services/core/storage-context.service';
import { DocumentStorageService } from '@services/local/document-storage.service';
import { LocalProjectElementsService } from '@services/local/local-project-elements.service';
import { LiveDocumentRegistryService } from '@services/project/live-document-registry.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { YDocAccessService } from './ydoc-access.service';

describe('YDocAccessService', () => {
  let service: YDocAccessService;
  let project: ReturnType<typeof signal<Project | undefined>>;
  let liveElements: Y.Doc;
  let localElements: {
    getYjsDocument: ReturnType<typeof vi.fn>;
    getOpenYjsDocument: ReturnType<typeof vi.fn>;
  };
  let documentService: {
    getConnectedYDoc: ReturnType<typeof vi.fn>;
    hasLocalContent: ReturnType<typeof vi.fn>;
    databaseHasContent: ReturnType<typeof vi.fn>;
  };
  let worldbuilding: { getYDoc: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    project = signal<Project | undefined>(undefined);
    liveElements = new Y.Doc();
    localElements = {
      getYjsDocument: vi.fn().mockResolvedValue(liveElements),
      getOpenYjsDocument: vi.fn().mockReturnValue(null),
    };
    documentService = {
      getConnectedYDoc: vi.fn().mockReturnValue(null),
      hasLocalContent: vi.fn().mockResolvedValue(false),
      databaseHasContent: vi.fn().mockResolvedValue(false),
    };
    worldbuilding = { getYDoc: vi.fn().mockReturnValue(null) };

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        YDocAccessService,
        {
          provide: StorageContextService,
          useValue: {
            prefixDocumentId: (id: string) => `cloud-x:${id}`,
            databaseRemoval$: new Subject(),
          },
        },
        { provide: LocalProjectElementsService, useValue: localElements },
        { provide: LiveDocumentRegistryService, useValue: documentService },
        { provide: WorldbuildingService, useValue: worldbuilding },
        { provide: ProjectStateService, useValue: { project } },
      ],
    });
    service = TestBed.inject(YDocAccessService);
  });

  it('builds the prefixed elements doc id', () => {
    expect(service.elementsDocId('bobby', 'novel')).toBe(
      'cloud-x:bobby:novel:elements'
    );
  });

  it('checks prose documents by their bare id (the registry scopes it)', async () => {
    documentService.hasLocalContent.mockResolvedValue(true);
    expect(await service.documentExists('bobby:novel:e1')).toBe(true);
    expect(documentService.hasLocalContent).toHaveBeenCalledWith(
      'bobby:novel:e1',
      'reject'
    );
  });

  it('checks worldbuilding docs under their profile-scoped database name', async () => {
    documentService.databaseHasContent.mockResolvedValue(true);
    expect(
      await service.worldbuildingExists('worldbuilding:bobby:novel:w1')
    ).toBe(true);
    expect(documentService.databaseHasContent).toHaveBeenCalledWith(
      'cloud-x:worldbuilding:bobby:novel:w1',
      'reject'
    );
  });

  it('loads a headless prose document from its profile-scoped database', async () => {
    const prefix = vi.spyOn(
      TestBed.inject(StorageContextService),
      'prefixDocumentId'
    );

    const headless = await service.acquireDocument('bobby:novel:e9');
    await headless.release();

    expect(prefix).toHaveBeenCalledWith('bobby:novel:e9');
    expect(prefix).toHaveReturnedWith('cloud-x:bobby:novel:e9');
  });

  it('knows a project that was removed while it is open here', () => {
    const isRemoved = vi
      .spyOn(TestBed.inject(DocumentStorageService), 'isRemoved')
      .mockImplementation(name => name === 'cloud-x:bobby:novel:elements');

    expect(service.isRemoved('bobby', 'novel')).toBe(true);
    expect(service.isRemoved('bobby', 'essay')).toBe(false);
    expect(isRemoved).toHaveBeenCalledTimes(2);
  });

  it('uses the live elements doc only for the open project', async () => {
    project.set({ username: 'bobby', slug: 'novel' } as Project);

    const open = await service.acquireElements('bobby', 'novel');
    expect(open.live).toBe(true);
    expect(open.doc).toBe(liveElements);
    await open.release();
    expect(liveElements.isDestroyed).toBe(false);

    const other = await service.acquireElements('bobby', 'other');
    expect(other.live).toBe(false);
    expect(other.doc).not.toBe(liveElements);
    expect(localElements.getYjsDocument).toHaveBeenCalledTimes(1);
    await other.flush();
    await other.release();
    expect(other.doc.isDestroyed).toBe(true);
  });

  it('prefers a connected document doc and falls back to headless', async () => {
    const live = new Y.Doc();
    documentService.getConnectedYDoc.mockReturnValueOnce(live);

    const connected = await service.acquireDocument('bobby:novel:e1');
    expect(connected.live).toBe(true);
    expect(connected.doc).toBe(live);

    const headless = await service.acquireDocument('bobby:novel:e2');
    expect(headless.live).toBe(false);
    headless.doc.getText('t').insert(0, 'x');
    await headless.flush();
    await headless.release();
    expect(headless.doc.isDestroyed).toBe(true);
  });

  it('prefers a connected worldbuilding doc and falls back to headless', async () => {
    const live = new Y.Doc();
    worldbuilding.getYDoc.mockReturnValueOnce(live);

    const connected = await service.acquireWorldbuilding(
      'bobby',
      'novel',
      { id: 'w1', name: 'Mira' },
      'worldbuilding:bobby:novel:w1'
    );
    expect(connected.live).toBe(true);
    expect(worldbuilding.getYDoc).toHaveBeenCalledWith('w1', 'bobby', 'novel');

    const prefix = vi.spyOn(
      TestBed.inject(StorageContextService),
      'prefixDocumentId'
    );
    const headless = await service.acquireWorldbuilding(
      'bobby',
      'novel',
      { id: 'w2', name: 'Mira' },
      'worldbuilding:bobby:novel:w2'
    );
    expect(headless.live).toBe(false);
    expect(prefix).toHaveReturnedWith('cloud-x:worldbuilding:bobby:novel:w2');
    await headless.release();
  });

  it('keeps what was filled in when a blank copy is pulled', async () => {
    const entry = (clientID: number, values: Record<string, string>) => {
      const ydoc = new Y.Doc();
      ydoc.clientID = clientID;
      const map = ydoc.getMap('worldbuilding');
      for (const [key, value] of Object.entries(values)) map.set(key, value);
      return Y.encodeStateAsUpdate(ydoc);
    };
    const { doc, release } = await service.acquireWorldbuilding(
      'bobby',
      'novel',
      { id: 'w1', name: 'Mira' },
      'worldbuilding:bobby:novel:w1'
    );

    // The higher client id wins, so the blank copy would.
    Y.applyUpdate(doc, entry(2 ** 30, { name: 'Mira Voss', age: '42' }));
    Y.applyUpdate(doc, entry(2 ** 31, { name: 'Mira', age: '' }));

    expect(doc.getMap('worldbuilding').toJSON()).toEqual({
      name: 'Mira Voss',
      age: '42',
    });
    await release();
  });

  describe('an editor opening the doc while a headless copy is held', () => {
    /** A change written to the headless copy, as a pull from the cloud would */
    function pull(doc: Y.Doc): void {
      doc.getMap('m').set('k', 'from the cloud');
    }

    it('hands a prose document what was pulled', async () => {
      const headless = await service.acquireDocument('bobby:novel:e1');
      pull(headless.doc);
      await headless.flush();

      // The editor read IndexedDB before the flush, so it has nothing yet
      const live = new Y.Doc();
      const origins: unknown[] = [];
      live.on('update', (_u: Uint8Array, origin: unknown) =>
        origins.push(origin)
      );
      documentService.getConnectedYDoc.mockReturnValue(live);
      await headless.release();

      expect(documentService.getConnectedYDoc).toHaveBeenLastCalledWith(
        'bobby:novel:e1'
      );
      expect(live.getMap('m').get('k')).toBe('from the cloud');
      expect(origins).toEqual(['cloud-sync']);
    });

    it('hands a worldbuilding doc what was pulled', async () => {
      const headless = await service.acquireWorldbuilding(
        'bobby',
        'novel',
        { id: 'w1', name: 'Mira' },
        'worldbuilding:bobby:novel:w1'
      );
      pull(headless.doc);

      const live = new Y.Doc();
      worldbuilding.getYDoc.mockReturnValue(live);
      await headless.release();

      expect(worldbuilding.getYDoc).toHaveBeenLastCalledWith(
        'w1',
        'bobby',
        'novel'
      );
      expect(live.getMap('m').get('k')).toBe('from the cloud');
    });

    it('hands the elements doc of a project opened meanwhile what was pulled', async () => {
      const headless = await service.acquireElements('bobby', 'novel');
      expect(headless.live).toBe(false);
      pull(headless.doc);

      localElements.getOpenYjsDocument.mockReturnValue(liveElements);
      await headless.release();

      expect(localElements.getOpenYjsDocument).toHaveBeenCalledWith(
        'bobby',
        'novel'
      );
      expect(liveElements.getMap('m').get('k')).toBe('from the cloud');
    });

    it('leaves nothing to merge when no editor opened it', async () => {
      const headless = await service.acquireDocument('bobby:novel:e1');
      pull(headless.doc);
      await headless.release();

      expect(headless.doc.isDestroyed).toBe(true);
    });
  });
});
