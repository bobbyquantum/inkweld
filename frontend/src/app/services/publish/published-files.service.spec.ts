import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type DeepMockProxy, mockDeep } from 'vitest-mock-extended';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { PublishFormat } from '../../models/publish-plan';
import {
  type CreatePublishedFileRequest,
  type PublishedFile,
  type PublishedFileMetadata,
  SharePermission,
} from '../../models/published-file';
import { AuthTokenService } from '../auth/auth-token.service';
import { LoggerService } from '../core/logger.service';
import { PublicProjectContextService } from '../core/public-project-context.service';
import { SetupService } from '../core/setup.service';
import {
  type ServerConfig,
  StorageContextService,
} from '../core/storage-context.service';
import { LocalStorageService } from '../local/local-storage.service';
import { StorageUsageService } from '../user/storage-usage.service';
import { PublishedFilesService } from './published-files.service';

describe('PublishedFilesService', () => {
  let service: PublishedFilesService;
  let localStorageService: DeepMockProxy<LocalStorageService>;
  let logger: DeepMockProxy<LoggerService>;
  let setupService: DeepMockProxy<SetupService>;
  let storageUsage: { load: ReturnType<typeof vi.fn> };
  /** Profile the stubbed storage context reports as active */
  let activeConfig: ServerConfig | null;

  const mockProjectKey = 'testuser/test-project';

  const mockMetadata: PublishedFileMetadata = {
    title: 'Test Book',
    author: 'Test Author',
    itemCount: 10,
    wordCount: 5000,
  };

  const mockFile: PublishedFile = {
    id: 'file-1',
    projectId: mockProjectKey,
    filename: 'test-book.epub',
    format: PublishFormat.EPUB,
    mimeType: 'application/epub+zip',
    size: 1024,
    planName: 'Default Export',
    sharePermission: SharePermission.Private,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    metadata: mockMetadata,
  };

  const newBook: CreatePublishedFileRequest = {
    filename: 'a.epub',
    format: PublishFormat.EPUB,
    mimeType: 'application/epub+zip',
    planName: 'Default Export',
    metadata: mockMetadata,
  };

  const mockBlob = new Blob(['test content'], {
    type: 'application/epub+zip',
  });

  function serverProfile(serverUrl: string): ServerConfig {
    return {
      id: 'srv-test',
      type: 'server',
      serverUrl,
      addedAt: '2024-01-01T00:00:00.000Z',
      lastUsedAt: '2024-01-01T00:00:00.000Z',
    };
  }

  beforeEach(() => {
    // Clear native browser localStorage before each test (used for metadata)
    window.localStorage.clear();

    localStorageService = mockDeep<LocalStorageService>();
    logger = mockDeep<LoggerService>();
    setupService = mockDeep<SetupService>();
    storageUsage = { load: vi.fn().mockResolvedValue(undefined) };

    // Default to offline mode
    setupService.getMode.mockReturnValue('local');
    setupService.getServerUrl.mockReturnValue('http://localhost:8333');
    activeConfig = null;

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        PublishedFilesService,
        { provide: LocalStorageService, useValue: localStorageService },
        { provide: LoggerService, useValue: logger },
        { provide: SetupService, useValue: setupService },
        { provide: StorageUsageService, useValue: storageUsage },
        {
          provide: StorageContextService,
          useValue: {
            prefixKey: (key: string) => key,
            prefixDbName: (key: string) => key,
            prefixDocumentId: (key: string) => key,
            getPrefix: () => 'local:',
            getPrefixForConfig: () => 'local:',
            getActiveConfig: () => activeConfig,
          },
        },
      ],
    });

    service = TestBed.inject(PublishedFilesService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    // Clear native browser localStorage after each test
    window.localStorage.clear();
  });

  describe('loadFiles', () => {
    it('should load files from offline storage in offline mode', async () => {
      // Store mock data in localStorage
      const key = `${mockProjectKey}:published-files`;
      localStorage.setItem(key, JSON.stringify([mockFile]));

      const files = await service.loadFiles(mockProjectKey);

      expect(files).toHaveLength(1);
      expect(files[0].id).toBe('file-1');
      expect(service.listState()).toBe('complete');
    });

    it('should return empty array when no files stored', async () => {
      const files = await service.loadFiles(mockProjectKey);

      expect(files).toHaveLength(0);
    });

    it('should handle corrupted localStorage data gracefully', async () => {
      const key = `${mockProjectKey}:published-files`;
      localStorage.setItem(key, 'invalid json');

      const files = await service.loadFiles(mockProjectKey);

      expect(files).toHaveLength(0);
      expect(logger.warn).toHaveBeenCalled();
    });

    it('should send the bearer token on server requests', async () => {
      setupService.getMode.mockReturnValue('server');
      activeConfig = serverProfile('http://localhost:8333');
      window.localStorage.setItem(
        TestBed.inject(AuthTokenService)['getTokenKey'](),
        'secret-token'
      );
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve([]),
        })
      );

      await service.loadFiles(mockProjectKey);

      expect(fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          headers: { Authorization: 'Bearer secret-token' },
        })
      );
    });

    it('should only send the bearer token to the active server', async () => {
      setupService.getMode.mockReturnValue('server');
      setupService.getServerUrl.mockReturnValue('https://other.example.com');
      activeConfig = serverProfile('http://localhost:8333');
      window.localStorage.setItem(
        TestBed.inject(AuthTokenService)['getTokenKey'](),
        'secret-token'
      );
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve([]),
        })
      );

      await service.loadFiles(mockProjectKey);

      expect(fetch).toHaveBeenCalledWith(
        'https://other.example.com/api/v1/projects/testuser/test-project/published',
        expect.objectContaining({ headers: {} })
      );
    });

    it('should fetch from server when in online mode', async () => {
      setupService.getMode.mockReturnValue('server');

      const serverFiles = [mockFile];
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve(serverFiles),
        })
      );

      const files = await service.loadFiles(mockProjectKey);

      expect(files).toHaveLength(1);
      expect(fetch).toHaveBeenCalledWith(
        'http://localhost:8333/api/v1/projects/testuser/test-project/published',
        expect.objectContaining({ credentials: 'include' })
      );
    });

    it('should merge offline and server files', async () => {
      setupService.getMode.mockReturnValue('server');

      // Offline file
      const offlineFile: PublishedFile = {
        ...mockFile,
        id: 'offline-only',
      };
      const key = `${mockProjectKey}:published-files`;
      localStorage.setItem(key, JSON.stringify([offlineFile]));

      // Server file
      const serverFile: PublishedFile = {
        ...mockFile,
        id: 'server-file',
      };
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve([serverFile]),
        })
      );

      const files = await service.loadFiles(mockProjectKey);

      // Should have both files
      expect(files).toHaveLength(2);
      expect(files.find(f => f.id === 'offline-only')).toBeDefined();
      expect(files.find(f => f.id === 'server-file')).toBeDefined();
    });

    it('should handle server fetch failure gracefully', async () => {
      setupService.getMode.mockReturnValue('server');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 500,
        })
      );

      // Should still work with empty result
      const files = await service.loadFiles(mockProjectKey);
      expect(files).toHaveLength(0);
      expect(service.listState()).toBe('incomplete');
    });

    it('should call the list complete only when the server has answered', async () => {
      setupService.getMode.mockReturnValue('server');
      let answer!: (response: unknown) => void;
      vi.stubGlobal(
        'fetch',
        vi.fn(() => new Promise(resolve => (answer = resolve)))
      );

      const slow = service.loadFiles('testuser/slow');
      const answerSlow = answer;
      const files = service.loadFiles(mockProjectKey);
      expect(service.listState()).toBe('loading');
      // About a project that isn't open any more
      answerSlow({ ok: false, status: 500 });
      await slow;
      expect(service.listState()).toBe('loading');

      answer({ ok: true, json: () => Promise.resolve([]) });
      await files;
      expect(service.listState()).toBe('complete');
    });

    it('returns a book that was finished while the server did not answer', async () => {
      setupService.getMode.mockReturnValue('server');
      let failList!: (error: Error) => void;
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockImplementationOnce(
            () => new Promise((_, reject) => (failList = reject))
          )
          .mockRejectedValue(new Error('offline'))
      );

      const loading = service.loadFiles(mockProjectKey);
      const { id } = await service.savePublishedFile(
        mockProjectKey,
        mockBlob,
        newBook
      );
      failList(new Error('offline'));

      expect((await loading).map(f => f.id)).toEqual([id]);
    });

    it('keeps the open project on screen when an earlier one answers late', async () => {
      setupService.getMode.mockReturnValue('server');
      const answer = (id: string) =>
        new Response(JSON.stringify([{ ...mockFile, id }]), { status: 200 });
      let answerFirst!: () => void;
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockImplementationOnce(
            () =>
              new Promise<Response>(resolve => {
                answerFirst = () => resolve(answer('a'));
              })
          )
          .mockResolvedValue(answer('b'))
      );
      let shown: string[] = [];
      const subscription = service.files$.subscribe(files => {
        shown = files.map(f => f.id);
      });

      const first = service.loadFiles(mockProjectKey);
      await service.loadFiles('testuser/other');
      answerFirst();

      expect((await first).map(f => f.id)).toEqual(['a']);
      expect(shown).toEqual(['b']);
      subscription.unsubscribe();
    });
  });

  describe('savePublishedFile', () => {
    it('keeps the lists of two projects apart when one is opened during an upload', async () => {
      setupService.getMode.mockReturnValue('server');
      const stored = (key: string): string[] =>
        (
          JSON.parse(
            localStorage.getItem(`${key}:published-files`) ?? '[]'
          ) as PublishedFile[]
        )
          .map(f => f.id)
          .sort((a, b) => a.localeCompare(b));
      const answer = (value: unknown): Response =>
        new Response(JSON.stringify(value), { status: 200 });
      let endUpload!: () => void;
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string, init?: RequestInit) => {
          if (init?.method !== 'POST')
            return Promise.resolve(
              answer(url.includes('other') ? [{ ...mockFile, id: 'b' }] : [])
            );
          return new Promise<Response>(resolve => {
            endUpload = () => resolve(answer({ ...mockFile, id: 'a-new' }));
          });
        })
      );
      localStorage.setItem(
        `${mockProjectKey}:published-files`,
        JSON.stringify([{ ...mockFile, id: 'a-local' }])
      );
      await service.loadFiles(mockProjectKey);

      const saving = service.savePublishedFile(
        mockProjectKey,
        mockBlob,
        newBook
      );
      await vi.waitFor(() => expect(endUpload).toBeDefined());
      const shown = await service.loadFiles('testuser/other');
      endUpload();
      await saving;

      expect(stored(mockProjectKey)).toEqual(['a-local', 'a-new']);
      expect(stored('testuser/other')).toEqual(['b']);
      expect(shown.map(f => f.id)).toEqual(['b']);
    });

    it('keeps a book in the list when the browser has no room to store it', async () => {
      const full = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
        throw new DOMException('No room', 'QuotaExceededError');
      });
      const first = await service.savePublishedFile(
        mockProjectKey,
        mockBlob,
        newBook
      );
      const listed = await service.loadFiles(mockProjectKey);
      full.mockRestore();
      const second = await service.savePublishedFile(
        mockProjectKey,
        mockBlob,
        newBook
      );

      expect(listed.map(f => f.id)).toEqual([first.id]);
      // Stored with the next one, once there is room again.
      expect(
        JSON.parse(
          localStorage.getItem(`${mockProjectKey}:published-files`) ?? '[]'
        )
      ).toEqual([second, first]);
    });

    it('should save file to offline storage', async () => {
      localStorageService.saveMedia.mockResolvedValue(undefined);

      const result = await service.savePublishedFile(mockProjectKey, mockBlob, {
        filename: 'new-book.epub',
        format: PublishFormat.EPUB,
        mimeType: 'application/epub+zip',
        planName: 'Default Export',
        metadata: mockMetadata,
      });

      expect(result.filename).toBe('new-book.epub');
      expect(result.format).toBe(PublishFormat.EPUB);
      expect(result.size).toBe(mockBlob.size);
      expect(localStorageService.saveMedia).toHaveBeenCalled();
    });

    it('hands out the file of a browser that has no room for it', async () => {
      localStorageService.saveMedia.mockRejectedValue(
        new DOMException('Full', 'QuotaExceededError')
      );

      const file = await service.savePublishedFile(
        mockProjectKey,
        mockBlob,
        newBook
      );

      expect(file.filename).toBe('a.epub');
      expect(service.isKept(mockProjectKey, file)).toBe(false);
      // Nothing is listed that can't be downloaded.
      expect(await service.loadFiles(mockProjectKey)).toEqual([]);
    });

    it('keeps the file on the server when the browser has no room', async () => {
      setupService.getMode.mockReturnValue('server');
      localStorageService.saveMedia.mockRejectedValue(
        new DOMException('Full', 'QuotaExceededError')
      );
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(
            Response.json({ ...mockFile, id: 'server-uuid', projectId: 'p-1' })
          )
      );

      const file = await service.savePublishedFile(
        mockProjectKey,
        mockBlob,
        newBook
      );

      expect(file.id).toBe('server-uuid');
      expect(service.isKept(mockProjectKey, file)).toBe(true);
      expect(
        (await firstValueFrom(service.files$)).map(({ id }) => id)
      ).toEqual(['server-uuid']);
    });

    it('lists an uploaded file once when the list was loaded meanwhile', async () => {
      setupService.getMode.mockReturnValue('server');
      localStorageService.saveMedia.mockResolvedValue(undefined);
      const onServer = { ...mockFile, id: 'server-uuid', projectId: 'p-1' };
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string, init?: RequestInit) => {
          if (init?.method !== 'POST') return Response.json([onServer]);
          await service.loadFiles(mockProjectKey);
          return Response.json(onServer);
        })
      );

      const file = await service.savePublishedFile(
        mockProjectKey,
        mockBlob,
        newBook
      );

      expect(file.id).toBe('server-uuid');
      expect(
        (await firstValueFrom(service.files$)).map(({ id }) => id)
      ).toEqual(['server-uuid']);
    });

    it('should generate unique ID for new files', async () => {
      localStorageService.saveMedia.mockResolvedValue(undefined);

      const save = () =>
        service.savePublishedFile(mockProjectKey, mockBlob, {
          filename: 'new-book.epub',
          format: PublishFormat.EPUB,
          mimeType: 'application/epub+zip',
          planName: 'Default Export',
          metadata: mockMetadata,
        });

      const first = await save();
      const second = await save();

      expect(first.id).toBeTruthy();
      expect(second.id).not.toBe(first.id);
    });

    it('should upload to server in online mode', async () => {
      setupService.getMode.mockReturnValue('server');
      localStorageService.saveMedia.mockResolvedValue(undefined);

      const serverResponse: PublishedFile = {
        ...mockFile,
        shareToken: 'server-token',
      };
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve(serverResponse),
        })
      );

      const result = await service.savePublishedFile(mockProjectKey, mockBlob, {
        filename: 'new-book.epub',
        format: PublishFormat.EPUB,
        mimeType: 'application/epub+zip',
        planName: 'Default Export',
        metadata: mockMetadata,
      });

      expect(fetch).toHaveBeenCalled();
      expect(result.shareToken).toBe('server-token');
    });

    it('keeps a file off the server when told to, listed newest first', async () => {
      localStorage.setItem(
        `${mockProjectKey}:published-files`,
        JSON.stringify([mockFile])
      );
      await service.loadFiles(mockProjectKey);
      setupService.getMode.mockReturnValue('server');
      localStorageService.saveMedia.mockResolvedValue(undefined);
      vi.stubGlobal('fetch', vi.fn());

      const result = await service.savePublishedFile(
        mockProjectKey,
        mockBlob,
        {
          filename: 'new-book.epub',
          format: PublishFormat.EPUB,
          mimeType: 'application/epub+zip',
          planName: 'Default Export',
          metadata: mockMetadata,
        },
        { upload: false }
      );

      expect(fetch).not.toHaveBeenCalled();
      expect(service.lastUploadError()).toBeNull();
      expect(service.isDeviceOnly(mockProjectKey, result)).toBe(true);
      const files = await firstValueFrom(service.files$);
      expect(files.map(f => f.id)).toEqual([result.id, 'file-1']);
    });

    it('adopts the server id so later server calls address the right file', async () => {
      setupService.getMode.mockReturnValue('server');
      localStorageService.saveMedia.mockResolvedValue(undefined);
      localStorageService.deleteMedia.mockResolvedValue(undefined);
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: () =>
            Promise.resolve({
              ...mockFile,
              id: 'server-uuid',
              shareToken: null,
            }),
        })
      );

      const result = await service.savePublishedFile(mockProjectKey, mockBlob, {
        filename: 'new-book.epub',
        format: PublishFormat.EPUB,
        mimeType: 'application/epub+zip',
        planName: 'Default Export',
        metadata: mockMetadata,
      });

      expect(result.id).toBe('server-uuid');
      const localId = localStorageService.saveMedia.mock.calls[0][1].replace(
        'published-',
        ''
      );
      expect(localId).not.toBe('server-uuid');
      expect(localStorageService.saveMedia).toHaveBeenLastCalledWith(
        mockProjectKey,
        'published-server-uuid',
        mockBlob,
        'test-book.epub'
      );
      expect(localStorageService.deleteMedia).toHaveBeenCalledWith(
        mockProjectKey,
        `published-${localId}`
      );
      const stored = JSON.parse(
        localStorage.getItem(`${mockProjectKey}:published-files`) ?? '[]'
      ) as PublishedFile[];
      expect(stored.map(f => f.id)).toEqual(['server-uuid']);
    });

    it('keeps the server record when moving the local copy fails', async () => {
      setupService.getMode.mockReturnValue('server');
      localStorageService.saveMedia
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('quota'));
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ ...mockFile, id: 'server-uuid' }),
        })
      );

      const result = await service.savePublishedFile(mockProjectKey, mockBlob, {
        filename: 'new-book.epub',
        format: PublishFormat.EPUB,
        mimeType: 'application/epub+zip',
        planName: 'Default Export',
        metadata: mockMetadata,
      });

      expect(result.id).toBe('server-uuid');
      expect(localStorageService.deleteMedia).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'Failed to move published file to its server id',
        expect.any(String)
      );
    });

    it('should continue with offline file when server upload fails', async () => {
      setupService.getMode.mockReturnValue('server');
      localStorageService.saveMedia.mockResolvedValue(undefined);

      // uploadToServer catches fetch errors internally and returns null
      // so the file just gets saved offline without triggering the warning
      vi.stubGlobal(
        'fetch',
        vi.fn().mockRejectedValue(new Error('Network error'))
      );

      const result = await service.savePublishedFile(mockProjectKey, mockBlob, {
        filename: 'new-book.epub',
        format: PublishFormat.EPUB,
        mimeType: 'application/epub+zip',
        planName: 'Default Export',
        metadata: mockMetadata,
      });

      // File should still be saved with correct properties
      expect(result.filename).toBe('new-book.epub');
      expect(result.format).toBe(PublishFormat.EPUB);
      // No shareToken since server upload failed
      expect(result.shareToken).toBeUndefined();
    });
  });

  describe('sync capacity refusals', () => {
    const request = {
      filename: 'new-book.epub',
      format: PublishFormat.EPUB,
      mimeType: 'application/epub+zip',
      planName: 'Default Export',
      metadata: mockMetadata,
    };

    beforeEach(() => {
      setupService.getMode.mockReturnValue('server');
      localStorageService.saveMedia.mockResolvedValue(undefined);
    });

    it('flags a quota refusal and keeps the file locally', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 403,
          json: () =>
            Promise.resolve({
              code: 'QUOTA_EXCEEDED',
              reason: 'published_file',
            }),
        })
      );

      const result = await service.savePublishedFile(
        mockProjectKey,
        mockBlob,
        request
      );

      expect(result.filename).toBe('new-book.epub');
      expect(service.lastUploadRefusedForQuota()).toBe(true);
      expect(storageUsage.load).toHaveBeenCalled();
    });

    it('does not flag an access-denied 403', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 403,
          json: () => Promise.resolve({ error: 'Forbidden' }),
        })
      );

      await service.savePublishedFile(mockProjectKey, mockBlob, request);

      expect(service.lastUploadRefusedForQuota()).toBe(false);
      expect(storageUsage.load).not.toHaveBeenCalled();
    });

    it('keeps the server message for a 403 (the body is read once)', async () => {
      // A real Response, whose body can only be read once
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          Response.json(
            {
              code: 'QUOTA_EXCEEDED',
              error: 'Forbidden',
              message: 'Sync capacity is full',
            },
            { status: 403 }
          )
        )
      );

      await service.savePublishedFile(mockProjectKey, mockBlob, request);

      expect(service.lastUploadRefusedForQuota()).toBe(true);
      expect(service.lastUploadError()).toBe('403 Sync capacity is full');
    });
  });

  describe('upload failures', () => {
    const mockServerFile = {
      id: 'server-id',
      projectId: 'proj-1',
      filename: 'new-book.epub',
      format: PublishFormat.EPUB,
      mimeType: 'application/epub+zip',
      size: 1,
      planName: 'Default Export',
      planId: null,
      sharePermission: 'private',
      shareToken: 'server-token',
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
      metadata: { title: 'T', author: 'A', itemCount: 1 },
    };

    const request = {
      filename: 'new-book.epub',
      format: PublishFormat.EPUB,
      mimeType: 'application/epub+zip',
      planName: 'Default Export',
      metadata: { title: 'T', author: 'A', itemCount: 1 },
    };

    beforeEach(() => {
      setupService.getMode.mockReturnValue('server');
      localStorageService.saveMedia.mockResolvedValue(undefined);
    });

    it('sends every metadata key, using null for absent values', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ ...mockServerFile }),
      });
      vi.stubGlobal('fetch', fetchMock);

      await service.savePublishedFile(mockProjectKey, mockBlob, request);

      const body = fetchMock.mock.calls[0][1].body as FormData;
      const sent = JSON.parse(body.get('metadata') as string);
      expect(sent.metadata).toEqual({
        title: 'T',
        author: 'A',
        itemCount: 1,
        subtitle: null,
        language: null,
        wordCount: null,
      });
    });

    it('records the server reason when the upload is rejected', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 400,
          statusText: 'Bad Request',
          json: () => Promise.resolve({ error: 'Invalid metadata format' }),
        })
      );

      await service.savePublishedFile(mockProjectKey, mockBlob, request);

      expect(service.lastUploadError()).toBe('400 Invalid metadata format');
    });

    it('prefers the message of a thrown server error over its status name', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 400,
          statusText: 'Bad Request',
          json: () =>
            Promise.resolve({
              error: 'Bad Request',
              message: 'The upload arrived empty',
            }),
        })
      );

      await service.savePublishedFile(mockProjectKey, mockBlob, request);

      expect(service.lastUploadError()).toBe('400 The upload arrived empty');
    });

    it('does not upload a blob that cannot be read', async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const unreadable = new Blob(['12345'], { type: 'application/pdf' });
      unreadable.arrayBuffer = () =>
        Promise.reject(new DOMException('read failed', 'NotReadableError'));

      await service.savePublishedFile(mockProjectKey, unreadable, request);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(service.lastUploadError()).toContain(
        'The local copy of this file (5 bytes) could not be read'
      );
    });

    it('records network failures and clears the error on success', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockRejectedValue(new Error('Network error'))
      );
      const saved = await service.savePublishedFile(
        mockProjectKey,
        mockBlob,
        request
      );
      expect(service.lastUploadError()).toBe('Network error');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ ...mockServerFile }),
        })
      );
      const retried = await service.retryUpload(
        mockProjectKey,
        saved,
        mockBlob
      );

      expect(service.lastUploadError()).toBeNull();
      expect(retried?.shareToken).toBe('server-token');
      // The record takes the server's id, and the local copy follows it
      expect(retried?.id).toBe('server-id');
      expect(localStorageService.saveMedia).toHaveBeenCalledWith(
        mockProjectKey,
        'published-server-id',
        mockBlob,
        'new-book.epub'
      );
      expect(localStorageService.deleteMedia).toHaveBeenCalledWith(
        mockProjectKey,
        `published-${saved.id}`
      );
    });

    it('stays silent when no server is used', async () => {
      setupService.getMode.mockReturnValue('local');
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      await service.savePublishedFile(mockProjectKey, mockBlob, request);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(service.lastUploadError()).toBeNull();
    });
  });

  describe('getFileBlob', () => {
    it('should return blob from offline storage', async () => {
      localStorageService.getMedia.mockResolvedValue(mockBlob);

      const blob = await service.getFileBlob(mockProjectKey, 'file-1');

      expect(blob).toBe(mockBlob);
      expect(localStorageService.getMedia).toHaveBeenCalledWith(
        mockProjectKey,
        'published-file-1'
      );
    });

    it('should download from server if not in offline storage', async () => {
      setupService.getMode.mockReturnValue('server');
      localStorageService.getMedia.mockResolvedValue(null);

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          blob: () => Promise.resolve(mockBlob),
        })
      );

      const blob = await service.getFileBlob(mockProjectKey, 'file-1');

      expect(blob).toBe(mockBlob);
      expect(fetch).toHaveBeenCalledWith(
        'http://localhost:8333/api/v1/projects/testuser/test-project/published/file-1',
        expect.objectContaining({ credentials: 'include' })
      );
    });

    it('should return null if file not found anywhere', async () => {
      localStorageService.getMedia.mockResolvedValue(null);

      const blob = await service.getFileBlob(mockProjectKey, 'nonexistent');

      expect(blob).toBeNull();
    });

    it('should keep the file id in its own path segment', async () => {
      setupService.getMode.mockReturnValue('server');
      localStorageService.getMedia.mockResolvedValue(null);
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({ ok: false, status: 404 })
      );

      await service.getFileBlob(mockProjectKey, '../x');

      const url = new URL(vi.mocked(fetch).mock.calls[0][0] as string);
      expect(url.pathname).toBe(
        '/api/v1/projects/testuser/test-project/published/..%2Fx'
      );
    });

    it('should not request a dot-segment file id', async () => {
      setupService.getMode.mockReturnValue('server');
      localStorageService.getMedia.mockResolvedValue(null);
      vi.stubGlobal('fetch', vi.fn());

      await expect(
        service.getFileBlob(mockProjectKey, '..')
      ).resolves.toBeNull();
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  describe('downloadFile', () => {
    it('should trigger browser download', async () => {
      // Setup file in service
      const key = `${mockProjectKey}:published-files`;
      localStorage.setItem(key, JSON.stringify([mockFile]));
      await service.loadFiles(mockProjectKey);

      localStorageService.getMedia.mockResolvedValue(mockBlob);

      // Mock DOM APIs
      const mockAnchor = {
        href: '',
        download: '',
        click: vi.fn(),
        remove: vi.fn(),
      };
      vi.spyOn(document, 'createElement').mockReturnValue(
        mockAnchor as unknown as HTMLAnchorElement
      );
      vi.spyOn(document.body, 'appendChild').mockImplementation(
        () => mockAnchor as unknown as Node
      );
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-url');
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

      await service.downloadFile(mockProjectKey, 'file-1');

      expect(mockAnchor.click).toHaveBeenCalled();
      expect(mockAnchor.download).toBe('test-book.epub');
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test-url');
    });

    it('should throw error if file not found', async () => {
      await expect(
        service.downloadFile(mockProjectKey, 'nonexistent')
      ).rejects.toThrow('File not found');
    });

    it('should throw error if blob not found', async () => {
      const key = `${mockProjectKey}:published-files`;
      localStorage.setItem(key, JSON.stringify([mockFile]));
      await service.loadFiles(mockProjectKey);

      localStorageService.getMedia.mockResolvedValue(null);

      await expect(
        service.downloadFile(mockProjectKey, 'file-1')
      ).rejects.toThrow('File content not found');
    });
  });

  describe('updateSharePermission', () => {
    beforeEach(async () => {
      const key = `${mockProjectKey}:published-files`;
      localStorage.setItem(key, JSON.stringify([mockFile]));
      await service.loadFiles(mockProjectKey);
    });

    it('updates the permission of a local file without inventing a token', async () => {
      const result = await service.updateSharePermission(
        mockProjectKey,
        'file-1',
        SharePermission.Link
      );

      expect(result?.sharePermission).toBe(SharePermission.Link);
      // Only a server can serve a share link, so none is made up locally
      expect(result?.shareToken).toBeUndefined();
      expect(service.getShareUrl(result!)).toBeNull();
    });

    it('still finds the file when another project was opened meanwhile', async () => {
      await service.loadFiles('testuser/other');

      const updated = await service.updateSharePermission(
        mockProjectKey,
        mockFile.id,
        SharePermission.Link
      );

      expect(updated?.sharePermission).toBe(SharePermission.Link);
    });

    it('should return null for nonexistent file', async () => {
      const result = await service.updateSharePermission(
        mockProjectKey,
        'nonexistent',
        SharePermission.Link
      );

      expect(result).toBeNull();
    });

    describe('in server mode', () => {
      beforeEach(() => {
        setupService.getMode.mockReturnValue('server');
      });

      it('stores the share token the server issued', async () => {
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue({
            ok: true,
            json: () =>
              Promise.resolve({
                ...mockFile,
                sharePermission: SharePermission.Link,
                shareToken: 'server-token',
              }),
          })
        );

        const result = await service.updateSharePermission(
          mockProjectKey,
          'file-1',
          SharePermission.Link
        );

        expect(fetch).toHaveBeenCalledWith(
          'http://localhost:8333/api/v1/projects/testuser/test-project/published/file-1',
          expect.objectContaining({
            method: 'PATCH',
            body: JSON.stringify({ sharePermission: SharePermission.Link }),
          })
        );
        expect(result?.shareToken).toBe('server-token');
        expect(service.getShareUrl(result!)).toBe(
          'http://localhost:8333/share/server-token'
        );
        const stored = JSON.parse(
          localStorage.getItem(`${mockProjectKey}:published-files`) ?? '[]'
        ) as PublishedFile[];
        expect(stored[0].shareToken).toBe('server-token');
      });

      it('clears the token when the server turns sharing off', async () => {
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue({
            ok: true,
            json: () =>
              Promise.resolve({
                ...mockFile,
                sharePermission: SharePermission.Private,
                shareToken: null,
              }),
          })
        );

        const result = await service.updateSharePermission(
          mockProjectKey,
          'file-1',
          SharePermission.Private
        );

        expect(result?.sharePermission).toBe(SharePermission.Private);
        expect(service.getShareUrl(result!)).toBeNull();
      });

      it('throws and keeps the local record when the server refuses', async () => {
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue({
            ok: false,
            status: 404,
            statusText: 'Not Found',
            json: () => Promise.resolve({ error: 'File not found' }),
          })
        );

        await expect(
          service.updateSharePermission(
            mockProjectKey,
            'file-1',
            SharePermission.Link
          )
        ).rejects.toThrow('404 File not found');

        const stored = JSON.parse(
          localStorage.getItem(`${mockProjectKey}:published-files`) ?? '[]'
        ) as PublishedFile[];
        expect(stored[0].sharePermission).toBe(SharePermission.Private);
        expect(stored[0].shareToken).toBeUndefined();
      });
    });
  });

  describe('getShareUrl', () => {
    it('should return null for file without token', () => {
      const url = service.getShareUrl(mockFile);

      expect(url).toBeNull();
    });
  });

  describe('deleteFile', () => {
    beforeEach(async () => {
      const key = `${mockProjectKey}:published-files`;
      const stored = { ...mockFile, projectId: 'server-project-id' };
      localStorage.setItem(key, JSON.stringify([stored]));
      await service.loadFiles(mockProjectKey);
    });

    it('should delete blob and update metadata', async () => {
      localStorageService.deleteMedia.mockResolvedValue(undefined);

      await service.deleteFile(mockProjectKey, 'file-1');

      expect(localStorageService.deleteMedia).toHaveBeenCalledWith(
        mockProjectKey,
        'published-file-1'
      );

      // Verify file is removed from list
      const key = `${mockProjectKey}:published-files`;
      const storedValue = localStorage.getItem(key);
      const stored = JSON.parse(storedValue ?? '[]') as unknown[];
      expect(stored).toHaveLength(0);
    });

    it('should call server in online mode', async () => {
      setupService.getMode.mockReturnValue('server');
      localStorageService.deleteMedia.mockResolvedValue(undefined);
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));

      await service.deleteFile(mockProjectKey, 'file-1');

      expect(fetch).toHaveBeenCalledWith(
        'http://localhost:8333/api/v1/projects/testuser/test-project/published/file-1',
        expect.objectContaining({ method: 'DELETE' })
      );
    });

    it('does not ask the server to delete a file it never stored', async () => {
      localStorage.setItem(
        `${mockProjectKey}:published-files`,
        JSON.stringify([mockFile])
      );
      await service.loadFiles(mockProjectKey);
      setupService.getMode.mockReturnValue('server');
      localStorageService.deleteMedia.mockResolvedValue(undefined);
      vi.stubGlobal('fetch', vi.fn());

      await service.deleteFile(mockProjectKey, 'file-1');

      expect(fetch).not.toHaveBeenCalled();
      expect(localStorageService.deleteMedia).toHaveBeenCalled();
    });

    it('keeps the local copy when the server refuses the delete', async () => {
      setupService.getMode.mockReturnValue('server');
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(
            Response.json({ error: 'Access denied' }, { status: 403 })
          )
      );

      await expect(
        service.deleteFile(mockProjectKey, 'file-1')
      ).rejects.toThrow('403 Access denied');

      expect(localStorageService.deleteMedia).not.toHaveBeenCalled();
      const stored = JSON.parse(
        localStorage.getItem(`${mockProjectKey}:published-files`) ?? '[]'
      ) as unknown[];
      expect(stored).toHaveLength(1);
    });

    it('deletes locally when the server never had the file', async () => {
      setupService.getMode.mockReturnValue('server');
      localStorageService.deleteMedia.mockResolvedValue(undefined);
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(
            Response.json({ error: 'Not found' }, { status: 404 })
          )
      );

      await service.deleteFile(mockProjectKey, 'file-1');

      expect(localStorageService.deleteMedia).toHaveBeenCalledWith(
        mockProjectKey,
        'published-file-1'
      );
    });
  });
  describe('while browsing a public project', () => {
    beforeEach(() => {
      vi.spyOn(
        TestBed.inject(PublicProjectContextService),
        'active'
      ).mockReturnValue(true);
      setupService.getMode.mockReturnValue('server');
      // A saved session that must never go to the public link's server
      activeConfig = serverProfile('http://localhost:8333');
      window.localStorage.setItem('srv:srv-test:auth_token', 'saved-session');
    });

    it('lists only the server copy, as a public read without a session', async () => {
      window.localStorage.setItem(
        `${mockProjectKey}:published-files`,
        JSON.stringify([{ ...mockFile, id: 'stale-local' }])
      );
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve([mockFile]),
        })
      );

      const files = await service.loadFiles(mockProjectKey);

      expect(files.map(file => file.id)).toEqual([mockFile.id]);
      const [, init] = vi.mocked(fetch).mock.calls[0];
      expect(init?.headers).toEqual({ 'X-Inkweld-Public-View': 'true' });
    });

    it('reports an error, not an empty project, when the server refuses', async () => {
      window.localStorage.setItem(
        `${mockProjectKey}:published-files`,
        JSON.stringify([mockFile])
      );
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));

      expect(await service.loadFiles(mockProjectKey)).toEqual([]);
      expect(service.listState()).toBe('incomplete');
    });

    it('downloads a file from the server, never the local copy', async () => {
      const blob = new Blob(['epub']);
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          blob: () => Promise.resolve(blob),
        })
      );

      const result = await service.getFileBlob(mockProjectKey, 'file-1');

      expect(result).toBeInstanceOf(Blob);
      expect(localStorageService.getMedia).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledWith(
        'http://localhost:8333/api/v1/projects/testuser/test-project/published/file-1',
        expect.objectContaining({
          headers: { 'X-Inkweld-Public-View': 'true' },
        })
      );
    });
  });
});
