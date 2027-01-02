import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ElementType, type Project } from '@inkweld/index';
import { Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { type ProjectElement } from '../../models/project-element';
import { AUTO_SNAPSHOT_NAME_PREFIX } from '../../utils/auto-snapshot-name';
import { LoggerService } from '../core/logger.service';
import { SettingsService } from '../core/settings.service';
import { LocalSnapshotService } from '../local/local-snapshot.service';
import { UserService } from '../user/user.service';
import { WorldbuildingService } from '../worldbuilding/worldbuilding.service';
import { AutoSnapshotService } from './auto-snapshot.service';
import { DocumentService } from './document.service';
import { ProjectStateService } from './project-state.service';
import { type AppTab, TabManagerService } from './tab-manager.service';
import { UnifiedSnapshotService } from './unified-snapshot.service';

describe('AutoSnapshotService', () => {
  let service: AutoSnapshotService;
  let projectSignal: ReturnType<typeof signal<Project | undefined>>;
  let elementsSignal: ReturnType<typeof signal<ProjectElement[]>>;
  let localEdit$: Subject<string>;
  let wbLocalEdit$: Subject<string>;
  let tabClosed$: Subject<AppTab>;

  // Mock services
  let settingsService: {
    getSetting: ReturnType<typeof vi.fn>;
    setSetting: ReturnType<typeof vi.fn>;
  };
  let snapshotService: {
    createSnapshot: ReturnType<typeof vi.fn>;
    deleteSnapshot: ReturnType<typeof vi.fn>;
  };
  let localSnapshots: {
    listSnapshotsForDocument: ReturnType<typeof vi.fn>;
  };
  let logger: {
    debug: ReturnType<typeof vi.fn>;
    info: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };
  const forgetLogout = vi.fn();
  const beforeLogout = vi.fn((_task: () => Promise<void>) => forgetLogout);

  const mockProject: Partial<Project> = {
    username: 'testuser',
    slug: 'test-project',
    title: 'Test Project',
  };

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

  beforeEach(() => {
    vi.clearAllMocks();
    projectSignal = signal<Project | undefined>(mockProject as Project);
    elementsSignal = signal<ProjectElement[]>([
      createElement('doc1', 'Chapter 1', ElementType.Item),
      createElement('doc2', 'Chapter 2', ElementType.Item),
    ]);

    localEdit$ = new Subject<string>();
    wbLocalEdit$ = new Subject<string>();
    tabClosed$ = new Subject<AppTab>();

    settingsService = {
      getSetting: vi.fn().mockReturnValue(true),
      setSetting: vi.fn(),
    };

    snapshotService = {
      createSnapshot: vi.fn().mockResolvedValue({ id: 'snap-1' }),
      deleteSnapshot: vi.fn().mockResolvedValue(undefined),
    };

    localSnapshots = {
      listSnapshotsForDocument: vi.fn().mockResolvedValue([]),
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
        AutoSnapshotService,
        {
          provide: ProjectStateService,
          useValue: { project: projectSignal, elements: elementsSignal },
        },
        { provide: DocumentService, useValue: { localEdit$ } },
        {
          provide: WorldbuildingService,
          useValue: { localEdit$: wbLocalEdit$ },
        },
        { provide: TabManagerService, useValue: { tabClosed$ } },
        { provide: UnifiedSnapshotService, useValue: snapshotService },
        { provide: LocalSnapshotService, useValue: localSnapshots },
        { provide: SettingsService, useValue: settingsService },
        { provide: UserService, useValue: { beforeLogout } },
        { provide: LoggerService, useValue: logger },
      ],
    });

    service = TestBed.inject(AutoSnapshotService);
  });

  it('makes the snapshots before a sign-out', async () => {
    localEdit$.next('testuser:test-project:doc1');

    await beforeLogout.mock.calls[0][0]();
    expect(snapshotService.createSnapshot).toHaveBeenCalledTimes(1);
    expect(service.getDirtyCount()).toBe(0);

    TestBed.resetTestingModule();
    expect(forgetLogout).toHaveBeenCalledTimes(1);
  });

  describe('markDirty / getDirtyCount / clearDirtyState', () => {
    it('should track dirty documents', () => {
      expect(service.getDirtyCount()).toBe(0);

      service.markDirty('doc1');
      expect(service.getDirtyCount()).toBe(1);

      service.markDirty('doc2');
      expect(service.getDirtyCount()).toBe(2);
    });

    it('should not duplicate dirty entries', () => {
      service.markDirty('doc1');
      service.markDirty('doc1');
      expect(service.getDirtyCount()).toBe(1);
    });

    it('should clear dirty state', () => {
      service.markDirty('doc1');
      service.markDirty('doc2');
      service.clearDirtyState();
      expect(service.getDirtyCount()).toBe(0);
    });
  });

  describe('localEdit$ subscription', () => {
    it('should extract element ID from full document ID', () => {
      localEdit$.next('testuser:test-project:doc1');
      localEdit$.next('testuser:test-project:doc2');
      // A plain element ID is the same document
      localEdit$.next('doc1');
      expect(service.getDirtyCount()).toBe(2);
    });
  });

  describe('worldbuilding localEdit$ subscription', () => {
    it('should extract element ID from worldbuilding connection key', () => {
      wbLocalEdit$.next('testuser:test-project:wb1');
      wbLocalEdit$.next('testuser:test-project:wb2');
      // A plain element ID is the same document
      wbLocalEdit$.next('wb1');
      expect(service.getDirtyCount()).toBe(2);
    });
  });

  describe('isEnabled / setEnabled', () => {
    it('should read setting from SettingsService', () => {
      settingsService.getSetting.mockReturnValue(false);
      expect(service.isEnabled()).toBe(false);
      expect(settingsService.getSetting).toHaveBeenCalledWith(
        'autoSnapshotsEnabled',
        true
      );
    });

    it('should write setting to SettingsService', () => {
      service.setEnabled(false);
      expect(settingsService.setSetting).toHaveBeenCalledWith(
        'autoSnapshotsEnabled',
        false
      );
    });
  });

  describe('createAutoSnapshots', () => {
    it('should skip when disabled', async () => {
      settingsService.getSetting.mockReturnValue(false);
      service.markDirty('doc1');

      await service.createAutoSnapshots();

      expect(snapshotService.createSnapshot).not.toHaveBeenCalled();
    });

    it('should skip when no project is loaded', async () => {
      projectSignal.set(undefined);
      service.markDirty('doc1');

      await service.createAutoSnapshots();

      expect(snapshotService.createSnapshot).not.toHaveBeenCalled();
    });

    it('should skip when no dirty documents', async () => {
      await service.createAutoSnapshots();

      expect(snapshotService.createSnapshot).not.toHaveBeenCalled();
    });

    it('should create snapshots for dirty documents', async () => {
      service.markDirty('doc1');
      service.markDirty('doc2');

      await service.createAutoSnapshots();

      expect(snapshotService.createSnapshot).toHaveBeenCalledTimes(2);
      // Verify snapshot names include auto-save prefix and element name
      const calls = snapshotService.createSnapshot.mock.calls;
      expect(calls[0][1]).toContain(AUTO_SNAPSHOT_NAME_PREFIX);
      expect(calls[0][1]).toContain('Chapter 1');
      expect(calls[1][1]).toContain(AUTO_SNAPSHOT_NAME_PREFIX);
      expect(calls[1][1]).toContain('Chapter 2');
    });

    it('should use element ID as fallback name if element not found', async () => {
      service.markDirty('unknown-id');

      await service.createAutoSnapshots();

      expect(snapshotService.createSnapshot).toHaveBeenCalledTimes(1);
      const name = snapshotService.createSnapshot.mock.calls[0][1];
      expect(name).toContain('unknown-id');
    });

    it('should clear dirty state after creating snapshots', async () => {
      service.markDirty('doc1');

      await service.createAutoSnapshots();

      expect(service.getDirtyCount()).toBe(0);
    });

    it('should throttle snapshots for the same document', async () => {
      service.markDirty('doc1');
      await service.createAutoSnapshots();
      expect(snapshotService.createSnapshot).toHaveBeenCalledTimes(1);

      // Immediately try again — should be throttled
      service.markDirty('doc1');
      await service.createAutoSnapshots();
      expect(snapshotService.createSnapshot).toHaveBeenCalledTimes(1);
    });

    it('should continue creating snapshots for other docs if one fails', async () => {
      snapshotService.createSnapshot
        .mockRejectedValueOnce(new Error('fail'))
        .mockResolvedValueOnce({ id: 'snap-2' });

      service.markDirty('doc1');
      service.markDirty('doc2');

      await service.createAutoSnapshots();

      // Both were attempted
      expect(snapshotService.createSnapshot).toHaveBeenCalledTimes(2);
      // Warning logged for failure
      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe('pruneOldAutoSnapshots', () => {
    /** An element's automatic snapshots as they are listed, the newest first. */
    const autoSnapshots = (count: number, elementId = 'doc1') =>
      Array.from({ length: count }, (_, i) => ({
        id: `${elementId}-${count - i}`,
        documentId: elementId,
        name: `${AUTO_SNAPSHOT_NAME_PREFIX} Chapter — Jan ${count - i}, 2025`,
        description: 'Automatic snapshot created on tab close',
        createdAt: new Date(2025, 0, count - i).toISOString(),
      }));

    /** The ids of what was deleted, once that is over. */
    const pruned = async (): Promise<unknown[]> => {
      await new Promise(resolve => setTimeout(resolve, 0));
      return snapshotService.deleteSnapshot.mock.calls.map(([id]) => id);
    };

    it('should prune excess auto-snapshots of each changed element', async () => {
      const stored = new Map([
        ['doc1', autoSnapshots(12)],
        ['doc2', autoSnapshots(11, 'doc2')],
      ]);
      localSnapshots.listSnapshotsForDocument.mockImplementation(
        (_projectKey: string, elementId: string): unknown =>
          Promise.resolve(stored.get(elementId))
      );
      service.markDirty('doc1');
      service.markDirty('doc2');

      await service.createAutoSnapshots();

      // The oldest
      expect(await pruned()).toEqual(['doc1-2', 'doc1-1', 'doc2-1']);
      expect(snapshotService.deleteSnapshot).toHaveBeenCalledWith(
        'doc1-1',
        mockProject
      );
    });

    it('should prune after a tab is closed, whatever one deletion does', async () => {
      localSnapshots.listSnapshotsForDocument.mockResolvedValue(
        autoSnapshots(12)
      );
      snapshotService.deleteSnapshot.mockRejectedValueOnce(new Error('down'));
      service.markDirty('doc1');

      await service.createAutoSnapshotForElement('doc1');

      expect(await pruned()).toEqual(['doc1-2', 'doc1-1']);
      expect(localSnapshots.listSnapshotsForDocument).toHaveBeenCalledWith(
        'testuser/test-project',
        'doc1'
      );
    });

    it('should not prune manual snapshots', async () => {
      const mine = [
        { name: 'My manual save' },
        {
          name: `${AUTO_SNAPSHOT_NAME_PREFIX} the good ending`,
          description: 'Named like an auto-save, but mine',
        },
        { name: `${AUTO_SNAPSHOT_NAME_PREFIX} milestone` },
      ].map((snapshot, i) => ({
        ...snapshot,
        id: `manual-${i}`,
        documentId: 'doc1',
        createdAt: new Date(2020, 0, 3 - i).toISOString(),
      }));
      localSnapshots.listSnapshotsForDocument.mockResolvedValue([
        ...autoSnapshots(11),
        ...mine,
      ]);
      service.markDirty('doc1');

      await service.createAutoSnapshots();

      expect(await pruned()).toEqual(['doc1-1']);
    });

    it('should only log that the snapshots could not be listed', async () => {
      localSnapshots.listSnapshotsForDocument.mockRejectedValue(
        new Error('closed')
      );
      service.markDirty('doc1');

      await service.createAutoSnapshots();

      expect(await pruned()).toEqual([]);
      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe('createAutoSnapshotForElement', () => {
    it('should create a snapshot for a single dirty element', async () => {
      service.markDirty('doc1');

      await service.createAutoSnapshotForElement('doc1');

      expect(snapshotService.createSnapshot).toHaveBeenCalledTimes(1);
      const [docId, name, description] =
        snapshotService.createSnapshot.mock.calls[0];
      expect(docId).toBe('testuser:test-project:doc1');
      expect(name).toContain(AUTO_SNAPSHOT_NAME_PREFIX);
      expect(name).toContain('Chapter 1');
      expect(description).toContain('tab close');
    });

    it('should remove element from dirty set after snapshot', async () => {
      service.markDirty('doc1');
      service.markDirty('doc2');

      await service.createAutoSnapshotForElement('doc1');

      // doc1 removed, doc2 still dirty
      expect(service.getDirtyCount()).toBe(1);
    });

    it('should skip when disabled', async () => {
      settingsService.getSetting.mockReturnValue(false);
      service.markDirty('doc1');

      await service.createAutoSnapshotForElement('doc1');

      expect(snapshotService.createSnapshot).not.toHaveBeenCalled();
    });

    it('should skip when no project loaded', async () => {
      projectSignal.set(undefined);
      service.markDirty('doc1');

      await service.createAutoSnapshotForElement('doc1');

      expect(snapshotService.createSnapshot).not.toHaveBeenCalled();
    });

    it('should skip when element is not dirty', async () => {
      await service.createAutoSnapshotForElement('doc1');

      expect(snapshotService.createSnapshot).not.toHaveBeenCalled();
    });

    it('should throttle rapid snapshots for the same element', async () => {
      service.markDirty('doc1');
      await service.createAutoSnapshotForElement('doc1');
      expect(snapshotService.createSnapshot).toHaveBeenCalledTimes(1);

      service.markDirty('doc1');
      await service.createAutoSnapshotForElement('doc1');
      // Still 1 — throttled
      expect(snapshotService.createSnapshot).toHaveBeenCalledTimes(1);
      // Dirty state cleared even when throttled
      expect(service.getDirtyCount()).toBe(0);
    });

    it('should handle errors gracefully', async () => {
      snapshotService.createSnapshot.mockRejectedValueOnce(new Error('fail'));
      service.markDirty('doc1');

      await service.createAutoSnapshotForElement('doc1');

      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe('tabClosed$ subscription', () => {
    it('should auto-snapshot dirty document on tab close', async () => {
      service.markDirty('doc1');

      tabClosed$.next({
        id: 'tab-1',
        name: 'Chapter 1',
        type: 'document',
        element: { id: 'doc1' } as AppTab['element'],
      });

      // Allow the fire-and-forget promise to settle
      await new Promise(resolve => setTimeout(resolve, 0));

      expect(snapshotService.createSnapshot).toHaveBeenCalledTimes(1);
      expect(snapshotService.createSnapshot.mock.calls[0][0]).toBe(
        'testuser:test-project:doc1'
      );
    });

    it('should ignore tab close for non-dirty documents', async () => {
      tabClosed$.next({
        id: 'tab-1',
        name: 'Chapter 1',
        type: 'document',
        element: { id: 'doc1' } as AppTab['element'],
      });

      await new Promise(resolve => setTimeout(resolve, 0));

      expect(snapshotService.createSnapshot).not.toHaveBeenCalled();
    });

    it('should ignore system tab closes', async () => {
      service.markDirty('doc1');

      tabClosed$.next({
        id: 'tab-sys',
        name: 'Settings',
        type: 'system',
        systemType: 'settings',
      });

      await new Promise(resolve => setTimeout(resolve, 0));

      expect(snapshotService.createSnapshot).not.toHaveBeenCalled();
    });

    it('should handle worldbuilding tab close', async () => {
      service.markDirty('wb1');

      tabClosed$.next({
        id: 'tab-wb',
        name: 'World Building',
        type: 'worldbuilding',
        element: { id: 'wb1' } as AppTab['element'],
      });

      await new Promise(resolve => setTimeout(resolve, 0));

      expect(snapshotService.createSnapshot).toHaveBeenCalledTimes(1);
    });
  });

  describe('isAutoSnapshot', () => {
    it('should identify auto-snapshots by name prefix', () => {
      expect(
        AutoSnapshotService.isAutoSnapshot({
          name: `${AUTO_SNAPSHOT_NAME_PREFIX} Chapter 1 — Jan 1, 2025`,
        })
      ).toBe(true);
    });

    it('should not match manual snapshots', () => {
      expect(
        AutoSnapshotService.isAutoSnapshot({ name: 'My manual save' })
      ).toBe(false);
    });
  });
});
