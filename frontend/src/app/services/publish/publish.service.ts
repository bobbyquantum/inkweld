/**
 * PublishService - Main orchestration service for publishing projects
 *
 * This service coordinates the full publishing workflow:
 * 1. Sync verification - ensure all documents are available locally
 * 2. Content generation - create the output file (EPUB, etc.)
 * 3. Persist - save the file locally and to server
 * 4. Download - optionally provide the file to the user
 *
 * Provides unified progress tracking across all phases with detailed
 * status updates for user feedback.
 */

import { effect, inject, Injectable, untracked } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import {
  BehaviorSubject,
  type Observable,
  skip,
  Subject,
  take,
  takeUntil,
} from 'rxjs';

import {
  PublishFormat,
  type PublishPlan,
  PublishPlanItemType,
  type PublishResult,
  type PublishStats,
} from '../../models/publish-plan';
import {
  type CreatePublishedFileRequest,
  getMimeTypeForFormat,
  type PublishedFile,
  SharePermission,
} from '../../models/published-file';
import { ProjectStateService } from '../project/project-state.service';
import { type BuiltNovel } from '../visual-novel/novel-build.service';
import { NovelExportService } from '../visual-novel/novel-export.service';
import { VisualNovelService } from '../visual-novel/visual-novel.service';
import { EpubGeneratorService, EpubPhase } from './epub-generator.service';
import { HtmlGeneratorService, HtmlPhase } from './html-generator.service';
import {
  HtmlSiteGeneratorService,
  HtmlSitePhase,
} from './html-site-generator.service';
import {
  MarkdownGeneratorService,
  MarkdownPhase,
} from './markdown-generator.service';
import { PdfGeneratorService, PdfPhase } from './pdf-generator.service';
import { ProjectSyncService, SyncPhase } from './project-sync.service';
import { PublishPlanService } from './publish-plan.service';
import { PublishedFilesService } from './published-files.service';
import { WorldbuildingPublishRendererService } from './worldbuilding-publish-renderer.service';

/**
 * Overall publishing phase
 */
export enum PublishingPhase {
  IDLE = 'idle',
  INITIALIZING = 'initializing',
  SYNCING = 'syncing',
  GENERATING = 'generating',
  FINALIZING = 'finalizing',
  COMPLETE = 'complete',
  ERROR = 'error',
  CANCELLED = 'cancelled',
}

/**
 * Unified progress for the entire publishing workflow
 */
export interface PublishingProgress {
  /** Current high-level phase */
  phase: PublishingPhase;

  /** Overall progress 0-100 */
  overallProgress: number;

  /** Human-readable status message */
  message: string;

  /** Optional detailed status */
  detail?: string;

  /** Current sub-phase details */
  subPhase?: {
    type: 'sync' | 'generate';
    phase: string; // SyncPhase, EpubPhase, PdfPhase, HtmlPhase, or MarkdownPhase
    progress: number;
    totalItems?: number;
    completedItems?: number;
    currentItem?: string;
  };

  /** Any errors that occurred */
  error?: string;

  /** Can the operation be cancelled? */
  cancellable: boolean;
}

/**
 * Options for the publish operation
 */
export interface PublishOptions {
  /** Skip sync verification (use with caution) */
  skipSync?: boolean;

  /** Force regeneration even if cached version exists */
  forceRegenerate?: boolean;

  /** Custom filename for the output (without extension) */
  filename?: string;

  /** Skip automatic download (useful when showing dialog) */
  skipDownload?: boolean;

  /** Auto-save the published file to storage */
  saveFile?: boolean;
}

/**
 * Result of a publish operation
 */
export interface PublishingResult {
  /** Whether the operation succeeded */
  success: boolean;

  /** The result data if successful */
  result?: PublishResult;

  /** The generated file blob */
  blob?: Blob;

  /**
   * Record of the finished file (if saveFile option was true). There may have
   * been no room for the file itself: see `PublishedFilesService.isKept`.
   */
  savedFile?: PublishedFile;

  /** What was left out of the output or could not be loaded for it. */
  warnings?: string[];

  /** Error message if failed */
  error?: string;

  /** Was the operation cancelled? */
  cancelled?: boolean;

  /** Statistics about the publish operation */
  stats?: PublishStats;

  /** Duration in milliseconds */
  duration?: number;
}

@Injectable({
  providedIn: 'root',
})
export class PublishService {
  private readonly publishPlanService = inject(PublishPlanService);
  private readonly projectSyncService = inject(ProjectSyncService);
  private readonly epubGenerator = inject(EpubGeneratorService);
  private readonly pdfGenerator = inject(PdfGeneratorService);
  private readonly htmlGenerator = inject(HtmlGeneratorService);
  private readonly htmlSiteGenerator = inject(HtmlSiteGeneratorService);
  private readonly markdownGenerator = inject(MarkdownGeneratorService);
  private readonly novels = inject(VisualNovelService);
  private readonly novelExport = inject(NovelExportService);
  private readonly publishedFilesService = inject(PublishedFilesService);
  private readonly projectState = inject(ProjectStateService);
  private readonly worldbuildingRenderer = inject(
    WorldbuildingPublishRendererService
  );
  private readonly transloco = inject(TranslocoService);

  // Progress tracking
  private readonly _progress$ = new BehaviorSubject<PublishingProgress>({
    phase: PublishingPhase.IDLE,
    overallProgress: 0,
    message: 'Ready to publish',
    cancellable: true,
  });

  /** Observable of publishing progress */
  readonly progress$ = this._progress$.asObservable();

  // Cancellation
  private readonly _cancel$ = new Subject<void>();
  /** A run is over. The next cancel is not for the generator it used. */
  private readonly _ended$ = new Subject<void>();
  private isPublishing = false;

  /** The project of the running publish, as it was when the run started. */
  private runProject: { key: string | null; hadElements: boolean } = {
    key: null,
    hadElements: false,
  };
  private projectClosed = false;

  constructor() {
    // Every step looks its chapters up in the project that is open. Once that
    // is another one the book would miss them and be stored in the wrong
    // place, so the run stops. Just leaving the project doesn't end it.
    effect(() => {
      const openKey = this.projectState.projectKey();
      const emptied = this.projectState.elements().length === 0;
      untracked(() => {
        const { key, hadElements } = this.runProject;
        // Being opened again counts too: the elements are gone until it is done.
        if (!this.isPublishing) return;
        if (openKey === key && !(hadElements && emptied)) return;
        this.projectClosed = true;
        this._cancel$.next();
      });
    });
  }

  /**
   * Get current progress state
   */
  get currentProgress(): PublishingProgress {
    return this._progress$.value;
  }

  /**
   * Check if publishing is in progress
   */
  get isActive(): boolean {
    return this.isPublishing;
  }

  /**
   * Publish a project using the specified plan
   *
   * This is the main entry point for publishing. It:
   * 1. Loads the plan configuration
   * 2. Syncs all required documents
   * 3. Generates the output file
   * 4. Triggers the download
   *
   * @param planId - The ID of the publish plan to use
   * @param options - Optional configuration
   * @returns Result of the publishing operation
   */
  async publish(
    planId: string,
    options: PublishOptions = {}
  ): Promise<PublishingResult> {
    if (this.isPublishing) {
      return {
        success: false,
        error: 'Another publish operation is already in progress',
      };
    }

    const startTime = Date.now();
    this.isPublishing = true;
    this.projectClosed = false;
    this.runProject = {
      key: this.projectState.projectKey(),
      hadElements: this.projectState.elements().length > 0,
    };
    this.worldbuildingRenderer.holdRelationships();

    try {
      // Initialize
      this.updateProgress({
        phase: PublishingPhase.INITIALIZING,
        overallProgress: 0,
        message: 'Loading publish plan...',
        cancellable: true,
      });

      // Load the plan
      const plan = this.publishPlanService.getPlan(planId);
      if (!plan) {
        throw new Error(`Publish plan not found: ${planId}`);
      }

      // Execute the publishing workflow
      const result = await this.executePublishWorkflow(plan, options);
      this.assertProjectOpen(plan);

      const duration = Date.now() - startTime;

      if (result.success && result.result?.file) {
        const blob = result.result.file;
        const filename =
          options.filename ||
          result.result.filename ||
          this.generateFilename(plan);

        // Finalize phase
        this.updateProgress({
          phase: PublishingPhase.FINALIZING,
          overallProgress: 95,
          message: 'Saving published file...',
          cancellable: false,
        });

        // Save file if requested (default: true)
        let savedFile: PublishedFile | undefined;
        if (options.saveFile !== false) {
          savedFile = await this.savePublishedFile(
            plan,
            blob,
            filename,
            result.result.book
          );
        }

        // Trigger download unless skipped
        if (!options.skipDownload) {
          this.updateProgress({
            phase: PublishingPhase.FINALIZING,
            overallProgress: 98,
            message: 'Preparing download...',
            cancellable: false,
          });

          this.triggerDownload(result.result, plan, options.filename);
        }

        this.updateProgress({
          phase: PublishingPhase.COMPLETE,
          overallProgress: 100,
          message: 'Published successfully!',
          cancellable: false,
        });

        return {
          success: true,
          result: result.result,
          blob,
          savedFile,
          warnings: result.warnings,
          stats: result.stats,
          duration,
        };
      }

      return result;
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';

      this.updateProgress({
        phase: PublishingPhase.ERROR,
        overallProgress: 0,
        message: 'Publishing failed',
        error: errorMessage,
        cancellable: false,
      });

      return {
        success: false,
        error: errorMessage,
        duration: Date.now() - startTime,
      };
    } finally {
      this.isPublishing = false;
      this._ended$.next();
      this.worldbuildingRenderer.releaseRelationships();
    }
  }

  /**
   * Quick publish - uses or creates a quick export plan for all elements
   *
   * @param projectTitle - The project title for metadata
   * @param authorName - The author name for metadata
   * @param elementIds - Element IDs to include in export
   * @param options - Optional configuration
   * @returns Result of the publishing operation
   */
  quickPublish(
    projectTitle: string,
    authorName: string,
    elementIds: string[],
    options: PublishOptions = {}
  ): Promise<PublishingResult> {
    if (this.isPublishing) {
      return Promise.resolve({
        success: false,
        error: 'Another publish operation is already in progress',
      });
    }

    try {
      this.updateProgress({
        phase: PublishingPhase.INITIALIZING,
        overallProgress: 0,
        message: 'Preparing quick export...',
        cancellable: true,
      });

      // Get or create a quick export plan
      const plan = this.publishPlanService.getOrCreateQuickExportPlan(
        projectTitle,
        authorName,
        elementIds
      );

      // Delegate to main publish method
      return this.publish(plan.id, options);
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';

      this.updateProgress({
        phase: PublishingPhase.ERROR,
        overallProgress: 0,
        message: 'Quick publish failed',
        error: errorMessage,
        cancellable: false,
      });

      return Promise.resolve({
        success: false,
        error: errorMessage,
      });
    }
  }

  /**
   * Cancel the current publishing operation
   */
  cancel(): void {
    if (this.isPublishing && this._progress$.value.cancellable) {
      this._cancel$.next();
      this.updateProgress({
        phase: PublishingPhase.CANCELLED,
        overallProgress: 0,
        message: 'Publishing cancelled',
        cancellable: false,
      });
    }
  }

  /**
   * Reset progress to idle state
   */
  reset(): void {
    if (!this.isPublishing) {
      this.updateProgress({
        phase: PublishingPhase.IDLE,
        overallProgress: 0,
        message: 'Ready to publish',
        cancellable: true,
      });
    }
  }

  /**
   * Execute the full publishing workflow
   */
  private async executePublishWorkflow(
    plan: PublishPlan,
    options: PublishOptions
  ): Promise<PublishingResult> {
    const cancelled$ = this._cancel$.pipe(take(1), takeUntil(this._ended$));
    let wasCancelled = false;

    // Set up cancellation listener
    cancelled$.subscribe(() => {
      wasCancelled = true;
    });

    // Phase 1: Sync documents (unless skipped)
    let syncWarnings: string[] = [];
    if (!options.skipSync) {
      const syncResult = await this.executeSyncPhase(plan, cancelled$);
      if (!syncResult.success) {
        return syncResult;
      }
      syncWarnings = syncResult.warnings ?? [];
      if (wasCancelled) {
        return { success: false, cancelled: true };
      }
    }
    this.assertProjectOpen(plan);

    // Phase 2: Generate output
    const generateResult = await this.executeGeneratePhase(plan, cancelled$);
    if (wasCancelled) {
      return { success: false, cancelled: true };
    }

    // What the book is missing, from both phases, each reason once.
    const warnings = [
      ...new Set([...syncWarnings, ...(generateResult.result?.warnings ?? [])]),
    ];
    return { ...generateResult, warnings };
  }

  /**
   * Throws when the project being published was closed for another one, or is
   * being opened again: until that is done it has no elements, and the book
   * would have no chapters.
   */
  private assertProjectOpen(plan: PublishPlan): void {
    const { key, hadElements } = this.runProject;
    if (
      this.projectClosed ||
      this.projectState.projectKey() !== key ||
      (hadElements && this.projectState.elements().length === 0)
    ) {
      throw new Error(
        this.transloco.translate('publish.progress.projectClosed', {
          name: plan.name,
        })
      );
    }
  }

  /**
   * Execute the sync phase
   */
  private executeSyncPhase(
    plan: PublishPlan,
    cancelled$: Observable<void>
  ): Promise<PublishingResult> {
    return new Promise(resolve => {
      this.updateProgress({
        phase: PublishingPhase.SYNCING,
        overallProgress: 5,
        message: 'Syncing documents...',
        cancellable: true,
        subPhase: {
          type: 'sync',
          phase: SyncPhase.Idle,
          progress: 0,
        },
      });

      const elementIds = this.publishedElementIds(plan);

      // Set up progress subscription BEFORE starting sync to avoid race
      // condition. The first value is replayed from the previous run (often its
      // Complete), so it is skipped here and in every generate step.
      const progressSub = this.projectSyncService.progress$
        .pipe(skip(1), takeUntil(cancelled$))
        .subscribe(syncProgress => {
          // Map sync progress to overall progress (5-45%)
          const syncOverall = 5 + syncProgress.overallProgress * 0.4;

          this.updateProgress({
            phase: PublishingPhase.SYNCING,
            overallProgress: syncOverall,
            message: syncProgress.message,
            detail: syncProgress.detail,
            cancellable: syncProgress.phase !== SyncPhase.Complete,
            subPhase: {
              type: 'sync',
              phase: syncProgress.phase,
              progress: syncProgress.overallProgress,
              totalItems: syncProgress.totalItems,
              completedItems: syncProgress.completedItems,
            },
          });

          // Check for completion
          if (syncProgress.phase === SyncPhase.Complete) {
            progressSub.unsubscribe();
            resolve({ success: true, warnings: syncProgress.warnings });
          } else if (syncProgress.phase === SyncPhase.Error) {
            progressSub.unsubscribe();
            resolve({
              success: false,
              error: syncProgress.detail || 'Sync failed',
            });
          }
        });

      // Start sync AFTER setting up subscription
      const sync = this.projectSyncService.syncDocuments(elementIds);

      // Handle cancellation
      cancelled$.subscribe(() => {
        progressSub.unsubscribe();
        this.projectSyncService.cancel();
        void sync.finally(() => resolve({ success: false, cancelled: true }));
      });
    });
  }

  /** The documents, folders and entries that a plan publishes. */
  private publishedElementIds(plan: PublishPlan): string[] {
    if (plan.format === PublishFormat.VISUAL_NOVEL) {
      return this.novels.novelOfPlan(plan)?.config.chapters ?? [];
    }
    return plan.items
      .filter(item => item.type === PublishPlanItemType.Element)
      .map(item => item.elementId);
  }

  /**
   * Execute the generate phase. A cancelled generator is asked to stop, and
   * the phase ends once it has: the next run uses the same generator, which
   * keeps its images and warnings between items.
   */
  private executeGeneratePhase(
    plan: PublishPlan,
    cancelled$: Observable<void>
  ): Promise<PublishingResult> {
    return new Promise(resolve => {
      this.updateProgress({
        phase: PublishingPhase.GENERATING,
        overallProgress: 45,
        message: 'Generating output...',
        cancellable: true,
        subPhase: {
          type: 'generate',
          phase: EpubPhase.Initializing,
          progress: 0,
        },
      });

      // Start generation based on format
      switch (plan.format) {
        case PublishFormat.EPUB:
          this.generateEpub(plan, cancelled$, resolve);
          break;
        case PublishFormat.PDF_SIMPLE:
          this.generatePdf(plan, cancelled$, resolve);
          break;
        case PublishFormat.HTML:
          this.generateHtml(plan, cancelled$, resolve);
          break;
        case PublishFormat.HTML_SITE:
          this.generateHtmlSite(plan, cancelled$, resolve);
          break;
        case PublishFormat.MARKDOWN:
          this.generateMarkdown(plan, cancelled$, resolve);
          break;
        case PublishFormat.VISUAL_NOVEL:
          this.generateNovel(plan).then(resolve, (error: unknown) =>
            resolve({
              success: false,
              error: error instanceof Error ? error.message : String(error),
            })
          );
          break;
        default: {
          const unsupportedFormat: string = plan.format;
          resolve({
            success: false,
            error: `Unsupported format: ${unsupportedFormat}`,
          });
        }
      }
    });
  }

  /** Generate the page that plays a visual novel. */
  private async generateNovel(plan: PublishPlan): Promise<PublishingResult> {
    const startTime = Date.now();
    const project = this.novels.novelOfPlan(plan);
    if (!project?.config.chapters.length) {
      throw new Error(
        this.transloco.translate('publish.planEditor.novel.nothing')
      );
    }
    const { file, novel, warnings } = await this.novelExport.make(project);
    const { nodes } = novel.graph;
    const chapterCount = novel.story.chapters.length;
    const stats: PublishStats = {
      wordCount: nodes.reduce((sum, { words }) => sum + words, 0),
      chapterCount,
      documentCount: chapterCount,
      fileSize: file.size,
      generationTimeMs: Date.now() - startTime,
    };
    return {
      success: true,
      result: {
        success: true,
        file,
        filename: file.name,
        mimeType: file.type,
        warnings,
        stats,
        book: bookOf(novel),
      },
      stats,
    };
  }

  /**
   * Generate EPUB output
   */
  private generateEpub(
    plan: PublishPlan,
    cancelled$: Observable<void>,
    resolve: (result: PublishingResult) => void
  ): void {
    // Monitor progress
    const progressSub = this.epubGenerator.progress$
      .pipe(skip(1), takeUntil(cancelled$))
      .subscribe(epubProgress => {
        // Map epub progress to overall progress (45-95%)
        const epubOverall = 45 + epubProgress.overallProgress * 0.5;

        this.updateProgress({
          phase: PublishingPhase.GENERATING,
          overallProgress: epubOverall,
          message: epubProgress.message,
          detail: epubProgress.detail,
          cancellable: epubProgress.phase !== EpubPhase.Complete,
          subPhase: {
            type: 'generate',
            phase: epubProgress.phase,
            progress: epubProgress.overallProgress,
            totalItems: epubProgress.totalItems,
            completedItems: epubProgress.completedItems,
            currentItem: epubProgress.currentItem,
          },
        });

        if (epubProgress.phase === EpubPhase.Complete) {
          progressSub.unsubscribe();
        } else if (epubProgress.phase === EpubPhase.Error) {
          progressSub.unsubscribe();
          resolve({
            success: false,
            error: epubProgress.detail || 'Generation failed',
          });
        }
      });

    // Start generation
    this.epubGenerator
      .generateEpub(plan)
      .then(epubResult => {
        progressSub.unsubscribe();

        if (epubResult.success && epubResult.file) {
          resolve({
            success: true,
            result: {
              success: true,
              file: epubResult.file,
              filename: epubResult.filename || 'book.epub',
              mimeType: 'application/epub+zip',
              warnings: epubResult.warnings || [],
              stats: epubResult.stats,
            },
            stats: epubResult.stats,
          });
        } else {
          resolve({
            success: false,
            error: epubResult.error || 'EPUB generation failed',
          });
        }
      })
      .catch(error => {
        progressSub.unsubscribe();
        resolve({
          success: false,
          error:
            error instanceof Error ? error.message : 'EPUB generation failed',
        });
      });

    // Handle cancellation
    cancelled$.subscribe(() => {
      progressSub.unsubscribe();
      this.epubGenerator.cancel();
    });
  }

  /**
   * Generate PDF output
   */
  private generatePdf(
    plan: PublishPlan,
    cancelled$: Observable<void>,
    resolve: (result: PublishingResult) => void
  ): void {
    // Monitor progress
    const progressSub = this.pdfGenerator.progress$
      .pipe(skip(1), takeUntil(cancelled$))
      .subscribe(pdfProgress => {
        const pdfOverall = 45 + pdfProgress.overallProgress * 0.5;

        this.updateProgress({
          phase: PublishingPhase.GENERATING,
          overallProgress: pdfOverall,
          message: pdfProgress.message,
          detail: pdfProgress.detail,
          cancellable: pdfProgress.phase !== PdfPhase.Complete,
          subPhase: {
            type: 'generate',
            phase: pdfProgress.phase,
            progress: pdfProgress.overallProgress,
            totalItems: pdfProgress.totalItems,
            completedItems: pdfProgress.completedItems,
            currentItem: pdfProgress.currentItem,
          },
        });

        if (
          pdfProgress.phase === PdfPhase.Complete ||
          pdfProgress.phase === PdfPhase.Error
        ) {
          progressSub.unsubscribe();
        }
      });

    // Start generation
    this.pdfGenerator
      .generatePdf(plan)
      .then(pdfResult => {
        progressSub.unsubscribe();

        if (pdfResult.success && pdfResult.file) {
          resolve({
            success: true,
            result: {
              success: true,
              file: pdfResult.file,
              filename: pdfResult.filename || 'book.pdf',
              mimeType: 'application/pdf',
              warnings: pdfResult.warnings || [],
              stats: pdfResult.stats,
            },
            stats: pdfResult.stats,
          });
        } else {
          resolve({
            success: false,
            error: pdfResult.error || 'PDF generation failed',
          });
        }
      })
      .catch(error => {
        progressSub.unsubscribe();
        resolve({
          success: false,
          error:
            error instanceof Error ? error.message : 'PDF generation failed',
        });
      });

    // Handle cancellation
    cancelled$.subscribe(() => {
      progressSub.unsubscribe();
      this.pdfGenerator.cancel();
    });
  }

  /**
   * Generate HTML output
   */
  private generateHtml(
    plan: PublishPlan,
    cancelled$: Observable<void>,
    resolve: (result: PublishingResult) => void
  ): void {
    // Monitor progress
    const progressSub = this.htmlGenerator.progress$
      .pipe(skip(1), takeUntil(cancelled$))
      .subscribe(htmlProgress => {
        const htmlOverall = 45 + htmlProgress.overallProgress * 0.5;

        this.updateProgress({
          phase: PublishingPhase.GENERATING,
          overallProgress: htmlOverall,
          message: htmlProgress.message,
          cancellable: htmlProgress.phase !== HtmlPhase.Complete,
          subPhase: {
            type: 'generate',
            phase: htmlProgress.phase,
            progress: htmlProgress.overallProgress,
            totalItems: htmlProgress.totalItems,
            completedItems: htmlProgress.completedItems,
          },
        });

        if (
          htmlProgress.phase === HtmlPhase.Complete ||
          htmlProgress.phase === HtmlPhase.Error
        ) {
          progressSub.unsubscribe();
        }
      });

    // Start generation
    this.htmlGenerator
      .generateHtml(plan)
      .then(htmlResult => {
        progressSub.unsubscribe();

        if (htmlResult.success && htmlResult.file) {
          resolve({
            success: true,
            result: {
              success: true,
              file: htmlResult.file,
              filename: htmlResult.filename || 'book.html',
              mimeType: 'text/html',
              warnings: htmlResult.warnings || [],
              stats: htmlResult.stats,
            },
            stats: htmlResult.stats,
          });
        } else {
          resolve({
            success: false,
            error: htmlResult.error || 'HTML generation failed',
          });
        }
      })
      .catch(error => {
        progressSub.unsubscribe();
        resolve({
          success: false,
          error:
            error instanceof Error ? error.message : 'HTML generation failed',
        });
      });

    // Handle cancellation
    cancelled$.subscribe(() => {
      progressSub.unsubscribe();
      this.htmlGenerator.cancel();
    });
  }

  /**
   * Generate multi-page website output (ZIP of HTML pages)
   */
  private generateHtmlSite(
    plan: PublishPlan,
    cancelled$: Observable<void>,
    resolve: (result: PublishingResult) => void
  ): void {
    const progressSub = this.htmlSiteGenerator.progress$
      .pipe(skip(1), takeUntil(cancelled$))
      .subscribe(siteProgress => {
        const siteOverall = 45 + siteProgress.overallProgress * 0.5;

        this.updateProgress({
          phase: PublishingPhase.GENERATING,
          overallProgress: siteOverall,
          message: siteProgress.message,
          cancellable: siteProgress.phase !== HtmlSitePhase.Complete,
          subPhase: {
            type: 'generate',
            phase: siteProgress.phase,
            progress: siteProgress.overallProgress,
            totalItems: siteProgress.totalItems,
            completedItems: siteProgress.completedItems,
          },
        });

        if (
          siteProgress.phase === HtmlSitePhase.Complete ||
          siteProgress.phase === HtmlSitePhase.Error
        ) {
          progressSub.unsubscribe();
        }
      });

    // Cancellation is cooperative: the generator stops at the next page
    // boundary and the cancelled result is only resolved once it has
    // settled, so the shared renderer state is never reused mid-run.
    let cancelled = false;
    this.htmlSiteGenerator
      .generateSite(plan)
      .then(siteResult => {
        progressSub.unsubscribe();

        if (cancelled || siteResult.cancelled) {
          resolve({ success: false, cancelled: true });
        } else if (siteResult.success && siteResult.file) {
          resolve({
            success: true,
            result: {
              success: true,
              file: siteResult.file,
              filename: siteResult.filename || 'site.zip',
              mimeType: 'application/zip',
              warnings: siteResult.warnings || [],
              stats: siteResult.stats,
            },
            stats: siteResult.stats,
          });
        } else {
          resolve({
            success: false,
            error: siteResult.error || 'Website generation failed',
          });
        }
      })
      .catch(error => {
        progressSub.unsubscribe();
        resolve({
          success: false,
          error:
            error instanceof Error
              ? error.message
              : 'Website generation failed',
        });
      });

    cancelled$.subscribe(() => {
      cancelled = true;
      progressSub.unsubscribe();
      this.htmlSiteGenerator.cancel();
    });
  }

  /**
   * Generate Markdown output
   */
  private generateMarkdown(
    plan: PublishPlan,
    cancelled$: Observable<void>,
    resolve: (result: PublishingResult) => void
  ): void {
    // Monitor progress
    const progressSub = this.markdownGenerator.progress$
      .pipe(skip(1), takeUntil(cancelled$))
      .subscribe(mdProgress => {
        const mdOverall = 45 + mdProgress.overallProgress * 0.5;

        this.updateProgress({
          phase: PublishingPhase.GENERATING,
          overallProgress: mdOverall,
          message: mdProgress.message,
          cancellable: mdProgress.phase !== MarkdownPhase.Complete,
          subPhase: {
            type: 'generate',
            phase: mdProgress.phase,
            progress: mdProgress.overallProgress,
            totalItems: mdProgress.totalItems,
            completedItems: mdProgress.completedItems,
          },
        });

        if (
          mdProgress.phase === MarkdownPhase.Complete ||
          mdProgress.phase === MarkdownPhase.Error
        ) {
          progressSub.unsubscribe();
        }
      });

    // Start generation
    this.markdownGenerator
      .generateMarkdown(plan)
      .then(mdResult => {
        progressSub.unsubscribe();

        if (mdResult.success && mdResult.file) {
          resolve({
            success: true,
            result: {
              success: true,
              file: mdResult.file,
              filename: mdResult.filename || 'book.md',
              mimeType: 'text/markdown',
              warnings: mdResult.warnings || [],
              stats: mdResult.stats,
            },
            stats: mdResult.stats,
          });
        } else {
          resolve({
            success: false,
            error: mdResult.error || 'Markdown generation failed',
          });
        }
      })
      .catch(error => {
        progressSub.unsubscribe();
        resolve({
          success: false,
          error:
            error instanceof Error
              ? error.message
              : 'Markdown generation failed',
        });
      });

    // Handle cancellation
    cancelled$.subscribe(() => {
      progressSub.unsubscribe();
      this.markdownGenerator.cancel();
    });
  }

  /**
   * Trigger browser download for the generated file
   */
  private triggerDownload(
    result: PublishResult,
    plan: PublishPlan,
    customFilename?: string
  ): void {
    if (!result.file) {
      return;
    }

    const filename =
      customFilename || result.filename || this.generateFilename(plan);

    const url = URL.createObjectURL(result.file);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();

    // Clean up after a short delay
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /**
   * Generate a filename for the output
   */
  private generateFilename(plan: PublishPlan): string {
    // Use plan name, sanitized for filesystem
    const baseName = plan.name
      .replaceAll(/[^a-zA-Z0-9\s-]/g, '')
      .replaceAll(/\s+/g, '-');

    // Add timestamp for uniqueness if needed
    const timestamp = new Date().toISOString().split('T')[0];

    // Map format enum to file extension
    const ext = this.getFileExtension(plan.format);

    return `${baseName}-${timestamp}.${ext}`;
  }

  /**
   * Get file extension for a format
   */
  private getFileExtension(format: PublishFormat): string {
    const extensions: Record<PublishFormat, string> = {
      [PublishFormat.EPUB]: 'epub',
      [PublishFormat.PDF_SIMPLE]: 'pdf',
      [PublishFormat.HTML]: 'html',
      [PublishFormat.HTML_SITE]: 'zip',
      [PublishFormat.VISUAL_NOVEL]: 'html',
      [PublishFormat.MARKDOWN]: 'md',
    };
    return extensions[format] || 'bin';
  }

  /**
   * Get MIME type for a format
   */
  private getMimeType(format: string): string {
    const mimeTypes: Record<string, string> = {
      epub: 'application/epub+zip',
      pdf: 'application/pdf',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      html: 'text/html',
      zip: 'application/zip',
      markdown: 'text/markdown',
    };
    return mimeTypes[format] || 'application/octet-stream';
  }

  /**
   * Save the published file to storage
   */
  private async savePublishedFile(
    plan: PublishPlan,
    blob: Blob,
    filename: string,
    book?: PublishResult['book']
  ): Promise<PublishedFile | undefined> {
    try {
      const project = this.projectState.project();
      if (!project) {
        return undefined;
      }

      const projectKey = `${project.username}/${project.slug}`;

      const request: CreatePublishedFileRequest = {
        filename,
        format: plan.format,
        mimeType: getMimeTypeForFormat(plan.format),
        planName: plan.name,
        planId: plan.id,
        sharePermission: SharePermission.Private,
        metadata: {
          title: plan.metadata.title,
          author: plan.metadata.author,
          subtitle: plan.metadata.subtitle,
          language: plan.metadata.language,
          itemCount: plan.items.filter(
            i => i.type === PublishPlanItemType.Element
          ).length,
          ...book,
        },
      };

      return await this.publishedFilesService.savePublishedFile(
        projectKey,
        blob,
        request,
        // Only the project's owner can put published files on the server.
        { upload: this.projectState.isOwner() }
      );
    } catch (error) {
      // Don't fail the publish if saving fails
      console.error('Failed to save published file:', error);
      return undefined;
    }
  }

  /**
   * Update progress state
   */
  private updateProgress(progress: PublishingProgress): void {
    this._progress$.next(progress);
  }
}

/** A novel has its title and author in its own settings, not in the plan. */
function bookOf({ story }: BuiltNovel): NonNullable<PublishResult['book']> {
  return {
    title: story.title,
    author: story.author,
    itemCount: story.chapters.length,
  };
}
