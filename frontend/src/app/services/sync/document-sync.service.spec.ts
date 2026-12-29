import { effect, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Project } from '@inkweld/index';
import {
  CloudSyncEngineService,
  type CloudSyncStatus,
} from '@services/cloud-sync/cloud-sync-engine.service';
import { type SyncFailures } from '@services/cloud-sync/cloud-sync-failures';
import { syncFailure } from '@services/cloud-sync/testing/sync-failure';
import { SetupService } from '@services/core/setup.service';
import { DocumentService } from '@services/project/document.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { SyncQueueService } from '@services/sync/sync-queue.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { DocumentSyncService } from './document-sync.service';

describe('DocumentSyncService', () => {
  let service: DocumentSyncService;
  let mockProjectState: Partial<ProjectStateService>;
  const documents = {
    syncDocumentToServer: vi.fn(),
    syncWorldbuildingToServer: vi.fn(),
  };
  let mockSyncQueueService: Partial<SyncQueueService>;
  let mockSetupService: Partial<SetupService>;
  const cloudSync = {
    syncNow: vi.fn(),
    syncProject: vi.fn(),
    status: signal<CloudSyncStatus>('synced'),
    failures: signal<SyncFailures>(new Map()),
  };

  const mockProject = {
    id: 'p1',
    username: 'user',
    slug: 'proj',
  } as Project;

  beforeEach(() => {
    mockProjectState = {
      project: signal(mockProject),
      isDocumentUnavailable: vi.fn().mockResolvedValue(false),
    };

    mockSyncQueueService = {
      syncAllProjects: vi.fn().mockResolvedValue(undefined),
    };

    mockSetupService = {
      getMode: vi.fn().mockReturnValue('server'),
    };
    documents.syncDocumentToServer.mockReset().mockResolvedValue('digest');
    documents.syncWorldbuildingToServer.mockReset().mockResolvedValue('digest');
    cloudSync.syncNow.mockReset().mockResolvedValue(undefined);
    cloudSync.syncProject.mockReset().mockResolvedValue(undefined);
    cloudSync.status.set('synced');
    cloudSync.failures.set(new Map());

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        DocumentSyncService,
        { provide: ProjectStateService, useValue: mockProjectState },
        { provide: DocumentService, useValue: documents },
        { provide: SyncQueueService, useValue: mockSyncQueueService },
        { provide: SetupService, useValue: mockSetupService },
        { provide: CloudSyncEngineService, useValue: cloudSync },
      ],
    });

    service = TestBed.inject(DocumentSyncService);
  });

  describe('checkAvailability', () => {
    it('sets documentUnavailable to true when isDocumentUnavailable returns true', async () => {
      (
        mockProjectState.isDocumentUnavailable as ReturnType<typeof vi.fn>
      ).mockResolvedValue(true);
      await service.checkAvailability('elem-1');
      expect(service.documentUnavailable()).toBe(true);
    });

    it('sets documentUnavailable to false when isDocumentUnavailable returns false', async () => {
      (
        mockProjectState.isDocumentUnavailable as ReturnType<typeof vi.fn>
      ).mockResolvedValue(false);
      await service.checkAvailability('elem-1');
      expect(service.documentUnavailable()).toBe(false);
    });

    it('passes docType to isDocumentUnavailable', async () => {
      await service.checkAvailability('elem-1', 'worldbuilding');
      expect(mockProjectState.isDocumentUnavailable).toHaveBeenCalledWith(
        'elem-1',
        'worldbuilding'
      );
    });

    it('defaults docType to document', async () => {
      await service.checkAvailability('elem-1');
      expect(mockProjectState.isDocumentUnavailable).toHaveBeenCalledWith(
        'elem-1',
        'document'
      );
    });

    it('does nothing when elementId is empty', async () => {
      await service.checkAvailability('');
      expect(mockProjectState.isDocumentUnavailable).not.toHaveBeenCalled();
    });

    it('tells which document it was decided for', async () => {
      expect(service.checkedFor()).toBeNull();

      await service.checkAvailability('elem-1');
      expect(service.checkedFor()).toBe('elem-1');

      const next = service.checkAvailability('elem-2');
      expect(service.checkedFor()).toBe('elem-1');
      await next;
      expect(service.checkedFor()).toBe('elem-2');
    });

    it('keeps the last answer for a document while it is checked again', async () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      (
        mockProjectState.isDocumentUnavailable as ReturnType<typeof vi.fn>
      ).mockResolvedValue(true);
      await service.checkAvailability('elem-1');

      const again = service.checkAvailability('elem-1');
      expect(service.documentUnavailable()).toBe(true);
      await again;

      const other = service.checkAvailability('elem-2');
      expect(service.documentUnavailable()).toBe(false);
      await other;
    });

    it('checks once when an effect asks, and shows what the sync has brought', async () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
      const isUnavailable =
        mockProjectState.isDocumentUnavailable as ReturnType<typeof vi.fn>;
      isUnavailable.mockResolvedValue(true);
      let endSync = () => {};
      documents.syncDocumentToServer.mockReturnValue(
        new Promise<string>(resolve => (endSync = () => resolve('digest')))
      );

      TestBed.runInInjectionContext(() =>
        effect(() => void service.checkAvailability('elem-1'))
      );
      TestBed.tick();
      await vi.waitFor(() => expect(service.syncing()).toBe(true));
      TestBed.tick();
      expect(isUnavailable).toHaveBeenCalledTimes(1);

      isUnavailable.mockResolvedValue(false);
      endSync();
      await vi.waitFor(() => expect(service.syncing()).toBe(false));
      expect(service.documentUnavailable()).toBe(false);
      expect(service.syncError()).toBeNull();
    });

    describe('auto-sync', () => {
      it('auto-triggers sync when document unavailable, online, and in server mode', async () => {
        (
          mockProjectState.isDocumentUnavailable as ReturnType<typeof vi.fn>
        ).mockResolvedValue(true);
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);

        await service.checkAvailability('elem-1');

        expect(documents.syncDocumentToServer).toHaveBeenCalledWith(
          'user:proj:elem-1'
        );
      });

      it('does not auto-sync when offline', async () => {
        (
          mockProjectState.isDocumentUnavailable as ReturnType<typeof vi.fn>
        ).mockResolvedValue(true);
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

        await service.checkAvailability('elem-1');

        expect(documents.syncDocumentToServer).not.toHaveBeenCalled();
        expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
      });

      it('does not auto-sync in local mode', async () => {
        (
          mockProjectState.isDocumentUnavailable as ReturnType<typeof vi.fn>
        ).mockResolvedValue(true);
        (mockSetupService.getMode as ReturnType<typeof vi.fn>).mockReturnValue(
          'local'
        );
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);

        await service.checkAvailability('elem-1');

        expect(documents.syncDocumentToServer).not.toHaveBeenCalled();
        expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
      });

      it('only auto-syncs once per document', async () => {
        (
          mockProjectState.isDocumentUnavailable as ReturnType<typeof vi.fn>
        ).mockResolvedValue(true);
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);

        await service.checkAvailability('elem-1');
        await service.checkAvailability('elem-1');

        expect(documents.syncDocumentToServer).toHaveBeenCalledTimes(1);
      });

      it('auto-syncs again for a different document', async () => {
        (
          mockProjectState.isDocumentUnavailable as ReturnType<typeof vi.fn>
        ).mockResolvedValue(true);
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);

        await service.checkAvailability('elem-1');
        await vi.waitFor(() => expect(service.syncing()).toBe(false));
        await service.checkAvailability('elem-2');

        expect(documents.syncDocumentToServer).toHaveBeenCalledTimes(2);
      });

      it('fetches a document that is opened while another one is on its way', async () => {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
        const fetched = new Set<string>();
        const answers = new Map<string, () => void>();
        vi.mocked(mockProjectState.isDocumentUnavailable!).mockImplementation(
          id => Promise.resolve(!fetched.has(id))
        );
        documents.syncDocumentToServer.mockImplementation(
          (documentId: string) =>
            new Promise<string>(resolve => {
              const id = documentId.split(':')[2];
              answers.set(id, () => {
                fetched.add(id);
                resolve('digest');
              });
            })
        );

        await service.checkAvailability('elem-1');
        await service.checkAvailability('elem-2');
        expect([...answers.keys()]).toEqual(['elem-1', 'elem-2']);

        // The first one's answer says nothing about the one on screen
        answers.get('elem-1')!();
        await new Promise(resolve => setTimeout(resolve));
        expect(service.syncing()).toBe(true);
        expect(service.documentUnavailable()).toBe(true);
        expect(service.syncError()).toBeNull();

        answers.get('elem-2')!();
        await vi.waitFor(() => expect(service.syncing()).toBe(false));
        expect(service.documentUnavailable()).toBe(false);
        expect(service.syncError()).toBeNull();
      });

      it('syncs with the cloud in cloud mode, without asking for a sign-in', async () => {
        (
          mockProjectState.isDocumentUnavailable as ReturnType<typeof vi.fn>
        ).mockResolvedValue(true);
        (mockSetupService.getMode as ReturnType<typeof vi.fn>).mockReturnValue(
          'cloud'
        );
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);

        await service.checkAvailability('elem-1', 'worldbuilding');

        expect(cloudSync.syncProject).toHaveBeenCalledExactlyOnceWith(
          'user/proj'
        );
        expect(cloudSync.syncNow).not.toHaveBeenCalled();
        expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
      });
    });
  });

  describe('triggerSync', () => {
    it('shows the document without waiting for the rest of the project', async () => {
      vi.mocked(mockSyncQueueService.syncAllProjects!).mockReturnValue(
        new Promise(() => {})
      );

      await service.triggerSync('elem-1');

      expect(documents.syncDocumentToServer).toHaveBeenCalledExactlyOnceWith(
        'user:proj:elem-1'
      );
      expect(service.syncing()).toBe(false);
      expect(service.documentUnavailable()).toBe(false);
      expect(
        mockSyncQueueService.syncAllProjects
      ).toHaveBeenCalledExactlyOnceWith([mockProject]);
    });

    it('fetches a worldbuilding element as one', async () => {
      await service.triggerSync('elem-1', 'worldbuilding');

      expect(
        documents.syncWorldbuildingToServer
      ).toHaveBeenCalledExactlyOnceWith('worldbuilding:user:proj:elem-1');
      expect(documents.syncDocumentToServer).not.toHaveBeenCalled();
    });

    it('sets syncing to true during sync and false after', async () => {
      const syncPromise = service.triggerSync('elem-1');
      expect(service.syncing()).toBe(true);
      await syncPromise;
      expect(service.syncing()).toBe(false);
    });

    it.each([
      ['the server gives no answer', () => Promise.reject(new Error('down'))],
      ['nobody is signed in', () => Promise.resolve(null)],
    ])('says that the sync failed when %s', async (_, answer) => {
      documents.syncDocumentToServer.mockImplementation(answer);

      await service.triggerSync('elem-1');

      expect(service.syncError()).toBe(
        'Sync failed. Check your connection and try again.'
      );
      expect(service.syncing()).toBe(false);
      expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
    });

    it('clears syncError and updates availability on successful sync', async () => {
      (
        mockProjectState.isDocumentUnavailable as ReturnType<typeof vi.fn>
      ).mockResolvedValue(false);
      await service.triggerSync('elem-1');
      expect(service.syncError()).toBeNull();
      expect(service.documentUnavailable()).toBe(false);
    });

    it('sets syncError when document still unavailable after successful sync', async () => {
      (
        mockProjectState.isDocumentUnavailable as ReturnType<typeof vi.fn>
      ).mockResolvedValue(true);
      await service.triggerSync('elem-1');
      expect(service.syncError()).toBe(
        'Document still unavailable after sync. Try again.'
      );
    });

    it('does nothing if no project is loaded', async () => {
      (mockProjectState.project as ReturnType<typeof signal>).set(null);
      await service.triggerSync('elem-1');
      expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
    });

    it('starts a cloud sync in cloud mode and tells when it failed', async () => {
      (mockSetupService.getMode as ReturnType<typeof vi.fn>).mockReturnValue(
        'cloud'
      );

      await service.triggerSync('elem-1', 'worldbuilding');
      expect(cloudSync.syncNow).toHaveBeenCalledOnce();
      expect(service.syncError()).toBeNull();

      cloudSync.status.set('error');
      await service.triggerSync('elem-1', 'worldbuilding');
      expect(service.syncError()).toBe(
        'Sync failed. Check your connection and try again.'
      );
      expect(service.syncing()).toBe(false);
      expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
    });

    it('fetches the element once an expired sign-in is renewed', async () => {
      vi.mocked(mockSetupService.getMode!).mockReturnValue('cloud');
      let isFetched = false;
      vi.mocked(mockProjectState.isDocumentUnavailable!).mockImplementation(
        () => Promise.resolve(!isFetched)
      );
      cloudSync.status.set('paused');
      cloudSync.syncProject.mockImplementation(() => {
        isFetched = true;
        cloudSync.status.set('synced');
        return Promise.resolve();
      });

      await service.triggerSync('elem-1', 'worldbuilding');

      expect(service.syncError()).toBeNull();
      expect(service.documentUnavailable()).toBe(false);
    });

    it('looks for the document when a cloud sync went on without some files', async () => {
      vi.mocked(mockSetupService.getMode!).mockReturnValue('cloud');
      const isUnavailable = vi.mocked(mockProjectState.isDocumentUnavailable!);
      cloudSync.status.set('error');
      cloudSync.failures.set(
        new Map([['user/other', [syncFailure('file', { name: 'map.png' })]]])
      );

      await service.triggerSync('elem-1');
      expect(service.syncError()).toBeNull();

      isUnavailable.mockResolvedValue(true);
      await service.triggerSync('elem-1');
      expect(service.syncError()).toBe(
        'Document still unavailable after sync. Try again.'
      );

      // These are from an earlier sync, and this one didn't happen
      cloudSync.status.set('disconnected');
      await service.triggerSync('elem-1');
      expect(service.syncError()).not.toBe(
        'Document still unavailable after sync. Try again.'
      );
    });

    it('passes docType to isDocumentUnavailable on re-check', async () => {
      await service.triggerSync('elem-1', 'worldbuilding');
      expect(mockProjectState.isDocumentUnavailable).toHaveBeenCalledWith(
        'elem-1',
        'worldbuilding'
      );
    });
  });
});
