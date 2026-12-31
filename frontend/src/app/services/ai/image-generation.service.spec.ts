import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { NEVER, type Observable, of, Subject, throwError } from 'rxjs';
import { type MockedObject, vi } from 'vitest';

import { AIImageGenerationService } from '../../../api-client/api/ai-image-generation.service';
import {
  type GeneratedImage,
  type ImageGenerateRequest,
  type ImageGenerateResponse,
  type ImageProviderType,
} from '../../../api-client/model/models';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { AuthTokenService } from '../auth/auth-token.service';
import { StorageContextService } from '../core/storage-context.service';
import { LocalStorageService } from '../local/local-storage.service';
import { MediaTagService } from '../media-tag/media-tag.service';
import { ProjectStateService } from '../project/project-state.service';
import { MediaAutoSyncService } from '../sync/media-auto-sync.service';
import {
  ImageGenerationService,
  missingImages,
} from './image-generation.service';

async function flushPromises(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0));
}

/**
 * Helper to create a ReadableStream that yields SSE-formatted text.
 */
function createSSEStream(
  events: { event: string; data: object }[]
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      if (index < events.length) {
        const e = events[index++];
        const chunk = `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`;
        controller.enqueue(encoder.encode(chunk));
      } else {
        controller.close();
      }
    },
  });
}

function mockFetchResponse(
  events: { event: string; data: object }[],
  status = 200
): void {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    body: createSSEStream(events),
    json: () => Promise.resolve({}),
  } as unknown as Response);
}

describe('ImageGenerationService', () => {
  let service: ImageGenerationService;
  let mockAiImageService: MockedObject<AIImageGenerationService>;
  let mockOfflineStorage: MockedObject<LocalStorageService>;
  let mockAuthTokenService: MockedObject<AuthTokenService>;
  let openProject: ReturnType<
    typeof signal<{ username: string; slug: string } | undefined>
  >;
  let addTag: ReturnType<typeof vi.fn>;
  let upload: ReturnType<typeof vi.fn>;
  let message: ReturnType<typeof vi.fn>;
  let messageAction: Subject<void>;
  let navigate: ReturnType<typeof vi.fn>;

  const createMockRequest = (
    overrides: Partial<ImageGenerateRequest> = {}
  ): ImageGenerateRequest =>
    ({
      prompt: 'A test image',
      provider: 'openai' as ImageProviderType,
      model: 'gpt-image-1',
      size: '1024x1024',
      ...overrides,
    }) as ImageGenerateRequest;

  const createMockImage = (index: number): GeneratedImage => ({
    b64Json: btoa('mock-image-data'),
    revisedPrompt: 'A revised test prompt',
    index,
  });

  const createMockResponse = (imageCount = 1): ImageGenerateResponse => ({
    data: Array.from({ length: imageCount }, (_, i) => createMockImage(i)),
    model: 'gpt-image-1',
    provider: 'openai' as ImageProviderType,
    created: Date.now(),
    request: { prompt: 'A test image' },
  });

  beforeEach(async () => {
    mockAiImageService = {
      generateImage: vi.fn().mockReturnValue(of(createMockResponse()) as any),
    } as unknown as MockedObject<AIImageGenerationService>;

    mockOfflineStorage = {
      saveMedia: vi.fn().mockResolvedValue(undefined),
    } as unknown as MockedObject<LocalStorageService>;

    mockAuthTokenService = {
      getToken: vi.fn().mockReturnValue('mock-token'),
      getTokenForUrl: vi.fn().mockReturnValue('mock-token'),
    } as unknown as MockedObject<AuthTokenService>;

    openProject = signal<{ username: string; slug: string } | undefined>({
      username: 'user',
      slug: 'project',
    });
    addTag = vi.fn();
    upload = vi.fn().mockResolvedValue(undefined);
    messageAction = new Subject<void>();
    message = vi.fn().mockReturnValue({ onAction: () => messageAction });
    navigate = vi.fn().mockResolvedValue(true);

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        ImageGenerationService,
        { provide: AIImageGenerationService, useValue: mockAiImageService },
        { provide: LocalStorageService, useValue: mockOfflineStorage },
        { provide: AuthTokenService, useValue: mockAuthTokenService },
        { provide: ProjectStateService, useValue: { project: openProject } },
        { provide: MediaTagService, useValue: { addTag } },
        {
          provide: MediaAutoSyncService,
          useValue: { triggerSyncAfterUpload: upload },
        },
        { provide: MatSnackBar, useValue: { open: message } },
        { provide: Router, useValue: { navigateByUrl: navigate } },
      ],
    }).compileComponents();

    service = TestBed.inject(ImageGenerationService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('startGeneration', () => {
    it('should create a new job and return job ID', () => {
      const projectKey = 'user/project';
      const request = createMockRequest();

      const jobId = service.startGeneration(projectKey, request);

      expect(jobId).toBeDefined();
      expect(jobId).toMatch(/^gen-\d+-[a-z0-9]+$/);
    });

    it('should add job to jobs list', () => {
      const projectKey = 'user/project';
      const request = createMockRequest();

      service.startGeneration(projectKey, request);

      expect(service.jobs()).toHaveLength(1);
      expect(service.jobs()[0].projectKey).toBe(projectKey);
    });

    it('should set forCover flag when forCover option is true', () => {
      const projectKey = 'user/project';
      const request = createMockRequest();

      service.startGeneration(projectKey, request, { forCover: true });

      const job = service.jobs()[0];
      // The message may have changed due to async processing, but forCover flag should be set
      expect(job.forCover).toBe(true);
    });

    it('should add job to activeJobs', () => {
      const projectKey = 'user/project';
      const request = createMockRequest();

      service.startGeneration(projectKey, request);

      expect(service.activeJobs()).toHaveLength(1);
    });

    it('should call the AI image service', async () => {
      const projectKey = 'user/project';
      const request = createMockRequest();

      service.startGeneration(projectKey, request);
      await flushPromises();

      expect(mockAiImageService.generateImage).toHaveBeenCalledWith(request);
    });
  });

  describe('Job Status Updates', () => {
    it('should complete successfully and save images', async () => {
      const projectKey = 'user/project';
      const request = createMockRequest();

      service.startGeneration(projectKey, request);
      await flushPromises();
      await flushPromises(); // Extra flush for async operations

      const job = service.jobs()[0];
      expect(job.status).toBe('completed');
      expect(job.images).toHaveLength(1);
      expect(mockOfflineStorage.saveMedia).toHaveBeenCalled();
    });

    it('should handle generation failure', async () => {
      mockAiImageService.generateImage.mockImplementation(() => {
        throw new Error('API Error');
      });

      const projectKey = 'user/project';
      const request = createMockRequest();

      service.startGeneration(projectKey, request);
      await flushPromises();

      const job = service.jobs()[0];
      expect(job.status).toBe('failed');
      expect(job.error).toBe('API Error');
    });

    it('should fail with a refusal message when the model returns refusal text', async () => {
      mockAiImageService.generateImage.mockReturnValue(
        of({
          ...createMockResponse(0),
          textContent: 'Sorry, I cannot generate that image.',
        } as ImageGenerateResponse) as unknown as Observable<never>
      );

      const jobId = service.startGeneration(
        'user/project',
        createMockRequest()
      );
      await flushPromises();

      const job = service.getJob(jobId);
      expect(job?.status).toBe('failed');
      expect(job?.error).toBe(
        'Image generation was refused: Sorry, I cannot generate that image.'
      );
      expect(job?.response?.textContent).toBe(
        'Sorry, I cannot generate that image.'
      );
    });

    it('should fail with an explanatory message when the model returns non-refusal text', async () => {
      mockAiImageService.generateImage.mockReturnValue(
        of({
          ...createMockResponse(0),
          textContent: 'Generated prompt guidance instead of an image.',
        } as ImageGenerateResponse) as unknown as Observable<never>
      );

      const jobId = service.startGeneration(
        'user/project',
        createMockRequest()
      );
      await flushPromises();

      const job = service.getJob(jobId);
      expect(job?.status).toBe('failed');
      expect(job?.error).toBe(
        'The model returned text instead of an image: Generated prompt guidance instead of an image.'
      );
    });
  });

  describe('Cover Generation', () => {
    it('should save image to library when forCover is true', async () => {
      const projectKey = 'user/project';
      const request = createMockRequest();

      service.startGeneration(projectKey, request, { forCover: true });
      await flushPromises();
      await flushPromises();

      // Image should still be saved to media library
      expect(mockOfflineStorage.saveMedia).toHaveBeenCalled();
      const job = service.jobs()[0];
      expect(job.status).toBe('completed');
    });
  });

  describe('getJob', () => {
    it('should return job by ID', () => {
      const projectKey = 'user/project';
      const request = createMockRequest();
      const jobId = service.startGeneration(projectKey, request);

      const job = service.getJob(jobId);

      expect(job).toBeDefined();
      expect(job?.id).toBe(jobId);
    });

    it('should return undefined for non-existent job', () => {
      const job = service.getJob('non-existent-id');
      expect(job).toBeUndefined();
    });
  });

  describe('getProjectJobs', () => {
    it('should return jobs for a specific project', () => {
      service.startGeneration('user/project1', createMockRequest());
      service.startGeneration('user/project2', createMockRequest());
      service.startGeneration('user/project1', createMockRequest());

      const project1Jobs = service.getProjectJobs('user/project1');
      expect(project1Jobs).toHaveLength(2);

      const project2Jobs = service.getProjectJobs('user/project2');
      expect(project2Jobs).toHaveLength(1);
    });

    it('should return empty array for project with no jobs', () => {
      const jobs = service.getProjectJobs('user/no-jobs');
      expect(jobs).toEqual([]);
    });
  });

  describe('a job whose dialog is gone', () => {
    const fail = (reason: string) =>
      mockAiImageService.generateImage.mockReturnValue(
        throwError(() => ({ error: { error: reason } }))
      );

    it('should be let go when its images are stored', async () => {
      const jobId = service.startGeneration(
        'user/project',
        createMockRequest()
      );
      await vi.waitFor(() =>
        expect(service.getJob(jobId)?.status).toBe('completed')
      );

      service.release(jobId);

      expect(service.jobs()).toEqual([]);
      expect(message).not.toHaveBeenCalled();
    });

    it('should stay when it failed, with what it was asked for', async () => {
      fail('No credit left');
      const request = createMockRequest({ prompt: 'A harbour in fog' });
      const jobId = service.startGeneration('user/project', request);
      await vi.waitFor(() =>
        expect(service.getJob(jobId)?.status).toBe('failed')
      );

      service.release(jobId);

      expect(service.getJob(jobId)?.request).toEqual(request);
      expect(message).not.toHaveBeenCalled();
    });

    it('should say when its images are ready, and be let go then', async () => {
      const answer = new Subject<ImageGenerateResponse>();
      mockAiImageService.generateImage.mockReturnValue(answer as never);
      const jobId = service.startGeneration(
        'user/project',
        createMockRequest()
      );
      service.release(jobId);
      expect(service.getJob(jobId)?.status).toBe('generating');

      answer.next(createMockResponse());

      await vi.waitFor(() => expect(service.jobs()).toEqual([]));
      expect(mockOfflineStorage.saveMedia).toHaveBeenCalledOnce();
      expect(message).toHaveBeenCalledExactlyOnceWith(
        'Your image is in the Media Library',
        'Show',
        { duration: 10_000 }
      );
      messageAction.next();
      expect(navigate).toHaveBeenCalledWith('/user/project/media');
    });

    it('should say why there is no image, and stay', async () => {
      const answer = new Subject<ImageGenerateResponse>();
      mockAiImageService.generateImage.mockReturnValue(answer as never);
      const jobId = service.startGeneration(
        'user/project',
        createMockRequest()
      );
      service.release(jobId);

      answer.error({ error: { error: 'No credit left' } });

      await vi.waitFor(() =>
        expect(message).toHaveBeenCalledExactlyOnceWith(
          "An image couldn't be made: No credit left",
          'Show',
          { duration: 10_000 }
        )
      );
      expect(service.getJob(jobId)).toMatchObject({
        status: 'failed',
        error: 'No credit left',
      });
    });

    it('should say how a stream ends', async () => {
      mockFetchResponse([
        { event: 'error', data: { type: 'error', error: 'Too busy' } },
      ]);
      const jobId = service.startGeneration(
        'user/project',
        createMockRequest(),
        { providerType: 'openai' }
      );
      service.release(jobId);

      await vi.waitFor(() =>
        expect(message).toHaveBeenCalledExactlyOnceWith(
          "An image couldn't be made: Too busy",
          'Show',
          { duration: 10_000 }
        )
      );
    });
  });

  describe('images that the library has no room for', () => {
    beforeEach(() => {
      mockAiImageService.generateImage.mockReturnValue(
        of(createMockResponse(2)) as never
      );
    });

    it('should stay with their job until they are stored', async () => {
      mockOfflineStorage.saveMedia.mockRejectedValueOnce(new Error('Full'));
      const jobId = service.startGeneration(
        'user/project',
        createMockRequest()
      );
      await vi.waitFor(() =>
        expect(service.getJob(jobId)?.savedMediaIds).toEqual([
          null,
          expect.stringMatching(/^generated-\d+-1$/),
        ])
      );
      service.release(jobId);
      expect(service.getJob(jobId)?.images).toHaveLength(2);
      expect(service.savedCount()).toBe(1);

      await service.saveAgain(jobId);

      expect(service.jobs()).toEqual([]);
      expect(service.savedCount()).toBe(2);
      // The second one is there already
      expect(
        mockOfflineStorage.saveMedia.mock.calls.map(([, id]) => id)
      ).toEqual([/-0$/, /-1$/, /-0$/].map(end => expect.stringMatching(end)));
    });

    it('should stay when there is still no room', async () => {
      mockOfflineStorage.saveMedia.mockRejectedValue(new Error('Full'));
      const jobId = service.startGeneration(
        'user/project',
        createMockRequest()
      );
      service.release(jobId);
      await vi.waitFor(() =>
        expect(message).toHaveBeenCalledExactlyOnceWith(
          "An image couldn't be saved. There may be no room left on this device.",
          'Show',
          { duration: 10_000 }
        )
      );

      await service.saveAgain(jobId);

      expect(service.getJob(jobId)).toMatchObject({
        status: 'completed',
        savedMediaIds: [null, null],
      });
      expect(service.savedCount()).toBe(0);
      expect(upload).not.toHaveBeenCalled();
    });
  });

  describe('stored images', () => {
    const request = {
      worldbuildingContext: [{ elementId: 'ada' }, { elementId: 'ben' }],
    } as Partial<ImageGenerateRequest>;

    it('should be tagged with their elements and uploaded', async () => {
      service.startGeneration('user/project', createMockRequest(request));

      await vi.waitFor(() =>
        expect(upload).toHaveBeenCalledExactlyOnceWith('user/project')
      );
      const mediaId = service.jobs()[0].savedMediaIds[0];
      expect(addTag.mock.calls).toEqual([
        [mediaId, 'ada'],
        [mediaId, 'ben'],
      ]);
    });

    it('should leave no tags in another project that was opened meanwhile', async () => {
      openProject.set({ username: 'user', slug: 'other' });

      service.startGeneration('user/project', createMockRequest(request));

      await vi.waitFor(() => expect(service.savedCount()).toBe(1));
      expect(addTag).not.toHaveBeenCalled();
    });
  });

  it('should wait longer than the server does', async () => {
    vi.useFakeTimers();
    try {
      mockAiImageService.generateImage.mockReturnValue(NEVER);
      const jobId = service.startGeneration(
        'user/project',
        createMockRequest()
      );

      await vi.advanceTimersByTimeAsync(310_000);

      expect(service.getJob(jobId)?.status).toBe('generating');
    } finally {
      vi.useRealTimers();
    }
  });

  describe('removeJob', () => {
    it('should remove a completed job', async () => {
      const jobId = service.startGeneration(
        'user/project',
        createMockRequest()
      );
      await flushPromises();
      await flushPromises();

      const result = service.removeJob(jobId);

      expect(result).toBe(true);
      expect(service.jobs()).toHaveLength(0);
    });

    it('should return false for non-existent job', () => {
      const result = service.removeJob('non-existent-id');
      expect(result).toBe(false);
    });

    it('should return false for job still generating', async () => {
      // Make generation hang

      mockAiImageService.generateImage.mockReturnValue(
        new (await import('rxjs')).Observable(() => {
          // Never complete
        }) as unknown as Observable<never>
      );

      const jobId = service.startGeneration(
        'user/project',
        createMockRequest()
      );
      await flushPromises();

      expect(service.getJob(jobId)?.status).toBe('generating');
      expect(service.removeJob(jobId)).toBe(false);
      expect(service.jobs()).toHaveLength(1);
    });
  });

  describe('Multiple Images', () => {
    it('should save multiple generated images', async () => {
      mockAiImageService.generateImage.mockReturnValue(
        of(createMockResponse(3)) as unknown as Observable<never>
      );

      service.startGeneration('user/project', createMockRequest());
      await flushPromises();
      await flushPromises();

      const job = service.jobs()[0];
      expect(job.images).toHaveLength(3);
      expect(mockOfflineStorage.saveMedia).toHaveBeenCalledTimes(3);
    });

    it('should update message with correct image count', async () => {
      mockAiImageService.generateImage.mockReturnValue(
        of(createMockResponse(2)) as unknown as Observable<never>
      );

      service.startGeneration('user/project', createMockRequest());
      await flushPromises();
      await flushPromises();

      const job = service.jobs()[0];
      expect(job.message).toContain('2 images');
    });

    it('should use singular for single image', async () => {
      mockAiImageService.generateImage.mockReturnValue(
        of(createMockResponse(1)) as unknown as Observable<never>
      );

      service.startGeneration('user/project', createMockRequest());
      await flushPromises();
      await flushPromises();

      const job = service.jobs()[0];
      expect(job.message).not.toContain('images');
    });
  });

  describe('Image URL Handling', () => {
    it('should leave out a text beside the images', async () => {
      const { data, ...rest } = createMockResponse();
      mockAiImageService.generateImage.mockReturnValue(
        of({
          ...rest,
          data: [{ index: 0, textContent: 'Here you are' }, ...data],
        }) as never
      );

      service.startGeneration('user/project', createMockRequest());

      await vi.waitFor(() =>
        expect(service.jobs()[0].status).toBe('completed')
      );
      expect(service.jobs()[0]).toMatchObject({
        images: data,
        savedMediaIds: [expect.any(String)],
      });
    });

    it('should not store an error page as an image', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response('<h1>Expired</h1>', {
          status: 403,
          headers: { 'content-type': 'text/html' },
        })
      );
      mockAiImageService.generateImage.mockReturnValue(
        of({
          ...createMockResponse(),
          data: [{ url: 'https://example.com/expired.png', index: 0 }],
        }) as never
      );

      service.startGeneration('user/project', createMockRequest());

      await vi.waitFor(() =>
        expect(service.jobs()[0].status).toBe('completed')
      );
      expect(service.jobs()[0].savedMediaIds).toEqual([null]);
      expect(mockOfflineStorage.saveMedia).not.toHaveBeenCalled();
    });

    it('should skip images with no data', async () => {
      mockAiImageService.generateImage.mockReturnValue(
        of({
          data: [{ index: 0 }] as GeneratedImage[], // No b64Json or url
          model: 'gpt-image-1',
          provider: 'openai' as ImageProviderType,
          created: Date.now(),
          request: { prompt: 'test' },
        } as ImageGenerateResponse) as unknown as Observable<never>
      );

      service.startGeneration('user/project', createMockRequest());
      await flushPromises();
      await flushPromises();

      expect(mockOfflineStorage.saveMedia).not.toHaveBeenCalled();
    });
  });

  describe('MODERATION_BLOCKED error handling', () => {
    it('should strip MODERATION_BLOCKED prefix and set Content blocked message', async () => {
      mockAiImageService.generateImage.mockImplementation(() => {
        const err = Object.assign(new Error('MODERATION_BLOCKED'), {
          error: {
            error:
              'MODERATION_BLOCKED: MODERATION_BLOCKED: Content violates policy',
          },
        });
        throw err;
      });

      const jobId = service.startGeneration(
        'user/project',
        createMockRequest()
      );
      await flushPromises();

      const job = service.getJob(jobId);
      expect(job?.status).toBe('failed');
      expect(job?.message).toBe('Content blocked');
      // replaceAll strips all occurrences of the prefix
      expect(job?.error).not.toContain('MODERATION_BLOCKED:');
      expect(job?.error).toBe('Content violates policy');
    });

    it('should tell a blocked picture from a text of the model', async () => {
      const textContent = 'MODERATION_BLOCKED: Blocked by the filter';
      mockAiImageService.generateImage.mockReturnValue(
        of({
          ...createMockResponse(0),
          data: [{ textContent, index: 0 }],
        }) as never
      );

      const jobId = service.startGeneration(
        'user/project',
        createMockRequest()
      );

      await vi.waitFor(() =>
        expect(service.getJob(jobId)).toMatchObject({
          status: 'failed',
          message: 'Content blocked',
          error: 'Blocked by the filter',
        })
      );
    });

    it('should recognise it in a stream', async () => {
      const error = 'MODERATION_BLOCKED: Blocked by the filter';
      mockFetchResponse([{ event: 'error', data: { type: 'error', error } }]);

      const jobId = service.startGeneration(
        'user/project',
        createMockRequest(),
        { providerType: 'openai' }
      );

      await vi.waitFor(() =>
        expect(service.getJob(jobId)).toMatchObject({
          message: 'Content blocked',
          error: 'Blocked by the filter',
        })
      );
    });
  });

  describe('fewer images than were asked for', () => {
    const textContent = 'MODERATION_BLOCKED: Blocked by the filter';
    const twoOfThree: ImageGenerateResponse = {
      ...createMockResponse(3),
      data: [createMockImage(0), { textContent, index: 1 }, createMockImage(2)],
    };

    it('should be counted, with the reason', async () => {
      mockAiImageService.generateImage.mockReturnValue(of(twoOfThree) as never);
      const jobId = service.startGeneration(
        'user/project',
        createMockRequest({ n: 3 })
      );
      expect(missingImages(service.jobs()[0])).toBeUndefined();

      await vi.waitFor(() =>
        expect(service.getJob(jobId)?.status).toBe('completed')
      );

      expect(missingImages(service.jobs()[0])).toEqual({
        made: 2,
        asked: 3,
        reason: 'Blocked by the filter',
      });
    });

    it.each<[string, number | undefined, number]>([
      ['one was asked for', undefined, 1],
      ['all came', 2, 2],
      ['more came', 2, 4],
    ])('should not be reported when %s', async (_when, n, came) => {
      mockAiImageService.generateImage.mockReturnValue(
        of(createMockResponse(came)) as never
      );
      const jobId = service.startGeneration(
        'user/project',
        createMockRequest({ n })
      );

      await vi.waitFor(() =>
        expect(service.getJob(jobId)?.status).toBe('completed')
      );
      expect(missingImages(service.jobs()[0])).toBeUndefined();
    });

    it('should be told when no dialog shows them', async () => {
      const answer = new Subject<ImageGenerateResponse>();
      mockAiImageService.generateImage.mockReturnValue(answer as never);
      const jobId = service.startGeneration(
        'user/project',
        createMockRequest({ n: 3 })
      );
      service.release(jobId);

      answer.next(twoOfThree);

      await vi.waitFor(() =>
        expect(message).toHaveBeenCalledExactlyOnceWith(
          '2 of 3 images are in the Media Library. Blocked by the filter',
          'Show',
          { duration: 10_000 }
        )
      );
    });
  });

  describe('Active Jobs Tracking', () => {
    it('should remove from activeJobs when completed', async () => {
      service.startGeneration('user/project', createMockRequest());
      await flushPromises();
      await flushPromises();

      expect(service.activeJobs()).toHaveLength(0);
    });
  });

  describe('Streaming Generation', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it.each(['openai', 'comfyui'])(
      'should use streaming path for %s provider',
      providerType => {
        const jobId = service.startGeneration(
          'user/project',
          createMockRequest(),
          { providerType }
        );

        const job = service.getJob(jobId);
        expect(job?.isStreaming).toBe(true);
      }
    );

    it('should NOT use streaming path for other providers', () => {
      const jobId = service.startGeneration(
        'user/project',
        createMockRequest(),
        { providerType: 'openrouter' }
      );

      const job = service.getJob(jobId);
      expect(job?.isStreaming).toBe(false);
    });

    it('should update partialImageUrl when partial_image events arrive', async () => {
      let stream!: ReadableStreamDefaultController<Uint8Array>;
      const send = (event: string, data: object) =>
        stream.enqueue(
          new TextEncoder().encode(
            `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
          )
        );
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        body: new ReadableStream<Uint8Array>({
          start: controller => {
            stream = controller;
          },
        }),
      } as unknown as Response);

      const jobId = service.startGeneration(
        'user/project',
        createMockRequest(),
        { providerType: 'openai' }
      );

      for (const [index, image] of ['partial-1', 'partial-2'].entries()) {
        send('partial_image', {
          type: 'partial_image',
          b64Json: btoa(image),
          partialImageIndex: index,
        });
        await flushPromises();
        expect(service.getJob(jobId)?.partialImageUrl).toBe(
          `data:image/png;base64,${btoa(image)}`
        );
      }

      send('completed', { type: 'completed', result: createMockResponse() });
      await flushPromises();

      const job = service.getJob(jobId);
      expect(job?.status).toBe('completed');
      // partialImageUrl should be cleared on completion
      expect(job?.partialImageUrl).toBeUndefined();
    });

    it('should transition to completed after completed event', async () => {
      const completedResult = createMockResponse();
      mockFetchResponse([
        {
          event: 'completed',
          data: { type: 'completed', result: completedResult },
        },
      ]);

      const jobId = service.startGeneration(
        'user/project',
        createMockRequest(),
        { providerType: 'openai' }
      );

      await flushPromises();
      await flushPromises();
      await flushPromises();

      const job = service.getJob(jobId);
      expect(job?.status).toBe('completed');
      expect(job?.images).toHaveLength(1);
    });

    it('should handle error events from stream', async () => {
      mockFetchResponse([
        {
          event: 'error',
          data: { type: 'error', error: 'Provider quota exceeded' },
        },
      ]);

      const jobId = service.startGeneration(
        'user/project',
        createMockRequest(),
        { providerType: 'openai' }
      );

      await flushPromises();
      await flushPromises();

      const job = service.getJob(jobId);
      expect(job?.status).toBe('failed');
      expect(job?.error).toBe('Provider quota exceeded');
    });

    it('should handle non-200 fetch response', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        status: 500,
        body: null,
        json: () => Promise.resolve({ error: 'Internal error' }),
      } as unknown as Response);

      const jobId = service.startGeneration(
        'user/project',
        createMockRequest(),
        { providerType: 'openai' }
      );

      await flushPromises();
      await flushPromises();

      const job = service.getJob(jobId);
      expect(job?.status).toBe('failed');
      expect(job?.error).toBe('Internal error');
    });

    it('should handle stream ending without completed event', async () => {
      // Stream has only a partial event then closes — no completed event
      mockFetchResponse([
        {
          event: 'partial_image',
          data: {
            type: 'partial_image',
            b64Json: btoa('partial'),
            partialImageIndex: 0,
          },
        },
      ]);

      const jobId = service.startGeneration(
        'user/project',
        createMockRequest(),
        { providerType: 'openai' }
      );

      await flushPromises();
      await flushPromises();
      await flushPromises();

      const job = service.getJob(jobId);
      expect(job?.status).toBe('failed');
      expect(job?.error).toBe('Stream ended unexpectedly');
    });

    it('should handle fetch throwing an error', async () => {
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(
        new Error('Network error')
      );

      const jobId = service.startGeneration(
        'user/project',
        createMockRequest(),
        { providerType: 'openai' }
      );

      await flushPromises();
      await flushPromises();

      const job = service.getJob(jobId);
      expect(job?.status).toBe('failed');
      expect(job?.error).toBe('Network error');
    });

    it('should stream from the configured server, not the build-time apiUrl', async () => {
      vi.spyOn(
        TestBed.inject(StorageContextService),
        'getApiBaseUrl'
      ).mockReturnValue('https://my-server.example');
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        body: createSSEStream([
          {
            event: 'completed',
            data: { type: 'completed', result: createMockResponse() },
          },
        ]),
      } as unknown as Response);

      service.startGeneration('user/project', createMockRequest(), {
        providerType: 'openai',
      });
      await flushPromises();

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://my-server.example/api/v1/ai/image/generate-stream',
        expect.anything()
      );
    });

    it('should include auth headers in fetch request', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        body: createSSEStream([
          {
            event: 'completed',
            data: { type: 'completed', result: createMockResponse() },
          },
        ]),
      } as unknown as Response);

      service.startGeneration('user/project', createMockRequest(), {
        providerType: 'openai',
      });

      await flushPromises();

      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/ai/image/generate-stream'),
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer mock-token',
          }),
        })
      );
      // The token is looked up for the URL the request goes to
      expect(mockAuthTokenService.getTokenForUrl).toHaveBeenCalledWith(
        fetchSpy.mock.calls[0][0]
      );
    });

    it('should leave out the token when the URL is not on the active server', async () => {
      mockAuthTokenService.getTokenForUrl.mockReturnValue(null);
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        body: createSSEStream([
          {
            event: 'completed',
            data: { type: 'completed', result: createMockResponse() },
          },
        ]),
      } as unknown as Response);

      service.startGeneration('user/project', createMockRequest(), {
        providerType: 'openai',
      });
      await flushPromises();

      const init = fetchSpy.mock.calls[0][1] as RequestInit;
      expect(init.headers).not.toHaveProperty('Authorization');
    });

    it('should handle CRLF-separated SSE events', async () => {
      // Build a custom stream using \r\n\r\n separators instead of \n\n
      const encoder = new TextEncoder();
      const completedResult = createMockResponse();
      const eventData = JSON.stringify({
        type: 'completed',
        result: completedResult,
      });
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const chunk = `event: completed\r\ndata: ${eventData}\r\n\r\n`;
          controller.enqueue(encoder.encode(chunk));
          controller.close();
        },
      });

      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        body,
      } as unknown as Response);

      const jobId = service.startGeneration(
        'user/project',
        createMockRequest(),
        { providerType: 'openai' }
      );

      await flushPromises();
      await flushPromises();
      await flushPromises();

      const job = service.getJob(jobId);
      expect(job?.status).toBe('completed');
      expect(job?.images).toHaveLength(1);
    });

    it('should fail streaming job when completed event has text-only response', async () => {
      const textOnlyResult: ImageGenerateResponse = {
        data: [{ textContent: 'I cannot generate this image.', index: 0 }],
        model: 'gpt-image-1',
        provider: 'openai' as ImageProviderType,
        created: Date.now(),
        request: { prompt: 'A test image' },
        textContent: 'I cannot generate this image.',
      };

      mockFetchResponse([
        {
          event: 'completed',
          data: { type: 'completed', result: textOnlyResult },
        },
      ]);

      const jobId = service.startGeneration(
        'user/project',
        createMockRequest(),
        { providerType: 'openai' }
      );

      await flushPromises();
      await flushPromises();
      await flushPromises();

      const job = service.getJob(jobId);
      expect(job?.status).toBe('failed');
    });
  });

  describe('saveGeneratedImages mimeType handling', () => {
    it.each([
      ['png', undefined, 'image/png'],
      ['jpg', 'image/jpeg', 'image/jpeg'],
      ['webp', 'image/webp', 'image/webp'],
    ])(
      'should save with %s extension when mimeType is %s',
      async (extension, mimeType, blobType) => {
        mockAiImageService.generateImage.mockReturnValue(
          of({
            ...createMockResponse(),
            data: [{ b64Json: btoa('image-data'), mimeType, index: 0 }],
          } as ImageGenerateResponse) as unknown as Observable<never>
        );

        service.startGeneration('user/project', createMockRequest());
        await flushPromises();
        await flushPromises();

        const [projectKey, , blob, filename] =
          mockOfflineStorage.saveMedia.mock.calls[0];
        expect(projectKey).toBe('user/project');
        expect(blob.type).toBe(blobType);
        expect(filename).toMatch(new RegExp(`\\.${extension}$`));
      }
    );

    it('should use blob.type when fetching from URL', async () => {
      const mockBlob = new Blob(['url-image-data'], { type: 'image/webp' });
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        blob: () => Promise.resolve(mockBlob),
      } as unknown as Response);

      const response: ImageGenerateResponse = {
        data: [{ url: 'https://example.com/image.webp', index: 0 }],
        model: 'gpt-image-1',
        provider: 'openai' as ImageProviderType,
        created: Date.now(),
        request: { prompt: 'A test image' },
      };
      mockAiImageService.generateImage.mockReturnValue(
        of(response) as unknown as Observable<never>
      );

      service.startGeneration('user/project', createMockRequest());
      await flushPromises();
      await flushPromises();

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'https://example.com/image.webp'
      );
      expect(mockOfflineStorage.saveMedia).toHaveBeenCalledWith(
        'user/project',
        expect.any(String),
        expect.any(Blob),
        expect.stringMatching(/\.webp$/),
        expect.any(Object)
      );
    });

    it('should handle saveMedia failure gracefully', async () => {
      mockOfflineStorage.saveMedia.mockRejectedValue(
        new Error('IndexedDB full')
      );

      service.startGeneration('user/project', createMockRequest());
      await flushPromises();
      await flushPromises();

      const job = service.jobs()[0];
      // Job should complete even if individual saves fail
      expect(job.status).toBe('completed');
    });
  });
});
