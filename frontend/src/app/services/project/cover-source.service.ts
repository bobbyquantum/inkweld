import {
  computed,
  DestroyRef,
  effect,
  inject,
  Injectable,
  signal,
  untracked,
} from '@angular/core';
import { canvasObjectsShown } from '@inkweld/canvas';
import { type CanvasFrame, LIGHT_PAGE } from '@models/canvas.model';
import {
  type CanvasContents,
  canvasMetadataKey,
  parseCanvasContents,
  parseCanvasId,
} from '@models/canvas-edit';
import {
  type CoverSource,
  coverSourceFrame,
  coverSourceHash,
  isCoverSourceFrame,
} from '@models/cover-source';
import { clampPixelRatio } from '@services/canvas/canvas-raster';
import { CanvasRasterizerService } from '@services/canvas/canvas-rasterizer.service';
import { LoggerService } from '@services/core/logger.service';
import { MediaSyncService } from '@services/local/media-sync.service';

import { ProjectService } from './project.service';
import { ProjectStateService } from './project-state.service';

/**
 * Idle time after the last canvas edit before the cover is re-rendered and
 * uploaded. Every upload replaces the cover file on the server (the URL is
 * cached immutably, so a new filename is minted each time), so this is
 * deliberately long enough to cover a burst of edits.
 */
export const COVER_RENDER_IDLE_MS = 15_000;

/** Delay before a staleness re-render on project open, letting media sync land. */
const STALE_CHECK_DELAY_MS = 2_000;

/** Target long edge of the cover raster; the server fits into 1600×2560. */
const COVER_TARGET_WIDTH_PX = 1600;

/**
 * Cover renders are JPEG: no alpha, and far smaller than a painted PNG. The
 * page colour comes from the canvas; white is only the fallback for a canvas
 * seeded without one, since JPEG needs something under the artwork.
 */
const COVER_RASTER = {
  mimeType: 'image/jpeg',
  quality: 0.92,
} as const;

export type CoverSourceStatus = 'idle' | 'pending' | 'rendering' | 'error';

/** `lastError` when an image of the cover is not on this device. */
export const COVER_IMAGE_MISSING = 'image-missing';

interface RenderOptions {
  /** Render even if the stored cover is up to date. */
  force?: boolean;
  /** Store the result even then. */
  store?: boolean;
}

/** A frame and the canvas contents it belongs to, ready to render. */
interface RenderInput {
  source: CoverSource;
  contents: CanvasContents;
  frame: CanvasFrame;
  hash: string;
}

/**
 * Keeps the project cover raster in step with the canvas frame it is linked
 * to (`projectMeta.coverSource`).
 *
 * Three triggers regenerate the raster:
 * - local canvas edits, debounced ({@link COVER_RENDER_IDLE_MS}) and flushed
 *   when the canvas tab closes;
 * - project open, when the stored hash no longer matches the canvas (the app
 *   was closed before it could render an edit, an agent edited the canvas on
 *   the server, or an archive was imported). Only on the owner's devices, as
 *   the server takes covers from nobody else. The project page starts this
 *   service for it;
 * - publish/export, which always renders fresh via {@link freshCoverBlob}.
 *
 * A cover with an image that is not on this device is never stored: a coloured
 * box would stand in its place.
 *
 * The raster is uploaded through the normal cover pipeline, so every
 * consumer of `coverMediaId` (home cards, other devices, EPUB, website) keeps
 * working unchanged, in both local and server mode.
 */
@Injectable({ providedIn: 'root' })
export class CoverSourceService {
  private readonly projectState = inject(ProjectStateService);
  private readonly projectService = inject(ProjectService);
  private readonly rasterizer = inject(CanvasRasterizerService);
  private readonly mediaSync = inject(MediaSyncService);
  private readonly logger = inject(LoggerService);
  private readonly destroyRef = inject(DestroyRef);

  /** How far the last render got, and on which visit to a project. */
  private readonly progress = signal<{
    visit: number;
    status: CoverSourceStatus;
    error: string | null;
  }>({ visit: 0, status: 'idle', error: null });
  /** The same, or null when it is about a project that was left. */
  private readonly ownProgress = computed(() => {
    const progress = this.progress();
    return progress.visit === this.projectState.connectionSession()
      ? progress
      : null;
  });

  /** What the render pipeline is doing, for the frames panel and dialog. */
  readonly status = computed(() => this.ownProgress()?.status ?? 'idle');
  /** Why the last render failed, when `status` is `error`. */
  readonly lastError = computed(() => this.ownProgress()?.error ?? null);

  /** The linked source, mirrored from project state. */
  readonly source = this.projectState.coverSource;

  /** Whether the source's canvas element exists in the loaded project. */
  private readonly sourceElementPresent = computed(() => {
    const source = this.source();
    if (!source) return false;
    const { elementId } = parseCanvasId(source.elementId);
    return this.projectState.elements().some(e => e.id === elementId);
  });

  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private staleTimer: ReturnType<typeof setTimeout> | null = null;
  /** Latest contents seen from the open canvas tab, awaiting the debounce. */
  private pendingContents: { visit: number; contents: CanvasContents } | null =
    null;
  /**
   * Visit and hash most recently attempted, so a failing render doesn't loop.
   * Opening the project again gives it another try.
   */
  private lastAttempt: string | null = null;
  private inFlight: { visit: number; run: Promise<Blob | null> } | null = null;
  /** The upload of each project that has to end before its next one starts. */
  private readonly uploads = new Map<string, Promise<void>>();

  constructor() {
    // Staleness check: whenever the link, the element's presence or the
    // local media cache changes, compare the stored hash with the canvas.
    effect(() => {
      const source = this.source();
      const present = this.sourceElementPresent();
      const isOwner = this.projectState.isOwner();
      this.mediaSync.mediaSyncVersion();
      untracked(() => {
        if (!source || !present || !isOwner) {
          this.clearStaleTimer();
          return;
        }
        this.scheduleStaleCheck();
      });
    });

    this.destroyRef.onDestroy(() => {
      this.clearDebounce();
      this.clearStaleTimer();
    });
  }

  // ── Linking ──────────────────────────────────────────────────────────────

  /** Whether `frameId` on `elementId` is the live cover frame. */
  isCoverFrame(elementId: string, frameId: string): boolean {
    return isCoverSourceFrame(this.source(), elementId, frameId);
  }

  /**
   * Make a frame the live cover. Renders straight away (through the debounce
   * bypass) so the user sees the result rather than waiting out the idle
   * period.
   */
  async link(elementId: string, frameId: string): Promise<boolean> {
    this.clearDebounce();
    this.lastAttempt = null;
    this.projectState.setCoverSource({ type: 'canvas', elementId, frameId });
    const blob = await this.renderCurrent({ force: true });
    return blob !== null;
  }

  /** Stop generating the cover from the canvas. The last raster stays. */
  unlink(): void {
    this.clearDebounce();
    this.clearStaleTimer();
    this.pendingContents = null;
    this.show('idle');
    this.projectState.setCoverSource(undefined);
  }

  // ── Triggers ─────────────────────────────────────────────────────────────

  /**
   * Called by the canvas service after each local edit. Ignored unless the
   * edited canvas is the cover's source; otherwise schedules a debounced
   * render when the frame's rendered inputs changed.
   */
  notifyCanvasChanged(elementId: string, contents: CanvasContents): void {
    const source = this.source();
    if (source?.elementId !== elementId) return;

    const frame = coverSourceFrame(source, contents);
    if (!frame) {
      // The cover frame was deleted from under us.
      this.unlink();
      return;
    }

    const hash = coverSourceHash(contents, frame);
    if (this.isUpToDate(source, contents, hash)) {
      this.clearDebounce();
      this.pendingContents = null;
      if (this.status() === 'pending') this.show('idle');
      return;
    }

    const visit = this.projectState.connectionSession();
    this.pendingContents = { visit, contents };
    this.show('pending');
    this.clearDebounce();
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.renderCurrent();
    }, COVER_RENDER_IDLE_MS);
  }

  /** Render now if an edit is waiting on the debounce (canvas tab closing). */
  async flush(): Promise<void> {
    if (!this.debounceTimer && !this.pendingContents) return;
    this.clearDebounce();
    await this.renderCurrent();
  }

  /**
   * A freshly rendered cover for publishing, or null when the cover is not
   * canvas-linked or can't be rendered here (callers fall back to the stored
   * image; {@link lastError} is set if that one is out of date). Also refreshes
   * the stored raster when it was stale.
   */
  freshCoverBlob(): Promise<Blob | null> {
    if (!this.source()) return Promise.resolve(null);
    return this.renderCurrent({ force: true });
  }

  /**
   * Render the cover now and store it, even over one that seems to be up to
   * date. Resolves to it, or to null when it could not be rendered.
   */
  async redraw(): Promise<Blob | null> {
    if (!this.source()) return null;
    // It may have started before the last change, or store nothing.
    const { visit, run } = this.inFlight ?? {};
    if (visit === this.projectState.connectionSession()) await run;
    return this.renderCurrent({ force: true, store: true });
  }

  // ── Rendering ────────────────────────────────────────────────────────────

  /**
   * Render the linked frame when the stored cover is out of date (or `force`),
   * and upload it as the project cover when it was (or `store`). Resolves to
   * the rendered blob, or null when nothing could be rendered.
   */
  private renderCurrent(options: RenderOptions = {}): Promise<Blob | null> {
    // A run of the project that was open before has its picture, not this one's.
    const visit = this.projectState.connectionSession();
    if (this.inFlight?.visit === visit) return this.inFlight.run;
    const run = this.doRender(options, visit).finally(() => {
      if (this.inFlight?.run === run) this.inFlight = null;
    });
    this.inFlight = { visit, run };
    return run;
  }

  /**
   * What to draw, and whether the stored cover already shows it. Null when
   * there is nothing to draw, or no need to.
   */
  private nextRender(
    visit: number,
    force?: boolean
  ): { input: RenderInput; upToDate: boolean } | null {
    const input = this.resolveInput(visit);
    this.pendingContents = null;
    if (!input) {
      this.show('idle');
      return null;
    }

    const upToDate = this.isUpToDate(input.source, input.contents, input.hash);
    if (upToDate && !force) {
      this.show('idle');
      return null;
    }
    const attempt = `${visit}:${input.hash}`;
    if (!force && this.lastAttempt === attempt) {
      // Already tried (and failed) this exact state; don't hammer.
      return null;
    }
    this.lastAttempt = attempt;

    // Nothing visible yet (a freshly created cover canvas): keep whatever
    // cover the project has rather than replacing it with a blank page.
    const hasContent = input.contents.objects.some(o => o.visible);
    if (!hasContent) {
      this.show('idle');
      return null;
    }
    return { input, upToDate };
  }

  private async doRender(
    { force, store }: RenderOptions,
    visit: number
  ): Promise<Blob | null> {
    const pending = this.nextRender(visit, force);
    if (!pending) return null;
    const { input, upToDate } = pending;

    this.show('rendering');
    const mediaVersion = this.mediaSync.mediaSyncVersion();
    let missing: string[] = [];
    try {
      const pixelRatio = clampPixelRatio(
        input.frame,
        Math.max(1, Math.min(3, COVER_TARGET_WIDTH_PX / input.frame.width))
      );
      const blob = await this.rasterizer.renderRegion(
        input.contents,
        input.frame,
        {
          ...COVER_RASTER,
          background: input.contents.background ?? LIGHT_PAGE.background,
          pixelRatio,
        },
        { onFailedImages: ids => (missing = ids) }
      );
      if (!blob) {
        this.show('error', 'render-failed', visit);
        return null;
      }
      const shown = canvasObjectsShown(input.contents, input.frame);
      if (shown.some(({ id }) => missing.includes(id))) {
        // Worth another try once more images have arrived, or if some have.
        this.lastAttempt = null;
        if (this.mediaSync.mediaSyncVersion() !== mediaVersion) {
          this.scheduleStaleCheck();
        }
        if (upToDate && !store) this.show('idle', null, visit);
        else this.show('error', COVER_IMAGE_MISSING, visit);
        return null;
      }

      // Don't overwrite a cover that is no longer ours.
      if (!this.isStillLinked(input.source, visit)) {
        this.show('idle', null, visit);
        return blob;
      }

      // The server takes covers from the owner only; from anybody else the id
      // of a picture that no other device can get would be stored. Without a
      // connection the new id could not be stored, and the upload deletes the
      // picture that the stored one stands for.
      if (
        (store || !upToDate) &&
        this.projectState.isOwner() &&
        this.projectState.openProjectKey()
      ) {
        await this.upload(blob, input, visit);
      }
      this.show('idle', null, visit);
      return blob;
    } catch (error) {
      this.logger.warn('CoverSource', 'Cover render failed', error);
      this.show(
        'error',
        error instanceof Error ? error.message : 'render-failed',
        visit
      );
      return null;
    }
  }

  private async upload(
    blob: Blob,
    input: RenderInput,
    visit: number
  ): Promise<void> {
    const project = this.projectState.project();
    if (!project) throw new Error('No project loaded');

    // Each upload replaces the picture on the server. One from an earlier visit
    // to this project that is still running must not arrive after this one.
    const projectKey = `${project.username}/${project.slug}`;
    await this.uploads.get(projectKey);
    if (!this.isStillLinked(input.source, visit)) return;

    const replacedId = this.projectState.coverMediaId();
    const uploading = this.projectService.uploadProjectCover(
      project.username,
      project.slug,
      blob
    );
    const ended = uploading.then(
      () => undefined,
      () => undefined
    );
    this.uploads.set(projectKey, ended);
    const filename = await uploading;
    // The project was left during the upload. It catches up when it is opened
    // again, as its stored hash is still the old one.
    if (this.projectState.connectionSession() !== visit) return;
    const coverMediaId = filename.replace(/\.[^.]+$/, '');
    if (!this.isStillLinked(input.source, visit)) {
      // The link was removed or changed during the upload, and stays so. The
      // server has already replaced the picture, though, so its id has to be
      // stored, unless the user has chosen another one or none.
      if (this.projectState.coverMediaId() === replacedId) {
        this.projectState.setRenderedCover(coverMediaId, this.source());
      }
      return;
    }
    this.projectState.setRenderedCover(coverMediaId, {
      ...input.source,
      renderedHash: input.hash,
      drawnHash: input.hash,
      renderedAt: new Date().toISOString(),
    });
    this.logger.debug(
      'CoverSource',
      `Cover re-rendered from canvas ${input.source.elementId} (${coverMediaId})`
    );
  }

  /**
   * Whether the stored cover shows these contents. Earlier versions could draw a
   * background picture over the rest, or a box for an image that was not on the
   * device, so a cover of theirs with images is drawn again.
   */
  private isUpToDate(
    source: CoverSource,
    contents: CanvasContents,
    hash: string
  ): boolean {
    if (hash !== source.renderedHash) return false;
    if (hash === source.drawnHash) return true;
    return !contents.objects.some(o => o.visible && o.type === 'image');
  }

  /**
   * Whether the frame a render started from is still the live cover. The user
   * may have unlinked it, linked another one or left the project. An imported
   * copy of a project has the same ids, so the frame alone doesn't tell.
   */
  private isStillLinked(source: CoverSource, visit: number): boolean {
    return (
      this.projectState.connectionSession() === visit &&
      this.isCoverFrame(source.elementId, source.frameId)
    );
  }

  /**
   * Show how far a render is. The run of a project that was left has nothing to
   * say about the open one, which may be rendering its own cover by now.
   */
  private show(
    status: CoverSourceStatus,
    error: string | null = null,
    visit = this.projectState.connectionSession()
  ): void {
    if (visit !== this.projectState.connectionSession()) return;
    this.progress.set({ visit, status, error });
  }

  /** The current source with the contents and frame it points at. */
  private resolveInput(visit: number): RenderInput | null {
    const source = this.source();
    if (!source) return null;

    const pending = this.pendingContents;
    const contents =
      pending?.visit === visit
        ? pending.contents
        : this.readContents(source.elementId);
    if (!contents) return null;

    const frame = coverSourceFrame(source, contents);
    if (!frame) return null;

    return { source, contents, frame, hash: coverSourceHash(contents, frame) };
  }

  /**
   * A canvas's contents from the sync provider, falling back to the
   * `canvasConfig` metadata for canvases that have never been opened since
   * import.
   */
  private readContents(canvasId: string): CanvasContents | null {
    const synced = this.projectState.getCanvasContents(canvasId);
    if (synced && (synced.layers.length > 0 || synced.objects.length > 0)) {
      return synced;
    }
    const { elementId } = parseCanvasId(canvasId);
    const element = this.projectState.elements().find(e => e.id === elementId);
    return parseCanvasContents(
      element?.metadata?.[canvasMetadataKey(canvasId)]
    );
  }

  private scheduleStaleCheck(): void {
    this.clearStaleTimer();
    this.staleTimer = setTimeout(() => {
      this.staleTimer = null;
      // Edits in progress take precedence; they render on their own timer.
      if (this.debounceTimer) return;
      void this.renderCurrent();
    }, STALE_CHECK_DELAY_MS);
  }

  private clearDebounce(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private clearStaleTimer(): void {
    if (this.staleTimer) {
      clearTimeout(this.staleTimer);
      this.staleTimer = null;
    }
  }
}
