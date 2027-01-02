import { inject, Injectable } from '@angular/core';
import { forEachSequential } from '@inkweld/async';
import { type Element, ElementType } from '@inkweld/index';
import { TranslocoService } from '@jsverse/transloco';
import { isPublishableByDefault } from '@models/scene-metadata';
import { trimHyphens } from '@utils/string-utils';
import { type TextDirection } from '@utils/text-direction';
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
import { isolatedTypst, ownDirection } from './direction-markup';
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
import { type OpenBook, TypstService } from './typst.service';
import { typstDocument } from './typst-document';
import { typstPicture } from './typst-picture';
import { numberOr, typstColor } from './typst-style';
import { escapeTypst, typstString } from './typst-text';
import {
  type TypesetBook,
  TypesettingError,
  type TypstBook,
} from './typst-typesetter';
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

/** How many signs without a font are named in the warning about them. */
const NAMED_SIGNS = 10;

/**
 * Where the cover is for Typst. It has no file ending: Typst would go by that,
 * and a cover can be a PNG or a JPEG.
 */
const COVER_PATH = '/cover';

/** A book in the making. A preview can be drawn while a file is generated. */
interface PdfContext {
  markup: string;
  options: PublishOptions;
  /** Says when nobody waits for the book any more. */
  signal: AbortSignal;
  /** Tells somebody how far the work is. */
  report: (progress: Partial<PdfProgress>) => void;
  /** Language to typeset quotes/dashes for, or null to leave text as typed. */
  typography: string | null;
  /** The direction in which the book is written. */
  direction: TextDirection;
  wordCount: number;
  chapterCount: number;
  /** The page style asks for two text columns. */
  twoColumns: boolean;
  /** Things left out of the book, shown to the user after publishing. */
  warnings: string[];
  /** Whether there is a cover, at {@link COVER_PATH}. */
  hasCover: boolean;
  images: PdfImageAssets;
  /** The images that were loaded, for the synchronous markup writers. */
  resolvedImages: Map<string, PdfImageAsset>;
  /** The files of the cover and the images, by their path in the markup. */
  pictures: Map<string, Uint8Array>;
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

/** How many letters any page has room for in a line, however wide they are. */
const LETTERS_IN_LINE = 24;

/** Whether a word may be too wide for a share of the page's width. */
function hasWideWord(markup: string, share: number): boolean {
  const room = LETTERS_IN_LINE * share;
  return markup.split(/\s+/).some(word => word.length > room);
}

/** The headings in a tab come next to that of the tab, the third level. */
const TAB_OUTLINE_SHIFT = 3 - TAB_HEADING_LEVEL;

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
  private readonly typst = inject(TypstService);

  private readonly progressSubject = new BehaviorSubject<PdfProgress>({
    phase: PdfPhase.Idle,
    overallProgress: 0,
    message: 'Ready',
    totalItems: 0,
    completedItems: 0,
  });

  private readonly completeSubject = new Subject<PdfResult>();
  /** Cancels the file that is being generated. */
  private generation = new AbortController();

  readonly progress$: Observable<PdfProgress> =
    this.progressSubject.asObservable();
  readonly complete$: Observable<PdfResult> =
    this.completeSubject.asObservable();

  cancel(): void {
    this.generation.abort();
    this.updateProgress({
      phase: PdfPhase.Idle,
      message: 'Generation cancelled',
    });
  }

  async generatePdf(sourcePlan: PublishPlan): Promise<PdfResult> {
    const plan = typesetPlan(sourcePlan);
    this.generation = new AbortController();
    const { signal } = this.generation;
    const ctx = this.createContext(plan, signal, progress => {
      // Once it is cancelled, it goes on until the next look at the signal.
      if (!signal.aborted) this.updateProgress(progress);
    });
    const result: PdfResult = { success: false, warnings: ctx.warnings };

    try {
      await this.makeFile(plan, ctx, result);
    } catch (error: unknown) {
      if (ctx.signal.aborted) {
        result.error = 'Generation cancelled';
      } else {
        this.logger.error('PdfGenerator', 'Generation failed', error);
        result.error = this.explain(error);
        ctx.report({ phase: PdfPhase.Error, message: result.error });
      }
    }
    this.completeSubject.next(result);
    return result;
  }

  private async makeFile(
    plan: PublishPlan,
    ctx: PdfContext,
    result: PdfResult
  ): Promise<void> {
    const startTime = Date.now();
    ctx.report({
      phase: PdfPhase.Initializing,
      overallProgress: 5,
      message: 'Processing content...',
      totalItems: plan.items.length,
      completedItems: 0,
    });
    await this.processContent(plan, ctx);

    ctx.report({
      phase: PdfPhase.GeneratingPdf,
      overallProgress: 80,
      message: 'Compiling PDF...',
    });
    const book = await this.typst.typeset(
      this.bookOf(plan, ctx),
      'pdf',
      ctx.signal
    );
    this.warnAboutMissingSigns(book, ctx.warnings);

    result.success = true;
    result.file = new Blob([new Uint8Array(book.content)], {
      type: 'application/pdf',
    });
    result.filename = this.generateFilename(plan.metadata.title);
    result.stats = {
      wordCount: ctx.wordCount,
      chapterCount: ctx.chapterCount,
      documentCount: plan.items.filter(
        i => i.type === PublishPlanItemType.Element
      ).length,
      fileSize: result.file.size,
      generationTimeMs: Date.now() - startTime,
    };
    ctx.report({
      phase: PdfPhase.Complete,
      overallProgress: 100,
      message: `PDF generated: ${this.formatFileSize(result.file.size)}`,
    });
  }

  private bookOf(plan: PublishPlan, ctx: PdfContext): TypstBook {
    const rules =
      this.typstEmitter.emitDocumentInfo(plan.metadata, ctx.direction) +
      this.typstEmitter.emitPreamble(plan.styles);
    this.logger.debug(
      'PdfGenerator',
      'Compiling Typst markup:\n' + rules + ctx.markup
    );
    return {
      rules,
      text: ctx.markup,
      language: plan.metadata.language,
      pictures: ctx.pictures,
    };
  }

  private warnAboutMissingSigns(
    { missingFonts, missingSigns }: TypesetBook,
    warnings: string[]
  ): void {
    if (missingFonts.length > 0) {
      warnings.push(
        this.transloco.translate('publish.complete.missingFonts', {
          fonts: missingFonts.join(', '),
        })
      );
    }
    if (missingSigns.length > 0) {
      const named = missingSigns.slice(0, NAMED_SIGNS).join(' ');
      const more = missingSigns.length > NAMED_SIGNS ? ' …' : '';
      warnings.push(
        this.transloco.translate('publish.complete.missingSigns', {
          signs: named + more,
        })
      );
    }
  }

  /** Why there is no book, in words for the person who waits for it. */
  private explain(error: unknown): string {
    if (!(error instanceof TypesettingError)) {
      return error instanceof Error ? error.message : String(error);
    }
    const { failure, message, pages } = error;
    return this.transloco.translate(`publish.complete.failed.${failure}`, {
      reason: message,
      pages,
    });
  }

  private createContext(
    plan: PublishPlan,
    signal: AbortSignal,
    report: PdfContext['report']
  ): PdfContext {
    const pictures = new Map<string, Uint8Array>();
    return {
      markup: '',
      options: plan.options,
      signal,
      report,
      typography: typographyLanguageFor(plan),
      direction: 'ltr',
      wordCount: 0,
      chapterCount: 0,
      twoColumns: this.styleResolver.resolvePage(plan.styles).columns === 2,
      warnings: [],
      hasCover: false,
      images: this.createImageAssets(pictures),
      resolvedImages: new Map(),
      pictures,
    };
  }

  private updateProgress(updates: Partial<PdfProgress>): void {
    const current = this.progressSubject.getValue();
    this.progressSubject.next({ ...current, ...updates });
  }

  private async loadCoverImage(ctx: PdfContext): Promise<void> {
    try {
      const cover = await this.bookCover.load(ctx.warnings);
      if (!cover) return;
      ctx.pictures.set(COVER_PATH, new Uint8Array(await cover.arrayBuffer()));
      ctx.hasCover = true;
    } catch (error) {
      this.logger.warn('PdfGenerator', 'Failed to load cover image', error);
    }
  }

  private async processContent(
    plan: PublishPlan,
    ctx: PdfContext
  ): Promise<void> {
    ctx.direction = await this.documentText.directionOf(plan);
    if (plan.options.includeCover) await this.loadCoverImage(ctx);

    const elements = typesetElements(
      this.projectStateService.elements(),
      ctx.typography
    );
    let chapterNumber = 0;
    let processedCount = 0;

    ctx.report({
      phase: PdfPhase.ProcessingContent,
      overallProgress: 10,
      message: `Processing content (0/${plan.items.length})...`,
    });

    this.generateFullBleedCover(ctx);

    // Sequential: the Typst markup is built in plan order and chapter numbers
    // depend on the items before them.
    await forEachSequential(plan.items, async item => {
      ctx.signal.throwIfAborted();
      ctx.report({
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
        ctx.warnings.push(`Error processing item: ${errorMsg}`);
        this.logger.warn('PdfGenerator', `Error processing item`, error);
      }

      processedCount++;
      const progress = 10 + (processedCount / plan.items.length) * 60;
      ctx.report({
        overallProgress: Math.round(progress),
        message: `Processing content (${processedCount}/${plan.items.length})...`,
      });
    });
    ctx.signal.throwIfAborted();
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
      ctx.typography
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
      }),
      ctx
    );
    if (item.title) {
      ctx.markup += `#pagebreak(weak: true)\n`;
      ctx.markup += `#wb-section-title(float: true)[${this.lineTypst(item.title, ctx)}]\n\n`;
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
    const titleArg = `[${this.lineTypst(entry.title, ctx)}]`;
    const body: string[] = [];
    // The identity image was registered in processWorldbuilding; one that
    // failed to load is simply left out.
    const image = entry.imageRef
      ? ctx.resolvedImages.get(entry.imageRef)
      : undefined;
    const description = entry.description
      ? this.paragraphTypst(
          entry.description,
          `#emph[${escapeTypst(entry.description)}]`,
          ctx
        )
      : '';
    if (image) {
      body.push(this.worldbuildingImageTypst(image, description), '#v(4pt)');
    } else if (description) {
      body.push(description, '#v(4pt)');
    }
    // Sequential: tabs are appended in order.
    await forEachSequential(entry.tabs, async tab => {
      const tabBody = await this.renderWorldbuildingTabTypst(entry, tab, ctx);
      const label = this.lineTypst(tab.label, ctx);
      body.push(`#wb-tab([${label}], [\n${tabBody}\n])`);
    });
    const fillArg = this.entryBackgroundArgs(entry, ctx);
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
          typography: ctx.typography,
          headingLevel: TAB_HEADING_LEVEL + 1,
          direction: ctx.direction,
          warnings: ctx.warnings,
        },
        content => this.documentMarkup(content, ctx, TAB_OUTLINE_SHIFT)
      );
    }
    if (tab.canvasImage) {
      const canvas = ctx.resolvedImages.get(tab.canvasImage);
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
      const label = this.lineTypst(f.label, ctx);
      const value = this.fieldValueTypst(f, ctx);
      const share = spans[index] / (ctx.twoColumns ? 24 : 12);
      const split = hasWideWord(`${label} ${value}`, share)
        ? ', split: true'
        : '';
      cells.push(
        `grid.cell(colspan: ${spans[index]})[#wb-cell([${label}], [${value}]${split})]`
      );
    }
    return `#wb-fields(${cells.join(', ')})`;
  }

  /**
   * Extra `wb-entry` arguments for an entry's authored content background:
   * a colour or gradient fill, or an image. Empty when it has none.
   */
  private entryBackgroundArgs(
    entry: RenderedWorldbuildingEntry,
    ctx: PdfContext
  ): string {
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
    const image = ctx.resolvedImages.get(background.src);
    return image ? `, bg-image: ${typstString(image.path)}` : '';
  }

  /**
   * A field's value as Typst content. Long-text fields keep their line
   * breaks: each line is a paragraph, a line starting `- ` is a bullet, and
   * a line opening with a short title-case name ("Gaff Hook.", "Drown
   * (Recharge 5-6).") gets that name in bold italic, the way traits and
   * actions are set in a stat block.
   */
  private fieldValueTypst(
    f: RenderedWorldbuildingField,
    ctx: PdfContext
  ): string {
    const lines = f.type === 'textarea' ? splitLongText(f.displayValue) : null;
    if (!lines) return this.lineTypst(f.displayValue, ctx);
    return lines
      .map(line => {
        if (line.kind === 'bullet')
          return `- ${this.lineTypst(line.text, ctx)}`;
        const { lead = '', text } = line;
        const start = lead ? `#strong[#emph[${escapeTypst(lead)}]] ` : '';
        const markup = start + escapeTypst(text);
        return this.paragraphTypst(`${lead} ${text}`, markup, ctx);
      })
      .join('\n\n');
  }

  /** A text that stands on its own beside others, such as a title or a name. */
  private lineTypst(text: string, { direction }: PdfContext): string {
    return isolatedTypst(escapeTypst(text), ownDirection(text, direction));
  }

  /** @param markup The same text, as it is printed. */
  private paragraphTypst(
    text: string,
    markup: string,
    { direction }: PdfContext
  ): string {
    const own = ownDirection(text, direction);
    return own ? `#turned(${own})[${markup}]` : markup;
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
        const title = item.titleOverride || element.name;
        ctx.markup += `#wb-section-title[${this.lineTypst(title, ctx)}]\n\n`;
      }

      // Sequential: markup is appended in reading order.
      await forEachSequential(children, async child => {
        if (ctx.signal.aborted) return;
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
        const text = this.lineTypst(
          item.customText || ctx.options.sceneBreakText || '* * *',
          ctx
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
    const text = this.plainTextTypst(content.text, ctx);

    if (
      item.contentType === FrontmatterType.Dedication ||
      item.contentType === FrontmatterType.Epigraph
    ) {
      const heading = content.heading
        ? `#frontmatter-title([${this.lineTypst(content.heading, ctx)}], listed: false)\n`
        : '';
      this.addFrontPage(
        `${heading}#v(8em)\n#align(center)[#emph[${text}]]`,
        ctx
      );
      return;
    }
    const heading = content.heading
      ? `#${item.type}-title[${this.lineTypst(content.heading, ctx)}]\n\n`
      : '';
    ctx.markup += `#pagebreak(weak: true)\n${heading}${text}\n\n`;
  }

  /** Typed text as Typst paragraphs; single line breaks are kept. */
  private plainTextTypst(text: string, ctx: PdfContext): string {
    return text
      .replaceAll('\r\n', '\n')
      .split(/\n\s*\n/)
      .map(paragraph => {
        const lines = paragraph.trim().split('\n').map(escapeTypst);
        return this.paragraphTypst(paragraph, lines.join(' \\\n'), ctx);
      })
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
    if (!ctx.hasCover || !ctx.options.coverFullBleed) return;
    ctx.markup += `#page(margin: 0pt, columns: 1, header: none, footer: none)[#image(${typstString(
      COVER_PATH
    )}, width: 100%, height: 100%, fit: "cover")]\n\n`;
  }

  private generateTitlePage(metadata: PublishMetadata, ctx: PdfContext): void {
    const showsCover = ctx.hasCover && !ctx.options.coverFullBleed;
    const lines = [
      ...(showsCover
        ? [`#image(${typstString(COVER_PATH)}, width: 60%)`, '#v(2em)']
        : ['#v(4em)']),
      `#text(size: 28pt, weight: "bold")[${this.lineTypst(metadata.title, ctx)}]`,
      ...(metadata.subtitle
        ? [
            '#v(1em)',
            `#text(size: 18pt, style: "italic")[${this.lineTypst(metadata.subtitle, ctx)}]`,
          ]
        : []),
      '#v(3em)',
      `#text(size: 16pt)[${this.lineTypst(metadata.author, ctx)}]`,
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
      `#strong[${this.lineTypst(metadata.title, ctx)}]`,
      ...(metadata.subtitle
        ? [`#emph[${this.lineTypst(metadata.subtitle, ctx)}]`]
        : []),
    ];
    const lines = copyrightLines(metadata).map(line =>
      this.lineTypst(line, ctx)
    );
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
      {
        name,
        typography: ctx.typography,
        direction: ctx.direction,
        warnings: ctx.warnings,
      },
      content => {
        const opening = content.find(node => plainTextOf(node) !== '');
        if (opening?.type !== 'heading') {
          return this.documentMarkup(content, ctx);
        }
        ownTitle = plainTextOf(opening);
        const level = Math.trunc(Number(opening.attrs?.['level'])) || 1;
        return this.documentMarkup(content, ctx, 1 - level);
      }
    );
    const heading = isChapter ? headingOver(text, title, name) : title;
    if (ownTitle) {
      ctx.markup += `#chapter-start[${this.lineTypst(ownTitle, ctx)}]\n\n`;
    } else if (heading) {
      ctx.markup += `#chapter-title[${this.lineTypst(heading, ctx)}]\n\n`;
    } else if (text) {
      const begin = isChapter ? 'chapter-start' : 'entry';
      ctx.markup += `#${begin}[${this.lineTypst(name, ctx)}]\n\n`;
    }
    ctx.markup += `${text}\n\n`;
  }

  private async documentMarkup(
    content: DocumentNode[],
    ctx: PdfContext,
    outlineShift?: number
  ): Promise<string> {
    await this.registerImages(collectImageSources(content), ctx);
    return typstDocument(
      keepEmptyLines(content),
      src => ctx.resolvedImages.get(src),
      outlineShift,
      ctx.direction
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

  /** @param pictures Gets the file of every image that is loaded. */
  private createImageAssets(pictures: Map<string, Uint8Array>): PdfImageAssets {
    return new PdfImageAssets(
      async mediaId => {
        const project = this.projectStateService.project();
        if (!project) return null;
        const projectKey = `${project.username}/${project.slug}`;
        return (await this.localStorage.getMedia(projectKey, mediaId)) ?? null;
      },
      (path, bytes) => {
        pictures.set(path, bytes);
      }
    );
  }

  /**
   * Load the given image sources, so the (synchronous) markup writers can
   * refer to them. Sources that cannot be loaded are skipped.
   */
  private async registerImages(
    sources: readonly (string | undefined)[],
    { images, resolvedImages }: PdfContext
  ): Promise<void> {
    const unique = [...new Set(sources.filter((s): s is string => !!s))];
    await Promise.all(
      unique.map(async src => {
        const asset = await images.register(src);
        if (asset) resolvedImages.set(src, asset);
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
   * Sets the book to look at it. It has to be closed afterwards.
   *
   * @param signal Stops the work. The promise is then rejected with its reason.
   */
  async openPreview(
    sourcePlan: PublishPlan,
    signal: AbortSignal
  ): Promise<OpenBook> {
    const plan = typesetPlan(sourcePlan);
    // The progress belongs to the file that may be generated at the same time.
    const ctx = this.createContext(plan, signal, () => undefined);
    try {
      await this.processContent(plan, ctx);
      return await this.typst.open(this.bookOf(plan, ctx), signal);
    } catch (error) {
      signal.throwIfAborted();
      throw new Error(this.explain(error), { cause: error });
    }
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
