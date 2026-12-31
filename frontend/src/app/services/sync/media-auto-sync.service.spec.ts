import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { MediaSyncService } from '../local/media-sync.service';
import { ProjectSyncService } from '../local/project-sync.service';
import { ProjectStateService } from '../project/project-state.service';
import { MediaAutoSyncService } from './media-auto-sync.service';

describe('MediaAutoSyncService', () => {
  let service: MediaAutoSyncService;
  let mockMediaSyncService: {
    fullSync: Mock;
    checkSyncStatus: Mock;
    downloadAllFromServer: Mock;
    uploadAllToServer: Mock;
  };
  let mockSetupService: { getMode: Mock };
  const canWrite = signal(true);
  const accessLoaded = signal(true);
  const project = signal({ username: 'Alice', slug: 'novel' });
  let mockLogger: { info: Mock; warn: Mock; error: Mock; debug: Mock };
  const setContentPending = vi.fn<ProjectSyncService['setContentPending']>();

  beforeEach(() => {
    setContentPending.mockReset();
    canWrite.set(true);
    accessLoaded.set(true);
    project.set({ username: 'Alice', slug: 'novel' });
    mockMediaSyncService = {
      fullSync: vi.fn().mockResolvedValue(undefined),
      checkSyncStatus: vi.fn().mockResolvedValue({
        isSyncing: false,
        lastChecked: null,
        needsDownload: 0,
        needsUpload: 0,
        items: [],
        downloadProgress: 0,
      }),
      downloadAllFromServer: vi.fn().mockResolvedValue(undefined),
      uploadAllToServer: vi.fn().mockResolvedValue(undefined),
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
        MediaAutoSyncService,
        { provide: MediaSyncService, useValue: mockMediaSyncService },
        { provide: SetupService, useValue: mockSetupService },
        {
          provide: ProjectStateService,
          useValue: { canWrite, accessLoaded, project },
        },
        { provide: ProjectSyncService, useValue: { setContentPending } },
        { provide: LoggerService, useValue: mockLogger },
      ],
    });

    service = TestBed.inject(MediaAutoSyncService);
  });

  afterEach(() => {
    service.stopAutoSync();
    vi.restoreAllMocks();
  });

  describe('startAutoSync', () => {
    it('should only download for somebody who can only read', async () => {
      canWrite.set(false);

      await service.startAutoSync('alice/novel');

      expect(mockMediaSyncService.fullSync).toHaveBeenCalledExactlyOnceWith(
        'alice/novel',
        { background: true, downloadOnly: true }
      );
    });

    it('should wait until it is known whether the person can write', async () => {
      project.set({ username: 'bob', slug: 'story' });
      accessLoaded.set(false);
      canWrite.set(false);
      const started = service.startAutoSync('alice/novel');

      // Of the project that was open before
      accessLoaded.set(true);
      TestBed.tick();
      await Promise.resolve();
      expect(mockMediaSyncService.fullSync).not.toHaveBeenCalled();

      project.set({ username: 'alice', slug: 'novel' });
      canWrite.set(true);
      TestBed.tick();
      await started;
      expect(mockMediaSyncService.fullSync).toHaveBeenCalledExactlyOnceWith(
        'alice/novel',
        { background: true, downloadOnly: false }
      );
    });

    it('should not wait forever, and only download then', async () => {
      vi.useFakeTimers();
      accessLoaded.set(false);
      canWrite.set(false);
      const started = service.startAutoSync('alice/novel');
      await vi.advanceTimersByTimeAsync(15_000);
      await started;
      vi.useRealTimers();

      expect(mockMediaSyncService.fullSync).toHaveBeenCalledExactlyOnceWith(
        'alice/novel',
        { background: true, downloadOnly: true }
      );
    });

    it('should not sync a project that was left while it waited', async () => {
      accessLoaded.set(false);
      const started = service.startAutoSync('alice/novel');
      service.stopAutoSync();
      accessLoaded.set(true);
      TestBed.tick();
      await started;

      expect(mockMediaSyncService.fullSync).not.toHaveBeenCalled();
    });

    it('should run initial fullSync when starting', async () => {
      await service.startAutoSync('alice/novel');

      expect(mockMediaSyncService.fullSync).toHaveBeenCalledWith(
        'alice/novel',
        { background: true, downloadOnly: false }
      );
      expect(service.isActive()).toBe(true);
    });

    it('should skip auto-sync in local mode', async () => {
      mockSetupService.getMode.mockReturnValue('local');

      await service.startAutoSync('alice/novel');

      expect(mockMediaSyncService.fullSync).not.toHaveBeenCalled();
      expect(service.isActive()).toBe(false);
    });

    it('should skip if already syncing the same project', async () => {
      await service.startAutoSync('alice/novel');
      mockMediaSyncService.fullSync.mockClear();

      await service.startAutoSync('alice/novel');

      expect(mockMediaSyncService.fullSync).not.toHaveBeenCalled();
    });

    it('should stop previous sync when starting a new project', async () => {
      await service.startAutoSync('alice/novel');
      mockMediaSyncService.fullSync.mockClear();

      project.set({ username: 'bob', slug: 'story' });
      await service.startAutoSync('bob/story');

      expect(mockMediaSyncService.fullSync).toHaveBeenCalledWith('bob/story', {
        background: true,
        downloadOnly: false,
      });
      expect(service.isActive()).toBe(true);
    });

    it('should handle initial sync errors gracefully', async () => {
      mockMediaSyncService.fullSync.mockRejectedValue(
        new Error('Network error')
      );

      // Should not throw
      await service.startAutoSync('alice/novel');

      expect(service.isActive()).toBe(true);
    });

    it('should update lastSyncTime after successful sync', async () => {
      expect(service.lastSyncTime()).toBeNull();

      await service.startAutoSync('alice/novel');

      expect(service.lastSyncTime()).not.toBeNull();
    });
  });

  describe('stopAutoSync', () => {
    it('should set isActive to false', async () => {
      await service.startAutoSync('alice/novel');
      expect(service.isActive()).toBe(true);

      service.stopAutoSync();
      expect(service.isActive()).toBe(false);
    });

    it('should handle stopping when not active', () => {
      // Should not throw
      service.stopAutoSync();
      expect(service.isActive()).toBe(false);
    });
  });

  describe('triggerSyncAfterUpload', () => {
    it('should run fullSync for the active project', async () => {
      await service.startAutoSync('alice/novel');
      mockMediaSyncService.fullSync.mockClear();

      await service.triggerSyncAfterUpload('alice/novel');

      expect(mockMediaSyncService.fullSync).toHaveBeenCalledWith(
        'alice/novel',
        { background: true, downloadOnly: false }
      );
      expect(setContentPending).not.toHaveBeenCalled();
    });

    it.each([
      ['no project', null],
      ['another project', 'alice/novel'],
    ])('should note the file if %s is active', async (_, active) => {
      if (active) await service.startAutoSync(active);
      mockMediaSyncService.fullSync.mockClear();

      await service.triggerSyncAfterUpload('alice/essay');

      expect(mockMediaSyncService.fullSync).not.toHaveBeenCalled();
      expect(setContentPending).toHaveBeenCalledExactlyOnceWith(
        'alice/essay',
        true
      );
    });

    it('should note that a file is left to send when that fails', async () => {
      mockMediaSyncService.fullSync.mockRejectedValue(new Error('offline'));
      // Only downloads can be missing here
      await service.startAutoSync('alice/novel');
      expect(setContentPending).not.toHaveBeenCalled();

      await service.triggerSyncAfterUpload('alice/novel');

      expect(setContentPending).toHaveBeenCalledExactlyOnceWith(
        'alice/novel',
        true
      );
    });
  });

  describe('periodic sync', () => {
    it('should run periodic syncs at the configured interval', async () => {
      vi.useFakeTimers();

      await service.startAutoSync('alice/novel');
      mockMediaSyncService.fullSync.mockClear();

      // Advance past the periodic interval (60s) — use advanceTimersByTimeAsync
      // to properly handle the async callback without infinite timer loops
      await vi.advanceTimersByTimeAsync(60_000);

      expect(mockMediaSyncService.fullSync).toHaveBeenCalledWith(
        'alice/novel',
        { background: true, downloadOnly: false }
      );

      vi.useRealTimers();
    });

    it('should stop periodic sync when stopAutoSync is called', async () => {
      vi.useFakeTimers();

      await service.startAutoSync('alice/novel');
      service.stopAutoSync();
      mockMediaSyncService.fullSync.mockClear();

      vi.advanceTimersByTime(120_000);

      expect(mockMediaSyncService.fullSync).not.toHaveBeenCalled();

      vi.useRealTimers();
    });
  });

  describe('overlapping sync prevention', () => {
    it('should not run overlapping syncs', async () => {
      // Make fullSync take some time
      let resolveSync: () => void;
      mockMediaSyncService.fullSync.mockImplementation(
        () =>
          new Promise<void>(resolve => {
            resolveSync = resolve;
          })
      );

      // Start auto-sync (triggers initial sync)
      const startPromise = service.startAutoSync('alice/novel');

      // While initial sync is running, trigger another sync
      const uploadPromise = service.triggerSyncAfterUpload('alice/novel');

      // Resolve the initial sync
      resolveSync!();
      await startPromise;
      await uploadPromise;

      // Only one fullSync call should have been made (the initial one)
      // The upload trigger should have been skipped
      expect(mockMediaSyncService.fullSync).toHaveBeenCalledTimes(1);
    });

    it('should note a file that the running sync may not have listed', async () => {
      let finish!: () => void;
      mockMediaSyncService.fullSync.mockReturnValue(
        new Promise<void>(resolve => (finish = resolve))
      );
      const starting = service.startAutoSync('alice/novel');
      await vi.waitFor(() =>
        expect(mockMediaSyncService.fullSync).toHaveBeenCalled()
      );

      await service.triggerSyncAfterUpload('alice/novel');

      expect(setContentPending).toHaveBeenCalledExactlyOnceWith(
        'alice/novel',
        true
      );
      finish();
      await starting;
    });
  });
});
