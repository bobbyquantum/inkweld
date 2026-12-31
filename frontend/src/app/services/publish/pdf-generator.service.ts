import { inject, Injectable } from '@angular/core';
import { forEachSequential } from '@inkweld/async';
import { type Element, ElementType } from '@inkweld/index';
import { TranslocoService } from '@jsverse/transloco';
import { isPublishableByDefault } from '@models/scene-metadata';
import { $typst, TypstSnippet } from '@myriaddreamin/typst.ts/contrib/snippet';
import { trimHyphens } from '@utils/string-utils';
import { isWorldbuildingType } from '@utils/worldbuilding.utils';
import { BehaviorSubject, type Observable, Subject } from 'rxjs';

import {
  type BackmatterItem,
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
  type WorldbuildingItem,
} from '../../models/publish-plan';
import { LoggerService } from '../core/logger.service';
import { LocalStorageService } from '../local/local-storage.service';
import { ProjectStateService } from '../project/project-state.service';
import { BookCoverService } from './book-cover.service';
import { chapterHeadingFor, headingOver } from './chapter-heading';
import { type DocumentNode, plainTextOf } from './document-node';
import { DocumentTextService } from './document-text.service';
import { keepEmptyLines } from './empty-lines';
import {
  copyrightLines,
  emptyMatterWarning,
  matterContent,
} from './matter-content';
import { TAB_HEADING_LEVEL } from './nested-headings';
import {
  collectImageSources,
  type PdfImageAsset,
  PdfImageAssets,
} from './pdf-image-assets';
import {
  packFieldRows,
  printBackground,
  splitLongText,
  typstLinearGradient,
} from './publish-entry-format';
import { PublishStyleResolverService } from './publish-style-resolver.service';
import { PublishTypstEmitterService } from './publish-typst-emitter.service';
import {
  typesetElements,
  typesetEntries,
  typesetPlan,
  typographyLanguageFor,
} from './typography';
import { typstDocument } from './typst-document';
import { typstPicture } from './typst-picture';
import { numberOr, typstColor } from './typst-style';
import { escapeTypst, typstString } from './typst-text';
import {
  type RenderedWorldbuildingEntry,
  type RenderedWorldbuildingField,
  type RenderedWorldbuildingTab,
  WorldbuildingPublishRendererService,
} from './worldbuilding-publish-renderer.service';

/**
 * Progress information for PDF generation
 */
export interface PdfProgress {
  phase: PdfPhase;
  overallProgress: number;
  message: string;
  detail?: string;
  currentItem?: string;
  totalItems: number;
  completedItems: number;
}

export enum PdfPhase {
  Idle = 'idle',
  Initializing = 'initializing',
  ProcessingContent = 'processing-content',
  GeneratingPdf = 'generating-pdf',
  Complete = 'complete',
  Error = 'error',
}

export interface PdfResult {
  success: boolean;
  file?: Blob;
  filename?: string;
  stats?: PublishStats;
  warnings: string[];
  error?: string;
}

/**
 * How long the font downloads may stand still before going without the rest.
 * They share the connection: on a slow one each can take a minute, and some
 * don't start until others are done.
 */
const FONT_STALL_MS = 10_000;

/**
 * Letters the bundled fonts don't have: anything past Western European, but
 * for a few that they do.
 */
const EXTRA_FONT_LETTER = /(?![ıŒœŌōŪū\u0080-\u00FF])[^\P{L}\p{ASCII}]/u;

/**
 * Internal context for PDF generation state
 */
/**
 * Where the cover image is mapped for Typst. Absolute, like every image
 * path: typst.ts compiles `mainContent` from a file in `/tmp`, so a relative
 * path would resolve under `/tmp` and never find the shadow file. It has no
 * file ending: Typst would go by that, and a cover can be a PNG or a JPEG.
 */
const COVER_SHADOW_PATH = '/cover';

/** Read a response to its end, reporting every piece that arrives. */
function readAll(
  response: Response,
  onProgress: () => void
): Promise<ArrayBuffer> {
  const reporter = new TransformStream<Uint8Array, Uint8Array>({
    transform: (piece, controller) => {
      onProgress();
      controller.enqueue(piece);
    },
  });
  return new Response(response.body?.pipeThrough(reporter)).arrayBuffer();
}

interface PdfContext {
  markup: string;
  options: PublishOptions;
  wordCount: number;
  chapterCount: number;
  /** The page style asks for two text columns. */
  twoColumns: boolean;
  /** Things left out of the book, shown to the user after publishing. */
  warnings: string[];
}

/** How a document stands in the book. */
interface Placement {
  /** Its name, for the contents page and for warnings. */
  name: string;
  /** What the plan prints over it, if anything. */
  title: string | null;
  /** The plan lists it as a chapter, so it opens a page even without a title. */
  isChapter: boolean;
}

/** The headings in a tab come next to that of the tab, the third level. */
const TAB_OUTLINE_SHIFT = 3 - TAB_HEADING_LEVEL;

/**
 * URLs of bundled font files preloaded into the Typst WASM compiler.
 *
 * **Format must be TTF/OTF.** The WASM compiler parses fonts via
 * `ttf-parser`, which rejects woff/woff2 silently — Typst then falls
 * back to its default Libertinus Serif and font-preset switching has no
 * visible effect. The `@fontsource/*` packages we use for browser CSS
 * only ship woff/woff2, so TTFs are downloaded by
 * `frontend/scripts/fetch-publish-fonts.mjs` during `bun install` and
 * placed in `frontend/public/assets/fonts/` (gitignored). Angular serves
 * `public/` as static assets, so they are reachable at the URLs below.
 *
 * Typst resolves the `font:` argument by matching the family name
 * embedded in the font file, so the URL list itself just needs to cover
 * every variant (regular / italic / bold / bold-italic) we want
 * available in PDF output without weight-synthesis or italic-faux
 * artefacts.
 *
 * Exported for testing — `publish-style.spec.ts` and the spec for this
 * service assert every URL points at a bundled family present in
 * `PUBLISH_FONT_TOKENS` and that the list contains exactly 4 variants
 * per family.
 */
export const BUNDLED_TYPST_FONT_URLS: readonly string[] = [
  // EB Garamond (serifBook)
  'assets/fonts/eb-garamond-latin-400-normal.ttf',
  'assets/fonts/eb-garamond-latin-400-italic.ttf',
  'assets/fonts/eb-garamond-latin-700-normal.ttf',
  'assets/fonts/eb-garamond-latin-700-italic.ttf',
  // Source Serif 4 (serifClassic)
  'assets/fonts/source-serif-4-latin-400-normal.ttf',
  'assets/fonts/source-serif-4-latin-400-italic.ttf',
  'assets/fonts/source-serif-4-latin-700-normal.ttf',
  'assets/fonts/source-serif-4-latin-700-italic.ttf',
  // Source Sans 3 (sansClean)
  'assets/fonts/source-sans-3-latin-400-normal.ttf',
  'assets/fonts/source-sans-3-latin-400-italic.ttf',
  'assets/fonts/source-sans-3-latin-700-normal.ttf',
  'assets/fonts/source-sans-3-latin-700-italic.ttf',
  // Lato (sansHumanist)
  'assets/fonts/lato-latin-400-normal.ttf',
  'assets/fonts/lato-latin-400-italic.ttf',
  'assets/fonts/lato-latin-700-normal.ttf',
  'assets/fonts/lato-latin-700-italic.ttf',
  // Source Code Pro (mono)
  'assets/fonts/source-code-pro-latin-400-normal.ttf',
  'assets/fonts/source-code-pro-latin-400-italic.ttf',
  'assets/fonts/source-code-pro-latin-700-normal.ttf',
  'assets/fonts/source-code-pro-latin-700-italic.ttf',
  // Courier Prime (serifManuscript)
  'assets/fonts/courier-prime-latin-400-normal.ttf',
  'assets/fonts/courier-prime-latin-400-italic.ttf',
  'assets/fonts/courier-prime-latin-700-normal.ttf',
  'assets/fonts/courier-prime-latin-700-italic.ttf',
];

/**
 * PDF Generator Service using Typst
 *
 * Generates high-quality PDF documents using the Typst typesetting system.
 */
@Injectable({
  providedIn: 'root',
})
export class PdfGeneratorService {
  private readonly logger = inject(LoggerService);
  private readonly transloco = inject(TranslocoService);
  private readonly documentText = inject(DocumentTextService);
  private readonly projectStateService = inject(ProjectStateService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly bookCover = inject(BookCoverService);
  private readonly typstEmitter = inject(PublishTypstEmitterService);
  private readonly styleResolver = inject(PublishStyleResolverService);
  private readonly worldbuildingRenderer = inject(
    WorldbuildingPublishRendererService
  );

  /** Whether this run has a cover, mapped at {@link COVER_SHADOW_PATH}. */
  private hasCover = false;

  /** Images registered with Typst for the current run. */
  private imageAssets: PdfImageAssets | null = null;
  /** Registered images by source, for the synchronous markup writers. */
  private readonly resolvedImages = new Map<string, PdfImageAsset>();

  private readonly progressSubject = new BehaviorSubject<PdfProgress>({
    phase: PdfPhase.Idle,
    overallProgress: 0,
    message: 'Ready',
    totalItems: 0,
    completedItems: 0,
  });

  private readonly completeSubject = new Subject<PdfResult>();
  private isCancelled = false;
  private isInitialized = false;

  readonly progress$: Observable<PdfProgress> =
    this.progressSubject.asObservable();
  readonly complete$: Observable<PdfResult> =
    this.completeSubject.asObservable();

  private initTypst(): void {
    if (this.isInitialized) return;

    try {
      // Use local WASM modules for offline capability
      $typst.setCompilerInitOptions({
        getModule: () => 'assets/wasm/typst_ts_web_compiler_bg.wasm',
      });
      $typst.setRendererInitOptions({
        getModule: () => 'assets/wasm/typst_ts_renderer_bg.wasm',
      });
      // Preload bundled fonts so the PDF compiler can resolve every family
      // listed in PUBLISH_FONT_TOKENS without requiring network access.
      // Files are copied to /assets/fonts/ at build time (see angular.json).
      // The PWA service worker prefetches them like any other asset, so
      // subsequent visits and offline use both work.
      $typst.use(
        // Typst's own fonts cover scripts the bundled Latin files don't, but
        // come from a CDN. They are a bonus: without this the compiler loads
        // them itself and fails when offline or when the CDN is blocked.
        // The fetcher is used for the bundled fonts below as well.
        TypstSnippet.preloadFontAssets({
          assets: ['text'],
          fetcher: input => this.fetchFont(input),
        }),
        TypstSnippet.preloadFonts([...BUNDLED_TYPST_FONT_URLS])
      );
      this.isInitialized = true;
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      if (errorMessage.includes('initialized')) {
        this.isInitialized = true;
        return;
      }
      this.logger.error('PdfGenerator', 'Failed to initialize Typst', error);
      throw error;
    }
  }

  /** Font files that arrived, and those that did not. */
  private readonly fonts = { loaded: 0, missing: 0 };

  /** When a piece of any font last arrived. */
  private lastFontProgress = 0;

  /** Fetch a font for the compiler, or an empty file when it can't be had. */
  private async fetchFont(input: string | URL | Request): Promise<Response> {
    const stalled = new AbortController();
    const onProgress = (): void => {
      this.lastFontProgress = Date.now();
    };
    onProgress();
    const watch = setInterval(() => {
      if (Date.now() - this.lastFontProgress >= FONT_STALL_MS) stalled.abort();
    }, 1000);
    try {
      const response = await fetch(input, { signal: stalled.signal });
      // A server may answer a missing file with the app's own page.
      const type = response.headers.get('content-type') ?? '';
      if (response.ok && !type.startsWith('text/html')) {
        // Read it here: a font that breaks off part-way did not arrive.
        const font = await readAll(response, onProgress);
        this.fonts.loaded++;
        return new Response(font);
      }
    } catch {
      // Offline or blocked; the other fonts may be enough.
    } finally {
      clearInterval(watch);
    }
    this.fonts.missing++;
    return new Response(new Uint8Array());
  }

  /** The compiler sets a book without any fonts as blank pages. */
  private assertFontsLoaded(): void {
    if (this.fonts.missing > 0 && this.fonts.loaded === 0) {
      throw new Error(
        'No fonts could be loaded, so the PDF would have no text. Check your connection, then reload the page.'
      );
    }
  }

  cancel(): void {
    this.isCancelled = true;
    this.updateProgress({
      phase: PdfPhase.Idle,
      message: 'Generation cancelled',
    });
  }

  /** Language to typeset quotes/dashes for, or null to leave text as typed. */
  private typography: string | null = null;

  async generatePdf(sourcePlan: PublishPlan): Promise<PdfResult> {
    const plan = typesetPlan(sourcePlan);
    this.isCancelled = false;
    this.hasCover = false;
    this.resetImages();
    this.typography = typographyLanguageFor(plan);
    const startTime = Date.now();
    const result: PdfResult = {
      success: false,
      warnings: [],
    };

    try {
      this.updateProgress({
        phase: PdfPhase.Initializing,
        overallProgress: 5,
        message: 'Initializing Typst...',
        totalItems: plan.items.length,
        completedItems: 0,
      });

      this.initTypst();

      // Load cover image if enabled
      if (plan.options.includeCover) {
        await this.loadCoverImage(result.warnings);
      }

      this.updateProgress({
        phase: PdfPhase.GeneratingPdf,
        overallProgress: 10,
        message: 'Processing content...',
      });

      const ctx = this.createContext(plan);

      // Process content into Typst markup
      await this.processContent(plan, ctx, result);

      if (this.isCancelled) {
        result.error = 'Generation cancelled';
        this.completeSubject.next(result);
        return result;
      }

      this.updateProgress({
        phase: PdfPhase.GeneratingPdf,
        overallProgress: 80,
        message: 'Compiling PDF...',
      });

      // Compile to PDF
      this.logger.debug(
        'PdfGenerator',
        'Compiling Typst markup:\n' + ctx.markup
      );
      const pdfData = await $typst.pdf({ mainContent: ctx.markup });
      if (this.isCancelled) {
        result.error = 'Generation cancelled';
        this.completeSubject.next(result);
        return result;
      }
      this.assertFontsLoaded();
      if (this.fonts.missing > 0 && EXTRA_FONT_LETTER.test(ctx.markup)) {
        result.warnings.push(
          this.transloco.translate('publish.complete.missingFonts')
        );
      }
      if (!pdfData) {
        throw new Error('Typst compilation failed to produce PDF data');
      }
      this.logger.debug(
        'PdfGenerator',
        `PDF compiled successfully, size: ${pdfData.length}`
      );

      const blob = new Blob([new Uint8Array(pdfData)], {
        type: 'application/pdf',
      });

      result.success = true;
      result.file = blob;
      result.filename = this.generateFilename(plan.metadata.title);
      result.stats = {
        wordCount: ctx.wordCount,
        chapterCount: ctx.chapterCount,
        documentCount: plan.items.filter(
          i => i.type === PublishPlanItemType.Element
        ).length,
        fileSize: blob.size,
        generationTimeMs: Date.now() - startTime,
      };

      this.updateProgress({
        phase: PdfPhase.Complete,
        overallProgress: 100,
        message: `PDF generated: ${this.formatFileSize(blob.size)}`,
      });

      this.completeSubject.next(result);
      return result;
    } catch (error: unknown) {
      console.error('PDF Generation Error:', error);
      if (error instanceof Error && error.stack) {
        console.error('Error Stack:', error.stack);
      }
      this.logger.error('PdfGenerator', 'Generation failed', error);
      result.error = error instanceof Error ? error.message : String(error);

      this.updateProgress({
        phase: PdfPhase.Error,
        message: result.error,
      });

      this.completeSubject.next(result);
      return result;
    }
  }

  private createContext(plan: PublishPlan): PdfContext {
    return {
      markup: this.getTypstTemplate(plan),
      options: plan.options,
      wordCount: 0,
      chapterCount: 0,
      twoColumns: this.styleResolver.resolvePage(plan.styles).columns === 2,
      warnings: [],
    };
  }

  /** The rules and functions of the book, which come before its text. */
  private getTypstTemplate(plan: PublishPlan): string {
    return (
      this.typstEmitter.emitDocumentInfo(plan.metadata) +
      this.typstEmitter.emitPreamble(plan.styles)
    );
  }

  private updateProgress(updates: Partial<PdfProgress>): void {
    const current = this.progressSubject.getValue();
    this.progressSubject.next({ ...current, ...updates });
  }

  private async loadCoverImage(warnings: string[]): Promise<void> {
    let bytes: ArrayBuffer | undefined;
    try {
      const cover = await this.bookCover.load(warnings);
      bytes = await cover?.arrayBuffer();
    } catch (error) {
      this.logger.warn('PdfGenerator', 'Failed to load cover image', error);
    }
    if (!bytes) return;
    await $typst.mapShadow(COVER_SHADOW_PATH, new Uint8Array(bytes));
    this.hasCover = true;
  }

  private async processContent(
    plan: PublishPlan,
    ctx: PdfContext,
    result: PdfResult
  ): Promise<void> {
    const elements = typesetElements(
      this.projectStateService.elements(),
      this.typography
    );
    let chapterNumber = 0;
    let processedCount = 0;

    this.updateProgress({
      phase: PdfPhase.ProcessingContent,
      message: `Processing content (0/${plan.items.length})...`,
    });

    this.generateFullBleedCover(ctx);

    // Sequential: the Typst markup is built in plan order and chapter numbers
    // depend on the items before them.
    await forEachSequential(plan.items, async item => {
      if (this.isCancelled) return;

      this.updateProgress({
        detail: `Processing item ${processedCount + 1}...`,
        completedItems: processedCount,
      });

      try {
        await this.processItem(item, elements, plan, ctx, chapterNumber);

        if (item.type === PublishPlanItemType.Element && item.isChapter) {
          chapterNumber++;
          ctx.chapterCount++;
        }
      } catch (error) {
        const errorMsg =
          error instanceof Error ? error.message : 'Unknown error';
        result.warnings.push(`Error processing item: ${errorMsg}`);
        this.logger.warn('PdfGenerator', `Error processing item`, error);
      }

      processedCount++;
      const progress = 10 + (processedCount / plan.items.length) * 60;
      this.updateProgress({
        overallProgress: Math.round(progress),
        message: `Processing content (${processedCount}/${plan.items.length})...`,
      });
    });
    result.warnings.push(...ctx.warnings);
  }

  private async processItem(
    item: PublishPlanItem,
    elements: Element[],
    plan: PublishPlan,
    ctx: PdfContext,
    chapterNumber: number
  ): Promise<void> {
    switch (item.type) {
      case PublishPlanItemType.Element:
        await this.processElementItem(item, elements, ctx, chapterNumber);
        break;

      case PublishPlanItemType.Separator:
        this.processSeparator(item, ctx);
        break;

      case PublishPlanItemType.Frontmatter:
        this.processFrontmatter(item, plan.metadata, ctx);
        break;

      case PublishPlanItemType.Backmatter:
        this.addMatterPage(item, plan.metadata, ctx);
        break;

      case PublishPlanItemType.TableOfContents:
        if (plan.options.includeToc === false) break;
        ctx.markup += `#contents([Table of Contents]${this.depthArg(item.depth)})\n\n`;
        break;

      case PublishPlanItemType.Worldbuilding:
        await this.processWorldbuilding(item, elements, ctx);
        break;
    }
  }

  /**
   * Levels that a contents page lists. A depth of 1 or more limits them; any
   * other value lists them all.
   */
  private depthArg(depth: number | undefined): string {
    return numberOr(depth, 0) >= 1 ? `, depth: ${Math.floor(depth!)}` : '';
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

  private async processWorldbuilding(
    item: WorldbuildingItem,
    elements: Element[],
    ctx: PdfContext
  ): Promise<void> {
    const entries = typesetEntries(
      await this.worldbuildingRenderer.renderItem(item, elements),
      this.typography
    );
    if (entries.length === 0) return;
    await this.registerImages(
      entries.flatMap(entry => {
        const background = printBackground(entry.appearance?.content);
        return [
          entry.imageRef,
          background?.type === 'image' ? background.src : undefined,
          ...entry.tabs.map(tab => tab.canvasImage),
        ];
      })
    );
    if (item.title) {
      ctx.markup += `#pagebreak(weak: true)\n`;
      ctx.markup += `#wb-section-title(float: true)[${escapeTypst(item.title)}]\n\n`;
    }
    // Sequential: entries are appended in order.
    await forEachSequential(entries, async entry => {
      ctx.markup += await this.renderWorldbuildingEntryTypst(entry, ctx);
    });
  }

  private async renderWorldbuildingEntryTypst(
    entry: RenderedWorldbuildingEntry,
    ctx: PdfContext
  ): Promise<string> {
    const parts: string[] = [];
    const titleArg = `[${escapeTypst(entry.title)}]`;
    const body: string[] = [];
    // The identity image was registered with Typst in processWorldbuilding;
    // one that failed to load is simply left out.
    const image = entry.imageRef
      ? this.resolvedImages.get(entry.imageRef)
      : undefined;
    const description = entry.description
      ? `#emph[${escapeTypst(entry.description)}]`
      : '';
    if (image) {
      body.push(this.worldbuildingImageTypst(image, description), '#v(4pt)');
    } else if (description) {
      body.push(description, '#v(4pt)');
    }
    // Sequential: tabs are appended in order.
    await forEachSequential(entry.tabs, async tab => {
      const tabBody = await this.renderWorldbuildingTabTypst(entry, tab, ctx);
      body.push(`#wb-tab([${escapeTypst(tab.label)}], [\n${tabBody}\n])`);
    });
    const fillArg = this.entryBackgroundArgs(entry);
    parts.push(
      `#wb-entry(${titleArg}, [\n${body.join('\n')}\n]${fillArg})\n\n`
    );
    return parts.join('');
  }

  /** A tab below its heading: its text, a picture of its canvas or its fields. */
  private renderWorldbuildingTabTypst(
    entry: RenderedWorldbuildingEntry,
    tab: RenderedWorldbuildingTab,
    ctx: PdfContext
  ): string | Promise<string> {
    if (tab.proseDocumentId) {
      return this.documentText.print(
        tab.proseDocumentId,
        {
          name: `${entry.title}: ${tab.label}`,
          typography: this.typography,
          headingLevel: TAB_HEADING_LEVEL + 1,
          warnings: ctx.warnings,
        },
        content => this.documentMarkup(content, TAB_OUTLINE_SHIFT)
      );
    }
    if (tab.canvasImage) {
      const canvas = this.resolvedImages.get(tab.canvasImage);
      return canvas
        ? typstPicture(canvas, { alt: `${entry.title}: ${tab.label}` })
        : '';
    }
    // Fields sit on the schema's 12-column layout grid, as in the editor
    // and the HTML output, so six ability scores share a row.
    const cells: string[] = [];
    const spans = tab.fields.map(f => this.fieldSpan(f.span, ctx.twoColumns));
    for (const [index, start] of packFieldRows(spans).entries()) {
      const f = tab.fields[index];
      if (start > 0) cells.push(`grid.cell(colspan: ${start})[]`);
      cells.push(
        `grid.cell(colspan: ${spans[index]})[#wb-cell([${escapeTypst(f.label)}], [${this.fieldValueTypst(f)}])]`
      );
    }
    return `#wb-fields(${cells.join(', ')})`;
  }

  /**
   * Extra `wb-entry` arguments for an entry's authored content background:
   * a colour or gradient fill, or an image. Empty when it has none.
   */
  private entryBackgroundArgs(entry: RenderedWorldbuildingEntry): string {
    const background = printBackground(entry.appearance?.content);
    if (!background) return '';
    if (background.type === 'color') {
      return `, fill: ${typstColor(background.color)}`;
    }
    if (background.type === 'gradient') {
      const gradient = typstLinearGradient(background.css);
      return gradient ? `, fill: ${gradient}` : '';
    }
    // An image is drawn behind the entry under a light veil, like the
    // editor's auto-adjusted image, so the text stays readable.
    const image = this.resolvedImages.get(background.src);
    return image ? `, bg-image: ${typstString(image.path)}` : '';
  }

  /**
   * A field's value as Typst content. Long-text fields keep their line
   * breaks: each line is a paragraph, a line starting `- ` is a bullet, and
   * a line opening with a short title-case name ("Gaff Hook.", "Drown
   * (Recharge 5-6).") gets that name in bold italic, the way traits and
   * actions are set in a stat block.
   */
  private fieldValueTypst(f: RenderedWorldbuildingField): string {
    const lines = f.type === 'textarea' ? splitLongText(f.displayValue) : null;
    if (!lines) return escapeTypst(f.displayValue);
    return lines
      .map(line => {
        if (line.kind === 'bullet') return `- ${escapeTypst(line.text)}`;
        return line.lead
          ? `#strong[#emph[${escapeTypst(line.lead)}]] ${escapeTypst(line.text)}`
          : escapeTypst(line.text);
      })
      .join('\n\n');
  }

  /**
   * Columns (of 12) a field spans: the schema's layout span, or the full
   * width when it has none. A two-column page is too narrow for side-by-side
   * fields, so every field takes the full width there, as in the HTML output.
   */
  private fieldSpan(span: number | undefined, twoColumns: boolean): number {
    if (twoColumns) return 12;
    const n = Number(span);
    return Number.isInteger(n) && n >= 1 && n <= 12 ? n : 12;
  }

  private async processElementItem(
    item: ElementItem,
    elements: Element[],
    ctx: PdfContext,
    chapterNumber: number
  ): Promise<void> {
    const element = elements.find(e => e.id === item.elementId);
    if (!element) {
      throw new Error(`Element not found: ${item.elementId}`);
    }

    if (isWorldbuildingType(element.type)) {
      // Inline worldbuilding element (e.g. via "Add everything"): render
      // as a single-entry block with no section title (user document
      // controls headings).
      const synthetic = this.singleEntryWbItem(element.id);
      await this.processWorldbuilding(synthetic, [element], ctx);
    } else if (element.type === ElementType.Item) {
      const name = item.titleOverride || element.name;
      const isChapter = item.isChapter ?? false;
      await this.addDocument(
        element.id,
        {
          name,
          isChapter,
          title: this.chapterHeading(
            name,
            chapterNumber,
            isChapter,
            ctx.options
          ),
        },
        ctx
      );
    } else if (element.type === ElementType.Folder && item.includeChildren) {
      const children = this.getChildElements(element, elements);

      // A folder of worldbuilding entries (NPCs, Locations…) is titled with
      // its name, so the reference section reads as sections rather than
      // one long run of entries. Folders holding documents are left alone:
      // their documents bring their own chapter headings.
      if (
        children.length > 0 &&
        children.every(child => isWorldbuildingType(child.type))
      ) {
        ctx.markup += `#wb-section-title[${escapeTypst(item.titleOverride || element.name)}]\n\n`;
      }

      // Sequential: markup is appended in reading order.
      await forEachSequential(children, async child => {
        if (this.isCancelled) return;
        if (
          child.type === ElementType.Item &&
          isPublishableByDefault(child.metadata)
        ) {
          // Folder children aren't numbered, so number styles reduce to the
          // document name.
          await this.addDocument(
            child.id,
            {
              name: child.name,
              isChapter: false,
              title: this.chapterHeading(child.name, 0, false, ctx.options),
            },
            ctx
          );
        } else if (isWorldbuildingType(child.type)) {
          const synthetic = this.singleEntryWbItem(child.id);
          await this.processWorldbuilding(synthetic, [child], ctx);
        }
      });
    }
  }

  private processSeparator(item: SeparatorItem, ctx: PdfContext): void {
    switch (item.style) {
      case SeparatorStyle.PageBreak:
      case SeparatorStyle.ChapterBreak:
        ctx.markup += '#pagebreak(weak: true)\n';
        break;

      case SeparatorStyle.SceneBreak: {
        const text = escapeTypst(
          item.customText || ctx.options.sceneBreakText || '* * *'
        );
        ctx.markup += `#scene-break([${text}])\n\n`;
        break;
      }
    }
  }

  private processFrontmatter(
    item: FrontmatterItem,
    metadata: PublishMetadata,
    ctx: PdfContext
  ): void {
    switch (item.contentType) {
      case FrontmatterType.TitlePage:
        this.generateTitlePage(metadata, ctx);
        break;

      case FrontmatterType.Copyright:
        this.generateCopyrightPage(metadata, ctx);
        break;

      default:
        this.addMatterPage(item, metadata, ctx);
    }
  }

  /** A page of typed text: a dedication, an epigraph, acknowledgments… */
  private addMatterPage(
    item: FrontmatterItem | BackmatterItem,
    metadata: PublishMetadata,
    ctx: PdfContext
  ): void {
    const content = matterContent(item, metadata);
    if (!content) {
      ctx.warnings.push(emptyMatterWarning(item, this.transloco));
      return;
    }
    const text = this.plainTextTypst(content.text);

    if (
      item.contentType === FrontmatterType.Dedication ||
      item.contentType === FrontmatterType.Epigraph
    ) {
      const heading = content.heading
        ? `#frontmatter-title([${escapeTypst(content.heading)}], listed: false)\n`
        : '';
      this.addFrontPage(
        `${heading}#v(8em)\n#align(center)[#emph[${text}]]`,
        ctx
      );
      return;
    }
    const heading = content.heading
      ? `#${item.type}-title[${escapeTypst(content.heading)}]\n\n`
      : '';
    ctx.markup += `#pagebreak(weak: true)\n${heading}${text}\n\n`;
  }

  /** Typed text as Typst paragraphs; single line breaks are kept. */
  private plainTextTypst(text: string): string {
    return text
      .replaceAll('\r\n', '\n')
      .split(/\n\s*\n/)
      .map(paragraph =>
        paragraph
          .trim()
          .split('\n')
          .map(line => escapeTypst(line))
          .join(' \\\n')
      )
      .join('\n\n');
  }

  /** A page such as the title page: one column, no header, no number. */
  private addFrontPage(content: string, ctx: PdfContext): void {
    ctx.markup += `#front-page[\n${content}\n]\n\n`;
  }

  /**
   * The cover as a page of its own with no margins, header or footer, the
   * image cropped to fill it rather than squeezed. It opens the document
   * whether or not the plan has a title page.
   */
  private generateFullBleedCover(ctx: PdfContext): void {
    if (!this.hasCover || !ctx.options.coverFullBleed) return;
    ctx.markup += `#page(margin: 0pt, columns: 1, header: none, footer: none)[#image(${typstString(
      COVER_SHADOW_PATH
    )}, width: 100%, height: 100%, fit: "cover")]\n\n`;
  }

  private generateTitlePage(metadata: PublishMetadata, ctx: PdfContext): void {
    const showsCover = this.hasCover && !ctx.options.coverFullBleed;
    const lines = [
      ...(showsCover
        ? [`#image(${typstString(COVER_SHADOW_PATH)}, width: 60%)`, '#v(2em)']
        : ['#v(4em)']),
      `#text(size: 28pt, weight: "bold")[${escapeTypst(metadata.title)}]`,
      ...(metadata.subtitle
        ? [
            '#v(1em)',
            `#text(size: 18pt, style: "italic")[${escapeTypst(metadata.subtitle)}]`,
          ]
        : []),
      '#v(3em)',
      `#text(size: 16pt)[${escapeTypst(metadata.author)}]`,
    ];
    const text = `#align(center + horizon)[\n${lines.join('\n')}\n]`;
    this.addFrontPage(`#set par(leading: 0.2em)\n${text}`, ctx);
  }

  /** The copyright page, whose lines stand at its foot. */
  private generateCopyrightPage(
    metadata: PublishMetadata,
    ctx: PdfContext
  ): void {
    const title = [
      `#strong[${escapeTypst(metadata.title)}]`,
      ...(metadata.subtitle
        ? [`#emph[${escapeTypst(metadata.subtitle)}]`]
        : []),
    ];
    const lines = copyrightLines(metadata).map(line => escapeTypst(line));
    const text = [title, lines]
      .map(group => group.join(' \\\n'))
      .join('\n\n#v(1em)\n\n');
    this.addFrontPage(`#v(1fr)\n#set text(size: 0.9em)\n${text}`, ctx);
  }

  private getChildElements(parent: Element, allElements: Element[]): Element[] {
    const parentIndex = allElements.indexOf(parent);
    const children: Element[] = [];

    for (let i = parentIndex + 1; i < allElements.length; i++) {
      const elem = allElements[i];
      if (elem.level <= parent.level) break;
      children.push(elem);
    }

    return children;
  }

  /**
   * A document below the title that the plan gives it. One that begins with a
   * heading brings its own title, which then stands in the contents page.
   */
  private async addDocument(
    elementId: string,
    { name, title, isChapter }: Placement,
    ctx: PdfContext
  ): Promise<void> {
    let ownTitle = '';
    const text = await this.documentText.print(
      elementId,
      { name, typography: this.typography, warnings: ctx.warnings },
      content => {
        const opening = content.find(node => plainTextOf(node) !== '');
        if (opening?.type !== 'heading') return this.documentMarkup(content);
        ownTitle = plainTextOf(opening);
        const level = Math.trunc(Number(opening.attrs?.['level'])) || 1;
        return this.documentMarkup(content, 1 - level);
      }
    );
    const heading = isChapter ? headingOver(text, title, name) : title;
    if (ownTitle) {
      ctx.markup += `#chapter-start[${escapeTypst(ownTitle)}]\n\n`;
    } else if (heading) {
      ctx.markup += `#chapter-title[${escapeTypst(heading)}]\n\n`;
    } else if (text) {
      const begin = isChapter ? 'chapter-start' : 'entry';
      ctx.markup += `#${begin}[${escapeTypst(name)}]\n\n`;
    }
    ctx.markup += `${text}\n\n`;
  }

  private async documentMarkup(
    content: DocumentNode[],
    outlineShift?: number
  ): Promise<string> {
    await this.registerImages(collectImageSources(content));
    return typstDocument(
      keepEmptyLines(content),
      src => this.resolvedImages.get(src),
      outlineShift
    );
  }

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

  /** Start a run with no images registered. */
  private resetImages(): void {
    this.resolvedImages.clear();
    this.imageAssets = new PdfImageAssets(
      async mediaId => {
        const project = this.projectStateService.project();
        if (!project) return null;
        const projectKey = `${project.username}/${project.slug}`;
        return (await this.localStorage.getMedia(projectKey, mediaId)) ?? null;
      },
      async (path, bytes) => {
        await $typst.mapShadow(path, bytes);
      }
    );
  }

  /**
   * Load the given image sources and register them with Typst, so the
   * (synchronous) markup writers can refer to them. Sources that cannot be
   * loaded are skipped.
   */
  private async registerImages(
    sources: readonly (string | undefined)[]
  ): Promise<void> {
    const assets = this.imageAssets;
    if (!assets) return;
    const unique = [...new Set(sources.filter((s): s is string => !!s))];
    await Promise.all(
      unique.map(async src => {
        const asset = await assets.register(src);
        if (asset) this.resolvedImages.set(src, asset);
      })
    );
  }

  /**
   * An entry's identity image beside its description, or centred above the
   * fields when there is no description.
   */
  private worldbuildingImageTypst(
    asset: PdfImageAsset,
    description: string
  ): string {
    const image = `image(${typstString(asset.path)}, width: 100%)`;
    if (!description) {
      return `#align(center)[#box(width: 45%)[#${image}]]`;
    }
    return `#grid(columns: (34%, 1fr), column-gutter: 10pt, align: (top, horizon), ${image}, [${description}])`;
  }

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
    for (const [value, numeral] of romanNumerals) {
      while (num >= value) {
        result += numeral;
        num -= value;
      }
    }
    return result;
  }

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
    const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty'];

    if (num < 20) return words[num];
    if (num < 60) {
      const t = Math.floor(num / 10);
      const u = num % 10;
      return tens[t] + (u > 0 ? '-' + words[u] : '');
    }
    return String(num);
  }

  /**
   * Render a preview of the plan as inline SVG using Typst WASM.
   * Returns an SVG markup string suitable for direct DOM injection.
   */
  async renderSvgPreview(sourcePlan: PublishPlan): Promise<string> {
    const plan = typesetPlan(sourcePlan);
    this.typography = typographyLanguageFor(plan);
    this.isCancelled = false;
    this.initTypst();
    this.hasCover = false;
    this.resetImages();

    const result: PdfResult = { success: false, warnings: [] };
    if (plan.options.includeCover) {
      await this.loadCoverImage(result.warnings);
    }

    const ctx = this.createContext(plan);
    await this.processContent(plan, ctx, result);

    const svg = await $typst.svg({ mainContent: ctx.markup });
    this.assertFontsLoaded();
    return svg;
  }

  private generateFilename(title: string): string {
    const safeName = trimHyphens(
      title.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')
    );
    return `${safeName || 'document'}.pdf`;
  }

  private formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
}
