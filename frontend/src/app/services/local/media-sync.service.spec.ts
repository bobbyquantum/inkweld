import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NEVER, Observable, of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { UnreadableBlobError } from '../../utils/readable-blob';
import {
  getQuotaExceeded,
  StorageUsageService,
} from '../user/storage-usage.service';
import { LocalStorageService } from './local-storage.service';
import {
  MediaQuotaExceededError,
  MediaSyncService,
  MISSING_MEDIA_TIMEOUT_MS,
  QUOTA_UPLOAD_PAUSE_MS,
  type ServerMediaListResponse,
} from './media-sync.service';
import { ProjectActivationService } from './project-activation.service';
import { ProjectSyncService } from './project-sync.service';

describe('MediaSyncService', () => {
  let service: MediaSyncService;
  let httpMock: {
    get: ReturnType<typeof vi.fn>;
    post: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
  let storageUsageMock: { noteQuotaError: ReturnType<typeof vi.fn> };
  let localStorageMock: {
    listMedia: ReturnType<typeof vi.fn>;
    getMedia: ReturnType<typeof vi.fn>;
    saveMedia: ReturnType<typeof vi.fn>;
  };
  let projectSyncMock: {
    clearPendingUpload: ReturnType<typeof vi.fn>;
    markSynced: ReturnType<typeof vi.fn>;
  };

  const activation = {
    initialize: vi.fn<ProjectActivationService['initialize']>(),
    projectIdOf: vi.fn<ProjectActivationService['projectIdOf']>(),
  };

  const TEST_PROJECT_KEY = 'alice/my-novel';

  beforeEach(() => {
    TestBed.resetTestingModule();
    activation.initialize.mockReset().mockResolvedValue();
    activation.projectIdOf.mockReset();

    httpMock = {
      get: vi.fn(),
      post: vi.fn(),
      delete: vi.fn().mockReturnValue(of({})),
    };
    storageUsageMock = {
      noteQuotaError: vi.fn((error: unknown) => getQuotaExceeded(error)),
    };

    localStorageMock = {
      listMedia: vi.fn().mockResolvedValue([]),
      getMedia: vi.fn().mockResolvedValue(null),
      saveMedia: vi.fn().mockResolvedValue(undefined),
    };

    projectSyncMock = {
      clearPendingUpload: vi.fn().mockResolvedValue(undefined),
      markSynced: vi.fn().mockResolvedValue(undefined),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: HttpClient, useValue: httpMock },
        { provide: LocalStorageService, useValue: localStorageMock },
        { provide: ProjectActivationService, useValue: activation },
        { provide: ProjectSyncService, useValue: projectSyncMock },
        { provide: StorageUsageService, useValue: storageUsageMock },
      ],
    });

    // Override the root-provided service to get a fresh instance each test
    TestBed.overrideProvider(MediaSyncService, {
      useFactory: () => new MediaSyncService(),
    });

    service = TestBed.inject(MediaSyncService);
  });

  afterEach(() => {
    service.clearAllStates();
  });

  describe('getSyncState', () => {
    it('should return same signal for same project', () => {
      const state1 = service.getSyncState(TEST_PROJECT_KEY);
      const state2 = service.getSyncState(TEST_PROJECT_KEY);
      expect(state1).toBe(state2);
    });
  });

  describe('checkSyncStatus', () => {
    it('should identify local-only items', async () => {
      const serverResponse: ServerMediaListResponse = {
        items: [],
        total: 0,
      };

      httpMock.get.mockReturnValue(of(serverResponse));
      localStorageMock.listMedia.mockResolvedValue([
        {
          mediaId: 'cover',
          mimeType: 'image/jpeg',
          size: 1000,
          createdAt: '2024-01-01',
        },
      ]);

      const result = await service.checkSyncStatus(TEST_PROJECT_KEY);

      expect(result.needsDownload).toBe(0);
      expect(result.needsUpload).toBe(1);
      expect(result.items).toHaveLength(1);
      expect(result.items[0].status).toBe('local-only');
      expect(result.items[0].size).toBe(1000);
      expect(result.items[0].mimeType).toBe('image/jpeg');
    });

    it('should handle errors gracefully', async () => {
      httpMock.get.mockReturnValue(
        throwError(() => new Error('Network error'))
      );

      await expect(service.checkSyncStatus(TEST_PROJECT_KEY)).rejects.toThrow(
        'Network error'
      );

      const state = service.getSyncState(TEST_PROJECT_KEY);
      expect(state().error).toContain('Failed to check sync status');
    });

    describe('when the copy here is of a certain project', () => {
      const answer = (projectId?: string) =>
        of({ items: [{ filename: 'map.png', size: 5 }], total: 1, projectId });

      beforeEach(() => {
        localStorageMock.listMedia.mockResolvedValue([
          {
            mediaId: 'cover',
            mimeType: 'image/jpeg',
            size: 1000,
            createdAt: '2024-01-01',
          },
        ]);
        activation.initialize.mockImplementation(() => {
          activation.projectIdOf.mockReturnValue('novel');
          return Promise.resolve();
        });
      });

      it('exchanges no files with another project at its address', async () => {
        httpMock.get.mockReturnValue(answer('essay'));

        await expect(service.fullSync(TEST_PROJECT_KEY)).rejects.toThrow(
          'Another project has this address'
        );

        expect(activation.projectIdOf).toHaveBeenCalledWith(TEST_PROJECT_KEY);
        expect(httpMock.get).toHaveBeenCalledTimes(1);
        expect(httpMock.post).not.toHaveBeenCalled();
        expect(service.getSyncState(TEST_PROJECT_KEY)()).toMatchObject({
          isSyncing: false,
          items: [],
        });
      });

      it.each([
        ['with that project', 'novel', 'novel'],
        [
          'with a server that does not say which one it has',
          undefined,
          'novel',
        ],
        ['when nothing says of which one the copy is', 'novel', undefined],
      ])('compares them %s', async (_case, projectId, copyOf) => {
        httpMock.get.mockReturnValue(answer(projectId));
        activation.initialize.mockImplementation(() => {
          activation.projectIdOf.mockReturnValue(copyOf);
          return Promise.resolve();
        });

        await expect(
          service.checkSyncStatus(TEST_PROJECT_KEY)
        ).resolves.toMatchObject({ needsDownload: 1, needsUpload: 1 });
      });
    });
  });

  describe('fetchMissingMedia', () => {
    it('saves the file under its media id and reports success', async () => {
      const blob = new Blob(['test'], { type: 'image/png' });
      httpMock.get.mockReturnValue(of(blob));

      await expect(
        service.fetchMissingMedia(TEST_PROJECT_KEY, 'img-1.png')
      ).resolves.toBe(true);

      expect(httpMock.get).toHaveBeenCalledWith(
        expect.stringContaining('/img-1.png'),
        { responseType: 'blob' }
      );
      expect(localStorageMock.saveMedia).toHaveBeenCalledWith(
        TEST_PROJECT_KEY,
        'img-1',
        blob,
        'img-1.png'
      );
    });

    it('gives up on a server that never answers', async () => {
      vi.useFakeTimers();
      try {
        httpMock.get.mockReturnValue(NEVER);
        const fetched = service.fetchMissingMedia(
          TEST_PROJECT_KEY,
          'img-1.png'
        );
        await vi.advanceTimersByTimeAsync(MISSING_MEDIA_TIMEOUT_MS);
        await expect(fetched).resolves.toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('tells whoever shows media that a file arrived', async () => {
      httpMock.get.mockReturnValue(of(new Blob(['test'])));
      const before = service.mediaSyncVersion();

      await service.fetchMissingMedia(TEST_PROJECT_KEY, 'img-1.png');

      expect(service.mediaSyncVersion()).toBe(before + 1);
    });

    it('fetches a file once for images that share it, and again later', async () => {
      const response = new Subject<Blob>();
      httpMock.get.mockReturnValue(response);

      const first = service.fetchMissingMedia(TEST_PROJECT_KEY, 'img-1.png');
      const second = service.fetchMissingMedia(TEST_PROJECT_KEY, 'img-1.png');
      response.next(new Blob(['test']));
      response.complete();

      await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
      expect(httpMock.get).toHaveBeenCalledTimes(1);

      httpMock.get.mockReturnValue(of(new Blob(['test'])));
      await service.fetchMissingMedia(TEST_PROJECT_KEY, 'img-1.png');
      expect(httpMock.get).toHaveBeenCalledTimes(2);
    });

    it('reports failure without touching the sync state', async () => {
      httpMock.get.mockReturnValue(throwError(() => new Error('404')));
      const state = service.getSyncState(TEST_PROJECT_KEY);
      const before = state();

      await expect(
        service.fetchMissingMedia(TEST_PROJECT_KEY, 'gone.png')
      ).resolves.toBe(false);

      expect(state()).toEqual(before);
      expect(localStorageMock.saveMedia).not.toHaveBeenCalled();
    });
  });

  describe('fetchMissingMediaById', () => {
    const listing = {
      items: [
        { filename: 'cover-10.jpg', size: 4 },
        { filename: 'cover-1.png', size: 4 },
      ],
      total: 2,
    };

    it('finds the name of the file in the list of the server', async () => {
      const blob = new Blob(['test'], { type: 'image/png' });
      httpMock.get
        .mockReturnValueOnce(of(listing))
        .mockReturnValueOnce(of(blob));

      await expect(
        service.fetchMissingMediaById(TEST_PROJECT_KEY, 'cover-1')
      ).resolves.toBe(true);

      expect(localStorageMock.saveMedia).toHaveBeenCalledWith(
        TEST_PROJECT_KEY,
        'cover-1',
        blob,
        'cover-1.png'
      );
    });

    it('asks for no file that the server does not have', async () => {
      httpMock.get.mockReturnValue(of(listing));

      await expect(
        service.fetchMissingMediaById(TEST_PROJECT_KEY, 'cover-2')
      ).resolves.toBe(false);

      expect(httpMock.get).toHaveBeenCalledOnce();
    });

    it('reports failure without touching the sync state', async () => {
      httpMock.get.mockReturnValue(throwError(() => new Error('offline')));
      const state = service.getSyncState(TEST_PROJECT_KEY);
      const before = state();

      await expect(
        service.fetchMissingMediaById(TEST_PROJECT_KEY, 'cover-1')
      ).resolves.toBe(false);

      expect(state()).toEqual(before);
    });
  });

  describe('downloadFromServer', () => {
    it('should download and save file', async () => {
      const blob = new Blob(['test'], { type: 'image/jpeg' });
      httpMock.get.mockReturnValue(of(blob));

      // Setup initial state with server-only item
      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        needsDownload: 1,
        items: [
          {
            mediaId: 'cover',
            filename: 'cover.jpg',
            size: 1000,
            status: 'server-only',
          },
        ],
      }));

      await service.downloadFromServer(TEST_PROJECT_KEY, 'cover.jpg');

      expect(localStorageMock.saveMedia).toHaveBeenCalledWith(
        TEST_PROJECT_KEY,
        'cover',
        blob,
        'cover.jpg'
      );

      const newState = state();
      expect(newState.needsDownload).toBe(0);
      expect(newState.items[0].status).toBe('synced');
    });
  });

  describe('clearState', () => {
    it('should remove cached state', () => {
      const state1 = service.getSyncState(TEST_PROJECT_KEY);
      state1.update(s => ({ ...s, needsDownload: 5 }));

      service.clearState(TEST_PROJECT_KEY);

      const state2 = service.getSyncState(TEST_PROJECT_KEY);
      expect(state2()).toEqual({
        isSyncing: false,
        lastChecked: null,
        needsDownload: 0,
        needsUpload: 0,
        items: [],
        downloadProgress: 0,
      });
    });
  });

  describe('downloadFromServer - error handling', () => {
    it('should revert status to server-only on download error', async () => {
      httpMock.get.mockReturnValue(
        throwError(() => new Error('Download failed'))
      );

      // Setup initial state with server-only item
      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        needsDownload: 1,
        items: [
          {
            mediaId: 'cover',
            filename: 'cover.jpg',
            size: 1000,
            status: 'server-only',
          },
        ],
      }));

      await expect(
        service.downloadFromServer(TEST_PROJECT_KEY, 'cover.jpg')
      ).rejects.toThrow('Download failed');

      const newState = state();
      expect(newState.items[0].status).toBe('server-only');
      expect(newState.error).toBe('Failed to download cover.jpg');
    });
  });

  describe('downloadAllFromServer', () => {
    it('should download all server-only items with progress', async () => {
      const blob = new Blob(['test'], { type: 'image/jpeg' });
      httpMock.get.mockReturnValue(of(blob));

      // Setup initial state with multiple server-only items
      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        needsDownload: 2,
        items: [
          {
            mediaId: 'cover',
            filename: 'cover.jpg',
            size: 1000,
            status: 'server-only',
          },
          {
            mediaId: 'hero',
            filename: 'hero.png',
            size: 2000,
            status: 'server-only',
          },
        ],
      }));

      await service.downloadAllFromServer(TEST_PROJECT_KEY);

      const newState = state();
      expect(newState.isSyncing).toBe(false);
      expect(newState.downloadProgress).toBe(100);
      expect(newState.items.every(item => item.status === 'synced')).toBe(true);
      expect(localStorageMock.saveMedia).toHaveBeenCalledTimes(2);
    });

    it('should increment mediaSyncVersion when downloads complete', async () => {
      const blob = new Blob(['test'], { type: 'image/jpeg' });
      httpMock.get.mockReturnValue(of(blob));

      const initialVersion = service.mediaSyncVersion();

      // Setup initial state with a server-only item
      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        needsDownload: 1,
        items: [
          {
            mediaId: 'cover',
            filename: 'cover.jpg',
            size: 1000,
            status: 'server-only',
          },
        ],
      }));

      await service.downloadAllFromServer(TEST_PROJECT_KEY);

      expect(service.mediaSyncVersion()).toBe(initialVersion + 1);
    });

    it('should not increment mediaSyncVersion when nothing downloaded', async () => {
      const initialVersion = service.mediaSyncVersion();

      // Setup initial state with no items to download
      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        needsDownload: 0,
        items: [],
      }));

      await service.downloadAllFromServer(TEST_PROJECT_KEY);

      expect(service.mediaSyncVersion()).toBe(initialVersion);
    });

    it('should complete immediately when nothing to download', async () => {
      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        items: [
          {
            mediaId: 'cover',
            filename: 'cover.jpg',
            size: 1000,
            status: 'synced',
          },
        ],
      }));

      await service.downloadAllFromServer(TEST_PROJECT_KEY);

      const newState = state();
      expect(newState.isSyncing).toBe(false);
      expect(newState.downloadProgress).toBe(100);
    });

    it('should download several files at once, capped at the pool size', async () => {
      const serverOnly = Array.from({ length: 10 }, (_, i) => ({
        mediaId: `img-${i}`,
        filename: `img-${i}.png`,
        size: 100,
        status: 'server-only' as const,
      }));
      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({ ...s, needsDownload: 10, items: serverOnly }));

      let inFlight = 0;
      let maxInFlight = 0;
      httpMock.get.mockImplementation(
        () =>
          new Observable<Blob>(subscriber => {
            inFlight++;
            maxInFlight = Math.max(maxInFlight, inFlight);
            setTimeout(() => {
              inFlight--;
              subscriber.next(new Blob(['x'], { type: 'image/png' }));
              subscriber.complete();
            }, 5);
          })
      );

      await service.downloadAllFromServer(TEST_PROJECT_KEY);

      expect(localStorageMock.saveMedia).toHaveBeenCalledTimes(10);
      expect(maxInFlight).toBeGreaterThan(1);
      expect(maxInFlight).toBeLessThanOrEqual(4);
      expect(state().items.every(item => item.status === 'synced')).toBe(true);
      expect(state().downloadProgress).toBe(100);
    });

    it('should keep downloading the rest after one file fails', async () => {
      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        needsDownload: 3,
        items: ['a', 'bad', 'c'].map(id => ({
          mediaId: id,
          filename: `${id}.png`,
          size: 100,
          status: 'server-only' as const,
        })),
      }));
      httpMock.get.mockImplementation((url: string) =>
        url.endsWith('/bad.png')
          ? throwError(() => new Error('Not found'))
          : of(new Blob(['x'], { type: 'image/png' }))
      );
      const initialVersion = service.mediaSyncVersion();

      await expect(
        service.downloadAllFromServer(TEST_PROJECT_KEY)
      ).rejects.toThrow('Not found');

      expect(localStorageMock.saveMedia).toHaveBeenCalledTimes(2);
      const statuses = Object.fromEntries(
        state().items.map(item => [item.mediaId, item.status])
      );
      expect(statuses).toEqual({
        a: 'synced',
        bad: 'server-only',
        c: 'synced',
      });
      expect(state().isSyncing).toBe(false);
      expect(state().error).toContain('Download failed');
      // The files that did arrive still refresh covers
      expect(service.mediaSyncVersion()).toBe(initialVersion + 1);
    });

    it('should fetch no further file once they are not wanted any more', async () => {
      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        needsDownload: 9,
        items: Array.from({ length: 9 }, (_, index) => ({
          mediaId: `file-${index}`,
          filename: `file-${index}.png`,
          size: 100,
          status: 'server-only' as const,
        })),
      }));
      let isWanted = true;
      httpMock.get.mockImplementation(() => {
        isWanted = false;
        return of(new Blob(['x'], { type: 'image/png' }));
      });

      await service.downloadAllFromServer(TEST_PROJECT_KEY, () => isWanted);

      // The one that was on its way has arrived
      expect(httpMock.get).toHaveBeenCalledOnce();
      expect(localStorageMock.saveMedia).toHaveBeenCalledOnce();
      expect(state().isSyncing).toBe(false);
      expect(
        state().items.filter(({ status }) => status === 'server-only')
      ).toHaveLength(8);
    });

    it('should skip items without filename', async () => {
      const blob = new Blob(['test'], { type: 'image/jpeg' });
      httpMock.get.mockReturnValue(of(blob));

      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        needsDownload: 2,
        items: [
          {
            mediaId: 'cover',
            filename: 'cover.jpg',
            size: 1000,
            status: 'server-only',
          },
          {
            mediaId: 'nofile',
            size: 500,
            status: 'server-only',
          },
        ],
      }));

      await service.downloadAllFromServer(TEST_PROJECT_KEY);

      // Only one file should be downloaded (the one with filename)
      expect(localStorageMock.saveMedia).toHaveBeenCalledTimes(1);
    });
  });

  describe('uploadToServer', () => {
    it('should upload media and update status to synced', async () => {
      const blob = new Blob(['test'], { type: 'image/jpeg' });
      localStorageMock.getMedia.mockResolvedValue(blob);
      httpMock.post.mockReturnValue(of({ filename: 'map.jpg' }));

      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        needsUpload: 1,
        items: [
          {
            mediaId: 'map',
            size: 1000,
            mimeType: 'image/jpeg',
            status: 'local-only',
          },
        ],
      }));

      await service.uploadToServer(TEST_PROJECT_KEY, 'map');

      expect(httpMock.post).toHaveBeenCalled();
      expect(projectSyncMock.clearPendingUpload).toHaveBeenCalledWith(
        TEST_PROJECT_KEY,
        'map'
      );

      const newState = state();
      expect(newState.needsUpload).toBe(0);
      expect(newState.items[0].status).toBe('synced');
    });

    it('should throw error if media not found locally', async () => {
      localStorageMock.getMedia.mockResolvedValue(null);

      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        items: [
          {
            mediaId: 'missing',
            size: 1000,
            status: 'local-only',
          },
        ],
      }));

      await expect(
        service.uploadToServer(TEST_PROJECT_KEY, 'missing')
      ).rejects.toThrow('Media not found: missing');

      const newState = state();
      expect(newState.items[0].status).toBe('local-only');
      expect(newState.error).toBe('Failed to upload missing');
    });

    it('should revert status on upload error', async () => {
      const blob = new Blob(['test'], { type: 'image/png' });
      localStorageMock.getMedia.mockResolvedValue(blob);
      httpMock.post.mockReturnValue(
        throwError(() => new Error('Upload failed'))
      );

      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        items: [
          {
            mediaId: 'cover',
            size: 1000,
            mimeType: 'image/png',
            status: 'local-only',
          },
        ],
      }));

      await expect(
        service.uploadToServer(TEST_PROJECT_KEY, 'cover')
      ).rejects.toThrow('Upload failed');

      const newState = state();
      expect(newState.items[0].status).toBe('local-only');
      expect(newState.error).toBe('Failed to upload cover');
    });

    it('uploads an in-memory copy of the stored blob', async () => {
      const stored = new Blob(['stored bytes'], { type: 'image/png' });
      localStorageMock.getMedia.mockResolvedValue(stored);
      httpMock.post.mockReturnValue(of({ filename: 'cover.png' }));

      await service.uploadToServer(TEST_PROJECT_KEY, 'cover');

      const formData = httpMock.post.mock.calls[0][1] as FormData;
      const sent = formData.get('file') as File;
      expect(sent).not.toBe(stored);
      expect(sent.type).toBe('image/png');
      expect(await sent.text()).toBe('stored bytes');
    });

    it('does not send an upload when the stored blob cannot be read', async () => {
      const unreadable = new Blob(['12345'], { type: 'image/png' });
      unreadable.arrayBuffer = () =>
        Promise.reject(new DOMException('read failed', 'NotReadableError'));
      localStorageMock.getMedia.mockResolvedValue(unreadable);

      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        items: [{ mediaId: 'cover', size: 5, status: 'local-only' }],
      }));

      await expect(
        service.uploadToServer(TEST_PROJECT_KEY, 'cover')
      ).rejects.toBeInstanceOf(UnreadableBlobError);

      expect(httpMock.post).not.toHaveBeenCalled();
      const newState = state();
      expect(newState.items[0].status).toBe('local-only');
      expect(newState.error).toBe(
        'The local copy of cover can no longer be read; add the file again'
      );
    });

    it('should handle different mime types for file extension', async () => {
      const testCases = [
        { mimeType: 'image/jpeg', expectedExt: 'jpg' },
        { mimeType: 'image/png', expectedExt: 'png' },
        { mimeType: 'image/gif', expectedExt: 'gif' },
        { mimeType: 'image/webp', expectedExt: 'webp' },
        { mimeType: 'image/svg+xml', expectedExt: 'svg' },
        { mimeType: 'application/octet-stream', expectedExt: 'bin' },
      ];

      for (const { mimeType, expectedExt } of testCases) {
        const blob = new Blob(['test'], { type: mimeType });
        localStorageMock.getMedia.mockResolvedValue(blob);
        httpMock.post.mockReturnValue(of({ filename: `test.${expectedExt}` }));

        const state = service.getSyncState(TEST_PROJECT_KEY);
        state.update(s => ({
          ...s,
          items: [
            {
              mediaId: 'test-file',
              size: 1000,
              mimeType,
              status: 'local-only',
            },
          ],
        }));

        await service.uploadToServer(TEST_PROJECT_KEY, 'test-file');

        // Verify the FormData was created with correct extension
        const postCall = httpMock.post.mock.calls[
          httpMock.post.mock.calls.length - 1
        ] as [string, FormData];
        const formData = postCall[1];
        const file = formData.get('file') as File;
        expect(file.name).toBe(`test-file.${expectedExt}`);
      }
    });
  });

  describe('uploadAllToServer', () => {
    it('should upload all local-only items', async () => {
      const blob = new Blob(['test'], { type: 'image/jpeg' });
      localStorageMock.getMedia.mockResolvedValue(blob);
      httpMock.post.mockReturnValue(of({ filename: 'uploaded.jpg' }));

      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        needsUpload: 2,
        items: [
          {
            mediaId: 'cover',
            size: 1000,
            mimeType: 'image/jpeg',
            status: 'local-only',
          },
          {
            mediaId: 'hero',
            size: 2000,
            mimeType: 'image/jpeg',
            status: 'local-only',
          },
        ],
      }));

      await service.uploadAllToServer(TEST_PROJECT_KEY);

      expect(httpMock.post).toHaveBeenCalledTimes(2);
      expect(projectSyncMock.markSynced).toHaveBeenCalledWith(TEST_PROJECT_KEY);

      const newState = state();
      expect(newState.isSyncing).toBe(false);
      expect(newState.items.every(item => item.status === 'synced')).toBe(true);
    });

    it('should complete without uploading when no local-only items', async () => {
      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        items: [
          {
            mediaId: 'cover',
            filename: 'cover.jpg',
            size: 1000,
            status: 'synced',
          },
        ],
      }));

      await service.uploadAllToServer(TEST_PROJECT_KEY);

      expect(httpMock.post).not.toHaveBeenCalled();
      expect(projectSyncMock.markSynced).toHaveBeenCalledWith(TEST_PROJECT_KEY);
    });

    it('should handle upload errors', async () => {
      localStorageMock.getMedia.mockResolvedValue(null);

      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        items: [
          {
            mediaId: 'cover',
            size: 1000,
            status: 'local-only',
          },
        ],
      }));

      await expect(service.uploadAllToServer(TEST_PROJECT_KEY)).rejects.toThrow(
        'Media not found: cover'
      );

      const newState = state();
      expect(newState.isSyncing).toBe(false);
      expect(newState.error).toContain('Upload failed');
    });
  });

  describe('one bad file', () => {
    const image = new Blob(['test'], { type: 'image/jpeg' });
    const local = (mediaId: string) => ({
      mediaId,
      mimeType: 'image/jpeg',
      size: 4,
      createdAt: '2024-01-01',
    });

    it('does not stop the other uploads', async () => {
      httpMock.get.mockReturnValue(of({ items: [], total: 0 }));
      localStorageMock.listMedia.mockResolvedValue([local('a'), local('b')]);
      localStorageMock.getMedia.mockResolvedValue(image);
      httpMock.post
        .mockReturnValueOnce(throwError(() => new Error('Invalid file type')))
        .mockReturnValueOnce(of({ filename: 'b.jpg' }));

      await expect(service.fullSync(TEST_PROJECT_KEY)).rejects.toThrow(
        'Invalid file type'
      );

      const state = service.getSyncState(TEST_PROJECT_KEY)();
      expect(state.items.map(i => [i.mediaId, i.status])).toEqual([
        ['a', 'local-only'],
        ['b', 'synced'],
      ]);
      expect(state.error).toContain('Upload failed');
      expect(projectSyncMock.markSynced).not.toHaveBeenCalled();
    });

    it('that cannot be downloaded does not stop the uploads', async () => {
      httpMock.get
        .mockReturnValueOnce(
          of({ items: [{ filename: 'gone.jpg', size: 9 }], total: 1 })
        )
        .mockReturnValueOnce(throwError(() => new Error('404')));
      localStorageMock.listMedia.mockResolvedValue([local('a')]);
      localStorageMock.getMedia.mockResolvedValue(image);
      httpMock.post.mockReturnValue(of({ filename: 'a.jpg' }));

      await expect(service.fullSync(TEST_PROJECT_KEY)).rejects.toThrow('404');

      expect(httpMock.post).toHaveBeenCalledTimes(1);
      expect(service.getSyncState(TEST_PROJECT_KEY)().error).toBe(
        'Download failed: 404'
      );
    });

    it('reports the download failure when an upload fails too', async () => {
      httpMock.get
        .mockReturnValueOnce(
          of({ items: [{ filename: 'gone.jpg', size: 9 }], total: 1 })
        )
        .mockReturnValueOnce(throwError(() => new Error('404')));
      localStorageMock.listMedia.mockResolvedValue([local('a')]);
      localStorageMock.getMedia.mockResolvedValue(image);
      httpMock.post.mockReturnValue(throwError(() => new Error('refused')));

      await expect(service.fullSync(TEST_PROJECT_KEY)).rejects.toThrow('404');

      expect(service.getSyncState(TEST_PROJECT_KEY)().error).toBe(
        'Download failed: 404. Upload failed: refused'
      );
    });
  });

  describe('the empty rest of a copy that broke off', () => {
    const png = (mediaId: string, size: number) => ({
      mediaId,
      mimeType: 'image/png',
      size,
      createdAt: '2024-01-01',
    });
    const empty = new Blob([], { type: 'image/png' });

    it('never replaces the whole picture, whichever side has it', async () => {
      httpMock.get
        .mockReturnValueOnce(
          of({
            items: [
              { filename: 'whole-here.png', size: 0 },
              { filename: 'whole-there.png', size: 4 },
              { filename: 'whole-nowhere.png', size: 0 },
            ],
            total: 3,
          })
        )
        .mockReturnValue(of(new Blob(['test'], { type: 'image/png' })));
      localStorageMock.listMedia.mockResolvedValue([
        png('whole-here', 4),
        png('whole-there', 0),
        png('whole-nowhere', 0),
      ]);
      localStorageMock.getMedia.mockResolvedValue(new Blob(['test']));
      httpMock.post.mockReturnValue(of({ filename: 'whole-here.png' }));

      await service.fullSync(TEST_PROJECT_KEY);

      const stored = localStorageMock.saveMedia.mock.calls.map(call => call[1]);
      expect(stored).toEqual(['whole-there']);
      const sent = localStorageMock.getMedia.mock.calls.map(call => call[1]);
      expect(sent).toEqual(['whole-here']);
      const state = service.getSyncState(TEST_PROJECT_KEY)();
      expect(state.items.map(i => [i.mediaId, i.status])).toEqual([
        ['whole-here', 'synced'],
        ['whole-there', 'synced'],
      ]);
    });

    it('is not stored when a download brings it', async () => {
      httpMock.get
        .mockReturnValueOnce(
          of({ items: [{ filename: 'img-1.png', size: 9 }], total: 1 })
        )
        .mockReturnValue(of(empty));
      localStorageMock.listMedia.mockResolvedValue([png('img-1', 4)]);

      await expect(service.fullSync(TEST_PROJECT_KEY)).rejects.toThrow(
        'img-1.png is empty on the server'
      );
      await expect(
        service.fetchMissingMedia(TEST_PROJECT_KEY, 'img-1.png')
      ).resolves.toBe(false);

      expect(localStorageMock.saveMedia).not.toHaveBeenCalled();
    });
  });

  it('leaves an uploaded cover in the queue that sets it on the project', async () => {
    localStorageMock.getMedia.mockResolvedValue(
      new Blob(['x'], { type: 'image/jpeg' })
    );
    httpMock.post.mockReturnValue(of({}));

    await service.uploadToServer(TEST_PROJECT_KEY, 'cover-1');
    expect(projectSyncMock.clearPendingUpload).not.toHaveBeenCalled();

    await service.uploadToServer(TEST_PROJECT_KEY, 'img-1');
    expect(projectSyncMock.clearPendingUpload).toHaveBeenCalledWith(
      TEST_PROJECT_KEY,
      'img-1'
    );
  });

  it('syncs ordinary media whose name starts like a published file', async () => {
    httpMock.get.mockReturnValue(
      of({
        items: [
          { filename: 'published-map.png', size: 9, mimeType: 'image/png' },
          // As long as a published file's id, but a picture
          {
            filename: 'published-harbour-map1.png',
            size: 9,
            mimeType: 'image/png',
          },
        ],
        total: 2,
      })
    );

    const state = await service.checkSyncStatus(TEST_PROJECT_KEY);

    expect(state.needsDownload).toBe(2);
  });

  it('leaves published files to their own upload', async () => {
    httpMock.get.mockReturnValue(
      of({
        items: [{ filename: `published-${crypto.randomUUID()}.pdf`, size: 9 }],
        total: 1,
      })
    );
    localStorageMock.listMedia.mockResolvedValue([
      {
        mediaId: 'published-V1StGXR8_Z5j',
        mimeType: 'application/zip',
        size: 5,
        createdAt: '2024-01-01',
      },
    ]);

    const state = await service.checkSyncStatus(TEST_PROJECT_KEY);

    expect(state.items).toEqual([]);
    expect(state.needsUpload).toBe(0);
    expect(state.needsDownload).toBe(0);
  });

  describe('fullSync', () => {
    it('should perform full bidirectional sync', async () => {
      const serverResponse: ServerMediaListResponse = {
        items: [{ filename: 'server.jpg', size: 1000, mimeType: 'image/jpeg' }],
        total: 1,
      };

      const blob = new Blob(['test'], { type: 'image/jpeg' });

      // First call for checkSyncStatus, second for download
      httpMock.get
        .mockReturnValueOnce(of(serverResponse))
        .mockReturnValueOnce(of(blob));
      httpMock.post.mockReturnValue(of({ filename: 'uploaded.jpg' }));

      localStorageMock.listMedia.mockResolvedValue([
        {
          mediaId: 'local',
          mimeType: 'image/jpeg',
          size: 500,
          createdAt: '2024-01-01',
        },
      ]);
      localStorageMock.getMedia.mockResolvedValue(blob);

      await service.fullSync(TEST_PROJECT_KEY);

      // Should have called checkSyncStatus (get), downloadAllFromServer (get), uploadAllToServer (post)
      expect(httpMock.get).toHaveBeenCalledTimes(2);
      expect(httpMock.post).toHaveBeenCalledTimes(1);
      expect(projectSyncMock.markSynced).toHaveBeenCalledWith(TEST_PROJECT_KEY);
    });

    it('should send nothing when it is asked only to download', async () => {
      const photo = new Blob(['photo'], { type: 'image/jpeg' });
      const serverResponse: ServerMediaListResponse = {
        items: [{ filename: 'server.jpg', size: 1000, mimeType: 'image/jpeg' }],
        total: 1,
      };
      httpMock.get
        .mockReturnValueOnce(of(serverResponse))
        .mockReturnValueOnce(of(photo));
      localStorageMock.listMedia.mockResolvedValue([
        {
          mediaId: 'deleted-elsewhere',
          mimeType: 'image/jpeg',
          size: 500,
          createdAt: '2024-01-01',
        },
      ]);

      await service.fullSync(TEST_PROJECT_KEY, { downloadOnly: true });

      expect(localStorageMock.saveMedia).toHaveBeenCalledOnce();
      expect(httpMock.post).not.toHaveBeenCalled();
    });
  });

  describe('checkSyncStatus - edge cases', () => {
    it('should handle filenames without extensions', async () => {
      const serverResponse: ServerMediaListResponse = {
        items: [{ filename: 'cover', size: 1000 }],
        total: 1,
      };

      httpMock.get.mockReturnValue(of(serverResponse));
      localStorageMock.listMedia.mockResolvedValue([]);

      const result = await service.checkSyncStatus(TEST_PROJECT_KEY);

      expect(result.items[0].mediaId).toBe('cover');
      expect(result.items[0].filename).toBe('cover');
    });

    it('downloads a file again when its size on the server changed', async () => {
      httpMock.get.mockReturnValue(
        of({ items: [{ filename: 'cover.jpg', size: 2000 }], total: 1 })
      );
      localStorageMock.listMedia.mockResolvedValue([
        {
          mediaId: 'cover',
          mimeType: 'image/jpeg',
          size: 1000,
          createdAt: '2024-01-01',
        },
      ]);

      const result = await service.checkSyncStatus(TEST_PROJECT_KEY);

      expect(result.items[0]).toMatchObject({
        status: 'server-only',
        size: 2000,
      });
      expect(result.needsDownload).toBe(1);
      expect(result.needsUpload).toBe(0);
    });

    it('should handle mixed local and server items correctly', async () => {
      const serverResponse: ServerMediaListResponse = {
        items: [
          { filename: 'synced.jpg', size: 1000, mimeType: 'image/jpeg' },
          { filename: 'server-only.png', size: 2000, mimeType: 'image/png' },
        ],
        total: 2,
      };

      httpMock.get.mockReturnValue(of(serverResponse));
      localStorageMock.listMedia.mockResolvedValue([
        {
          mediaId: 'synced',
          mimeType: 'image/jpeg',
          size: 1000,
          createdAt: '2024-01-01',
        },
        {
          mediaId: 'local-only',
          mimeType: 'image/gif',
          size: 500,
          createdAt: '2024-01-01',
        },
      ]);

      const result = await service.checkSyncStatus(TEST_PROJECT_KEY);

      expect(result.needsDownload).toBe(1);
      expect(result.needsUpload).toBe(1);
      expect(result.items).toHaveLength(3);

      const syncedItem = result.items.find(i => i.mediaId === 'synced');
      const serverOnlyItem = result.items.find(
        i => i.mediaId === 'server-only'
      );
      const localOnlyItem = result.items.find(i => i.mediaId === 'local-only');

      expect(syncedItem?.status).toBe('synced');
      expect(serverOnlyItem?.status).toBe('server-only');
      expect(localOnlyItem?.status).toBe('local-only');
    });

    it('should handle non-Error exceptions', async () => {
      httpMock.get.mockReturnValue(throwError(() => 'String error'));

      await expect(service.checkSyncStatus(TEST_PROJECT_KEY)).rejects.toBe(
        'String error'
      );

      const state = service.getSyncState(TEST_PROJECT_KEY);
      expect(state().error).toContain('Unknown error');
    });
  });

  describe('downloadAllFromServer - non-Error exceptions', () => {
    it('should handle non-Error exceptions', async () => {
      httpMock.get.mockReturnValue(throwError(() => 'String error'));

      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        needsDownload: 1,
        items: [
          {
            mediaId: 'cover',
            filename: 'cover.jpg',
            size: 1000,
            status: 'server-only',
          },
        ],
      }));

      await expect(
        service.downloadAllFromServer(TEST_PROJECT_KEY)
      ).rejects.toBe('String error');

      const newState = state();
      expect(newState.error).toContain('Unknown error');
    });
  });

  describe('uploadAllToServer - non-Error exceptions', () => {
    it('should handle non-Error exceptions', async () => {
      localStorageMock.getMedia.mockRejectedValue('String error');

      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        items: [
          {
            mediaId: 'cover',
            size: 1000,
            status: 'local-only',
          },
        ],
      }));

      await expect(service.uploadAllToServer(TEST_PROJECT_KEY)).rejects.toBe(
        'String error'
      );

      const newState = state();
      expect(newState.isSyncing).toBe(false);
      expect(newState.error).toContain('Unknown error');
    });
  });

  describe('downloadFromServer - preserves other items', () => {
    it('should not affect other items when one item is downloading', async () => {
      const blob = new Blob(['test'], { type: 'image/jpeg' });
      httpMock.get.mockReturnValue(of(blob));

      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        needsDownload: 1,
        items: [
          {
            mediaId: 'cover',
            filename: 'cover.jpg',
            size: 1000,
            status: 'server-only',
          },
          {
            mediaId: 'other',
            filename: 'other.jpg',
            size: 2000,
            status: 'server-only',
          },
        ],
      }));

      await service.downloadFromServer(TEST_PROJECT_KEY, 'cover.jpg');

      const newState = state();
      expect(newState.items[0].status).toBe('synced');
      expect(newState.items[1].status).toBe('server-only');
    });
  });

  describe('uploadToServer - preserves other items', () => {
    it('should not affect other items during upload', async () => {
      const blob = new Blob(['test'], { type: 'image/jpeg' });
      localStorageMock.getMedia.mockResolvedValue(blob);
      httpMock.post.mockReturnValue(of({ filename: 'cover.jpg' }));

      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        needsUpload: 1,
        items: [
          {
            mediaId: 'cover',
            size: 1000,
            mimeType: 'image/jpeg',
            status: 'local-only',
          },
          {
            mediaId: 'other',
            size: 2000,
            status: 'local-only',
          },
        ],
      }));

      await service.uploadToServer(TEST_PROJECT_KEY, 'cover');

      const newState = state();
      expect(newState.items[0].status).toBe('synced');
      expect(newState.items[1].status).toBe('local-only');
    });

    it('should preserve other items status on upload error', async () => {
      localStorageMock.getMedia.mockResolvedValue(null);

      const state = service.getSyncState(TEST_PROJECT_KEY);
      state.update(s => ({
        ...s,
        items: [
          {
            mediaId: 'cover',
            size: 1000,
            status: 'local-only',
          },
          {
            mediaId: 'other',
            size: 2000,
            status: 'synced',
          },
        ],
      }));

      await expect(
        service.uploadToServer(TEST_PROJECT_KEY, 'cover')
      ).rejects.toThrow('Media not found: cover');

      const newState = state();
      expect(newState.items[0].status).toBe('local-only');
      expect(newState.items[1].status).toBe('synced');
    });
  });

  describe('sync capacity', () => {
    const quotaError = () =>
      new HttpErrorResponse({
        status: 403,
        error: {
          code: 'QUOTA_EXCEEDED',
          usedBytes: 100,
          quotaBytes: 100,
          reason: 'media_upload',
        },
      });

    function seedLocalOnly(...ids: string[]): void {
      service.getSyncState(TEST_PROJECT_KEY).update(s => ({
        ...s,
        needsUpload: ids.length,
        items: ids.map(mediaId => ({
          mediaId,
          size: 10,
          mimeType: 'image/png',
          status: 'local-only' as const,
        })),
      }));
    }

    beforeEach(() => {
      localStorageMock.getMedia.mockResolvedValue(
        new Blob(['x'], { type: 'image/png' })
      );
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('turns a quota refusal into MediaQuotaExceededError and flags the state', async () => {
      seedLocalOnly('a');
      httpMock.post.mockReturnValue(throwError(quotaError));

      await expect(
        service.uploadToServer(TEST_PROJECT_KEY, 'a')
      ).rejects.toBeInstanceOf(MediaQuotaExceededError);

      const state = service.getSyncState(TEST_PROJECT_KEY)();
      expect(state.quotaExceeded).toBe(true);
      expect(state.items[0].status).toBe('local-only');
      expect(storageUsageMock.noteQuotaError).toHaveBeenCalled();
      expect(service.isUploadPaused(TEST_PROJECT_KEY)).toBe(true);
    });

    it('does not treat an access-denied 403 as a quota refusal', async () => {
      seedLocalOnly('a');
      httpMock.post.mockReturnValue(
        throwError(
          () => new HttpErrorResponse({ status: 403, error: { message: 'no' } })
        )
      );

      await expect(
        service.uploadToServer(TEST_PROJECT_KEY, 'a')
      ).rejects.toBeInstanceOf(HttpErrorResponse);
      expect(service.isUploadPaused(TEST_PROJECT_KEY)).toBe(false);
    });

    it('stops the batch at the first quota refusal', async () => {
      seedLocalOnly('a', 'b', 'c');
      httpMock.post.mockReturnValue(throwError(quotaError));

      await expect(
        service.uploadAllToServer(TEST_PROJECT_KEY)
      ).rejects.toBeInstanceOf(MediaQuotaExceededError);
      expect(httpMock.post).toHaveBeenCalledTimes(1);
    });

    it('skips background uploads while paused, but a manual upload retries', async () => {
      seedLocalOnly('a');
      httpMock.post.mockReturnValueOnce(throwError(quotaError));
      await expect(
        service.uploadAllToServer(TEST_PROJECT_KEY, { background: true })
      ).rejects.toBeInstanceOf(MediaQuotaExceededError);

      httpMock.post.mockReturnValue(of({}));
      await service.uploadAllToServer(TEST_PROJECT_KEY, { background: true });
      expect(httpMock.post).toHaveBeenCalledTimes(1);

      await service.uploadAllToServer(TEST_PROJECT_KEY);
      expect(httpMock.post).toHaveBeenCalledTimes(2);
      expect(service.isUploadPaused(TEST_PROJECT_KEY)).toBe(false);
    });

    it('lifts the pause once it expires', async () => {
      vi.useFakeTimers();
      seedLocalOnly('a');
      httpMock.post.mockReturnValue(throwError(quotaError));
      await expect(
        service.uploadToServer(TEST_PROJECT_KEY, 'a')
      ).rejects.toBeInstanceOf(MediaQuotaExceededError);

      vi.advanceTimersByTime(QUOTA_UPLOAD_PAUSE_MS + 1);

      expect(service.isUploadPaused(TEST_PROJECT_KEY)).toBe(false);
    });

    it('keeps the quota flag across a status refresh while paused', async () => {
      seedLocalOnly('a');
      httpMock.post.mockReturnValue(throwError(quotaError));
      await expect(
        service.uploadToServer(TEST_PROJECT_KEY, 'a')
      ).rejects.toBeInstanceOf(MediaQuotaExceededError);

      httpMock.get.mockReturnValue(of({ items: [], total: 0 }));
      await service.checkSyncStatus(TEST_PROJECT_KEY);

      expect(service.getSyncState(TEST_PROJECT_KEY)().quotaExceeded).toBe(true);
    });

    it('deletes every server copy of a media id and lifts the pause', async () => {
      seedLocalOnly('a');
      httpMock.post.mockReturnValue(throwError(quotaError));
      await expect(
        service.uploadToServer(TEST_PROJECT_KEY, 'a')
      ).rejects.toBeInstanceOf(MediaQuotaExceededError);

      httpMock.get.mockReturnValue(
        of({
          items: [
            { filename: 'img-1.png', size: 10 },
            { filename: 'other.png', size: 10 },
          ],
          total: 2,
        })
      );
      await service.deleteFromServer(TEST_PROJECT_KEY, 'img-1');

      expect(httpMock.delete).toHaveBeenCalledTimes(1);
      expect(httpMock.delete.mock.calls[0][0]).toContain(
        '/api/v1/media/alice/my-novel/img-1.png'
      );
      expect(service.isUploadPaused(TEST_PROJECT_KEY)).toBe(false);
    });

    it('does nothing when the server has no copy', async () => {
      httpMock.get.mockReturnValue(of({ items: [], total: 0 }));

      await service.deleteFromServer(TEST_PROJECT_KEY, 'missing');

      expect(httpMock.delete).not.toHaveBeenCalled();
    });

    it('propagates a failed delete so the caller keeps the local copy', async () => {
      httpMock.get.mockReturnValue(
        of({ items: [{ filename: 'a.png', size: 1 }], total: 1 })
      );
      httpMock.delete.mockReturnValue(throwError(() => new Error('offline')));

      await expect(
        service.deleteFromServer(TEST_PROJECT_KEY, 'a')
      ).rejects.toThrow('offline');
    });
  });

  describe('media filenames and ids', () => {
    /** Names that are not a single plain path segment. */
    const INVALID = [
      '../x.png',
      '..%2fx.png',
      '%2e%2e/x.png',
      '..\\x.png',
      'img.png?x=1',
      'img.png#x',
      '..',
    ];

    it.each(INVALID)('fetchMissingMedia never requests %j', async filename => {
      await expect(
        service.fetchMissingMedia(TEST_PROJECT_KEY, filename)
      ).resolves.toBe(false);
      expect(httpMock.get).not.toHaveBeenCalled();
      expect(localStorageMock.saveMedia).not.toHaveBeenCalled();
    });

    it.each(INVALID)('downloadFromServer never requests %j', async filename => {
      await expect(
        service.downloadFromServer(TEST_PROJECT_KEY, filename)
      ).rejects.toThrow();
      expect(httpMock.get).not.toHaveBeenCalled();
      expect(localStorageMock.saveMedia).not.toHaveBeenCalled();
    });

    it('requests a file at its encoded URL', async () => {
      httpMock.get.mockReturnValue(of(new Blob(['x'], { type: 'image/png' })));

      await expect(
        service.fetchMissingMedia(TEST_PROJECT_KEY, 'Map of the North.png')
      ).resolves.toBe(true);

      expect(httpMock.get).toHaveBeenCalledWith(
        expect.stringMatching(
          /\/api\/v1\/media\/alice\/my-novel\/Map%20of%20the%20North\.png$/
        ),
        { responseType: 'blob' }
      );
    });

    it('leaves local media whose id is not a single path segment out of sync', async () => {
      httpMock.get.mockReturnValue(of({ items: [], total: 0 }));
      localStorageMock.listMedia.mockResolvedValue([
        {
          mediaId: 'a/b',
          mimeType: 'image/png',
          size: 10,
          createdAt: '2024-01-01',
        },
        {
          mediaId: 'img-1',
          mimeType: 'image/png',
          size: 10,
          createdAt: '2024-01-01',
        },
      ]);

      const result = await service.checkSyncStatus(TEST_PROJECT_KEY);
      expect(result.needsUpload).toBe(1);
      expect(result.items.map(item => item.mediaId)).toEqual(['img-1']);

      localStorageMock.getMedia.mockResolvedValue(
        new Blob(['x'], { type: 'image/png' })
      );
      httpMock.post.mockReturnValue(of({}));
      await service.uploadAllToServer(TEST_PROJECT_KEY);

      expect(httpMock.post).toHaveBeenCalledTimes(1);
      const formData = httpMock.post.mock.calls[0][1] as FormData;
      expect((formData.get('file') as File).name).toBe('img-1.png');
    });

    it('refuses to upload a media id that is not a single path segment', async () => {
      await expect(
        service.uploadToServer(TEST_PROJECT_KEY, 'a/b')
      ).rejects.toThrow();
      expect(localStorageMock.getMedia).not.toHaveBeenCalled();
      expect(httpMock.post).not.toHaveBeenCalled();
    });
  });
});
