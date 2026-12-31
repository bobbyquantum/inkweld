import { computed, inject, Injectable, signal } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { firstResultSequential, mapSequential } from '@inkweld/async';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, timeout, TimeoutError } from 'rxjs';

import { AIImageGenerationService } from '../../../api-client/api/ai-image-generation.service';
import {
  type GeneratedImage,
  type ImageGenerateRequest,
  type ImageGenerateResponse,
} from '../../../api-client/model/models';
import { AuthTokenService } from '../auth/auth-token.service';
import { StorageContextService } from '../core/storage-context.service';
import {
  type GenerationMetadata,
  LocalStorageService,
} from '../local/local-storage.service';
import { MediaTagService } from '../media-tag/media-tag.service';
import { ProjectStateService } from '../project/project-state.service';
import { MediaAutoSyncService } from '../sync/media-auto-sync.service';

/**
 * SSE stream event shapes (matching backend ImageStreamEvent types)
 */
interface StreamPartialImageEvent {
  type: 'partial_image';
  b64Json: string;
  partialImageIndex: number;
}

interface StreamCompletedEvent {
  type: 'completed';
  result: ImageGenerateResponse;
}

interface StreamErrorEvent {
  type: 'error';
  error: string;
}

type StreamEvent =
  StreamPartialImageEvent | StreamCompletedEvent | StreamErrorEvent;

/**
 * Status of an image generation job
 */
export type GenerationJobStatus =
  'pending' | 'generating' | 'saving' | 'completed' | 'failed';

/**
 * How long to wait for images that don't arrive in a stream. The server gives
 * up on a slow provider after five minutes; whoever stops before that pays for
 * images that nobody gets.
 */
const RESPONSE_TIMEOUT_MS = 330_000;

/** How long a message about a job that no dialog shows stays */
const NOTICE_DURATION_MS = 10_000;

/** How the server begins the reason when a content filter stopped an image */
const MODERATION_BLOCKED = 'MODERATION_BLOCKED:';

/** A reason from the server without the mark, for people */
function plainReason(reason: string): string {
  return reason.replaceAll(MODERATION_BLOCKED, '').trim();
}

/** Whether images are still being made or stored */
export function isRunning(job: GenerationJob): boolean {
  return (
    job.status === 'pending' ||
    job.status === 'generating' ||
    job.status === 'saving'
  );
}

/** Whether a finished job has images that the media library doesn't have */
export function hasUnsavedImages(job: GenerationJob): boolean {
  return job.status === 'completed' && job.savedMediaIds.includes(null);
}

/** What came of a job that brought fewer images than were asked for */
export interface MissingImages {
  made: number;
  asked: number;
  /** Why the others are missing, empty when nobody said it */
  reason: string;
}

/** Undefined when a job has all its images, or isn't finished */
export function missingImages(job: GenerationJob): MissingImages | undefined {
  const asked = job.request.n ?? 1;
  const made = job.images.length;
  if (job.status !== 'completed' || made >= asked) return undefined;

  const missing = job.response?.data.find(
    image => !image.b64Json && !image.url && image.textContent
  );
  return { made, asked, reason: plainReason(missing?.textContent ?? '') };
}

/**
 * Represents an active or completed image generation job
 */
export interface GenerationJob {
  /** Unique job ID */
  id: string;
  /** Project key (username/slug) */
  projectKey: string;
  /** The generation request */
  request: ImageGenerateRequest;
  /** Current status */
  status: GenerationJobStatus;
  /** Progress message */
  message: string;
  /** Generated images (available after completion) */
  images: GeneratedImage[];
  /** API response (available after completion) */
  response?: ImageGenerateResponse;
  /** Error message if failed */
  error?: string;
  /** Timestamp when job was created */
  createdAt: Date;
  /** The media ID of each image, null for one that couldn't be stored */
  savedMediaIds: (string | null)[];
  /** Whether this is a cover generation - will auto-set as project cover */
  forCover?: boolean;
  /**
   * Base64 data URI of the latest partial image during streaming generation.
   * Updated progressively as intermediate renders arrive from the provider.
   */
  partialImageUrl?: string;
  /** Whether this job is using streaming generation */
  isStreaming?: boolean;
  /** Provider that the images were asked from */
  providerType?: string;
  /** Whether it goes on without a dialog, so that a message tells how it ends */
  isInBackground?: boolean;
}

/**
 * Options for starting a generation job
 */
export interface StartGenerationOptions {
  /** Whether this is for a project cover - will auto-upload first image as cover */
  forCover?: boolean;
  /** Provider type hint — used to choose streaming vs non-streaming path */
  providerType?: string;
}

/**
 * Service for managing image generation jobs that can run in the background.
 * Jobs persist even if the generation dialog is closed, and results are
 * automatically saved to the media library.
 */
@Injectable({
  providedIn: 'root',
})
export class ImageGenerationService {
  private readonly aiImageService = inject(AIImageGenerationService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly authTokenService = inject(AuthTokenService);
  private readonly mediaTagService = inject(MediaTagService);
  private readonly storageContext = inject(StorageContextService);
  private readonly projectState = inject(ProjectStateService);
  private readonly mediaAutoSync = inject(MediaAutoSyncService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);

  /** All active and recent generation jobs */
  readonly jobs = signal<GenerationJob[]>([]);

  /** Jobs that are currently in progress */
  readonly activeJobs = computed(() => this.jobs().filter(isRunning));

  /** Goes up when images were stored, for views that list the library */
  readonly savedCount = signal(0);

  /**
   * Providers whose jobs run over a stream: OpenAI for its partial images,
   * ComfyUI because a slow graphics card can take longer than one plain
   * request may last.
   */
  private static readonly STREAMING_PROVIDERS = new Set(['openai', 'comfyui']);

  /**
   * Start a new image generation job.
   * The job runs in the background and saves results to the media library.
   * For OpenAI provider, uses streaming to show partial image previews.
   *
   * @param projectKey - Project key (username/slug)
   * @param request - Generation request parameters
   * @param options - Additional options (e.g., forCover, provider hint)
   * @returns The job ID
   */
  startGeneration(
    projectKey: string,
    request: ImageGenerateRequest,
    options?: StartGenerationOptions
  ): string {
    const jobId = `gen-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

    // Determine if this provider supports streaming
    const providerType = options?.providerType;
    const useStreaming =
      !!providerType &&
      ImageGenerationService.STREAMING_PROVIDERS.has(providerType);

    const job: GenerationJob = {
      id: jobId,
      projectKey,
      request,
      status: 'pending',
      message: options?.forCover
        ? 'Starting cover generation...'
        : 'Starting generation...',
      images: [],
      createdAt: new Date(),
      savedMediaIds: [],
      forCover: options?.forCover,
      isStreaming: useStreaming,
      providerType,
    };

    // Add to jobs list
    this.jobs.update(jobs => [job, ...jobs]);

    // Start generation in background (don't await)
    if (useStreaming) {
      void this.runStreamingGeneration(jobId);
    } else {
      void this.runGeneration(jobId);
    }

    return jobId;
  }

  /**
   * Get a specific job by ID
   */
  getJob(jobId: string): GenerationJob | undefined {
    return this.jobs().find(j => j.id === jobId);
  }

  /**
   * Get all jobs for a specific project
   */
  getProjectJobs(projectKey: string): GenerationJob[] {
    return this.jobs().filter(j => j.projectKey === projectKey);
  }

  /**
   * Remove a specific job from the list (only if not in progress)
   */
  removeJob(jobId: string): boolean {
    const job = this.getJob(jobId);
    if (!job || isRunning(job)) return false;

    this.jobs.update(jobs => jobs.filter(j => j.id !== jobId));
    return true;
  }

  /**
   * The dialog that showed a job is gone. A job that is still running goes on
   * in the background. One whose images are all in the library isn't needed
   * any more, and it would keep them in memory until the page is reloaded. The
   * others stay in the list: the library shows them, with a way to try again.
   */
  release(jobId: string): void {
    const job = this.getJob(jobId);
    if (!job) return;

    if (isRunning(job)) {
      this.updateJob(jobId, { isInBackground: true });
    } else if (job.status === 'completed' && !hasUnsavedImages(job)) {
      this.removeJob(jobId);
    }
  }

  /**
   * Try again to store the images that the media library doesn't have.
   */
  async saveAgain(jobId: string): Promise<void> {
    const job = this.getJob(jobId);
    if (!job || !hasUnsavedImages(job)) return;
    await this.saveImages(jobId);
    this.release(jobId);
  }

  /**
   * Run the generation process for a job
   */
  private async runGeneration(jobId: string): Promise<void> {
    this.updateJob(jobId, {
      status: 'generating',
      message: 'Generating images...',
    });

    try {
      const job = this.getJob(jobId);
      if (!job) return;

      const response = await this.requestImageGeneration(job.request);
      await this.completeJob(jobId, response);
    } catch (err) {
      console.error('Generation failed:', err);
      this.failJob(jobId, this.readFailure(err));
    }
  }

  private requestImageGeneration(
    request: ImageGenerateRequest
  ): Promise<ImageGenerateResponse> {
    return firstValueFrom(
      this.aiImageService
        .generateImage(request)
        .pipe(timeout(RESPONSE_TIMEOUT_MS))
    );
  }

  private getTextOnlyResponseError(response: ImageGenerateResponse): string {
    const textContent =
      response.textContent ??
      response.data.find(image => image.textContent)?.textContent ??
      'The model returned no image data.';
    if (textContent.startsWith(MODERATION_BLOCKED)) return textContent;

    const prefix = this.isGenerationRefusal(textContent)
      ? 'Image generation was refused'
      : 'The model returned text instead of an image';
    return `${prefix}: ${textContent}`;
  }

  private isGenerationRefusal(textContent: string): boolean {
    const lowerContent = textContent.toLowerCase();
    return [
      'cannot',
      "can't",
      'unable',
      'sorry',
      'policy',
      'inappropriate',
      'violat',
    ].some(keyword => lowerContent.includes(keyword));
  }

  /**
   * Store what the server sent, or say why there is nothing to store.
   */
  private async completeJob(
    jobId: string,
    response: ImageGenerateResponse
  ): Promise<void> {
    // Some models send a text beside the images, or in place of them
    const images = response.data.filter(image => image.b64Json || image.url);
    this.updateJob(jobId, {
      images,
      response,
      partialImageUrl: undefined,
      savedMediaIds: images.map(() => null),
    });
    if (images.length === 0) {
      this.failJob(jobId, this.getTextOnlyResponseError(response));
      return;
    }

    await this.saveImages(jobId);
    this.announceEnd(jobId);
  }

  private failJob(jobId: string, reason: string): void {
    this.updateJob(jobId, {
      status: 'failed',
      message: reason.includes(MODERATION_BLOCKED)
        ? 'Content blocked'
        : 'Generation failed',
      error: plainReason(reason),
      partialImageUrl: undefined,
    });
    this.announceEnd(jobId);
  }

  /**
   * Say how a job ended that no dialog shows, and let go of it when its images
   * are in the library.
   */
  private announceEnd(jobId: string): void {
    const job = this.getJob(jobId);
    if (!job?.isInBackground) return;

    this.snackBar
      .open(
        this.describeEnd(job),
        this.transloco.translate('media.background.show'),
        { duration: NOTICE_DURATION_MS }
      )
      .onAction()
      .subscribe(() => {
        void this.router.navigateByUrl(`/${job.projectKey}/media`);
      });
    this.release(jobId);
  }

  private describeEnd(job: GenerationJob): string {
    if (job.status === 'failed') {
      return this.transloco.translate('media.background.failed', {
        reason: job.error,
      });
    }
    if (hasUnsavedImages(job)) {
      return this.transloco.translate('media.background.notSaved');
    }
    const missing = missingImages(job);
    if (missing) {
      return this.transloco.translate('media.background.someReady', {
        ...missing,
      });
    }
    return this.transloco.translate(
      job.images.length === 1
        ? 'media.background.imageReady'
        : 'media.background.imagesReady'
    );
  }

  private getCompletionMessage(
    forCover: boolean | undefined,
    imageCount: number
  ): string {
    if (forCover) {
      return 'Image saved to library. Crop to set as cover.';
    }

    return `Generated ${imageCount} ${imageCount === 1 ? 'image' : 'images'}`;
  }

  private readFailure(err: unknown): string {
    let errorMessage = 'Generation failed';

    if (err instanceof TimeoutError) {
      errorMessage =
        'Image generation timed out. The model may be overloaded — please try again.';
    } else if (err instanceof Error) {
      errorMessage = err.message;
    }

    if (err !== null && typeof err === 'object' && 'error' in err) {
      const errorBody = err.error;

      if (typeof errorBody === 'string') {
        errorMessage = errorBody;
      } else if (typeof errorBody === 'object' && errorBody !== null) {
        const structuredError = errorBody as Record<string, unknown>;
        if (typeof structuredError['error'] === 'string') {
          errorMessage = structuredError['error'];
        } else if (typeof structuredError['message'] === 'string') {
          errorMessage = structuredError['message'];
        }
      }
    }

    return errorMessage;
  }

  /**
   * Run streaming generation using SSE (Server-Sent Events).
   * Shows partial images progressively as the provider generates them.
   */
  private async runStreamingGeneration(jobId: string): Promise<void> {
    this.updateJob(jobId, {
      status: 'generating',
      message: 'Generating image (streaming)...',
    });

    try {
      const job = this.getJob(jobId);
      if (!job) return;

      const response = await this.openStreamingResponse(job.request);

      if (!response.ok) {
        this.failJob(jobId, await this.getStreamingErrorMessage(response));
        return;
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error('Response body is not readable');
      }

      const streamCompleted = await this.processStream(jobId, reader);
      if (!streamCompleted) {
        this.failJob(jobId, 'Stream ended unexpectedly');
      }
    } catch (err) {
      console.error('Streaming generation failed:', err);
      this.failJob(
        jobId,
        err instanceof Error ? err.message : 'Streaming generation failed'
      );
    }
  }

  private createStreamingHeaders(url: string): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    };

    const token = this.authTokenService.getTokenForUrl(url);
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    return headers;
  }

  private openStreamingResponse(
    request: ImageGenerateRequest
  ): Promise<Response> {
    const url = `${this.storageContext.getApiBaseUrl()}/api/v1/ai/image/generate-stream`;
    return fetch(url, {
      method: 'POST',
      headers: this.createStreamingHeaders(url),
      body: JSON.stringify(request),
      credentials: 'include',
    });
  }

  private async getStreamingErrorMessage(response: Response): Promise<string> {
    const errorBody = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;

    return errorBody?.error || `Server error: ${response.status}`;
  }

  private processStream(
    jobId: string,
    reader: ReadableStreamDefaultReader<Uint8Array>
  ): Promise<boolean> {
    const decoder = new TextDecoder();
    let buffer = '';

    // Reading a stream is inherently sequential: each chunk is only available
    // after the previous one, and event order must be preserved.
    const readNext = async (): Promise<boolean> => {
      const { done, value } = await reader.read();

      if (done) {
        buffer += decoder.decode();
        return this.processRemainingBuffer(jobId, buffer);
      }

      buffer += decoder.decode(value, { stream: true });
      const { eventBlocks, remainingBuffer } = this.extractEventBlocks(buffer);
      buffer = remainingBuffer;

      const terminated = await this.processEventBlocks(jobId, eventBlocks);
      if (terminated) {
        return true;
      }
      return readNext();
    };
    return readNext();
  }

  private processRemainingBuffer(
    jobId: string,
    buffer: string
  ): Promise<boolean> {
    if (!buffer.trim()) {
      return Promise.resolve(false);
    }
    const { eventBlocks } = this.extractEventBlocks(buffer);
    return this.processEventBlocks(jobId, eventBlocks);
  }

  private async processEventBlocks(
    jobId: string,
    eventBlocks: string[]
  ): Promise<boolean> {
    // Sequential: events are handled in order, up to the first terminal one.
    const terminal = await firstResultSequential(eventBlocks, async block =>
      (await this.handleStreamEventBlock(jobId, block)) ? true : undefined
    );
    return terminal === true;
  }

  private extractEventBlocks(buffer: string): {
    eventBlocks: string[];
    remainingBuffer: string;
  } {
    // Split on standard SSE blank-line variants
    const eventBlocks = buffer.split(/\r\n\r\n|\n\n|\r\r/);
    const remainingBuffer = eventBlocks.pop() || '';
    return { eventBlocks, remainingBuffer };
  }

  private handleStreamEventBlock(
    jobId: string,
    eventBlock: string
  ): Promise<boolean> {
    if (!eventBlock.trim()) {
      return Promise.resolve(false);
    }

    try {
      const parsedEvent = this.parseStreamEventBlock(eventBlock);
      if (!parsedEvent) {
        return Promise.resolve(false);
      }

      return this.handleParsedStreamEvent(jobId, parsedEvent);
    } catch {
      return Promise.resolve(false);
    }
  }

  private parseStreamEventBlock(eventBlock: string): {
    eventType: string;
    event: StreamEvent;
  } | null {
    let eventType = '';
    let eventData = '';

    for (const line of eventBlock.split('\n')) {
      if (line.startsWith('event: ')) {
        eventType = line.slice(7).trim();
      } else if (line.startsWith('data: ')) {
        eventData = line.slice(6);
      }
    }

    if (!eventType || !eventData) {
      return null;
    }

    return {
      eventType,
      event: JSON.parse(eventData) as StreamEvent,
    };
  }

  private async handleParsedStreamEvent(
    jobId: string,
    parsedEvent: { eventType: string; event: StreamEvent }
  ): Promise<boolean> {
    const { eventType, event } = parsedEvent;

    if (event.type === 'partial_image' && eventType === 'partial_image') {
      this.updatePartialImagePreview(jobId, event);
      return false;
    }

    if (event.type === 'completed' && eventType === 'completed') {
      await this.completeJob(jobId, event.result);
      return true;
    }

    if (event.type === 'error' && eventType === 'error') {
      this.failJob(jobId, event.error || 'Unknown streaming error');
      return true;
    }

    return false;
  }

  private updatePartialImagePreview(
    jobId: string,
    event: StreamPartialImageEvent
  ): void {
    this.updateJob(jobId, {
      partialImageUrl: `data:image/png;base64,${event.b64Json}`,
      message: `Rendering preview ${event.partialImageIndex + 1}...`,
    });
  }

  /**
   * Store the images of a job that the media library doesn't have yet.
   */
  private async saveImages(jobId: string): Promise<void> {
    this.updateJob(jobId, {
      status: 'saving',
      message: 'Saving to media library...',
    });
    const job = this.getJob(jobId);
    if (!job) return;

    // Sequential: each image is large, and they are listed in this order.
    const savedMediaIds = await mapSequential(
      job.images,
      async (image, index) =>
        job.savedMediaIds[index] ?? (await this.saveImage(job, image, index))
    );
    this.updateJob(jobId, {
      status: 'completed',
      message: this.getCompletionMessage(job.forCover, job.images.length),
      savedMediaIds,
    });

    const added = savedMediaIds
      .filter(id => id !== null)
      .filter(id => !job.savedMediaIds.includes(id));
    if (added.length === 0) return;
    this.savedCount.update(count => count + added.length);
    this.tagWithWorldbuildingElements(added, job);
    void this.mediaAutoSync.triggerSyncAfterUpload(job.projectKey);
  }

  /**
   * Tag saved media with the worldbuilding elements used during generation.
   */
  private tagWithWorldbuildingElements(
    mediaIds: string[],
    { projectKey, request }: GenerationJob
  ): void {
    // Another project may be open by now, and the tags would land in that one
    const open = this.projectState.project();
    if (`${open?.username}/${open?.slug}` !== projectKey) return;

    for (const mediaId of mediaIds) {
      for (const { elementId } of request.worldbuildingContext ?? []) {
        this.mediaTagService.addTag(mediaId, elementId);
      }
    }
  }

  /**
   * Save a generated image to IndexedDB with metadata
   *
   * @returns Its media ID, null when it couldn't be stored
   */
  private async saveImage(
    { projectKey, request, response }: GenerationJob,
    image: GeneratedImage,
    index: number
  ): Promise<string | null> {
    try {
      const blob = await this.loadImage(image);
      const timestamp = Date.now();
      const mediaId = `generated-${timestamp}-${index}`;
      const generation: GenerationMetadata = {
        prompt: request.prompt,
        model: response?.model ?? '',
        provider: response?.provider ?? '',
        size: request.size || '1024x1024',
        generatedAt: new Date(timestamp).toISOString(),
      };

      await this.localStorage.saveMedia(
        projectKey,
        mediaId,
        blob,
        `ai-generated-${timestamp}-${index}.${this.getExtensionForMimeType(blob.type)}`,
        generation
      );
      return mediaId;
    } catch (err) {
      console.error(`Failed to save image ${index}:`, err);
      return null;
    }
  }

  private async loadImage(image: GeneratedImage): Promise<Blob> {
    const mimeType = image.mimeType || 'image/png';
    if (image.b64Json) {
      const binaryString = atob(image.b64Json);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.codePointAt(i)!;
      }
      return new Blob([bytes], { type: mimeType });
    }
    if (!image.url) throw new Error('The image has no data');

    const response = await fetch(image.url);
    if (!response.ok) throw new Error(`The image answers ${response.status}`);
    const blob = await response.blob();
    return blob.type ? blob : new Blob([blob], { type: mimeType });
  }

  private getExtensionForMimeType(mimeType: string): string {
    switch (mimeType) {
      case 'image/jpeg':
        return 'jpg';
      case 'image/webp':
        return 'webp';
      default:
        return 'png';
    }
  }

  /**
   * Update a job's properties
   */
  private updateJob(jobId: string, updates: Partial<GenerationJob>): void {
    this.jobs.update(jobs =>
      jobs.map(j => (j.id === jobId ? { ...j, ...updates } : j))
    );
  }
}
