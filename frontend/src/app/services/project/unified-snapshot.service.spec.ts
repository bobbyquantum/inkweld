import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  type DocumentSnapshot,
  ElementType,
  type Project,
  SnapshotsService,
} from '@inkweld/index';
import { readProseTabs, writeProseTabs } from '@utils/prose-tabs';
import { xmlFragmentToXmlString } from '@utils/yjs-xml-serializer';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  prosemirrorToYXmlFragment,
  yXmlFragmentToProseMirrorRootNode,
} from 'y-prosemirror';
import * as Y from 'yjs';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { extendedSchema } from '../../components/element-ref/extended-schema';
import { REQUEST_AUTH_TOKEN } from '../../interceptors/auth.interceptor';
import { type ProjectElement } from '../../models/project-element';
import { AuthTokenService } from '../auth/auth-token.service';
import { LoggerService } from '../core/logger.service';
import {
  LocalSnapshotService,
  type SnapshotInfo,
  type StoredSnapshot,
} from '../local/local-snapshot.service';
import { ElementSyncProviderFactory } from '../sync/element-sync-provider.factory';
import {
  createEntryDoc,
  isPrepared,
  writePrepared,
} from '../worldbuilding/entry-values';
import { WorldbuildingService } from '../worldbuilding/worldbuilding.service';
import { DocumentService } from './document.service';
import { ProjectStateService } from './project-state.service';
import { UnifiedSnapshotService } from './unified-snapshot.service';

describe('UnifiedSnapshotService', () => {
  let service: UnifiedSnapshotService;
  let projectSignal: ReturnType<typeof signal<Project | undefined>>;
  let elementsSignal: ReturnType<typeof signal<ProjectElement[]>>;

  // Mock services
  let projectState: {
    project: ReturnType<typeof signal<Project | undefined>>;
    elements: ReturnType<typeof signal<ProjectElement[]>>;
  };
  let documentService: { getYDoc: ReturnType<typeof vi.fn> };
  let localSnapshots: {
    createSnapshot: ReturnType<typeof vi.fn>;
    listSnapshotsForDocument: ReturnType<typeof vi.fn>;
    listSnapshotsForProject: ReturnType<typeof vi.fn>;
    getSnapshotById: ReturnType<typeof vi.fn>;
    deleteSnapshotById: ReturnType<typeof vi.fn>;
    getUnsyncedSnapshots: ReturnType<typeof vi.fn>;
    getSnapshotsForExport: ReturnType<typeof vi.fn>;
    importSnapshot: ReturnType<typeof vi.fn>;
    markSynced: ReturnType<typeof vi.fn>;
  };
  let syncFactory: { isLocalMode: ReturnType<typeof vi.fn> };
  let snapshotsApi: {
    createProjectSnapshot: ReturnType<typeof vi.fn>;
    listProjectSnapshots: ReturnType<typeof vi.fn>;
    previewProjectSnapshot: ReturnType<typeof vi.fn>;
    deleteProjectSnapshot: ReturnType<typeof vi.fn>;
  };
  let worldbuildingService: { getYDoc: ReturnType<typeof vi.fn> };
  let logger: {
    debug: ReturnType<typeof vi.fn>;
    info: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };

  const mockProject: Partial<Project> = {
    username: 'testuser',
    slug: 'test-project',
    title: 'Test Project',
  };

  // Helper to create ProjectElement with all required properties
  const createElement = (
    id: string,
    name: string,
    type: ElementType
  ): ProjectElement => ({
    id,
    name,
    type,
    level: 0,
    order: 0,
    parentId: null,
    expandable: type === ElementType.Folder,
    version: 1,
    metadata: {},
  });

  const mockElement = createElement('doc-123', 'Chapter 1', ElementType.Item);

  const mockStoredSnapshot: StoredSnapshot = {
    id: 'testuser/test-project:doc-123:snap-1',
    projectKey: 'testuser/test-project',
    documentId: 'doc-123',
    name: 'Test Snapshot',
    description: 'Test description',
    xmlContent: '<paragraph>Test content</paragraph>',
    wordCount: 10,
    createdAt: '2025-01-01T00:00:00.000Z',
    synced: false,
  };

  const mockSnapshotInfo: SnapshotInfo = {
    id: 'testuser/test-project:doc-123:snap-1',
    documentId: 'doc-123',
    name: 'Test Snapshot',
    description: 'Test description',
    wordCount: 10,
    createdAt: '2025-01-01T00:00:00.000Z',
    synced: false,
  };

  const mockServerSnapshot: DocumentSnapshot = {
    id: 'server-snap-1',
    documentId: 'doc-123',
    name: 'Server Snapshot',
    description: 'From server',
    wordCount: 20,
    createdAt: '2025-01-02T00:00:00.000Z',
  };

  beforeEach(() => {
    projectSignal = signal<Project | undefined>(mockProject as Project);
    elementsSignal = signal<ProjectElement[]>([mockElement]);

    projectState = {
      project: projectSignal,
      elements: elementsSignal,
    };

    documentService = {
      getYDoc: vi.fn().mockResolvedValue(new Y.Doc()),
    };

    localSnapshots = {
      createSnapshot: vi.fn().mockResolvedValue(mockStoredSnapshot),
      listSnapshotsForDocument: vi.fn().mockResolvedValue([mockSnapshotInfo]),
      listSnapshotsForProject: vi.fn().mockResolvedValue([mockSnapshotInfo]),
      getSnapshotById: vi.fn().mockResolvedValue(mockStoredSnapshot),
      deleteSnapshotById: vi.fn().mockResolvedValue(undefined),
      getUnsyncedSnapshots: vi.fn().mockResolvedValue([]),
      getSnapshotsForExport: vi.fn().mockResolvedValue([mockStoredSnapshot]),
      importSnapshot: vi.fn().mockResolvedValue(mockStoredSnapshot),
      markSynced: vi.fn().mockResolvedValue(undefined),
    };

    syncFactory = {
      isLocalMode: vi.fn().mockReturnValue(false),
    };

    snapshotsApi = {
      createProjectSnapshot: vi.fn().mockReturnValue(of(mockServerSnapshot)),
      listProjectSnapshots: vi.fn().mockReturnValue(of([mockServerSnapshot])),
      previewProjectSnapshot: vi
        .fn()
        .mockReturnValue(
          of({ ...mockServerSnapshot, yDocState: btoa('test') })
        ),
      deleteProjectSnapshot: vi
        .fn()
        .mockReturnValue(of({ message: 'Deleted' })),
    };

    worldbuildingService = {
      getYDoc: vi.fn().mockReturnValue(new Y.Doc()),
    };

    logger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        UnifiedSnapshotService,
        { provide: ProjectStateService, useValue: projectState },
        { provide: DocumentService, useValue: documentService },
        { provide: LocalSnapshotService, useValue: localSnapshots },
        { provide: ElementSyncProviderFactory, useValue: syncFactory },
        { provide: SnapshotsService, useValue: snapshotsApi },
        { provide: WorldbuildingService, useValue: worldbuildingService },
        { provide: LoggerService, useValue: logger },
      ],
    });

    service = TestBed.inject(UnifiedSnapshotService);
  });

  describe('initial state', () => {
    it('should be created', () => {
      expect(service).toBeTruthy();
    });

    it('should initialize isSyncing as false', () => {
      expect(service.isSyncing()).toBe(false);
    });
  });

  describe('createSnapshot', () => {
    it('should throw error when no active project', async () => {
      projectSignal.set(undefined);

      await expect(
        service.createSnapshot('doc-123', 'Test Snapshot')
      ).rejects.toThrow('No active project');
    });

    it('should throw error when document not found', async () => {
      documentService.getYDoc.mockResolvedValue(null);

      await expect(
        service.createSnapshot('doc-123', 'Test Snapshot')
      ).rejects.toThrow('Document doc-123 not found or not loaded');
    });

    it('should create snapshot locally first', async () => {
      const ydoc = new Y.Doc();
      const prosemirror = ydoc.getXmlFragment('prosemirror');
      ydoc.transact(() => {
        const para = new Y.XmlElement('paragraph');
        para.insert(0, [new Y.XmlText('Hello world')]);
        prosemirror.insert(0, [para]);
      });

      documentService.getYDoc.mockResolvedValue(ydoc);
      localSnapshots.createSnapshot.mockResolvedValue(mockStoredSnapshot);

      const result = await service.createSnapshot(
        'doc-123',
        'Test Snapshot',
        'Description'
      );

      expect(localSnapshots.createSnapshot).toHaveBeenCalledWith(
        'testuser/test-project',
        'doc-123',
        expect.objectContaining({
          name: 'Test Snapshot',
          description: 'Description',
          xmlContent: expect.any(String),
          wordCount: expect.any(Number),
        })
      );
      expect(result).toBe(mockStoredSnapshot);
    });

    it('should try to sync to server when online', async () => {
      const ydoc = new Y.Doc();
      documentService.getYDoc.mockResolvedValue(ydoc);
      localSnapshots.createSnapshot.mockResolvedValue(mockStoredSnapshot);
      localSnapshots.getUnsyncedSnapshots.mockResolvedValue([
        mockStoredSnapshot,
        { ...mockStoredSnapshot, id: 'testuser/test-project:doc-1:older' },
      ]);

      await service.createSnapshot('doc-123', 'Test Snapshot');

      await vi.waitFor(() =>
        expect(localSnapshots.markSynced).toHaveBeenCalled()
      );
      expect(snapshotsApi.createProjectSnapshot).toHaveBeenCalledTimes(1);
    });

    it('should send with the sign-in of the moment it was made', async () => {
      const tokens = TestBed.inject(AuthTokenService);
      vi.spyOn(tokens, 'getToken').mockReturnValueOnce('session');
      documentService.getYDoc.mockResolvedValue(new Y.Doc());
      localSnapshots.createSnapshot.mockResolvedValue(mockStoredSnapshot);
      localSnapshots.getUnsyncedSnapshots.mockResolvedValue([
        mockStoredSnapshot,
      ]);

      // Signed out before its turn comes
      await service.createSnapshot('doc-123', 'Test Snapshot');
      await vi.waitFor(() =>
        expect(snapshotsApi.createProjectSnapshot).toHaveBeenCalled()
      );

      const [, , , , , options] = snapshotsApi.createProjectSnapshot.mock
        .calls[0] as Parameters<SnapshotsService['createProjectSnapshot']>;
      expect(options?.context?.get(REQUEST_AUTH_TOKEN)).toBe('session');
    });

    it('should not send what a running pass has sent already', async () => {
      documentService.getYDoc.mockResolvedValue(new Y.Doc());
      localSnapshots.createSnapshot.mockResolvedValue(mockStoredSnapshot);
      localSnapshots.getUnsyncedSnapshots
        .mockResolvedValueOnce([mockStoredSnapshot])
        .mockResolvedValue([]);

      await Promise.all([
        service.sendPendingSnapshots('testuser/test-project'),
        service.createSnapshot('doc-123', 'Test Snapshot'),
      ]);
      await vi.waitFor(() =>
        expect(localSnapshots.getUnsyncedSnapshots).toHaveBeenCalledTimes(2)
      );

      expect(snapshotsApi.createProjectSnapshot).toHaveBeenCalledTimes(1);
    });

    it('should not sync to server when offline', async () => {
      syncFactory.isLocalMode.mockReturnValue(true);
      const ydoc = new Y.Doc();
      documentService.getYDoc.mockResolvedValue(ydoc);
      localSnapshots.createSnapshot.mockResolvedValue(mockStoredSnapshot);

      await service.createSnapshot('doc-123', 'Test Snapshot');

      expect(snapshotsApi.createProjectSnapshot).not.toHaveBeenCalled();
    });

    it('should strip prefix from documentId when it matches project format', async () => {
      const ydoc = new Y.Doc();
      documentService.getYDoc.mockResolvedValue(ydoc);
      localSnapshots.createSnapshot.mockResolvedValue(mockStoredSnapshot);

      await service.createSnapshot(
        'testuser:test-project:doc-123',
        'Prefixed Snapshot'
      );

      // The element lookup should still find 'doc-123' element
      expect(localSnapshots.createSnapshot).toHaveBeenCalledWith(
        'testuser/test-project',
        'testuser:test-project:doc-123',
        expect.objectContaining({
          name: 'Prefixed Snapshot',
          metadata: expect.objectContaining({
            elementName: 'Chapter 1',
          }),
        })
      );
    });

    it('takes the fields of an imported element with colons in its id', async () => {
      const id = 'part:scene:one';
      elementsSignal.set([
        createElement(id, 'Mara', ElementType.Worldbuilding),
      ]);
      const wbYdoc = new Y.Doc();
      wbYdoc.getMap('worldbuilding').set('name', 'Mara');
      worldbuildingService.getYDoc.mockReturnValue(wbYdoc);
      localSnapshots.createSnapshot.mockResolvedValue(mockStoredSnapshot);

      await service.createSnapshot(id, 'Before');

      expect(localSnapshots.createSnapshot).toHaveBeenCalledWith(
        'testuser/test-project',
        id,
        expect.objectContaining({
          worldbuildingData: expect.objectContaining({ name: 'Mara' }),
        })
      );
    });

    it('should include worldbuilding data for worldbuilding elements', async () => {
      const element = createElement(
        'char-123',
        'Character',
        ElementType.Worldbuilding
      );
      elementsSignal.set([element]);

      const ydoc = new Y.Doc();
      documentService.getYDoc.mockResolvedValue(ydoc);

      const wbYdoc = new Y.Doc();
      const dataMap = wbYdoc.getMap('worldbuilding');
      wbYdoc.transact(() => {
        dataMap.set('name', 'John Doe');
        dataMap.set('age', 30);
      });
      worldbuildingService.getYDoc.mockReturnValue(wbYdoc);

      localSnapshots.createSnapshot.mockResolvedValue(mockStoredSnapshot);

      await service.createSnapshot('char-123', 'Character Snapshot');

      expect(localSnapshots.createSnapshot).toHaveBeenCalledWith(
        'testuser/test-project',
        'char-123',
        expect.objectContaining({
          worldbuildingData: expect.objectContaining({
            name: 'John Doe',
            age: 30,
          }),
        })
      );
    });
  });

  describe('createBulkSnapshots', () => {
    it('should create snapshots for multiple documents', async () => {
      const ydoc = new Y.Doc();
      documentService.getYDoc.mockResolvedValue(ydoc);
      localSnapshots.createSnapshot.mockResolvedValue(mockStoredSnapshot);

      elementsSignal.set([
        createElement('doc-1', 'Doc 1', ElementType.Item),
        createElement('doc-2', 'Doc 2', ElementType.Item),
      ]);

      const result = await service.createBulkSnapshots(
        ['doc-1', 'doc-2'],
        'Backup'
      );

      expect(result).toHaveLength(2);
      expect(localSnapshots.createSnapshot).toHaveBeenCalledTimes(2);
    });

    it('should continue if one document fails', async () => {
      const ydoc = new Y.Doc();
      documentService.getYDoc
        .mockResolvedValueOnce(null) // First fails
        .mockResolvedValueOnce(ydoc); // Second succeeds
      localSnapshots.createSnapshot.mockResolvedValue(mockStoredSnapshot);

      elementsSignal.set([
        createElement('doc-1', 'Doc 1', ElementType.Item),
        createElement('doc-2', 'Doc 2', ElementType.Item),
      ]);

      const result = await service.createBulkSnapshots(
        ['doc-1', 'doc-2'],
        'Backup'
      );

      expect(result).toHaveLength(1);
      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe('listSnapshots', () => {
    it('should throw error when no active project', async () => {
      projectSignal.set(undefined);

      await expect(service.listSnapshots('doc-123')).rejects.toThrow(
        'No active project'
      );
    });

    it('should return merged local and server snapshots', async () => {
      localSnapshots.listSnapshotsForDocument.mockResolvedValue([
        mockSnapshotInfo,
      ]);
      snapshotsApi.listProjectSnapshots.mockReturnValue(
        of([mockServerSnapshot])
      );

      const result = await service.listSnapshots('doc-123');

      expect(result).toHaveLength(2);
      expect(result[0].isLocal).toBe(false); // Server is newer
      expect(result[1].isLocal).toBe(true);
    });

    it('should return only local snapshots when offline', async () => {
      syncFactory.isLocalMode.mockReturnValue(true);
      localSnapshots.listSnapshotsForDocument.mockResolvedValue([
        mockSnapshotInfo,
      ]);

      const result = await service.listSnapshots('doc-123');

      expect(result).toHaveLength(1);
      expect(result[0].isLocal).toBe(true);
      expect(snapshotsApi.listProjectSnapshots).not.toHaveBeenCalled();
    });

    it('should handle server fetch failure gracefully', async () => {
      localSnapshots.listSnapshotsForDocument.mockResolvedValue([
        mockSnapshotInfo,
      ]);
      snapshotsApi.listProjectSnapshots.mockReturnValue(
        throwError(() => new Error('Network error'))
      );

      const result = await service.listSnapshots('doc-123');

      expect(result).toHaveLength(1);
      expect(logger.warn).toHaveBeenCalled();
    });

    it('should filter server snapshots to requested document', async () => {
      const otherDocSnapshot: DocumentSnapshot = {
        ...mockServerSnapshot,
        documentId: 'other-doc',
      };
      localSnapshots.listSnapshotsForDocument.mockResolvedValue([]);
      snapshotsApi.listProjectSnapshots.mockReturnValue(
        of([mockServerSnapshot, otherDocSnapshot])
      );

      const result = await service.listSnapshots('doc-123');

      expect(result).toHaveLength(1);
      expect(result[0].documentId).toBe('doc-123');
    });

    it("finds the server's snapshots under any id of the element", async () => {
      const ids = ['doc-123', 'ann:tides:doc-123', 'ann:waves:doc-123'];
      localSnapshots.listSnapshotsForDocument.mockResolvedValue([]);
      snapshotsApi.listProjectSnapshots.mockReturnValue(
        of(
          [...ids, 'ann:tides:other-doc'].map(documentId => ({
            ...mockServerSnapshot,
            id: `server ${documentId}`,
            documentId,
          }))
        )
      );

      for (const documentId of ['doc-123', 'ann:tides:doc-123']) {
        const result = await service.listSnapshots(documentId);
        expect(result.map(s => s.documentId)).toEqual(ids);
      }
    });
  });

  describe('listProjectSnapshots', () => {
    it('should list all snapshots for project', async () => {
      localSnapshots.listSnapshotsForProject.mockResolvedValue([
        mockSnapshotInfo,
      ]);
      snapshotsApi.listProjectSnapshots.mockReturnValue(
        of([mockServerSnapshot])
      );

      const result = await service.listProjectSnapshots();

      expect(result).toHaveLength(2);
      expect(localSnapshots.listSnapshotsForProject).toHaveBeenCalledWith(
        'testuser/test-project'
      );
    });

    it('should return only local snapshots when offline', async () => {
      syncFactory.isLocalMode.mockReturnValue(true);
      localSnapshots.listSnapshotsForProject.mockResolvedValue([
        mockSnapshotInfo,
      ]);

      const result = await service.listProjectSnapshots();

      expect(result).toHaveLength(1);
      expect(result[0].isLocal).toBe(true);
      expect(snapshotsApi.listProjectSnapshots).not.toHaveBeenCalled();
    });

    it('should throw when no active project', async () => {
      projectSignal.set(undefined);

      await expect(service.listProjectSnapshots()).rejects.toThrow(
        'No active project'
      );
    });

    it('should handle server fetch failure gracefully', async () => {
      localSnapshots.listSnapshotsForProject.mockResolvedValue([
        mockSnapshotInfo,
      ]);
      snapshotsApi.listProjectSnapshots.mockReturnValue(
        throwError(() => new Error('Network error'))
      );

      const result = await service.listProjectSnapshots();

      expect(result).toHaveLength(1);
      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe('getSnapshotForRestore', () => {
    it('should return local snapshot if found', async () => {
      localSnapshots.getSnapshotById.mockResolvedValue(mockStoredSnapshot);

      const result = await service.getSnapshotForRestore('snap-123');

      expect(result).toBe(mockStoredSnapshot);
      expect(snapshotsApi.previewProjectSnapshot).not.toHaveBeenCalled();
    });

    it('does not give out a snapshot of another project', async () => {
      localSnapshots.getSnapshotById.mockResolvedValue({
        ...mockStoredSnapshot,
        projectKey: 'testuser/other-project',
        documentId: 'testuser:other-project:doc-123',
      });

      expect(await service.getSnapshotForRestore('snap-123')).toBeUndefined();
      await expect(
        service.restoreFromSnapshot('doc-123', 'snap-123')
      ).rejects.toThrow('Snapshot snap-123 not found');
      expect(snapshotsApi.previewProjectSnapshot).not.toHaveBeenCalled();
    });

    it('should fetch from server if not found locally', async () => {
      localSnapshots.getSnapshotById.mockResolvedValue(undefined);
      snapshotsApi.previewProjectSnapshot.mockReturnValue(
        of({
          id: 'server-snap',
          documentId: 'doc-123',
          name: 'Server Snap',
          createdAt: new Date().toISOString(),
          yDocState: btoa('test'),
        })
      );

      const result = await service.getSnapshotForRestore('server-snap');

      expect(result).toBeDefined();
      expect(result?.id).toBe('server-snap');
    });

    it('should return undefined if not found anywhere', async () => {
      localSnapshots.getSnapshotById.mockResolvedValue(undefined);
      snapshotsApi.previewProjectSnapshot.mockReturnValue(
        throwError(() => new Error('Not found'))
      );

      const result = await service.getSnapshotForRestore('nonexistent');

      expect(result).toBeUndefined();
    });

    it('should return undefined in offline mode if not local', async () => {
      syncFactory.isLocalMode.mockReturnValue(true);
      localSnapshots.getSnapshotById.mockResolvedValue(undefined);

      const result = await service.getSnapshotForRestore('server-only');

      expect(result).toBeUndefined();
      expect(snapshotsApi.previewProjectSnapshot).not.toHaveBeenCalled();
    });
  });

  describe('restoreFromSnapshot', () => {
    it('should throw if snapshot not found', async () => {
      localSnapshots.getSnapshotById.mockResolvedValue(undefined);
      syncFactory.isLocalMode.mockReturnValue(true);

      await expect(
        service.restoreFromSnapshot('doc-123', 'nonexistent')
      ).rejects.toThrow('Snapshot nonexistent not found');
    });

    it('should throw if snapshot is for different document', async () => {
      localSnapshots.getSnapshotById.mockResolvedValue({
        ...mockStoredSnapshot,
        documentId: 'other-doc',
      });

      await expect(
        service.restoreFromSnapshot('doc-123', mockStoredSnapshot.id)
      ).rejects.toThrow('Snapshot');
    });

    it('should restore from xmlContent when available', async () => {
      const snapshotWithXml: StoredSnapshot = {
        ...mockStoredSnapshot,
        xmlContent: '<paragraph>Restored content</paragraph>',
      };
      localSnapshots.getSnapshotById.mockResolvedValue(snapshotWithXml);

      const ydoc = new Y.Doc();
      documentService.getYDoc.mockResolvedValue(ydoc);

      const result = await service.restoreFromSnapshot(
        'doc-123',
        snapshotWithXml.id
      );

      expect(result).toBe(true);
      expect(logger.info).toHaveBeenCalledWith(
        'UnifiedSnapshot',
        expect.stringContaining('using XML content')
      );
    });

    it('restores one from before the project was renamed', async () => {
      localSnapshots.getSnapshotById.mockResolvedValue({
        ...mockStoredSnapshot,
        documentId: 'testuser:old-address:doc-123',
      });
      const ydoc = new Y.Doc();
      documentService.getYDoc.mockResolvedValue(ydoc);

      await service.restoreFromSnapshot(
        'testuser:test-project:doc-123',
        mockStoredSnapshot.id
      );

      expect(xmlFragmentToXmlString(ydoc.getXmlFragment('prosemirror'))).toBe(
        mockStoredSnapshot.xmlContent
      );
    });

    it('should bring back lists, tables and comments as they were', async () => {
      const { nodes, marks } = extendedSchema;
      const paragraph = (text: string, commentAttrs?: object) =>
        nodes['paragraph'].create(
          null,
          extendedSchema.text(
            text,
            commentAttrs && [marks['comment'].create({ ...commentAttrs })]
          )
        );
      const cell = (text: string, attrs = {}) =>
        nodes['table_cell'].create(attrs, paragraph(text));
      const original = nodes['doc'].create(null, [
        nodes['heading'].create({ level: 2 }, extendedSchema.text('Crew')),
        nodes['ordered_list'].create(
          { order: 3 },
          nodes['list_item'].create(null, paragraph('Third mate'))
        ),
        nodes['table'].create(null, [
          nodes['table_row'].create(null, cell('Watch', { colspan: 2 })),
          nodes['table_row'].create(null, [cell('Night'), cell('Marlow')]),
        ]),
        paragraph('an open thread', { commentId: 'c1', messageCount: 2 }),
        paragraph('a local thread', {
          commentId: 'c2',
          localOnly: true,
          messages: JSON.stringify([{ id: 'm1', text: 'Who is this?' }]),
        }),
      ]);
      const ydoc = new Y.Doc();
      const fragment = ydoc.getXmlFragment('prosemirror');
      prosemirrorToYXmlFragment(original, fragment);
      const localThread = () =>
        (
          (fragment.get(4) as Y.XmlElement).get(0) as Y.XmlText
        ).toDelta() as unknown;
      const storedThread = localThread();
      documentService.getYDoc.mockResolvedValue(ydoc);

      await service.createSnapshot('doc-123', 'Before');
      const { xmlContent } = localSnapshots.createSnapshot.mock
        .calls[0][2] as StoredSnapshot;
      localSnapshots.getSnapshotById.mockResolvedValue({
        ...mockStoredSnapshot,
        xmlContent,
      });
      fragment.delete(0, fragment.length);
      await service.restoreFromSnapshot('doc-123', mockStoredSnapshot.id);

      expect(localThread()).toEqual(storedThread);
      const restored = yXmlFragmentToProseMirrorRootNode(
        fragment,
        extendedSchema
      );
      expect(restored.toJSON()).toEqual(original.toJSON());
    });

    it('should throw if snapshot has no content', async () => {
      const emptySnapshot: StoredSnapshot = {
        ...mockStoredSnapshot,
        xmlContent: '',
      };
      localSnapshots.getSnapshotById.mockResolvedValue(emptySnapshot);

      const ydoc = new Y.Doc();
      documentService.getYDoc.mockResolvedValue(ydoc);

      await expect(
        service.restoreFromSnapshot('doc-123', emptySnapshot.id)
      ).rejects.toThrow('has no content to restore');
    });

    it('should throw for worldbuilding snapshot with prose when prose ydoc is unavailable', async () => {
      const worldbuildingElement = createElement(
        'wb-123',
        'Character',
        ElementType.Worldbuilding
      );
      elementsSignal.set([worldbuildingElement]);

      const worldbuildingSnapshot: StoredSnapshot = {
        ...mockStoredSnapshot,
        id: 'testuser/test-project:wb-123:snap-1',
        documentId: 'wb-123',
        xmlContent: '<paragraph>Has prose</paragraph>',
        worldbuildingData: { name: 'Character' },
      };
      localSnapshots.getSnapshotById.mockResolvedValue(worldbuildingSnapshot);
      documentService.getYDoc.mockResolvedValue(null);

      await expect(
        service.restoreFromSnapshot('wb-123', worldbuildingSnapshot.id)
      ).rejects.toThrow('prose Y.Doc is not available');
    });

    it('should throw when worldbuilding snapshot has no worldbuildingData', async () => {
      const wbElement = createElement(
        'wb-456',
        'Location',
        ElementType.Worldbuilding
      );
      elementsSignal.set([wbElement]);

      const wbSnap: StoredSnapshot = {
        ...mockStoredSnapshot,
        id: 'testuser/test-project:wb-456:snap-2',
        documentId: 'wb-456',
        xmlContent: '',
        worldbuildingData: undefined,
      };
      localSnapshots.getSnapshotById.mockResolvedValue(wbSnap);

      await expect(
        service.restoreFromSnapshot('wb-456', wbSnap.id)
      ).rejects.toThrow('missing worldbuilding data');
    });

    it('should throw when worldbuilding ydoc is unavailable', async () => {
      const wbElement = createElement(
        'wb-789',
        'Faction',
        ElementType.Worldbuilding
      );
      elementsSignal.set([wbElement]);

      const wbSnap: StoredSnapshot = {
        ...mockStoredSnapshot,
        id: 'testuser/test-project:wb-789:snap-3',
        documentId: 'wb-789',
        xmlContent: '',
        worldbuildingData: { name: 'Dark Brotherhood' },
      };
      localSnapshots.getSnapshotById.mockResolvedValue(wbSnap);
      worldbuildingService.getYDoc.mockReturnValue(null);

      await expect(
        service.restoreFromSnapshot('wb-789', wbSnap.id)
      ).rejects.toThrow('not found or not loaded');
    });

    it('should replace the element schema copy wholesale on restore', async () => {
      const wbElement = createElement(
        'wb-schema',
        'Character',
        ElementType.Worldbuilding
      );
      elementsSignal.set([wbElement]);

      const wbYdoc = createEntryDoc();
      const schemaMap = wbYdoc.getMap<unknown>('schema');
      writePrepared(wbYdoc, () => {
        schemaMap.set('snapshot', { id: 'character-v1', tabs: [] });
        schemaMap.set('baseHash', 'stale-hash');
        schemaMap.set('baseSchemaId', 'character-v1');
      });
      worldbuildingService.getYDoc.mockReturnValue(wbYdoc);

      const wbSnap: StoredSnapshot = {
        ...mockStoredSnapshot,
        id: 'testuser/test-project:wb-schema:snap-5',
        documentId: 'wb-schema',
        xmlContent: '',
        worldbuildingData: {
          name: 'Gandalf',
          __elementSchema: {
            snapshot: { id: 'character-v1', tabs: [{ key: 'basic' }] },
          },
        },
      };
      localSnapshots.getSnapshotById.mockResolvedValue(wbSnap);

      await service.restoreFromSnapshot('wb-schema', wbSnap.id);

      expect(schemaMap.get('snapshot')).toEqual({
        id: 'character-v1',
        tabs: [{ key: 'basic' }],
      });
      // It must not give way to a copy that the app filled in elsewhere.
      expect(isPrepared(schemaMap, 'snapshot')).toBe(false);
      // Keys absent from the snapshot are removed, not left stale.
      expect(schemaMap.has('baseHash')).toBe(false);
      expect(schemaMap.has('baseSchemaId')).toBe(false);
      // The reserved key never lands in the data map.
      expect(wbYdoc.getMap('worldbuilding').has('__elementSchema')).toBe(false);
      expect(wbYdoc.getMap('worldbuilding').get('name')).toBe('Gandalf');
    });

    it('should leave the identity alone for snapshots without one', async () => {
      elementsSignal.set([
        createElement('wb-old', 'Character', ElementType.Worldbuilding),
      ]);
      const wbYdoc = new Y.Doc();
      wbYdoc.getMap('identity').set('image', 'media://now.png');
      worldbuildingService.getYDoc.mockReturnValue(wbYdoc);
      const wbSnap: StoredSnapshot = {
        ...mockStoredSnapshot,
        id: 'testuser/test-project:wb-old:snap-6',
        documentId: 'wb-old',
        xmlContent: '',
        worldbuildingData: { name: 'Gandalf' },
      };
      localSnapshots.getSnapshotById.mockResolvedValue(wbSnap);

      await service.restoreFromSnapshot('wb-old', wbSnap.id);

      expect(wbYdoc.getMap('identity').get('image')).toBe('media://now.png');
    });

    it('should bring back the identity as it was captured', async () => {
      elementsSignal.set([
        createElement('wb-id', 'Character', ElementType.Worldbuilding),
      ]);
      const wbYdoc = createEntryDoc();
      const identity = wbYdoc.getMap<unknown>('identity');
      worldbuildingService.getYDoc.mockReturnValue(wbYdoc);
      identity.set('description', 'A grey wizard');
      const menu = { type: 'color', mode: 'auto', value: '#123456' };
      identity.set(
        'appearance',
        new Y.Map([['menu', new Y.Map(Object.entries(menu))]])
      );
      const { worldbuildingData } = await service[
        'extractWorldbuildingContent'
      ]('wb-id', 'wb-id');

      writePrepared(wbYdoc, () => {
        identity.set('description', 'A white wizard');
        identity.set('image', 'media://later.png');
        identity.delete('appearance');
      });
      service['applyWorldbuildingSnapshot'](
        wbYdoc,
        structuredClone(worldbuildingData!)
      );

      expect(identity.toJSON()).toEqual({
        description: 'A grey wizard',
        appearance: { menu },
      });
      // It must not give way to what the app filled in elsewhere.
      expect(isPrepared(identity, 'description')).toBe(false);
      // Nested, so that saving one region later leaves the other alone.
      const appearance = identity.get('appearance') as Y.Map<unknown>;
      expect(appearance.get('menu')).toBeInstanceOf(Y.Map);
      expect(wbYdoc.getMap('worldbuilding').has('__elementIdentity')).toBe(
        false
      );
    });

    it('should store nothing where an element is as it was captured', async () => {
      elementsSignal.set([
        createElement('wb-id', 'Character', ElementType.Worldbuilding),
      ]);
      const wbYdoc = createEntryDoc();
      worldbuildingService.getYDoc.mockReturnValue(wbYdoc);
      wbYdoc.getMap('worldbuilding').set('age', '30');
      const schema = wbYdoc.getMap<unknown>('schema');
      schema.set('snapshot', { id: 'character-v1', tabs: [] });
      schema.set('baseHash', 'abc');
      const appearance = new Y.Map([['menu', new Y.Map([['type', 'color']])]]);
      wbYdoc.getMap<unknown>('identity').set('appearance', appearance);
      const { worldbuildingData } = await service[
        'extractWorldbuildingContent'
      ]('wb-id', 'wb-id');
      const before = Y.encodeStateAsUpdate(wbYdoc);

      service['applyWorldbuildingSnapshot'](
        wbYdoc,
        structuredClone(worldbuildingData!)
      );

      // Stored again, it could replace what somebody else has just entered.
      expect(Y.encodeStateAsUpdate(wbYdoc)).toEqual(before);
    });

    describe('prose tabs', () => {
      const journal = '<paragraph>Day one</paragraph>';
      let wbYdoc: Y.Doc;

      beforeEach(() => {
        elementsSignal.set([
          createElement('wb-prose', 'Mira', ElementType.Worldbuilding),
        ]);
        wbYdoc = new Y.Doc();
        worldbuildingService.getYDoc.mockReturnValue(wbYdoc);
      });

      async function restore(
        worldbuildingData: Record<string, unknown>
      ): Promise<void> {
        const snapshot: StoredSnapshot = {
          ...mockStoredSnapshot,
          id: 'testuser/test-project:wb-prose:snap',
          documentId: 'wb-prose',
          xmlContent: '',
          worldbuildingData,
        };
        localSnapshots.getSnapshotById.mockResolvedValue(snapshot);
        await service.restoreFromSnapshot('wb-prose', snapshot.id);
      }

      it('captures them and counts their words', async () => {
        writeProseTabs(wbYdoc, { journal });
        documentService.getYDoc.mockResolvedValue(new Y.Doc());
        localSnapshots.createSnapshot.mockResolvedValue(mockStoredSnapshot);

        await service.createSnapshot('wb-prose', 'Before');

        expect(localSnapshots.createSnapshot).toHaveBeenCalledWith(
          'testuser/test-project',
          'wb-prose',
          expect.objectContaining({
            wordCount: 2,
            worldbuildingData: expect.objectContaining({
              __proseTabs: { journal },
            }),
          })
        );
      });

      it('records that no tab had text', async () => {
        documentService.getYDoc.mockResolvedValue(null);
        localSnapshots.createSnapshot.mockResolvedValue(mockStoredSnapshot);

        await service.createSnapshot('wb-prose', 'Before');

        expect(localSnapshots.createSnapshot).toHaveBeenCalledWith(
          'testuser/test-project',
          'wb-prose',
          expect.objectContaining({
            wordCount: 0,
            worldbuildingData: { __elementIdentity: {}, __proseTabs: {} },
          })
        );
      });

      it('restores them, and empties a tab written since', async () => {
        writeProseTabs(wbYdoc, {
          journal: '<paragraph>Rewritten</paragraph>',
          later: '<paragraph>Later</paragraph>',
        });

        await restore({ name: 'Mira', __proseTabs: { journal } });

        expect(readProseTabs(wbYdoc)).toEqual({ journal });
        // The reserved key never lands in the data map.
        expect(wbYdoc.getMap('worldbuilding').toJSON()).toEqual({
          name: 'Mira',
        });
      });

      it('keeps them apart from the identity and the schema copy', async () => {
        const identity = wbYdoc.getMap('identity');
        const schema = wbYdoc.getMap('schema');
        wbYdoc.getMap('worldbuilding').set('name', 'Mira');
        identity.set('description', 'A smuggler');
        schema.set('name', 'Character');
        writeProseTabs(wbYdoc, { journal });
        const { worldbuildingData } = await service[
          'extractWorldbuildingContent'
        ]('wb-prose', 'wb-prose');

        identity.set('description', 'A captain');
        schema.set('name', 'Person');
        writeProseTabs(wbYdoc, { journal: '<paragraph>New</paragraph>' });
        await restore(structuredClone(worldbuildingData!));

        expect(wbYdoc.getMap('worldbuilding').toJSON()).toEqual({
          name: 'Mira',
        });
        expect(identity.toJSON()).toEqual({ description: 'A smuggler' });
        expect(schema.toJSON()).toEqual({ name: 'Character' });
        expect(readProseTabs(wbYdoc)).toEqual({ journal });
      });

      it('leaves them alone for a snapshot from before prose tabs', async () => {
        writeProseTabs(wbYdoc, { journal });

        await restore({ name: 'Mira' });

        expect(readProseTabs(wbYdoc)).toEqual({ journal });
      });
    });

    it('should successfully restore worldbuilding data from snapshot', async () => {
      const wbElement = createElement(
        'wb-ok',
        'Character',
        ElementType.Worldbuilding
      );
      elementsSignal.set([wbElement]);

      const wbSnap: StoredSnapshot = {
        ...mockStoredSnapshot,
        id: 'testuser/test-project:wb-ok:snap-4',
        documentId: 'wb-ok',
        xmlContent: '',
        worldbuildingData: { name: 'Gandalf', traits: ['wise'] },
      };
      localSnapshots.getSnapshotById.mockResolvedValue(wbSnap);

      const wbYdoc = new Y.Doc();
      worldbuildingService.getYDoc.mockReturnValue(wbYdoc);

      const result = await service.restoreFromSnapshot('wb-ok', wbSnap.id);
      expect(result).toBe(true);
      expect(logger.info).toHaveBeenCalledWith(
        'UnifiedSnapshot',
        expect.stringContaining('Restored worldbuilding data')
      );
    });
  });

  describe('restoreFromContent', () => {
    it('should apply XML content to document', async () => {
      const ydoc = new Y.Doc();
      documentService.getYDoc.mockResolvedValue(ydoc);

      await service.restoreFromContent(
        'doc-123',
        '<paragraph>Test</paragraph>'
      );

      expect(logger.debug).toHaveBeenCalledWith(
        'UnifiedSnapshot',
        expect.stringContaining('Applied XML content')
      );
    });

    it('should throw if document not found', async () => {
      documentService.getYDoc.mockResolvedValue(null);

      await expect(
        service.restoreFromContent('doc-123', '<paragraph>Test</paragraph>')
      ).rejects.toThrow('Document doc-123 not found');
    });

    it('should apply worldbuilding data when provided', async () => {
      const ydoc = new Y.Doc();
      documentService.getYDoc.mockResolvedValue(ydoc);

      const wbYdoc = new Y.Doc();
      worldbuildingService.getYDoc.mockReturnValue(wbYdoc);

      await service.restoreFromContent(
        'doc-123',
        '<paragraph>Test</paragraph>',
        { name: 'Character', traits: ['brave'] }
      );

      expect(logger.debug).toHaveBeenCalledWith(
        'UnifiedSnapshot',
        expect.stringContaining('Applied worldbuilding data')
      );
    });
  });

  describe('deleteSnapshot', () => {
    it('should throw if no active project', async () => {
      projectSignal.set(undefined);

      await expect(service.deleteSnapshot('snap-123')).rejects.toThrow(
        'No active project'
      );
    });

    it("deletes a named project's snapshot after the user left it", async () => {
      projectSignal.set(undefined);
      localSnapshots.getSnapshotById.mockResolvedValue({
        ...mockStoredSnapshot,
        synced: true,
        serverId: 'server-123',
      });

      await service.deleteSnapshot(mockStoredSnapshot.id, {
        username: 'testuser',
        slug: 'left-project',
      });

      expect(snapshotsApi.deleteProjectSnapshot).toHaveBeenCalledWith(
        'testuser',
        'left-project',
        'server-123'
      );
    });

    it('should delete from local storage', async () => {
      localSnapshots.getSnapshotById.mockResolvedValue(mockStoredSnapshot);

      await service.deleteSnapshot(mockStoredSnapshot.id);

      expect(localSnapshots.deleteSnapshotById).toHaveBeenCalledWith(
        mockStoredSnapshot.id
      );
    });

    it('should delete from server if synced and online', async () => {
      const syncedSnapshot: StoredSnapshot = {
        ...mockStoredSnapshot,
        synced: true,
        serverId: 'server-123',
      };
      localSnapshots.getSnapshotById.mockResolvedValue(syncedSnapshot);

      await service.deleteSnapshot(syncedSnapshot.id);

      expect(snapshotsApi.deleteProjectSnapshot).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        'server-123'
      );
    });

    describe('when the server copy has to go too', () => {
      const project = { username: 'testuser', slug: 'test-project' };
      beforeEach(() => {
        localSnapshots.getSnapshotById.mockResolvedValue({
          ...mockStoredSnapshot,
          synced: true,
          serverId: 'server-123',
        });
      });

      it('keeps the local record when the server refuses', async () => {
        snapshotsApi.deleteProjectSnapshot.mockReturnValue(
          throwError(() => new Error('unreachable'))
        );
        await expect(
          service.deleteSnapshot(mockStoredSnapshot.id, project, true)
        ).rejects.toThrow('unreachable');
        expect(localSnapshots.deleteSnapshotById).not.toHaveBeenCalled();
      });

      it('drops it when the server has none any more', async () => {
        snapshotsApi.deleteProjectSnapshot.mockReturnValue(
          throwError(() => new HttpErrorResponse({ status: 404 }))
        );
        await service.deleteSnapshot(mockStoredSnapshot.id, project, true);
        expect(localSnapshots.deleteSnapshotById).toHaveBeenCalledWith(
          mockStoredSnapshot.id
        );
      });
    });

    it('should not delete from server if offline', async () => {
      syncFactory.isLocalMode.mockReturnValue(true);
      const syncedSnapshot: StoredSnapshot = {
        ...mockStoredSnapshot,
        synced: true,
        serverId: 'server-123',
      };
      localSnapshots.getSnapshotById.mockResolvedValue(syncedSnapshot);

      await service.deleteSnapshot(syncedSnapshot.id);

      expect(snapshotsApi.deleteProjectSnapshot).not.toHaveBeenCalled();
    });

    it('should try to delete server-only snapshot', async () => {
      localSnapshots.getSnapshotById.mockResolvedValue(undefined);

      await service.deleteSnapshot('server-only-id');

      expect(snapshotsApi.deleteProjectSnapshot).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        'server-only-id'
      );
    });

    it('should handle server delete failure gracefully', async () => {
      const syncedSnapshot: StoredSnapshot = {
        ...mockStoredSnapshot,
        synced: true,
        serverId: 'server-123',
      };
      localSnapshots.getSnapshotById.mockResolvedValue(syncedSnapshot);
      snapshotsApi.deleteProjectSnapshot.mockReturnValue(
        throwError(() => new Error('Server error'))
      );

      await service.deleteSnapshot(syncedSnapshot.id);

      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe('syncPendingSnapshots', () => {
    it('should do nothing in offline mode', async () => {
      syncFactory.isLocalMode.mockReturnValue(true);

      await service.syncPendingSnapshots();

      expect(localSnapshots.getUnsyncedSnapshots).not.toHaveBeenCalled();
    });

    it('should do nothing without active project', async () => {
      projectSignal.set(undefined);

      await service.syncPendingSnapshots();

      expect(localSnapshots.getUnsyncedSnapshots).not.toHaveBeenCalled();
    });

    it('should sync unsynced snapshots for current project', async () => {
      const unsynced: StoredSnapshot[] = [
        {
          ...mockStoredSnapshot,
          id: 'testuser/test-project:doc-123:snap-1',
        },
        {
          ...mockStoredSnapshot,
          id: 'other/project:doc-456:snap-2',
        },
      ];
      localSnapshots.getUnsyncedSnapshots.mockResolvedValue(unsynced);

      await service.syncPendingSnapshots();

      expect(snapshotsApi.createProjectSnapshot).toHaveBeenCalledTimes(1);
    });

    it('should set isSyncing during sync', async () => {
      localSnapshots.getUnsyncedSnapshots.mockResolvedValue([]);

      expect(service.isSyncing()).toBe(false);

      const promise = service.syncPendingSnapshots();

      await promise;

      expect(service.isSyncing()).toBe(false);
    });
  });

  describe('sendPendingSnapshots', () => {
    const closedBook = (uuid: string, createdAt: string): StoredSnapshot => ({
      ...mockStoredSnapshot,
      id: `testuser/closed-book:doc-123:${uuid}`,
      projectKey: 'testuser/closed-book',
      name: uuid,
      createdAt,
    });

    it('should send a project that is not open, oldest snapshot first', async () => {
      localSnapshots.getUnsyncedSnapshots.mockResolvedValue([
        closedBook('second', '2024-02-02T00:00:00.000Z'),
        closedBook('first', '2024-02-01T00:00:00.000Z'),
        { ...mockStoredSnapshot, id: 'testuser/test-project:doc-123:open' },
      ]);

      await expect(
        service.sendPendingSnapshots('testuser/closed-book')
      ).resolves.toEqual([]);

      expect(
        snapshotsApi.createProjectSnapshot.mock.calls.map(
          ([username, slug, body]) => [
            username,
            slug,
            (body as { name: string }).name,
          ]
        )
      ).toEqual([
        ['testuser', 'closed-book', 'first'],
        ['testuser', 'closed-book', 'second'],
      ]);
    });

    it('should leave out what an archive says is not there, as the server refuses null', async () => {
      const fromArchive = {
        ...closedBook('first', '2024-02-01T00:00:00.000Z'),
        worldbuildingData: null,
        metadata: null,
      } as unknown as StoredSnapshot;
      localSnapshots.getUnsyncedSnapshots.mockResolvedValue([fromArchive]);

      await service.sendPendingSnapshots('testuser/closed-book');

      const [, , body] = snapshotsApi.createProjectSnapshot.mock.calls[0];
      expect(Object.values(body as object)).not.toContain(null);
    });

    it('should report the snapshots the server did not take', async () => {
      const refused = closedBook('first', '2024-02-01T00:00:00.000Z');
      localSnapshots.getUnsyncedSnapshots.mockResolvedValue([
        refused,
        closedBook('second', '2024-02-02T00:00:00.000Z'),
      ]);
      snapshotsApi.createProjectSnapshot.mockReturnValueOnce(
        throwError(() => new Error('Server error'))
      );

      await expect(
        service.sendPendingSnapshots('testuser/closed-book')
      ).resolves.toEqual([refused]);
      expect(localSnapshots.markSynced).toHaveBeenCalledTimes(1);
    });

    it('should wait for a pass that is running, or both would send the same', async () => {
      localSnapshots.getUnsyncedSnapshots.mockResolvedValue([
        closedBook('first', '2024-02-01T00:00:00.000Z'),
      ]);

      await Promise.all([
        service.sendPendingSnapshots('testuser/closed-book'),
        service.sendPendingSnapshots('testuser/closed-book'),
      ]);

      const [firstSent] = localSnapshots.markSynced.mock.invocationCallOrder;
      const [, secondLook] =
        localSnapshots.getUnsyncedSnapshots.mock.invocationCallOrder;
      expect(firstSent).toBeLessThan(secondLook);
    });

    it('should wait for a pass that is running in another window', async () => {
      let finishOther = () => {};
      const otherWindow = new Promise<void>(resolve => (finishOther = resolve));
      const request = vi.fn((_name: string, pass: () => Promise<unknown>) =>
        otherWindow.then(pass)
      );
      Object.defineProperty(navigator, 'locks', {
        value: { request },
        configurable: true,
      });

      try {
        const sending = service.sendPendingSnapshots('testuser/closed-book');
        await vi.waitFor(() => expect(request).toHaveBeenCalled());
        expect(localSnapshots.getUnsyncedSnapshots).not.toHaveBeenCalled();

        finishOther();
        await sending;
        expect(localSnapshots.getUnsyncedSnapshots).toHaveBeenCalledTimes(1);
      } finally {
        Reflect.deleteProperty(navigator, 'locks');
      }
    });
  });

  describe('a snapshot while others are being sent', () => {
    it('should be made without waiting for its turn', async () => {
      const never = new Promise<never>(() => {});
      localSnapshots.getUnsyncedSnapshots.mockReturnValue(never);
      void service.sendPendingSnapshots('testuser/closed-book');

      await expect(service.createSnapshot('doc-123', 'New')).resolves.toBe(
        mockStoredSnapshot
      );
    });

    it('should be listed once when it arrives while the list is loaded', async () => {
      let isSent = false;
      snapshotsApi.listProjectSnapshots.mockImplementation(() => {
        isSent = true;
        return of([mockServerSnapshot]);
      });
      const local = (): unknown =>
        Promise.resolve([
          isSent
            ? { ...mockSnapshotInfo, synced: true, serverId: 'server-snap-1' }
            : mockSnapshotInfo,
        ]);
      localSnapshots.listSnapshotsForDocument.mockImplementation(local);
      localSnapshots.listSnapshotsForProject.mockImplementation(local);

      await expect(service.listSnapshots('doc-123')).resolves.toHaveLength(1);
      isSent = false;
      await expect(service.listProjectSnapshots()).resolves.toHaveLength(1);
    });

    it('should only log that it could not be sent', async () => {
      localSnapshots.getUnsyncedSnapshots.mockRejectedValue(
        new Error('closed')
      );

      await service.createSnapshot('doc-123', 'New');

      await vi.waitFor(() =>
        expect(logger.warn).toHaveBeenCalledWith(
          'UnifiedSnapshot',
          'Could not send snapshot',
          expect.any(Error)
        )
      );
    });

    it('should be deleted on the server too when it was on its way there', async () => {
      localSnapshots.getSnapshotById
        .mockResolvedValueOnce(mockStoredSnapshot)
        .mockResolvedValue({
          ...mockStoredSnapshot,
          synced: true,
          serverId: 'server-snap-1',
        });

      await service.deleteSnapshot(mockStoredSnapshot.id);

      expect(snapshotsApi.deleteProjectSnapshot).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        'server-snap-1'
      );
    });
  });

  describe('getSnapshotsForExport', () => {
    it('should throw if no active project', async () => {
      projectSignal.set(undefined);

      await expect(service.getSnapshotsForExport()).rejects.toThrow(
        'No active project'
      );
    });

    it('should return snapshots from offline service', async () => {
      localSnapshots.getSnapshotsForExport.mockResolvedValue([
        mockStoredSnapshot,
      ]);

      const result = await service.getSnapshotsForExport();

      expect(result).toEqual([mockStoredSnapshot]);
      expect(localSnapshots.getSnapshotsForExport).toHaveBeenCalledWith(
        'testuser/test-project'
      );
    });
  });

  describe('importSnapshots', () => {
    it('should throw if no active project', async () => {
      projectSignal.set(undefined);

      await expect(service.importSnapshots([])).rejects.toThrow(
        'No active project'
      );
    });

    it('should import snapshots through offline service', async () => {
      const importData = [
        {
          documentId: 'doc-123',
          name: 'Imported',
          yDocState: new Uint8Array([1, 2, 3]),
          createdAt: new Date().toISOString(),
        },
      ];
      localSnapshots.importSnapshot.mockResolvedValue(mockStoredSnapshot);
      localSnapshots.getUnsyncedSnapshots.mockResolvedValue([]);

      const result = await service.importSnapshots(importData);

      expect(result).toHaveLength(1);
      expect(localSnapshots.importSnapshot).toHaveBeenCalledWith(
        'testuser/test-project',
        importData[0]
      );
    });

    it('should try to sync after import when online', async () => {
      const importData = [
        {
          documentId: 'doc-123',
          name: 'Imported',
          yDocState: new Uint8Array([1, 2, 3]),
          createdAt: new Date().toISOString(),
        },
      ];
      localSnapshots.importSnapshot.mockResolvedValue(mockStoredSnapshot);
      localSnapshots.getUnsyncedSnapshots.mockResolvedValue([]);

      await service.importSnapshots(importData);

      expect(localSnapshots.getUnsyncedSnapshots).toHaveBeenCalled();
    });
  });

  describe('mergeSnapshots (via listSnapshots)', () => {
    it('should deduplicate snapshots by server ID', async () => {
      const localWithServerId: SnapshotInfo = {
        ...mockSnapshotInfo,
        synced: true,
        serverId: 'server-snap-1',
      };
      const serverSame: DocumentSnapshot = {
        ...mockServerSnapshot,
        id: 'server-snap-1',
      };
      localSnapshots.listSnapshotsForDocument.mockResolvedValue([
        localWithServerId,
      ]);
      snapshotsApi.listProjectSnapshots.mockReturnValue(of([serverSame]));

      const result = await service.listSnapshots('doc-123');

      expect(result).toHaveLength(1);
      expect(result[0].isLocal).toBe(true);
      expect(result[0].isSynced).toBe(true);
    });

    it('should sort snapshots by creation time, newest first', async () => {
      const older: SnapshotInfo = {
        ...mockSnapshotInfo,
        createdAt: '2025-01-01T00:00:00.000Z',
      };
      const newer: DocumentSnapshot = {
        ...mockServerSnapshot,
        createdAt: '2025-01-15T00:00:00.000Z',
      };
      localSnapshots.listSnapshotsForDocument.mockResolvedValue([older]);
      snapshotsApi.listProjectSnapshots.mockReturnValue(of([newer]));

      const result = await service.listSnapshots('doc-123');

      expect(result[0].createdAt).toBe('2025-01-15T00:00:00.000Z');
      expect(result[1].createdAt).toBe('2025-01-01T00:00:00.000Z');
    });
  });

  describe('isWorldbuildingType (via createSnapshot)', () => {
    it.each([
      [ElementType.Worldbuilding, true],
      [ElementType.Item, false],
      [ElementType.Folder, false],
    ] as const)(
      'should identify %s as worldbuilding: %s',
      async (type, expected) => {
        const element = createElement('elem-123', 'Test Element', type);
        elementsSignal.set([element]);

        const ydoc = new Y.Doc();
        documentService.getYDoc.mockResolvedValue(ydoc);

        if (expected) {
          const wbYdoc = new Y.Doc();
          worldbuildingService.getYDoc.mockReturnValue(wbYdoc);
        }

        localSnapshots.createSnapshot.mockResolvedValue(mockStoredSnapshot);

        await service.createSnapshot('elem-123', 'Test');

        if (expected) {
          expect(worldbuildingService.getYDoc).toHaveBeenCalled();
        } else {
          expect(worldbuildingService.getYDoc).not.toHaveBeenCalled();
        }
      }
    );
  });

  describe('calculateWordCount (via createSnapshot)', () => {
    it('should calculate word count from document content', async () => {
      const ydoc = new Y.Doc();
      const prosemirror = ydoc.getXmlFragment('prosemirror');
      ydoc.transact(() => {
        const para = new Y.XmlElement('paragraph');
        para.insert(0, [new Y.XmlText('Hello world this is a test')]);
        prosemirror.insert(0, [para]);
      });

      documentService.getYDoc.mockResolvedValue(ydoc);
      localSnapshots.createSnapshot.mockResolvedValue(mockStoredSnapshot);

      await service.createSnapshot('doc-123', 'Test');

      expect(localSnapshots.createSnapshot).toHaveBeenCalledWith(
        'testuser/test-project',
        'doc-123',
        expect.objectContaining({
          wordCount: 6,
        })
      );
    });

    it('counts the words on either side of a paragraph break separately', async () => {
      const ydoc = new Y.Doc();
      const prosemirror = ydoc.getXmlFragment('prosemirror');
      ydoc.transact(() => {
        const first = new Y.XmlElement('paragraph');
        first.insert(0, [new Y.XmlText('One two three')]);
        const second = new Y.XmlElement('paragraph');
        second.insert(0, [new Y.XmlText('four five six')]);
        prosemirror.insert(0, [first, second]);
      });

      documentService.getYDoc.mockResolvedValue(ydoc);
      localSnapshots.createSnapshot.mockResolvedValue(mockStoredSnapshot);

      await service.createSnapshot('doc-123', 'Test');

      expect(localSnapshots.createSnapshot).toHaveBeenCalledWith(
        'testuser/test-project',
        'doc-123',
        expect.objectContaining({
          wordCount: 6,
        })
      );
    });

    it('should return 0 for empty document', async () => {
      const ydoc = new Y.Doc();
      documentService.getYDoc.mockResolvedValue(ydoc);
      localSnapshots.createSnapshot.mockResolvedValue(mockStoredSnapshot);

      await service.createSnapshot('doc-123', 'Test');

      expect(localSnapshots.createSnapshot).toHaveBeenCalledWith(
        'testuser/test-project',
        'doc-123',
        expect.objectContaining({
          wordCount: 0,
        })
      );
    });
  });
});
