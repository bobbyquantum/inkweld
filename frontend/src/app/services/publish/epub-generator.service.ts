import { inject, Injectable } from '@angular/core';
import { forEachSequential, mapSequential } from '@inkweld/async';
import { type Element, ElementType } from '@inkweld/index';
import { TranslocoService } from '@jsverse/transloco';
import { createDefaultPublishStyles } from '@models/publish-style';
import { isPublishableByDefault } from '@models/scene-metadata';
import JSZip from '@progress/jszip-esm';
import { type TextDirection } from '@utils/text-direction';
import { isWorldbuildingType } from '@utils/worldbuilding.utils';
import { BehaviorSubject, type Observable, Subject } from 'rxjs';

import {
  type BackmatterItem,
  BackmatterType,
  ChapterNumbering,
  type ElementItem,
  type FrontmatterItem,
  FrontmatterType,
  type PublishMetadata,
  type PublishOptions,
  type PublishPlan,
  type PublishPlanItem,
  PublishPlanItemType,
  type PublishStats,
  type SeparatorItem,
  SeparatorStyle,
  type TableOfContentsItem,
  type WorldbuildingItem,
} from '../../models/publish-plan';
import { LoggerService } from '../core/logger.service';
import { LocalStorageService } from '../local/local-storage.service';
import { DefaultCoverRendererService } from '../project/default-cover-renderer.service';
import { ProjectStateService } from '../project/project-state.service';
import { BookCoverService } from './book-cover.service';
import {
  chapterHeadingFor,
  headingOver,
  withChapterHeading,
} from './chapter-heading';
import { dirAttribute, ownDirection } from './direction-markup';
import { type DocumentNode, pictureSourcesOf } from './document-node';
import { DocumentTextService } from './document-text.service';
import {
  buildNavTree,
  coreImageExtension,
  dataUrlToBlob,
  detectImageType,
  epubTimestamp,
  escapeXml,
  firstHref,
  type FlatNavEntry,
  type NavNode,
  navTreeDepth,
  normalizeIsbn,
  normalizeLanguage,
  stableUuid,
} from './epub-utils';
import { type HtmlBook, htmlDocument } from './html-document';
import { cssSafe, fieldsHtml } from './html-entry';
import { mediaIdFromSrc } from './html-generator.service';
import { copyrightHtml, matterHtml, titlePageHtml } from './html-matter';
import { textHtml } from './html-text';
import {
  emptyMatterWarning,
  isGeneratedMatter,
  matterContent,
} from './matter-content';
import { TAB_HEADING_LEVEL } from './nested-headings';
import { PublishCssEmitterService } from './publish-css-emitter.service';
import { imageForReaders } from './publish-image';
import { countHtmlWords } from './publish-word-count';
import {
  typesetElements,
  typesetEntries,
  typesetPlan,
  typographyLanguageFor,
} from './typography';
import {
  type RenderedWorldbuildingEntry,
  type RenderedWorldbuildingTab,
  WorldbuildingPublishRendererService,
} from './worldbuilding-publish-renderer.service';

/**
 * Progress information for EPUB generation
 */
export interface EpubProgress {
  /** Current phase */
  phase: EpubPhase;
  /** Overall progress (0-100) */
  overallProgress: number;
  /** Human-readable message */
  message: string;
  /** Detailed sub-message */
  detail?: string;
  /** Current item being processed */
  currentItem?: string;
  /** Total items */
  totalItems: number;
  /** Completed items */
  completedItems: number;
}

/**
 * Phases of EPUB generation
 */
export enum EpubPhase {
  Idle = 'idle',
  Initializing = 'initializing',
  ProcessingContent = 'processing-content',
  GeneratingToc = 'generating-toc',
  PackagingEpub = 'packaging-epub',
  Complete = 'complete',
  Error = 'error',
}

/**
 * Result of EPUB generation
 */
export interface EpubResult {
  success: boolean;
  /** The generated EPUB file */
  file?: Blob;
  /** Suggested filename */
  filename?: string;
  /** Statistics */
  stats?: PublishStats;
  /** Warnings */
  warnings: string[];
  /** Error message if failed */
  error?: string;
}

/** Which part of the book a content document belongs to. */
type BookPart = 'frontmatter' | 'bodymatter' | 'backmatter';

/** A heading found inside a chapter, for sub-entries in the navigation. */
interface ChapterHeading {
  level: number;
  id: string;
  text: string;
}

/**
 * Internal chapter representation: one XHTML content document.
 */
interface Chapter {
  /** Source id (element id for documents). */
  id: string;
  /** Title used in navigation and the document's `<title>`. */
  title: string;
  /** Filename prefix; the sequence number is appended during packaging. */
  kind: 'chapter' | 'frontmatter' | 'backmatter' | 'worldbuilding';
  /** Assigned in {@link EpubGeneratorService.assignFilenames}. */
  filename: string;
  /** Body markup (inside the `<section>`). */
  body: string;
  /** Nesting depth in the navigation; 0 is top level. */
  level: number;
  part: BookPart;
  /** Structural semantics for `epub:type` (e.g. `chapter`, `dedication`). */
  epubType: string;
  /** Whether the chapter gets a navigation entry. */
  inToc: boolean;
  /** Headings inside the chapter, for nested navigation entries. */
  headings: ChapterHeading[];
  /** The element title before chapter numbering was applied. */
  rawTitle?: string;
}

/**
 * A slot in reading order. Group entries exist only in the navigation (a
 * folder whose children were published); the visible table of contents
 * occupies its own slot where the plan placed it.
 */
type Slot =
  | { type: 'chapter'; chapter: Chapter }
  | { type: 'group'; title: string; level: number }
  | { type: 'toc'; item: TableOfContentsItem };

/** A packaged image resource. */
interface EpubImage {
  id: string;
  href: string;
  mediaType: string;
  blob: Blob;
}

/** Heading levels that become sub-entries in the book navigation. */
const MAX_NAV_HEADING_LEVEL = 3;

/** How long to wait for a remote image before leaving it out. */
const REMOTE_IMAGE_TIMEOUT_MS = 10_000;

/** Sentinel scheme for element references, resolved once filenames exist. */
const ELEMENT_REF_SCHEME = 'inkweld-element:';

/**
 * Service for generating EPUB 3 files client-side.
 *
 * Uses JSZip to create the EPUB package and converts
 * ProseMirror/Yjs content to EPUB-compatible XHTML. The output targets
 * EPUBCheck-clean EPUB 3.3 with EPUB 2 fallbacks (NCX, `<guide>`, cover
 * `<meta>`) for older readers such as Kindle's converter.
 *
 * Provides detailed progress callbacks for UI feedback.
 */
@Injectable({
  providedIn: 'root',
})
export class EpubGeneratorService {
  private readonly logger = inject(LoggerService);
  private readonly transloco = inject(TranslocoService);
  private readonly documentText = inject(DocumentTextService);
  private readonly projectStateService = inject(ProjectStateService);
  private readonly defaultCover = inject(DefaultCoverRendererService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly bookCover = inject(BookCoverService);
  private readonly cssEmitter = inject(PublishCssEmitterService);
  private readonly worldbuildingRenderer = inject(
    WorldbuildingPublishRendererService
  );

  // Per-run state, reset at the start of each generation.
  /** Language to typeset quotes/dashes for, or null to leave text as typed. */
  private typography: string | null = null;
  /** The direction in which the book is written. */
  private direction: TextDirection = 'ltr';
  private coverImageData: { blob: Blob; mimeType: string } | null = null;
  private images: EpubImage[] = [];
  /** Image source string → packaged href (null when it could not load). */
  private resolvedImages = new Map<string, string | null>();
  private warnings: string[] = [];
  private headingCounter = 0;
  private currentHeadings: ChapterHeading[] = [];

  /** What a document asks while it is written. */
  private readonly book: HtmlBook = {
    kind: 'ebook',
    picture: src => this.resolvedImages.get(src),
    // The file is not known yet, see {@link resolveElementRefs}.
    element: id => ELEMENT_REF_SCHEME + id,
    anchor: (level, text) => this.addHeading(level, text),
  };

  // Progress state
  private readonly progressSubject = new BehaviorSubject<EpubProgress>({
    phase: EpubPhase.Idle,
    overallProgress: 0,
    message: 'Ready',
    totalItems: 0,
    completedItems: 0,
  });

  private readonly completeSubject = new Subject<EpubResult>();
  private isCancelled = false;

  /** Observable stream of progress updates */
  readonly progress$: Observable<EpubProgress> =
    this.progressSubject.asObservable();

  /** Emits when generation is complete */
  readonly complete$: Observable<EpubResult> =
    this.completeSubject.asObservable();

  /**
   * Cancel ongoing generation
   */
  cancel(): void {
    this.isCancelled = true;
    this.updateProgress({
      phase: EpubPhase.Idle,
      message: 'Generation cancelled',
    });
  }

  /**
   * Generate an EPUB file from a publish plan.
   *
   * @param plan - The publish plan defining what to include
   * @returns Promise resolving to the generation result
   */
  async generateEpub(sourcePlan: PublishPlan): Promise<EpubResult> {
    const plan = typesetPlan(sourcePlan);
    this.isCancelled = false;
    this.resetRunState();
    this.typography = typographyLanguageFor(plan);
    const startTime = Date.now();
    const result: EpubResult = {
      success: false,
      warnings: this.warnings,
    };

    try {
      // Phase 1: Initialize
      this.updateProgress({
        phase: EpubPhase.Initializing,
        overallProgress: 5,
        message: 'Initializing EPUB generation...',
        totalItems: plan.items.length,
        completedItems: 0,
      });

      this.direction = await this.documentText.directionOf(plan);
      const zip = new JSZip();

      // Add mimetype (must be first, uncompressed)
      zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

      // Add container.xml
      this.addContainerXml(zip);

      // Load cover image if enabled
      if (plan.options.includeCover) {
        await this.loadCoverImage(plan);
      }

      // Phase 2: Process content
      const slots = await this.processContent(plan, result);

      if (this.isCancelled) {
        result.error = 'Generation cancelled';
        this.completeSubject.next(result);
        return result;
      }

      // Phase 3: Generate TOC
      this.updateProgress({
        phase: EpubPhase.GeneratingToc,
        overallProgress: 80,
        message: 'Generating table of contents...',
      });

      const chapters = this.chaptersOf(slots);
      this.assignFilenames(chapters);
      this.resolveElementRefs(chapters);

      this.addContentFiles(zip, slots, plan);

      // Phase 4: Package
      this.updateProgress({
        phase: EpubPhase.PackagingEpub,
        overallProgress: 90,
        message: 'Packaging EPUB file...',
      });

      const blob = await zip.generateAsync({
        type: 'blob',
        mimeType: 'application/epub+zip',
        compression: 'DEFLATE',
        compressionOptions: { level: 9 },
      });

      // Calculate stats
      const wordCount = chapters.reduce(
        (sum, ch) => sum + countHtmlWords(ch.body),
        0
      );

      result.success = true;
      result.file = blob;
      result.filename = this.generateFilename(plan.metadata.title);
      result.stats = {
        wordCount,
        chapterCount: chapters.filter(
          ch =>
            (ch.kind === 'chapter' || ch.kind === 'worldbuilding') &&
            ch.level === 0
        ).length,
        documentCount: chapters.length,
        fileSize: blob.size,
        generationTimeMs: Date.now() - startTime,
      };

      this.updateProgress({
        phase: EpubPhase.Complete,
        overallProgress: 100,
        message: `EPUB generated: ${this.formatFileSize(blob.size)}`,
      });

      this.completeSubject.next(result);
      return result;
    } catch (error) {
      this.logger.error('EpubGenerator', 'Generation failed', error);
      result.error = error instanceof Error ? error.message : 'Unknown error';

      this.updateProgress({
        phase: EpubPhase.Error,
        message: result.error,
      });

      this.completeSubject.next(result);
      return result;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Private Methods - Content Processing
  // ─────────────────────────────────────────────────────────────────────────────

  private resetRunState(): void {
    this.coverImageData = null;
    this.images = [];
    this.resolvedImages = new Map();
    this.warnings = [];
    this.headingCounter = 0;
    this.currentHeadings = [];
  }

  private updateProgress(updates: Partial<EpubProgress>): void {
    const current = this.progressSubject.getValue();
    this.progressSubject.next({ ...current, ...updates });
  }

  private chaptersOf(slots: Slot[]): Chapter[] {
    return slots.flatMap(s => (s.type === 'chapter' ? [s.chapter] : []));
  }

  /**
   * Process all items in the publish plan into reading-order slots.
   */
  private async processContent(
    plan: PublishPlan,
    result: EpubResult
  ): Promise<Slot[]> {
    const slots: Slot[] = [];
    const elements = typesetElements(
      this.projectStateService.elements(),
      this.typography
    );
    let chapterNumber = 0;
    let processedCount = 0;

    this.updateProgress({
      phase: EpubPhase.ProcessingContent,
      message: `Processing content (0/${plan.items.length})...`,
    });

    // Sequential: chapter numbers and reading order depend on the items before
    // them, and images are packaged (and named) in document order.
    await forEachSequential(plan.items, async item => {
      if (this.isCancelled) return;

      this.updateProgress({
        detail: `Processing item ${processedCount + 1}...`,
        completedItems: processedCount,
      });

      try {
        chapterNumber = await this.appendItemSlots(
          item,
          slots,
          elements,
          plan,
          chapterNumber
        );
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Unknown error';
        result.warnings.push(`Failed to process item: ${msg}`);
        this.logger.warn('EpubGenerator', 'Failed to process item', error);
      }

      processedCount++;
      const progress = 10 + (processedCount / plan.items.length) * 70;
      this.updateProgress({
        overallProgress: Math.round(progress),
        message: `Processing content (${processedCount}/${plan.items.length})...`,
      });
    });

    return slots;
  }

  /**
   * Add one plan item's slots to reading order. Separators modify the
   * preceding chapter instead of adding a slot. Returns the chapter number
   * after the item, for numbering the next chapter.
   */
  private async appendItemSlots(
    item: PublishPlanItem,
    slots: Slot[],
    elements: Element[],
    plan: PublishPlan,
    chapterNumber: number
  ): Promise<number> {
    if (item.type === PublishPlanItemType.Separator) {
      this.applySeparator(item, slots, plan.options);
      return chapterNumber;
    }
    if (item.type === PublishPlanItemType.TableOfContents) {
      if (plan.options.includeToc !== false) slots.push({ type: 'toc', item });
      return chapterNumber;
    }
    const itemSlots = await this.processItem(
      item,
      elements,
      plan,
      chapterNumber
    );
    let next = chapterNumber;
    for (const slot of itemSlots) {
      if (
        slot.type === 'chapter' &&
        slot.chapter.part === 'bodymatter' &&
        slot.chapter.level === 0
      ) {
        next++;
      }
    }
    slots.push(...itemSlots);
    return next;
  }

  /**
   * Process a single publish plan item
   */
  private async processItem(
    item: PublishPlanItem,
    elements: Element[],
    plan: PublishPlan,
    chapterNumber: number
  ): Promise<Slot[]> {
    switch (item.type) {
      case PublishPlanItemType.Element:
        return this.processElementItem(
          item,
          elements,
          plan.options,
          chapterNumber
        );

      case PublishPlanItemType.Frontmatter:
        return this.matterSlots(
          this.processFrontmatter(item, plan.metadata),
          item
        );

      case PublishPlanItemType.Backmatter:
        return this.matterSlots(
          this.processBackmatter(item, plan.metadata),
          item
        );

      case PublishPlanItemType.Worldbuilding:
        return (await this.processWorldbuilding(item, elements)).map(ch =>
          this.chapterSlot(ch)
        );

      default:
        return [];
    }
  }

  private chapterSlot(chapter: Chapter): Slot {
    return { type: 'chapter', chapter };
  }

  /** A front or back matter page, or a warning when it has nothing to print. */
  private matterSlots(
    chapter: Chapter | null,
    item: FrontmatterItem | BackmatterItem
  ): Slot[] {
    if (chapter) return [this.chapterSlot(chapter)];
    this.warnings.push(emptyMatterWarning(item, this.transloco));
    return [];
  }

  /**
   * Process an element (document) item
   */
  private async processElementItem(
    item: ElementItem,
    elements: Element[],
    options: PublishOptions,
    chapterNumber: number
  ): Promise<Slot[]> {
    const element = elements.find(e => e.id === item.elementId);
    if (!element) {
      throw new Error(`Element not found: ${item.elementId}`);
    }

    if (isWorldbuildingType(element.type)) {
      const chapter = await this.inlineWbChapter(
        element,
        item.titleOverride,
        0
      );
      return chapter ? [this.chapterSlot(chapter)] : [];
    }

    if (element.type === ElementType.Item) {
      const title = item.titleOverride || element.name;
      const formattedTitle = this.formatChapterTitle(
        title,
        chapterNumber,
        item.isChapter ?? false,
        options
      );
      // The nav title is always the (numbered) element name. A body <h1> is
      // injected only when the plan picks a `chapterHeadingStyle`; otherwise
      // the user's document is responsible for any visible heading.
      return [
        this.chapterSlot(
          await this.documentChapter(
            element,
            formattedTitle,
            0,
            title,
            this.chapterHeading(
              title,
              chapterNumber,
              item.isChapter ?? false,
              options
            )
          )
        ),
      ];
    }

    if (element.type === ElementType.Folder && item.includeChildren) {
      return this.folderChildrenSlots(
        element,
        elements,
        item.titleOverride || element.name,
        options
      );
    }

    return [];
  }

  private async documentChapter(
    element: Element,
    title: string,
    level: number,
    rawTitle: string = title,
    heading: string | null = null
  ): Promise<Chapter> {
    this.currentHeadings = [];
    // The injected heading is not recorded in `currentHeadings`: the chapter's
    // own nav entry already carries this title, so it must not repeat as a
    // sub-entry.
    const text = await this.documentXhtml(element.id, rawTitle);
    const body = withChapterHeading(
      text,
      headingOver(text, heading, rawTitle),
      line => this.textHtml(line)
    );
    return {
      id: element.id,
      title,
      rawTitle,
      kind: 'chapter',
      filename: '',
      body,
      level,
      part: 'bodymatter',
      epubType: 'chapter',
      inToc: true,
      headings: this.currentHeadings,
    };
  }

  private async inlineWbChapter(
    element: Element,
    titleOverride: string | undefined,
    level: number
  ): Promise<Chapter | null> {
    // Inline worldbuilding element (e.g. via "Add everything"): render
    // it as a one-entry chapter using the element's name for the spine
    // title. Headings in its prose tabs are not navigation entries, and must
    // not be added to the chapter before.
    this.currentHeadings = [];
    const synthetic = this.singleEntryWbItem(element.id);
    const wbHtml = await this.renderInlineWbHtml(synthetic, [element]);
    if (!wbHtml) return null;
    const title = titleOverride || element.name;
    return {
      id: element.id,
      title,
      kind: 'chapter',
      filename: '',
      body: wbHtml,
      level,
      part: 'bodymatter',
      epubType: 'chapter',
      inToc: true,
      headings: [],
    };
  }

  /**
   * A published folder becomes a navigation group holding its children, so
   * the reader's table of contents mirrors the project's structure.
   */
  private async folderChildrenSlots(
    element: Element,
    elements: Element[],
    title: string,
    options: PublishOptions
  ): Promise<Slot[]> {
    const slots: Slot[] = [{ type: 'group', title, level: 0 }];
    const children = this.getChildElements(element, elements);
    // Sequential: slots keep the project's reading order.
    await forEachSequential(children, async child => {
      if (this.isCancelled) return;
      const level = Math.max(1, child.level - element.level);
      if (
        child.type === ElementType.Item &&
        isPublishableByDefault(child.metadata)
      ) {
        slots.push(
          this.chapterSlot(
            await this.documentChapter(
              child,
              child.name,
              level,
              child.name,
              // Folder children aren't numbered, so number styles reduce to
              // the document name.
              this.chapterHeading(child.name, 0, false, options)
            )
          )
        );
      } else if (child.type === ElementType.Folder) {
        slots.push({ type: 'group', title: child.name, level });
      } else if (isWorldbuildingType(child.type)) {
        const chapter = await this.inlineWbChapter(child, undefined, level);
        if (chapter) slots.push(this.chapterSlot(chapter));
      }
    });
    return slots;
  }

  /**
   * Get child elements of a folder
   */
  private getChildElements(parent: Element, allElements: Element[]): Element[] {
    // Find elements that have this parent or are at a deeper level
    const parentIndex = allElements.indexOf(parent);
    const children: Element[] = [];

    for (let i = parentIndex + 1; i < allElements.length; i++) {
      const elem = allElements[i];
      if (elem.level <= parent.level) break; // No longer a child
      children.push(elem);
    }

    return children;
  }

  /**
   * Load cover image from offline storage or project state
   */
  private async loadCoverImage(plan: PublishPlan): Promise<void> {
    if (!this.projectStateService.project()) {
      this.logger.warn('EpubGenerator', 'No project context for cover image');
      return;
    }

    try {
      const coverBlob =
        (await this.bookCover.load(this.warnings, plan.options.coverImage)) ??
        (await this.renderDefaultCover(plan));

      if (!coverBlob) {
        this.logger.debug('EpubGenerator', 'No cover image found');
        return;
      }

      const mimeType = (await detectImageType(coverBlob)) ?? 'image/jpeg';
      if (!coreImageExtension(mimeType) || mimeType === 'image/svg+xml') {
        this.warnings.push(
          `Cover image type ${mimeType} is not supported by e-readers; the cover was left out`
        );
        return;
      }
      this.coverImageData = { blob: coverBlob, mimeType };
      this.logger.debug(
        'EpubGenerator',
        `Loaded cover image: ${coverBlob.size} bytes, type: ${mimeType}`
      );
    } catch (error) {
      this.logger.warn('EpubGenerator', 'Failed to load cover image', error);
    }
  }

  /**
   * The project has no stored cover, so the home page shows a CSS placeholder
   * (artwork + title + author). That is not a media file, so draw the same
   * thing into an image the package can carry.
   */
  private renderDefaultCover(plan: PublishPlan): Promise<Blob | null> {
    const project = this.projectStateService.project();
    const title =
      plan.metadata.title || project?.title || project?.slug || 'Untitled';
    const author = plan.metadata.author || project?.username || '';
    return this.defaultCover.render(title, author);
  }

  /**
   * A document as XHTML, or nothing when no text is found for it.
   *
   * @param name What a warning calls the document.
   * @param headingLevel Level the shallowest heading should have, when the
   *   document is published under a heading of its own.
   */
  private documentXhtml(
    elementId: string,
    name: string,
    headingLevel?: number
  ): Promise<string> {
    return this.documentText.print(
      elementId,
      {
        name,
        typography: this.typography,
        headingLevel,
        direction: this.direction,
        warnings: this.warnings,
      },
      async content => {
        // Images are packaged before the synchronous render pass.
        await this.resolveDocumentImages(content);
        return htmlDocument(content, this.book);
      }
    );
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Private Methods - Images
  // ─────────────────────────────────────────────────────────────────────────────

  /** Load every image a document references ahead of rendering. */
  private async resolveDocumentImages(content: DocumentNode[]): Promise<void> {
    // Sequential: images are packaged (and named) one at a time in document order.
    await forEachSequential(pictureSourcesOf(content), src =>
      this.resolveImage(src)
    );
  }

  /**
   * Package an image into `OEBPS/images/` and return its href relative to a
   * content document. EPUB requires images to live inside the container, so
   * project media, `data:` URLs and (when CORS allows) remote images are all
   * copied in. Results are cached per run so a shared image is stored once.
   */
  private async resolveImage(src: string): Promise<string | null> {
    if (this.resolvedImages.has(src)) return this.resolvedImages.get(src)!;

    let href: string | null = null;
    try {
      const blob = await this.loadImageBlob(src);
      if (blob) href = await this.packageImage(blob, src);
      else
        this.warnings.push(`Image could not be loaded: ${this.srcLabel(src)}`);
    } catch (error) {
      this.logger.warn('EpubGenerator', `Failed to load image ${src}`, error);
      this.warnings.push(`Image could not be loaded: ${this.srcLabel(src)}`);
    }
    this.resolvedImages.set(src, href);
    return href;
  }

  private async loadImageBlob(src: string): Promise<Blob | null> {
    const mediaId = mediaIdFromSrc(src);
    if (mediaId) {
      const project = this.projectStateService.project();
      if (!project) return null;
      return this.localStorage.getMedia(
        `${project.username}/${project.slug}`,
        mediaId
      );
    }
    if (src.trim().toLowerCase().startsWith('data:')) return dataUrlToBlob(src);
    if (/^https?:\/\//i.test(src.trim())) {
      // Bounded so one unresponsive host cannot stall the whole export.
      const response = await fetch(src.trim(), {
        signal: AbortSignal.timeout(REMOTE_IMAGE_TIMEOUT_MS),
      });
      return response.ok ? response.blob() : null;
    }
    return null;
  }

  private async packageImage(file: Blob, src: string): Promise<string | null> {
    const blob = await imageForReaders(file);
    const mediaType = await detectImageType(blob);
    const ext = mediaType ? coreImageExtension(mediaType) : null;
    if (!mediaType || !ext) {
      this.warnings.push(
        `Image type ${mediaType ?? 'unknown'} is not supported by e-readers: ${this.srcLabel(src)}`
      );
      return null;
    }
    const n = this.images.length + 1;
    const href = `images/image_${String(n).padStart(3, '0')}.${ext}`;
    this.images.push({ id: `img${n}`, href, mediaType, blob });
    return href;
  }

  /** A short, log-friendly description of an image source. */
  private srcLabel(src: string): string {
    if (src.startsWith('data:')) return 'embedded image';
    return src.length > 80 ? `${src.slice(0, 77)}...` : src;
  }

  /** Give a heading a stable anchor and remember it for the navigation. */
  private addHeading(level: number, text: string): string {
    const id = `ink-h-${++this.headingCounter}`;
    if (text) this.currentHeadings.push({ level, id, text });
    return id;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Private Methods - Front/back matter, separators, worldbuilding
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Process frontmatter item. Null when a page of typed text has none.
   */
  private processFrontmatter(
    item: FrontmatterItem,
    metadata: PublishMetadata
  ): Chapter | null {
    let body: string;
    let title: string;
    let epubType: string;

    if (item.contentType === FrontmatterType.TitlePage) {
      title = 'Title Page';
      epubType = 'titlepage';
      body = titlePageHtml(metadata, this.direction, {
        series: this.seriesLine(metadata),
      });
    } else if (item.contentType === FrontmatterType.Copyright) {
      title = 'Copyright';
      epubType = 'copyright-page';
      body = copyrightHtml(metadata, this.direction);
    } else {
      const content = matterContent(item, metadata);
      if (!content) return null;
      title = content.title;
      epubType =
        item.contentType === FrontmatterType.Custom
          ? 'preface'
          : this.matterEpubType(item.contentType);
      body = matterHtml(item, content, this.direction);
    }

    return {
      id: `frontmatter-${item.id}`,
      title,
      kind: 'frontmatter',
      filename: '',
      body,
      level: 0,
      part: 'frontmatter',
      epubType,
      // Title and copyright pages are not usually listed in a contents page.
      inToc: !isGeneratedMatter(item.contentType),
      headings: [],
    };
  }

  /**
   * Scene and chapter breaks belong to the end of the preceding chapter; a
   * content document holding only a break would show up as a near-blank
   * page. Page breaks need nothing: every content document starts a page.
   */
  private applySeparator(
    item: SeparatorItem,
    slots: Slot[],
    options: PublishOptions
  ): void {
    let markup: string;
    switch (item.style) {
      case SeparatorStyle.SceneBreak:
        markup = `<p class="ink-scene-break" role="separator">${this.textHtml(
          item.customText || options.sceneBreakText || '* * *'
        )}</p>`;
        break;
      case SeparatorStyle.ChapterBreak:
        markup = '<hr class="ink-chapter-break" />';
        break;
      default:
        return;
    }

    for (let i = slots.length - 1; i >= 0; i--) {
      const slot = slots[i];
      if (slot.type === 'chapter') {
        slot.chapter.body += `\n${markup}`;
        return;
      }
    }
    // A break before any content has nothing to separate.
  }

  /**
   * Process backmatter item. Null when it has no text to print.
   */
  private processBackmatter(
    item: BackmatterItem,
    metadata: PublishMetadata
  ): Chapter | null {
    const content = matterContent(item, metadata);
    if (!content) return null;
    return {
      id: `backmatter-${item.id}`,
      title: content.title,
      kind: 'backmatter',
      filename: '',
      body: matterHtml(item, content, this.direction),
      level: 0,
      part: 'backmatter',
      epubType: this.matterEpubType(item.contentType),
      inToc: true,
      headings: [],
    };
  }

  /** Structural semantics of a front or back matter page. */
  private matterEpubType(
    contentType: FrontmatterType | BackmatterType
  ): string {
    switch (contentType) {
      case FrontmatterType.Dedication:
        return 'dedication';
      case FrontmatterType.Epigraph:
        return 'epigraph';
      case BackmatterType.AboutAuthor:
        return 'contributors';
      case BackmatterType.Acknowledgments:
        return 'acknowledgments';
      default:
        return 'appendix';
    }
  }

  /**
   * Build a minimal {@link WorldbuildingItem} for a single worldbuilding
   * element added inline via the publish plan. Suppresses section title.
   */
  private singleEntryWbItem(elementId: string): WorldbuildingItem {
    return {
      id: `wb-inline-${elementId}`,
      type: PublishPlanItemType.Worldbuilding,
      categories: [],
      format: 'inline',
      title: '',
    };
  }

  /**
   * Render the inner XHTML for a single inline worldbuilding element,
   * wrapped in the standard `<section class="ink-wb-section">` so global
   * WB styles still apply. Returns an empty string when no entry is
   * produced.
   */
  private async renderInlineWbHtml(
    item: WorldbuildingItem,
    elements: Element[]
  ): Promise<string> {
    const entries = typesetEntries(
      await this.worldbuildingRenderer.renderItem(item, elements),
      this.typography
    );
    if (entries.length === 0) return '';
    // Sequential: entries render in order and package their images as they go.
    const rendered = await mapSequential(entries, entry =>
      this.renderWorldbuildingEntry(entry)
    );
    return [`<div class="ink-wb-section">`, ...rendered, '</div>'].join('\n');
  }

  /**
   * Process a Worldbuilding plan item into a single EPUB chapter (one file
   * containing all included entries).
   */
  private async processWorldbuilding(
    item: WorldbuildingItem,
    elements: Element[]
  ): Promise<Chapter[]> {
    const entries = typesetEntries(
      await this.worldbuildingRenderer.renderItem(item, elements),
      this.typography
    );
    if (entries.length === 0) return [];
    // Headings in prose tabs are not navigation entries, and must not be added
    // to the chapter before.
    this.currentHeadings = [];
    const title = item.title || 'Worldbuilding';
    // Sequential: entries render in order and package their images as they go.
    const rendered = await mapSequential(entries, entry =>
      this.renderWorldbuildingEntry(entry)
    );
    const parts = [
      `<div class="ink-wb-section">`,
      ...(item.title
        ? [`<h2 class="ink-wb-section-title">${this.textHtml(item.title)}</h2>`]
        : []),
      ...rendered,
      '</div>',
    ];
    return [
      {
        id: `worldbuilding-${item.id}`,
        title,
        kind: 'worldbuilding',
        filename: '',
        body: parts.join('\n'),
        level: 0,
        part: item.format === 'appendix' ? 'backmatter' : 'bodymatter',
        epubType: item.format === 'appendix' ? 'appendix' : 'chapter',
        inToc: true,
        headings: [],
      },
    ];
  }

  private async renderWorldbuildingEntry(
    entry: RenderedWorldbuildingEntry
  ): Promise<string> {
    const layoutClass = `ink-wb-layout-${cssSafe(entry.layout)}`;
    const schemaClass = entry.schemaId
      ? ` ink-wb-schema-${cssSafe(entry.schemaId)}`
      : '';
    const parts: string[] = [];
    parts.push(
      `<article class="ink-wb-entry ${layoutClass}${schemaClass}">`,
      `<h3 class="ink-wb-entry-title">${this.textHtml(entry.title)}</h3>`
    );
    if (entry.imageRef) {
      const href = await this.resolveImage(entry.imageRef);
      if (href) {
        parts.push(
          `<img class="ink-wb-entry-image" src="${href}" alt="${escapeXml(entry.title)}" />`
        );
      }
    }
    if (entry.description) {
      const dir = dirAttribute(ownDirection(entry.description, this.direction));
      parts.push(
        `<p class="ink-wb-entry-description"${dir}>${escapeXml(entry.description)}</p>`
      );
    }
    // Sequential: images are packaged (and named) in reading order.
    await forEachSequential(entry.tabs, async tab => {
      parts.push(
        `<section class="ink-wb-tab" data-tab="${cssSafe(tab.key)}">`,
        `<h4 class="ink-wb-tab-heading">${this.textHtml(tab.label)}</h4>`,
        await this.renderWorldbuildingTabBody(entry, tab),
        '</section>'
      );
    });
    parts.push('</article>');
    return parts.join('\n');
  }

  /** A tab below its heading: its text, a picture of its canvas or its fields. */
  private async renderWorldbuildingTabBody(
    entry: RenderedWorldbuildingEntry,
    tab: RenderedWorldbuildingTab
  ): Promise<string> {
    if (tab.proseDocumentId) {
      const html = await this.documentXhtml(
        tab.proseDocumentId,
        `${entry.title}: ${tab.label}`,
        TAB_HEADING_LEVEL + 1
      );
      return `<div class="ink-wb-prose">${html}</div>`;
    }
    if (tab.canvasImage) {
      const href = await this.resolveImage(tab.canvasImage);
      const alt = escapeXml(`${entry.title}: ${tab.label}`);
      return href
        ? `<img class="ink-wb-canvas" src="${href}" alt="${alt}" />`
        : '';
    }
    return fieldsHtml(tab.fields, {
      direction: this.direction,
      element: this.book.element,
    });
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Private Methods - EPUB Structure
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Give every content document a unique filename. Numbering is global
   * across the whole book so two items can never write the same file.
   */
  private assignFilenames(chapters: Chapter[]): void {
    chapters.forEach((chapter, i) => {
      chapter.filename = `${chapter.kind}_${String(i + 1).padStart(3, '0')}.xhtml`;
    });
  }

  /**
   * Point element references at the chapter that holds the referenced
   * element, or drop the link (keeping its text) when that element is not
   * part of the book.
   */
  private resolveElementRefs(chapters: Chapter[]): void {
    const fileById = new Map<string, string>();
    for (const chapter of chapters) {
      if (!fileById.has(chapter.id)) fileById.set(chapter.id, chapter.filename);
    }
    const pattern = new RegExp(
      `<a class="ink-mark-link ink-element-ref" href="${ELEMENT_REF_SCHEME}([^"]*)">(.*?)</a>`,
      'gs'
    );
    for (const chapter of chapters) {
      chapter.body = chapter.body.replaceAll(
        pattern,
        (_match, escapedId: string, text: string) => {
          const id = this.unescapeXml(escapedId);
          const file = fileById.get(id);
          if (!file || file === chapter.filename) return text;
          return `<a class="ink-mark-link ink-element-ref" href="${file}">${text}</a>`;
        }
      );
    }
  }

  private unescapeXml(str: string): string {
    return str
      .replaceAll('&quot;', '"')
      .replaceAll('&#39;', "'")
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&');
  }

  /**
   * Add container.xml to the EPUB
   */
  private addContainerXml(zip: JSZip): void {
    const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

    zip.file('META-INF/container.xml', containerXml);
  }

  /**
   * Add all content files to the EPUB
   */
  private addContentFiles(zip: JSZip, slots: Slot[], plan: PublishPlan): void {
    const metadata = plan.metadata;
    const language = normalizeLanguage(metadata.language);
    const chapters = this.chaptersOf(slots);
    const tocSlot = slots.find(s => s.type === 'toc');
    const toc = this.buildTableOfContents(slots);

    // Add cover image if available
    if (this.coverImageData) {
      const ext = this.getCoverImageExtension();
      zip.file(`OEBPS/images/cover.${ext}`, this.coverImageData.blob);

      // Add cover page XHTML
      zip.file(
        'OEBPS/cover.xhtml',
        this.generateCoverPage(ext, metadata.title, language)
      );
    }

    for (const image of this.images) {
      zip.file(`OEBPS/${image.href}`, image.blob);
    }

    // Add chapters
    for (const chapter of chapters) {
      zip.file(
        `OEBPS/${chapter.filename}`,
        this.wrapInXhtml(chapter, metadata.title, language)
      );
    }

    // Add stylesheet
    zip.file(
      'OEBPS/styles.css',
      this.cssEmitter.emitEpubStylesheet(
        plan.styles ?? createDefaultPublishStyles(),
        this.direction
      )
    );

    const identifier = this.bookIdentifier(plan);

    // Add OPF (package) file
    zip.file(
      'OEBPS/content.opf',
      this.generateOpf(slots, metadata, identifier, language)
    );

    // Add NCX (navigation) file
    zip.file('OEBPS/toc.ncx', this.generateNcx(toc, metadata, identifier));

    // Add NAV (EPUB3 navigation) file
    zip.file(
      'OEBPS/nav.xhtml',
      this.generateNav(
        toc,
        chapters,
        language,
        tocSlot?.type === 'toc' ? tocSlot.item : null
      )
    );
  }

  /**
   * The package identifier. An ISBN wins; otherwise a UUID derived from the
   * project and plan, so every export of the same plan is recognised by
   * reading systems as the same book.
   */
  private bookIdentifier(plan: PublishPlan): string {
    const isbn = normalizeIsbn(plan.metadata.isbn);
    if (isbn) return `urn:isbn:${isbn}`;
    const project = this.projectStateService.project();
    const seed = `inkweld:${project?.username ?? ''}/${project?.slug ?? ''}:${plan.id}`;
    return `urn:uuid:${stableUuid(seed)}`;
  }

  /**
   * Get file extension for cover image based on MIME type
   */
  private getCoverImageExtension(): string {
    if (!this.coverImageData) return 'jpg';
    return coreImageExtension(this.coverImageData.mimeType) ?? 'jpg';
  }

  /**
   * Generate cover page XHTML
   */
  private generateCoverPage(
    imageExt: string,
    bookTitle: string,
    language: string
  ): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"${this.langAttrs(language)}>
<head>
  <title>Cover</title>
  <style>
    html, body { margin: 0; padding: 0; height: 100%; }
    .ink-cover { height: 100%; margin: 0; padding: 0; text-align: center; page-break-after: always; }
    .ink-cover img { max-width: 100%; max-height: 100%; }
  </style>
</head>
<body epub:type="cover">
  <section class="ink-cover" epub:type="cover">
    <img role="doc-cover" src="images/cover.${imageExt}" alt="${escapeXml(`Cover of ${bookTitle}`)}"/>
  </section>
</body>
</html>`;
  }

  /**
   * Build the book's navigation tree from reading order. Folder groups nest
   * their children, and headings inside a chapter become its sub-entries.
   */
  private buildTableOfContents(slots: Slot[]): NavNode[] {
    const flat: FlatNavEntry[] = [];
    for (const slot of slots) {
      if (slot.type === 'group') {
        flat.push({ title: slot.title, level: slot.level });
        continue;
      }
      if (slot.type !== 'chapter') continue;
      const chapter = slot.chapter;
      if (!chapter.inToc || !chapter.title) continue;
      flat.push(
        { title: chapter.title, href: chapter.filename, level: chapter.level },
        ...this.headingEntries(chapter)
      );
    }
    return buildNavTree(flat);
  }

  /**
   * Navigation entries for the headings inside a chapter, nested below it.
   * A leading heading that repeats the chapter's own title is skipped, since
   * documents commonly open with their title.
   */
  private headingEntries(chapter: Chapter): FlatNavEntry[] {
    const headings = chapter.headings.filter(
      h => h.level <= MAX_NAV_HEADING_LEVEL
    );
    const titles = [chapter.title, chapter.rawTitle]
      .filter(Boolean)
      .map(t => t!.trim().toLowerCase());
    if (headings.length && titles.includes(headings[0].text.toLowerCase())) {
      headings.shift();
    }
    if (headings.length === 0) return [];
    const minLevel = Math.min(...headings.map(h => h.level));
    return headings.map(h => ({
      title: h.text,
      href: `${chapter.filename}#${h.id}`,
      level: chapter.level + 1 + (h.level - minLevel),
    }));
  }

  /**
   * Generate OPF (package) file
   */
  private generateOpf(
    slots: Slot[],
    metadata: PublishMetadata,
    identifier: string,
    language: string
  ): string {
    const chapters = this.chaptersOf(slots);
    const hasCover = this.coverImageData !== null;
    const now = new Date();
    const coverExt = this.getCoverImageExtension();
    const coverMimeType = this.coverImageData?.mimeType || 'image/jpeg';

    // Build manifest items
    const manifestParts: string[] = [];

    // Add cover items if present
    if (hasCover) {
      manifestParts.push(
        `    <item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>`,
        `    <item id="cover-image" href="images/cover.${coverExt}" media-type="${coverMimeType}" properties="cover-image"/>`
      );
    }

    for (const image of this.images) {
      manifestParts.push(
        `    <item id="${image.id}" href="${image.href}" media-type="${image.mediaType}"/>`
      );
    }

    chapters.forEach((ch, i) => {
      manifestParts.push(
        `    <item id="chapter${i}" href="${ch.filename}" media-type="application/xhtml+xml"/>`
      );
    });

    const manifestItems = manifestParts.join('\n');

    // Build spine items in reading order (cover first if present)
    const spineParts: string[] = [];
    if (hasCover) {
      spineParts.push(`    <itemref idref="cover"/>`);
    }
    let chapterIndex = 0;
    // A file can only be in the reading order once: the first contents page
    const contentsPage = slots.find(slot => slot.type === 'toc');
    for (const slot of slots) {
      if (slot.type === 'chapter') {
        spineParts.push(`    <itemref idref="chapter${chapterIndex++}"/>`);
      } else if (slot === contentsPage) {
        spineParts.push(`    <itemref idref="nav"/>`);
      }
    }
    const spineItems = spineParts.join('\n');
    const rtl =
      this.direction === 'rtl' ? ' page-progression-direction="rtl"' : '';

    return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId" xml:lang="${language}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
${this.opfMetadata(metadata, identifier, language, now, hasCover)}
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="css" href="styles.css" media-type="text/css"/>
${manifestItems}
  </manifest>
  <spine toc="ncx"${rtl}>
${spineItems}
  </spine>
${this.opfGuide(slots, hasCover)}
</package>`;
  }

  /** The `<metadata>` children: Dublin Core, refinements and a11y. */
  private opfMetadata(
    metadata: PublishMetadata,
    identifier: string,
    language: string,
    now: Date,
    hasCover: boolean
  ): string {
    const lines: string[] = [
      `<dc:identifier id="BookId">${escapeXml(identifier)}</dc:identifier>`,
      `<dc:title id="title">${escapeXml(metadata.title || 'Untitled')}</dc:title>`,
      `<meta refines="#title" property="title-type">main</meta>`,
    ];
    if (metadata.subtitle) {
      lines.push(
        `<dc:title id="subtitle">${escapeXml(metadata.subtitle)}</dc:title>`,
        `<meta refines="#subtitle" property="title-type">subtitle</meta>`
      );
    }
    lines.push(
      ...this.creatorMetadata(metadata),
      `<dc:language>${language}</dc:language>`,
      `<dc:date>${now.toISOString().slice(0, 10)}</dc:date>`
    );
    if (metadata.publisher) {
      lines.push(
        `<dc:publisher>${escapeXml(metadata.publisher)}</dc:publisher>`
      );
    }
    if (metadata.description) {
      lines.push(
        `<dc:description>${escapeXml(metadata.description)}</dc:description>`
      );
    }
    if (metadata.copyright) {
      lines.push(`<dc:rights>${escapeXml(metadata.copyright)}</dc:rights>`);
    }
    for (const keyword of metadata.keywords ?? []) {
      if (keyword.trim()) {
        lines.push(`<dc:subject>${escapeXml(keyword.trim())}</dc:subject>`);
      }
    }
    lines.push(...this.seriesMetadata(metadata));
    if (hasCover) {
      // EPUB 2 cover hint, still required by Kindle and older readers.
      lines.push(`<meta name="cover" content="cover-image"/>`);
    }
    lines.push(
      ...this.accessibilityMetadata(),
      `<meta property="dcterms:modified">${epubTimestamp(now)}</meta>`
    );
    return lines.map(l => `    ${l}`).join('\n');
  }

  /** The author, with its MARC role and optional sort form. */
  private creatorMetadata(metadata: PublishMetadata): string[] {
    if (!metadata.author) return [];
    const lines = [
      `<dc:creator id="creator">${escapeXml(metadata.author)}</dc:creator>`,
      `<meta refines="#creator" property="role" scheme="marc:relators">aut</meta>`,
    ];
    if (metadata.authorSort) {
      lines.push(
        `<meta refines="#creator" property="file-as">${escapeXml(metadata.authorSort)}</meta>`
      );
    }
    return lines;
  }

  /**
   * Series membership as an EPUB 3 collection, plus Calibre's EPUB 2 series
   * metadata, which Calibre and Kobo read.
   */
  private seriesMetadata(metadata: PublishMetadata): string[] {
    if (!metadata.series) return [];
    const series = escapeXml(metadata.series);
    const hasNumber = metadata.seriesNumber !== undefined;
    return [
      `<meta property="belongs-to-collection" id="series">${series}</meta>`,
      `<meta refines="#series" property="collection-type">series</meta>`,
      ...(hasNumber
        ? [
            `<meta refines="#series" property="group-position">${metadata.seriesNumber}</meta>`,
          ]
        : []),
      `<meta name="calibre:series" content="${series}"/>`,
      ...(hasNumber
        ? [
            `<meta name="calibre:series_index" content="${metadata.seriesNumber}"/>`,
          ]
        : []),
    ];
  }

  /**
   * Schema.org accessibility metadata (EPUB Accessibility 1.1). Stores and
   * library platforms surface these, and EPUBCheck/Ace report their absence.
   */
  private accessibilityMetadata(): string[] {
    const hasImages = this.images.length > 0 || this.coverImageData !== null;
    const lines = [
      `<meta property="schema:accessMode">textual</meta>`,
      ...(hasImages
        ? [`<meta property="schema:accessMode">visual</meta>`]
        : []),
      `<meta property="schema:accessModeSufficient">textual</meta>`,
      `<meta property="schema:accessibilityFeature">structuralNavigation</meta>`,
      `<meta property="schema:accessibilityFeature">tableOfContents</meta>`,
      `<meta property="schema:accessibilityFeature">readingOrder</meta>`,
      `<meta property="schema:accessibilityHazard">none</meta>`,
      `<meta property="schema:accessibilitySummary">This publication includes structural navigation and a table of contents, and its reading order matches the order of the text.</meta>`,
    ];
    return lines;
  }

  /** EPUB 2 `<guide>`; Kindle uses it to find the cover and the start. */
  private opfGuide(slots: Slot[], hasCover: boolean): string {
    const refs: string[] = [];
    if (hasCover) {
      refs.push(
        `    <reference type="cover" title="Cover" href="cover.xhtml"/>`
      );
    }
    if (slots.some(s => s.type === 'toc')) {
      refs.push(
        `    <reference type="toc" title="Table of Contents" href="nav.xhtml"/>`
      );
    }
    const start = this.startOfContent(this.chaptersOf(slots));
    if (start) {
      refs.push(
        `    <reference type="text" title="Start of Content" href="${start.filename}"/>`
      );
    }
    if (refs.length === 0) return '';
    return `  <guide>\n${refs.join('\n')}\n  </guide>`;
  }

  /** The first body chapter, where "start reading" should land. */
  private startOfContent(chapters: Chapter[]): Chapter | undefined {
    return chapters.find(c => c.part === 'bodymatter') ?? chapters[0];
  }

  /**
   * Generate NCX (navigation) file
   */
  private generateNcx(
    toc: NavNode[],
    metadata: PublishMetadata,
    identifier: string
  ): string {
    let entries = 0;
    // A folder leads to its first chapter. Entries that lead to the same place
    // must have the same number in the reading order.
    const playOrders = new Map<string, number>();
    const render = (nodes: NavNode[], indent: string): string =>
      nodes
        .map(node => {
          const href = firstHref(node);
          if (!href) return '';
          // Before the children take theirs
          const id = ++entries;
          const playOrder = playOrders.get(href) ?? playOrders.size + 1;
          playOrders.set(href, playOrder);
          const children = render(node.children, `${indent}  `);
          return `
${indent}<navPoint id="navPoint-${id}" playOrder="${playOrder}">
${indent}  <navLabel>
${indent}    <text>${escapeXml(node.title)}</text>
${indent}  </navLabel>
${indent}  <content src="${href}"/>${children}
${indent}</navPoint>`;
        })
        .join('');

    const navPoints = render(toc, '    ');

    return `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeXml(identifier)}"/>
    <meta name="dtb:depth" content="${Math.max(1, navTreeDepth(toc))}"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle>
    <text>${escapeXml(metadata.title)}</text>
  </docTitle>
  <navMap>${navPoints}
  </navMap>
</ncx>`;
  }

  /**
   * Generate NAV (EPUB3 navigation) file. It doubles as the visible table
   * of contents when the plan places one in reading order: levels deeper
   * than the plan's TOC depth stay available to the reader's navigation
   * but are hidden on the page.
   */
  private generateNav(
    toc: NavNode[],
    chapters: Chapter[],
    language: string,
    tocItem: TableOfContentsItem | null
  ): string {
    const title = tocItem?.title || 'Table of Contents';
    const visibleDepth = Math.max(1, tocItem?.depth ?? 1);

    const render = (nodes: NavNode[], indent: string): string =>
      nodes
        .map(node => {
          const label = node.href
            ? `<a href="${node.href}">${this.textHtml(node.title)}</a>`
            : `<span>${this.textHtml(node.title)}</span>`;
          const hidden =
            node.depth + 1 >= visibleDepth && tocItem ? ' hidden=""' : '';
          const childItems = render(node.children, indent + '    ');
          const children = node.children.length
            ? `\n${indent}  <ol class="ink-toc-list"${hidden}>\n${childItems}\n${indent}  </ol>\n${indent}`
            : '';
          return `${indent}<li class="ink-toc-entry">${label}${children}</li>`;
        })
        .join('\n');

    const landmarks: string[] = [];
    if (this.coverImageData) {
      landmarks.push(
        `      <li><a epub:type="cover" href="cover.xhtml">Cover</a></li>`
      );
    }
    // Without a contents page this file is not one of the book's pages, and a
    // landmark may only lead to those
    if (tocItem) {
      landmarks.push(
        `      <li><a epub:type="toc" href="nav.xhtml">${this.textHtml(title)}</a></li>`
      );
    }
    const start = this.startOfContent(chapters);
    if (start) {
      landmarks.push(
        `      <li><a epub:type="bodymatter" href="${start.filename}">Start of Content</a></li>`
      );
    }

    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"${this.langAttrs(language)}>
<head>
  <title>${escapeXml(title)}</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body epub:type="frontmatter">
  <nav epub:type="toc" id="toc" role="doc-toc">
    <h1 class="ink-toc-title">${this.textHtml(title)}</h1>
    <ol class="ink-toc-list">
${render(toc, '      ')}
    </ol>
  </nav>
  <nav epub:type="landmarks" id="landmarks" hidden="">
    <h2>Landmarks</h2>
    <ol>
${landmarks.join('\n')}
    </ol>
  </nav>
</body>
</html>`;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Private Methods - Utilities
  // ─────────────────────────────────────────────────────────────────────────────

  /** A text that stands on its own beside others, such as a title or a name. */
  private textHtml(text: string): string {
    return textHtml(text, this.direction);
  }

  private langAttrs(language: string): string {
    const dir = this.direction === 'rtl' ? dirAttribute('rtl') : '';
    return ` xml:lang="${language}" lang="${language}"${dir}`;
  }

  /**
   * Wrap a chapter's body in an XHTML content document with structural
   * semantics (`epub:type` plus the matching DPUB-ARIA role).
   */
  private wrapInXhtml(
    chapter: Chapter,
    bookTitle: string,
    language: string
  ): string {
    const title = chapter.title || bookTitle || 'Untitled';
    const role = this.ariaRole(chapter.epubType);
    const roleAttr = role ? ` role="${role}"` : '';
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"${this.langAttrs(language)}>
<head>
  <title>${escapeXml(title)}</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body epub:type="${chapter.part}">
<section epub:type="${chapter.epubType}"${roleAttr} aria-label="${escapeXml(title)}">
${chapter.body}
</section>
</body>
</html>`;
  }

  /** DPUB-ARIA role for an `epub:type`, where a matching one exists. */
  private ariaRole(epubType: string): string | null {
    switch (epubType) {
      case 'chapter':
        return 'doc-chapter';
      case 'dedication':
        return 'doc-dedication';
      case 'epigraph':
        return 'doc-epigraph';
      case 'preface':
        return 'doc-preface';
      case 'acknowledgments':
        return 'doc-acknowledgments';
      case 'appendix':
        return 'doc-appendix';
      default:
        return null;
    }
  }

  /** The heading to inject above a document's body, or null for none. */
  private chapterHeading(
    title: string,
    chapterNumber: number,
    isChapter: boolean,
    options: PublishOptions
  ): string | null {
    return chapterHeadingFor(
      title,
      chapterNumber,
      isChapter,
      options,
      n => this.toRoman(n),
      n => this.toWritten(n)
    );
  }

  /**
   * Format chapter title with numbering
   */
  private formatChapterTitle(
    title: string,
    chapterNumber: number,
    isChapter: boolean,
    options: PublishOptions
  ): string {
    if (!isChapter || options.chapterNumbering === ChapterNumbering.None) {
      return title;
    }

    let prefix = '';
    switch (options.chapterNumbering) {
      case ChapterNumbering.Numeric:
        prefix = `Chapter ${chapterNumber + 1}: `;
        break;
      case ChapterNumbering.Roman:
        prefix = `Chapter ${this.toRoman(chapterNumber + 1)}: `;
        break;
      case ChapterNumbering.Written:
        prefix = `Chapter ${this.toWritten(chapterNumber + 1)}: `;
        break;
    }

    return prefix + title;
  }

  /** The series of a book, for its title page. */
  private seriesLine({ series, seriesNumber }: PublishMetadata): string {
    if (!series || seriesNumber === undefined) return series ?? '';
    return `${series}, Book ${seriesNumber}`;
  }

  /**
   * Convert number to Roman numerals
   */
  private toRoman(num: number): string {
    const romanNumerals: [number, string][] = [
      [1000, 'M'],
      [900, 'CM'],
      [500, 'D'],
      [400, 'CD'],
      [100, 'C'],
      [90, 'XC'],
      [50, 'L'],
      [40, 'XL'],
      [10, 'X'],
      [9, 'IX'],
      [5, 'V'],
      [4, 'IV'],
      [1, 'I'],
    ];

    let result = '';
    let remaining = num;

    for (const [value, symbol] of romanNumerals) {
      while (remaining >= value) {
        result += symbol;
        remaining -= value;
      }
    }

    return result;
  }

  /**
   * Convert number to written form
   */
  private toWritten(num: number): string {
    const words = [
      '',
      'One',
      'Two',
      'Three',
      'Four',
      'Five',
      'Six',
      'Seven',
      'Eight',
      'Nine',
      'Ten',
      'Eleven',
      'Twelve',
      'Thirteen',
      'Fourteen',
      'Fifteen',
      'Sixteen',
      'Seventeen',
      'Eighteen',
      'Nineteen',
    ];
    const tens = [
      '',
      '',
      'Twenty',
      'Thirty',
      'Forty',
      'Fifty',
      'Sixty',
      'Seventy',
      'Eighty',
      'Ninety',
    ];

    if (num < 20) return words[num];
    if (num < 100) {
      return (
        tens[Math.floor(num / 10)] + (num % 10 ? '-' + words[num % 10] : '')
      );
    }
    return String(num);
  }

  /**
   * Generate filename from title
   */
  private generateFilename(title: string): string {
    const slug = title
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, '-')
      .replaceAll(/^-|-$/g, '');
    return `${slug || 'book'}.epub`;
  }

  /**
   * Count words in XHTML body content
   */
  /**
   * Format file size for display
   */
  private formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
}
