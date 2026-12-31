import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ElementType, type Project, ProjectsService } from '@inkweld/index';
import { of, Subject, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { skipTimerWaits } from '../../../testing/skip-timer-waits';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import {
  type DatabaseRemoval,
  StorageContextService,
} from '../core/storage-context.service';
import { type ProjectCopy } from '../local/copy-plan';
import {
  MediaSyncService,
  type MediaSyncState,
} from '../local/media-sync.service';
import { ProjectActivationService } from '../local/project-activation.service';
import { DocumentService } from '../project/document.service';
import { DocumentSyncPlannerService } from './document-sync-planner.service';
import { SyncQueueService, SyncStage } from './sync-queue.service';

describe('SyncQueueService', () => {
  let service: SyncQueueService;
  let mockProjectsApi: { getProject: Mock };
  let mockMediaSyncService: {
    checkSyncStatus: Mock;
    downloadAllFromServer: Mock;
  };
  let mockDocumentService: {
    syncElementsToServer: Mock;
    syncDocumentsToServer: Mock;
    syncWorldbuildingToServerBatch: Mock;
  };
  let mockStorageContext: {
    getPrefix: Mock;
    databaseRemoval$: Subject<DatabaseRemoval>;
  };
  let mockSetupService: { getMode: Mock };
  let mockLogger: { info: Mock; warn: Mock; error: Mock; debug: Mock };
  let copies: ProjectCopy[];
  let mockSyncPlanner: { plan: Mock; record: Mock };

  /** The projects that the server has, by slug */
  const idsBySlug = new Map<string, string>();

  const createMockProject = (id: string, slug: string): Project => {
    idsBySlug.set(slug, id);
    return {
      id,
      slug,
      title: `Project ${slug}`,
      description: null,
      username: 'testuser',
      coverImage: null,
      createdDate: new Date().toISOString(),
      updatedDate: new Date().toISOString(),
    };
  };

  const createMockMediaSyncState = (needsDownload = 0): MediaSyncState => ({
    isSyncing: false,
    lastChecked: new Date().toISOString(),
    needsDownload,
    needsUpload: 0,
    items: [],
    downloadProgress: 100,
  });

  beforeEach(() => {
    copies = [];
    idsBySlug.clear();
    mockProjectsApi = {
      getProject: vi.fn((_: string, slug: string) =>
        of({ id: idsBySlug.get(slug) ?? '1', slug })
      ),
    };

    mockMediaSyncService = {
      checkSyncStatus: vi.fn().mockResolvedValue(createMockMediaSyncState()),
      downloadAllFromServer: vi.fn().mockResolvedValue(undefined),
    };

    mockDocumentService = {
      syncElementsToServer: vi.fn().mockResolvedValue(undefined),
      syncDocumentsToServer: vi
        .fn()
        .mockResolvedValue({ success: [], failed: [], digests: new Map() }),
      syncWorldbuildingToServerBatch: vi
        .fn()
        .mockResolvedValue({ success: [], failed: [] }),
    };

    // Default planner: sync everything (no skips), no checkpointing.
    mockSyncPlanner = {
      plan: vi
        .fn()
        .mockImplementation((_u: string, _s: string, documentIds: string[]) =>
          Promise.resolve({
            toSync: [...documentIds],
            skipped: [],
            before: null,
          })
        ),
      record: vi.fn().mockResolvedValue(undefined),
    };

    mockStorageContext = {
      databaseRemoval$: new Subject(),
      getPrefix: vi.fn().mockReturnValue('srv:abc12345:'),
    };

    mockSetupService = {
      getMode: vi.fn().mockReturnValue('server'),
    };

    mockLogger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        SyncQueueService,
        { provide: ProjectsService, useValue: mockProjectsApi },
        { provide: MediaSyncService, useValue: mockMediaSyncService },
        { provide: DocumentService, useValue: mockDocumentService },
        { provide: DocumentSyncPlannerService, useValue: mockSyncPlanner },
        { provide: StorageContextService, useValue: mockStorageContext },
        { provide: SetupService, useValue: mockSetupService },
        { provide: LoggerService, useValue: mockLogger },
        {
          provide: ProjectActivationService,
          useValue: { copies: () => copies },
        },
      ],
    });

    service = TestBed.inject(SyncQueueService);

    // The service pauses between projects; don't wait for real.
    skipTimerWaits();
  });

  describe('initial state', () => {
    it('should have 0 overall progress initially', () => {
      expect(service.overallProgress()).toBe(0);
    });
  });

  describe('syncAllProjects', () => {
    it('should not sync in local mode', async () => {
      mockSetupService.getMode.mockReturnValue('local');
      const projects = [createMockProject('1', 'test-project')];

      await service.syncAllProjects(projects);

      expect(mockLogger.warn).toHaveBeenCalledWith(
        'SyncQueueService',
        'Sync only available in server mode'
      );
      expect(service.queueState().isActive).toBe(false);
    });

    it('should not sync with empty projects array', async () => {
      await service.syncAllProjects([]);

      expect(mockLogger.info).toHaveBeenCalledWith(
        'SyncQueueService',
        'No projects to sync'
      );
      expect(service.queueState().isActive).toBe(false);
    });

    it('should sync projects successfully', async () => {
      const projects = [
        createMockProject('1', 'project-1'),
        createMockProject('2', 'project-2'),
      ];

      await service.syncAllProjects(projects);

      // After sync completes
      expect(service.queueState().isActive).toBe(false);
      expect(service.queueState().totalProjects).toBe(2);
      expect(service.queueState().completedProjects).toBe(2);
      expect(service.queueState().failedProjects).toBe(0);
    });

    it('should create status signals for each project', async () => {
      const projects = [createMockProject('1', 'project-1')];

      // Start sync
      const syncPromise = service.syncAllProjects(projects);

      // Check that status was created
      const status = service.getProjectStatus('1');
      expect(status).toBeDefined();
      expect(service.isSyncing()).toBe(true);

      await syncPromise;
      expect(service.isSyncing()).toBe(false);

      // Check final status
      expect(status?.().stage).toBe(SyncStage.Completed);
    });

    it('should track overall progress', async () => {
      const projects = [
        createMockProject('1', 'project-1'),
        createMockProject('2', 'project-2'),
      ];

      await service.syncAllProjects(projects);

      // After all complete, progress should be 100%
      expect(service.overallProgress()).toBe(100);
    });

    it('goes to the address that a project has by now', async () => {
      const queued = createMockProject('p1', 'old');
      idsBySlug.set('new', 'p1').set('old', 'p2');
      copies = [
        { projectKey: 'testuser/new', projectId: 'p1', activatedAt: '' },
      ];

      await service.syncAllProjects([queued]);

      expect(
        mockDocumentService.syncElementsToServer
      ).toHaveBeenCalledExactlyOnceWith('testuser', 'new');
      expect(service.getProjectStatus('p1')?.().stage).toBe(
        SyncStage.Completed
      );
    });

    it('does not sync another project in place of one', async () => {
      const queued = createMockProject('p1', 'old');
      idsBySlug.set('old', 'p2');

      await service.syncAllProjects([queued]);

      expect(mockDocumentService.syncElementsToServer).not.toHaveBeenCalled();
      expect(service.getProjectStatus('p1')?.().stage).toBe(SyncStage.Failed);
      expect(service.queueState().failedProjects).toBe(1);
    });

    it('should handle sync failures', async () => {
      mockProjectsApi.getProject.mockImplementation(() => {
        throw new Error('Network error');
      });

      const projects = [createMockProject('1', 'project-1')];

      await service.syncAllProjects(projects);

      expect(service.queueState().failedProjects).toBe(1);
      expect(service.queueState().completedProjects).toBe(0);

      const status = service.getProjectStatus('1');
      expect(status?.().stage).toBe(SyncStage.Failed);
      expect(status?.().error).toBe('Network error');
    });

    it('keeps to itself why the server refused the connection', async () => {
      mockDocumentService.syncElementsToServer.mockRejectedValue(
        new Error('WebSocket authentication denied: other-project')
      );

      await service.syncAllProjects([createMockProject('1', 'project-1')]);

      const status = service.getProjectStatus('1');
      expect(status?.().stage).toBe(SyncStage.Failed);
      expect(status?.().error).toBeUndefined();
      expect(mockLogger.error).toHaveBeenCalledWith(
        'SyncQueueService',
        'Failed to sync project: testuser/project-1',
        expect.objectContaining({
          message: 'WebSocket authentication denied: other-project',
        })
      );
    });

    it.each([
      [{ message: 'Project is archived' }, 'Project is archived'],
      [{ error: 'Forbidden' }, 'Forbidden'],
      [null, undefined],
    ])(
      'gives the reason in a server answer of %j as %j',
      async (body, reason) => {
        mockProjectsApi.getProject.mockReturnValue(
          throwError(() => new HttpErrorResponse({ status: 500, error: body }))
        );

        await service.syncAllProjects([createMockProject('1', 'project-1')]);

        const status = service.getProjectStatus('1');
        expect(status?.().stage).toBe(SyncStage.Failed);
        expect(status?.().error).toBe(reason);
      }
    );

    it('should not start new sync while syncing', async () => {
      const projects1 = [createMockProject('1', 'project-1')];
      const projects2 = [createMockProject('2', 'project-2')];

      // Start first sync
      const syncPromise = service.syncAllProjects(projects1);

      // Try to start second sync immediately
      await service.syncAllProjects(projects2);

      await syncPromise;

      expect(mockLogger.warn).toHaveBeenCalledWith(
        'SyncQueueService',
        'Sync already in progress'
      );
    });

    it('should download missing media during sync', async () => {
      // Mock that media needs downloading
      mockMediaSyncService.checkSyncStatus.mockResolvedValue(
        createMockMediaSyncState(3) // 3 items need download
      );

      const projects = [createMockProject('1', 'project-1')];

      await service.syncAllProjects(projects);

      // Should have checked sync status
      expect(mockMediaSyncService.checkSyncStatus).toHaveBeenCalledWith(
        'testuser/project-1'
      );
      // Should have downloaded missing media
      expect(mockMediaSyncService.downloadAllFromServer).toHaveBeenCalledWith(
        'testuser/project-1'
      );
    });

    it('should skip media download when all media is synced', async () => {
      // Mock that no media needs downloading
      mockMediaSyncService.checkSyncStatus.mockResolvedValue(
        createMockMediaSyncState(0) // No items need download
      );

      const projects = [createMockProject('1', 'project-1')];

      await service.syncAllProjects(projects);

      // Should have checked sync status
      expect(mockMediaSyncService.checkSyncStatus).toHaveBeenCalledWith(
        'testuser/project-1'
      );
      // Should NOT have downloaded since nothing needed
      expect(mockMediaSyncService.downloadAllFromServer).not.toHaveBeenCalled();
    });

    it('should continue sync even if media sync fails', async () => {
      mockMediaSyncService.checkSyncStatus.mockRejectedValue(
        new Error('Media endpoint not available')
      );

      const projects = [createMockProject('1', 'project-1')];

      await service.syncAllProjects(projects);

      // Sync should complete successfully (media error is non-fatal)
      expect(service.queueState().completedProjects).toBe(1);
      expect(service.queueState().failedProjects).toBe(0);
    });
  });

  describe('cancelSync', () => {
    it('should cancel active sync', () => {
      const projects = [
        createMockProject('1', 'project-1'),
        createMockProject('2', 'project-2'),
      ];

      // Start sync but don't wait
      void service.syncAllProjects(projects);

      // Cancel immediately
      service.cancelSync();

      expect(service.queueState().isActive).toBe(false);
    });

    it('should do nothing if not syncing', () => {
      service.cancelSync();

      expect(service.queueState().isActive).toBe(false);
      expect(mockLogger.info).not.toHaveBeenCalledWith(
        'SyncQueueService',
        'Cancelling sync'
      );
    });

    it('should skip status update for projects with no status entry', () => {
      const projects = [
        createMockProject('1', 'project-1'),
        createMockProject('2', 'project-2'),
      ];

      // Start sync but don't wait
      void service.syncAllProjects(projects);

      // Remove status for one project to simulate missing entry
      (service as any).projectStatuses.delete('2');

      // Cancel should not throw despite missing status
      expect(() => service.cancelSync()).not.toThrow();
      expect(service.queueState().isActive).toBe(false);
    });
  });

  describe('getProjectStatus', () => {
    it('should return undefined for unknown project', () => {
      expect(service.getProjectStatus('unknown')).toBeUndefined();
    });

    it('should return status signal for known project', async () => {
      const projects = [createMockProject('1', 'project-1')];
      await service.syncAllProjects(projects);

      const status = service.getProjectStatus('1');
      expect(status).toBeDefined();
      expect(status?.().projectKey).toBe('testuser/project-1');
    });

    it('says nothing of the project that has the address by now', async () => {
      await service.syncAllProjects([createMockProject('1', 'project-1')]);

      const next = createMockProject('2', 'project-1');
      expect(service.getProjectStatus(next.id)).toBeUndefined();
    });
  });

  describe('isProjectSyncing', () => {
    it('should return false for unknown project', () => {
      expect(service.isProjectSyncing('unknown')).toBe(false);
    });

    it('should return false for completed project', async () => {
      const projects = [createMockProject('1', 'project-1')];
      await service.syncAllProjects(projects);

      expect(service.isProjectSyncing('1')).toBe(false);
    });
  });

  describe('isProjectInQueue', () => {
    it('should return false for unknown project', () => {
      expect(service.isProjectInQueue('unknown')).toBe(false);
    });

    it('should return true for project in queue', async () => {
      const projects = [createMockProject('1', 'project-1')];
      await service.syncAllProjects(projects);

      // After sync, project is still tracked
      expect(service.isProjectInQueue('1')).toBe(true);
    });
  });

  describe('reset', () => {
    it('should clear all state', async () => {
      const projects = [createMockProject('1', 'project-1')];
      await service.syncAllProjects(projects);

      service.reset();

      expect(service.queueState()).toEqual({
        isActive: false,
        totalProjects: 0,
        completedProjects: 0,
        failedProjects: 0,
        currentProjectKey: null,
      });
      expect(service.getProjectStatus('1')).toBeUndefined();
    });
  });

  describe('syncDocuments with elements', () => {
    it('should sync documents when ITEM elements exist', async () => {
      // Mock loadElementsFromIndexedDB to return elements with items
      vi.spyOn(service as any, 'loadElementsFromIndexedDB').mockResolvedValue([
        { id: 'doc-1', type: ElementType.Item, name: 'Chapter 1' },
        { id: 'doc-2', type: ElementType.Item, name: 'Chapter 2' },
        { id: 'folder-1', type: ElementType.Folder, name: 'Folder' },
      ]);

      const projects = [createMockProject('1', 'project-1')];
      await service.syncAllProjects(projects);

      expect(mockDocumentService.syncDocumentsToServer).toHaveBeenCalledWith([
        'testuser:project-1:doc-1',
        'testuser:project-1:doc-2',
      ]);
      // Kept with the id of the server's project, not only its address
      expect(mockSyncPlanner.record).toHaveBeenCalledWith(
        'testuser',
        'project-1',
        expect.objectContaining({ before: null }),
        expect.any(Map),
        '1'
      );
      expect(service.queueState().completedProjects).toBe(1);
    });

    it('should handle document sync failures gracefully', async () => {
      vi.spyOn(service as any, 'loadElementsFromIndexedDB').mockResolvedValue([
        { id: 'doc-1', type: ElementType.Item, name: 'Chapter 1' },
      ]);
      mockDocumentService.syncDocumentsToServer.mockResolvedValue({
        success: [],
        failed: ['testuser:project-1:doc-1'],
      });

      const projects = [createMockProject('1', 'project-1')];
      await service.syncAllProjects(projects);

      expect(mockDocumentService.syncDocumentsToServer).toHaveBeenCalled();
      expect(service.queueState().completedProjects).toBe(1);
    });
  });

  describe('syncWorldbuilding with elements', () => {
    it('should sync worldbuilding when WORLDBUILDING elements exist', async () => {
      vi.spyOn(service as any, 'loadElementsFromIndexedDB').mockResolvedValue([
        { id: 'wb-1', type: ElementType.Worldbuilding, name: 'Characters' },
        { id: 'wb-2', type: ElementType.Worldbuilding, name: 'Locations' },
        { id: 'doc-1', type: ElementType.Item, name: 'Chapter 1' },
      ]);

      const projects = [createMockProject('1', 'project-1')];
      await service.syncAllProjects(projects);

      expect(
        mockDocumentService.syncWorldbuildingToServerBatch
      ).toHaveBeenCalledWith(
        [
          'worldbuilding:testuser:project-1:wb-1',
          'worldbuilding:testuser:project-1:wb-2',
        ],
        undefined,
        undefined,
        undefined,
        new Map([
          ['worldbuilding:testuser:project-1:wb-1', 'Characters'],
          ['worldbuilding:testuser:project-1:wb-2', 'Locations'],
        ])
      );
      expect(service.queueState().completedProjects).toBe(1);
    });

    it('should handle worldbuilding sync failures gracefully', async () => {
      vi.spyOn(service as any, 'loadElementsFromIndexedDB').mockResolvedValue([
        { id: 'wb-1', type: ElementType.Worldbuilding, name: 'Characters' },
      ]);
      mockDocumentService.syncWorldbuildingToServerBatch.mockResolvedValue({
        success: [],
        failed: ['worldbuilding:testuser:project-1:wb-1'],
      });

      const projects = [createMockProject('1', 'project-1')];
      await service.syncAllProjects(projects);

      expect(
        mockDocumentService.syncWorldbuildingToServerBatch
      ).toHaveBeenCalled();
      expect(service.queueState().completedProjects).toBe(1);
    });
  });

  describe('syncElements', () => {
    it('should call documentService.syncElementsToServer', async () => {
      const projects = [createMockProject('1', 'project-1')];
      await service.syncAllProjects(projects);

      expect(mockDocumentService.syncElementsToServer).toHaveBeenCalledWith(
        'testuser',
        'project-1'
      );
    });
  });

  describe('offline behavior', () => {
    it('should not sync when offline', async () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

      const projects = [createMockProject('1', 'project-1')];
      await service.syncAllProjects(projects);

      expect(mockLogger.warn).toHaveBeenCalledWith(
        'SyncQueueService',
        'Cannot sync while offline'
      );
      expect(service.queueState().isActive).toBe(false);
    });
  });
});
