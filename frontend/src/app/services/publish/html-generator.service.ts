import { inject, Injectable } from '@angular/core';
import {
  extractMediaId,
  isMediaUrl,
} from '@components/image-paste/image-paste-plugin';
import { firstResultSequential, forEachSequential } from '@inkweld/async';
import { type Element, ElementType } from '@inkweld/index';
import { TranslocoService } from '@jsverse/transloco';
import { type BackgroundSetting } from '@models/element-appearance';
import {
  createDefaultPublishStyles,
  type PublishStyles,
  type WorldbuildingLayout,
} from '@models/publish-style';
import { isPublishableByDefault } from '@models/scene-metadata';
import { trimHyphens } from '@utils/string-utils';
import { isWorldbuildingType } from '@utils/worldbuilding.utils';
import { BehaviorSubject, type Observable, Subject } from 'rxjs';

import {
  type BackmatterItem,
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
  type WorldbuildingItem,
} from '../../models/publish-plan';
import { LoggerService } from '../core/logger.service';
import { LocalStorageService } from '../local/local-storage.service';
import { CoverSourceService } from '../project/cover-source.service';
import { DocumentService } from '../project/document.service';
import { ProjectStateService } from '../project/project-state.service';
import { chapterHeadingFor, withChapterHeading } from './chapter-heading';
import { flattenConversation } from './conversation-publish';
import { IconSvgService } from './icon-svg.service';
import { emptyMatterWarning, matterContent } from './matter-content';
import { nestHeadings, TAB_HEADING_LEVEL } from './nested-headings';
import { PublishCssEmitterService } from './publish-css-emitter.service';
import {
  packFieldRows,
  printBackground,
  splitLongText,
} from './publish-entry-format';
import { shrinkImageToJpeg } from './publish-image-shrink';
import { PublishStyleResolverService } from './publish-style-resolver.service';
import { countHtmlWords } from './publish-word-count';
import {
  smartenDocument,
  typesetElements,
  typesetPlan,
  typographyLanguageFor,
} from './typography';
import {
  type RenderedWorldbuildingEntry,
  type RenderedWorldbuildingField,
  type RenderedWorldbuildingTab,
  WorldbuildingPublishRendererService,
} from './worldbuilding-publish-renderer.service';

/** Images larger than this are shrunk before being embedded as data URLs. */
const HTML_IMAGE_SHRINK_THRESHOLD_BYTES = 512 * 1024;

function clampLevel(n: number): 1 | 2 | 3 | 4 | 5 | 6 {
  if (!Number.isFinite(n)) return 1;
  const v = Math.max(1, Math.min(6, Math.round(n)));
  return v as 1 | 2 | 3 | 4 | 5 | 6;
}

export interface HtmlProgress {
  phase: HtmlPhase;
  overallProgress: number;
  message: string;
  totalItems: number;
  completedItems: number;
}

export enum HtmlPhase {
  Idle = 'idle',
  Processing = 'processing',
  Complete = 'complete',
  Error = 'error',
}

export interface HtmlResult {
  success: boolean;
  file?: Blob;
  filename?: string;
  stats?: PublishStats;
  warnings: string[];
  error?: string;
}

type ProseMirrorNode =
  string | { [key: string]: unknown } | ProseMirrorNode[] | null | undefined;

/**
 * Map a table cell's `align` attribute to a CSS class.
 *
 * Alignment becomes a class rather than an inline `style` attribute so that
 * attacker-controlled document JSON can never inject arbitrary CSS; only the
 * three known values produce a class at all.
 */
function alignClass(node: ProseMirrorNode): string | null {
  if (typeof node !== 'object' || !node || !('attrs' in node)) return null;
  const attrs = node['attrs'] as Record<string, unknown> | null;
  const align = attrs?.['align'];
  if (align === 'left' || align === 'center' || align === 'right') {
    return `ink-doc-align-${align}`;
  }
  return null;
}

/** Maximum indent level honoured from paragraph/heading `indent` attrs. */
const MAX_INDENT = 8;

/**
 * Validate a CSS colour value coming from a text_color /
 * text_background_color mark. Only hex, rgb()/rgba(), hsl()/hsla() and
 * plain named colours are accepted; anything else (url(), expressions,
 * semicolons) is rejected so document JSON can never inject arbitrary CSS.
 */
export function sanitizeCssColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (/^#[0-9a-f]{3,8}$/i.test(v)) return v;
  if (/^(?:rgb|hsl)a?\([\d.%\s,/-]+\)$/i.test(v)) return v;
  if (/^[a-z]{3,20}$/i.test(v)) return v.toLowerCase();
  return null;
}

/**
 * Extract the media id from either media URL scheme used in project data:
 * `media:<id>` (inline document images) or `media://<id>.<ext>` (worldbuilding
 * identity images and covers). Returns null for any other source.
 */
export function mediaIdFromSrc(src: unknown): string | null {
  if (typeof src !== 'string') return null;
  if (isMediaUrl(src)) return extractMediaId(src) || null;
  return null;
}

/**
 * True for sources that may be emitted verbatim as an `img src`: http(s)
 * URLs, base64 `data:image/*` URLs, and scheme-less relative paths. Any
 * other scheme (`javascript:`, `vbscript:`, non-image `data:`) is refused.
 */
function isPassthroughImageSrc(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(trimmed)) return true;
  // Scheme-less (relative or root-relative) path.
  return !/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !trimmed.startsWith('//');
}

/**
 * Validate a CSS gradient value from element appearance. Accepts the three
 * gradient functions with a restricted character set (no quotes, semicolons,
 * or nested `url(`), so it can be emitted inside a `style` attribute safely.
 */
export function sanitizeCssGradient(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!/^(?:repeating-)?(?:linear|radial|conic)-gradient\(/i.test(v)) {
    return null;
  }
  if (!/^[\w\s,.%#()/-]+$/.test(v) || /url\s*\(/i.test(v)) return null;
  return v;
}

/** A heading emitted during document rendering, for page outlines. */
export interface RenderedHeading {
  level: number;
  id: string;
  text: string;
}

/** Resolves a `media:` id to an href usable in the output, or null. */
export type ImageHrefResolver = (
  mediaId: string
) => Promise<string | null | undefined>;

/**
 * HTML Generator Service
 *
 * Generates a single HTML file with all content, suitable for
 * web viewing or further conversion.
 */
@Injectable({
  providedIn: 'root',
})
export class HtmlGeneratorService {
  private readonly logger = inject(LoggerService);
  private readonly transloco = inject(TranslocoService);
  private readonly documentService = inject(DocumentService);
  private readonly projectStateService = inject(ProjectStateService);
  private readonly coverSourceService = inject(CoverSourceService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly cssEmitter = inject(PublishCssEmitterService);
  private readonly styleResolver = inject(PublishStyleResolverService);
  private readonly iconSvg = inject(IconSvgService);
  private readonly worldbuildingRenderer = inject(
    WorldbuildingPublishRendererService
  );

  private coverImageData: string | null = null;

  /**
   * Optional resolver mapping a referenced element id to an href. When set,
   * `elementRef` nodes render as links instead of plain text. Used by the
   * multi-page site generator so cross-references resolve to page URLs.
   */
  private elementRefHref: ((elementId: string) => string | undefined) | null =
    null;

  /**
   * Resolver for inline images stored as project media (`media:<id>`).
   * When `null`, images are embedded as base64 data URLs loaded from local
   * storage. The site generator installs its own resolver that writes the
   * blob into the archive and returns a relative path.
   */
  private imageHrefResolver: ImageHrefResolver | null = null;

  /** media id → resolved href (or null when unavailable) for the current run. */
  private readonly resolvedImages = new Map<string, string | null>();
  /** Large `data:` images already shrunk in this run, by source. */
  private readonly shrunkDataUrls = new Map<string, string>();

  /** icon name → inline SVG (or null when unavailable) for the current run. */
  private readonly resolvedIcons = new Map<string, string | null>();

  /** Heading ids already used on the current page (for unique anchors). */
  private readonly usedHeadingIds = new Set<string>();

  /** Headings rendered since the last {@link takeRenderedHeadings}. */
  private renderedHeadings: RenderedHeading[] = [];

  /** Non-fatal issues noticed while rendering (missing images, etc.). */
  private pendingWarnings: string[] = [];

  private readonly progressSubject = new BehaviorSubject<HtmlProgress>({
    phase: HtmlPhase.Idle,
    overallProgress: 0,
    message: 'Ready',
    totalItems: 0,
    completedItems: 0,
  });

  private readonly completeSubject = new Subject<HtmlResult>();

  readonly progress$: Observable<HtmlProgress> =
    this.progressSubject.asObservable();
  readonly complete$: Observable<HtmlResult> =
    this.completeSubject.asObservable();

  private isCancelled = false;

  /** Stop the running {@link generateHtml} before its next item. */
  cancel(): void {
    this.isCancelled = true;
  }

  async generateHtml(sourcePlan: PublishPlan): Promise<HtmlResult> {
    this.isCancelled = false;
    const plan = typesetPlan(sourcePlan);
    const startTime = Date.now();
    const result: HtmlResult = { success: false, warnings: [] };

    try {
      this.updateProgress({
        phase: HtmlPhase.Processing,
        overallProgress: 10,
        message: 'Generating HTML...',
        totalItems: plan.items.length,
        completedItems: 0,
      });

      this.resetRenderState();
      this.typography = typographyLanguageFor(plan);

      // Load cover if enabled. The service is shared by every project, so an
      // earlier export's cover must not carry over.
      this.coverImageData = null;
      if (plan.options.includeCover) {
        await this.loadCoverImage();
      }

      // Generate HTML content
      const htmlContent = await this.buildHtml(plan, result);
      result.warnings.push(...this.takeWarnings());
      if (this.isCancelled) {
        result.error = 'Generation cancelled';
        this.completeSubject.next(result);
        return result;
      }

      const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });

      result.success = true;
      result.file = blob;
      result.filename = this.generateFilename(plan.metadata.title);
      result.stats = {
        wordCount: countHtmlWords(htmlContent),
        chapterCount: plan.items.filter(
          i => i.type === PublishPlanItemType.Element && i.isChapter
        ).length,
        documentCount: plan.items.filter(
          i => i.type === PublishPlanItemType.Element
        ).length,
        fileSize: blob.size,
        generationTimeMs: Date.now() - startTime,
      };

      this.updateProgress({
        phase: HtmlPhase.Complete,
        overallProgress: 100,
        message: 'HTML generated successfully',
      });

      this.completeSubject.next(result);
      return result;
    } catch (error) {
      this.logger.error('HtmlGenerator', 'Generation failed', error);
      result.error = error instanceof Error ? error.message : 'Unknown error';
      this.updateProgress({ phase: HtmlPhase.Error, message: result.error });
      this.completeSubject.next(result);
      return result;
    }
  }

  /**
   * Install (or clear, with `null`) the element-reference link resolver.
   * Callers should reset it to `null` in a `finally` block once rendering
   * completes so later single-page exports are unaffected.
   */
  setElementRefResolver(
    resolver: ((elementId: string) => string | undefined) | null
  ): void {
    this.elementRefHref = resolver;
  }

  /**
   * Install (or clear) the inline-image resolver. See
   * {@link imageHrefResolver}.
   */
  setImageHrefResolver(resolver: ImageHrefResolver | null): void {
    this.imageHrefResolver = resolver;
  }

  /**
   * Clear per-run render state: resolved image cache, heading ids, collected
   * headings, and warnings. Called at the start of every export.
   */
  /** Language to typeset quotes/dashes for, or null to leave text as typed. */
  typography: string | null = null;

  resetRenderState(): void {
    this.resolvedImages.clear();
    this.shrunkDataUrls.clear();
    this.resolvedIcons.clear();
    this.resetHeadingIds();
    this.pendingWarnings = [];
  }

  /**
   * Start a fresh anchor namespace. Heading ids are unique per call scope;
   * the site generator invokes this once per page.
   */
  resetHeadingIds(): void {
    this.usedHeadingIds.clear();
    this.renderedHeadings = [];
  }

  /** Return and clear the headings rendered since the last call. */
  takeRenderedHeadings(): RenderedHeading[] {
    const out = this.renderedHeadings;
    this.renderedHeadings = [];
    return out;
  }

  /** Return and clear accumulated render warnings. */
  takeWarnings(): string[] {
    const out = this.pendingWarnings;
    this.pendingWarnings = [];
    return out;
  }

  private updateProgress(updates: Partial<HtmlProgress>): void {
    const current = this.progressSubject.getValue();
    this.progressSubject.next({ ...current, ...updates });
  }

  private async loadCoverImage(): Promise<void> {
    const project = this.projectStateService.project();
    if (!project) return;

    try {
      const coverBlob = await this.loadCoverBlob(project);
      if (coverBlob) {
        this.coverImageData = await this.blobToBase64(
          await this.shrinkForEmbedding(coverBlob)
        );
      }
    } catch (error) {
      this.logger.warn('HtmlGenerator', 'Failed to load cover', error);
    }
  }

  /**
   * Try multiple media IDs to find the cover blob:
   * 1. coverMediaId from Yjs
   * 2. project.coverImage filename stem (DB value)
   */
  /** Shared with {@link HtmlSiteGeneratorService}. */
  async loadCoverBlob(project: {
    username: string;
    slug: string;
    coverImage?: string | null;
  }): Promise<Blob | null> {
    // A live canvas cover renders fresh so the export never ships a stale
    // raster; falls through to the stored image when not canvas-linked.
    const live = await this.coverSourceService.freshCoverBlob();
    if (live) return live;

    const projectKey = `${project.username}/${project.slug}`;
    const idsToTry: string[] = [];

    const coverMediaId = this.projectStateService.coverMediaId();
    if (coverMediaId) idsToTry.push(coverMediaId);

    const stem = project.coverImage?.replace(/\.[^.]+$/, '');
    if (stem && !idsToTry.includes(stem)) idsToTry.push(stem);

    // Sequential: candidates are tried in priority order; first hit wins.
    const found = await firstResultSequential(idsToTry, async id => {
      const blob = await this.localStorage.getMedia(projectKey, id);
      return blob ?? undefined;
    });
    return found ?? null;
  }

  /**
   * A single-page HTML file carries its images as data URLs, so a large
   * image (generated art is often a multi-megabyte PNG) is scaled down and
   * re-encoded as JPEG first. Small images keep their format, and so any
   * transparency.
   */
  private async shrinkForEmbedding(blob: Blob): Promise<Blob> {
    if (blob.size <= HTML_IMAGE_SHRINK_THRESHOLD_BYTES) return blob;
    return (await shrinkImageToJpeg(blob))?.blob ?? blob;
  }

  private blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  private async buildHtml(
    plan: PublishPlan,
    result: HtmlResult
  ): Promise<string> {
    const elements = typesetElements(
      this.projectStateService.elements(),
      this.typography
    );
    const sections: string[] = [];
    let chapterNumber = 0;

    if (this.coverImageData && plan.options.coverFullBleed) {
      sections.push(this.generateFullBleedCover());
    }

    // Sequential: chapter numbers depend on the items before them, and images
    // are resolved into a shared cache in document order.
    await forEachSequential(plan.items, async item => {
      if (this.isCancelled) return;
      const content = await this.processItem(
        item,
        elements,
        plan,
        chapterNumber,
        result
      );
      sections.push(content);

      if (item.type === PublishPlanItemType.Element && item.isChapter) {
        chapterNumber++;
      }
    });

    return this.wrapInHtmlDocument(
      sections.join('\n'),
      plan.metadata,
      plan.options,
      plan.styles ?? createDefaultPublishStyles()
    );
  }

  private processItem(
    item: PublishPlanItem,
    elements: Element[],
    plan: PublishPlan,
    chapterNumber: number,
    _result: HtmlResult
  ): Promise<string> {
    switch (item.type) {
      case PublishPlanItemType.Element:
        return this.processElement(item, elements, plan, chapterNumber);

      case PublishPlanItemType.Separator:
        return Promise.resolve(this.processSeparator(item, plan.options));

      case PublishPlanItemType.Frontmatter:
        return Promise.resolve(
          this.processFrontmatter(
            item,
            plan.metadata,
            plan.options.coverFullBleed
          )
        );

      case PublishPlanItemType.TableOfContents:
        return Promise.resolve(
          plan.options.includeToc === false
            ? ''
            : this.buildTOC(plan, elements, item.title || 'Table of Contents')
        );

      case PublishPlanItemType.Worldbuilding:
        return this.processWorldbuilding(item, elements);

      case PublishPlanItemType.Backmatter:
        return Promise.resolve(
          this.renderMatter(item, plan.metadata)?.html ?? ''
        );

      default:
        return Promise.resolve('');
    }
  }

  /**
   * Render a front or back matter page of typed text, with its name for
   * navigation. Null, with a warning, when it has nothing to print.
   * Shared with {@link HtmlSiteGeneratorService}.
   */
  renderMatter(
    item: FrontmatterItem | BackmatterItem,
    metadata: PublishMetadata
  ): { title: string; html: string } | null {
    const content = matterContent(item, metadata);
    if (!content) {
      this.pendingWarnings.push(emptyMatterWarning(item, this.transloco));
      return null;
    }
    const part =
      item.type === PublishPlanItemType.Frontmatter
        ? 'ink-frontmatter'
        : 'ink-backmatter';
    const kind = this.cssSafe(item.contentType);
    // Front matter keeps its short class: style presets and custom CSS use it.
    const className =
      part === 'ink-frontmatter'
        ? `${kind} ${part}`
        : `${part} ${part}-${kind}`;
    const html = [
      `<section class="${className}">`,
      ...(content.heading
        ? [`<h2 class="${part}-title">${this.escapeHtml(content.heading)}</h2>`]
        : []),
      ...this.plainParagraphs(content.text),
      '</section>',
    ].join('\n');
    return { title: content.title, html };
  }

  /** Typed text as escaped paragraphs; single line breaks are kept. */
  private plainParagraphs(text: string): string[] {
    return text
      .replaceAll('\r\n', '\n')
      .split(/\n\s*\n/)
      .map(paragraph => paragraph.trim())
      .filter(Boolean)
      .map(
        paragraph =>
          `<p>${paragraph
            .split('\n')
            .map(line => this.escapeHtml(line))
            .join('<br>')}</p>`
      );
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
   * Render a worldbuilding plan item as an HTML section.
   * Shared with {@link HtmlSiteGeneratorService}.
   */
  async processWorldbuilding(
    item: WorldbuildingItem,
    elements: Element[]
  ): Promise<string> {
    const entries = await this.worldbuildingRenderer.renderItem(item, elements);
    if (entries.length === 0) return '';
    const parts: string[] = [];
    parts.push(`<section class="ink-wb-section">`);
    if (item.title) {
      parts.push(
        `<h2 class="ink-wb-section-title">${this.escapeHtml(item.title)}</h2>`
      );
    }
    await this.resolveIcons(entries);
    // Sequential: entries render in order and resolve images into a shared cache.
    await forEachSequential(entries, async entry => {
      const imageHref = await this.resolveImageHref(entry.imageRef);
      const background = await this.resolveEntryBackground(
        entry.appearance?.content
      );
      parts.push(
        await this.renderWorldbuildingEntry(entry, imageHref, background)
      );
    });
    parts.push('</section>');
    return parts.join('\n');
  }

  /**
   * Resolve an arbitrary image source (document image, worldbuilding
   * identity image) to an href for the output, or null when it cannot be
   * shown. Media references go through the per-run cache and the installed
   * resolver; http(s) and data URLs pass through; anything else is dropped.
   */
  async resolveImageHref(src: string | undefined): Promise<string | null> {
    if (!src) return null;
    const mediaId = mediaIdFromSrc(src);
    if (mediaId) {
      if (!this.resolvedImages.has(mediaId)) {
        await this.resolveMediaId(mediaId);
      }
      return this.resolvedImages.get(mediaId) ?? null;
    }
    if (!isPassthroughImageSrc(src)) return null;
    return this.isLargeDataUrl(src) ? this.shrinkDataUrl(src) : src;
  }

  /**
   * A `data:` image over the embedding threshold. Identity images made by
   * the image generator are stored this way, often as multi-megabyte PNGs.
   */
  private isLargeDataUrl(src: string): boolean {
    // Base64 carries 3 bytes in 4 characters.
    return (
      /^data:image\//i.test(src) &&
      (src.length * 3) / 4 > HTML_IMAGE_SHRINK_THRESHOLD_BYTES
    );
  }

  /** Shrink a large `data:` image once per run, keeping it if that fails. */
  private async shrinkDataUrl(src: string): Promise<string> {
    const cached = this.shrunkDataUrls.get(src);
    if (cached) return cached;
    let href = src;
    try {
      const blob = await (await fetch(src)).blob();
      const shrunk = await this.shrinkForEmbedding(blob);
      if (shrunk !== blob) href = await this.blobToBase64(shrunk);
    } catch (error) {
      this.logger.warn('HtmlGenerator', 'Failed to shrink an image', error);
    }
    this.shrunkDataUrls.set(src, href);
    return href;
  }

  /**
   * Turn the element's authored content background into a CSS value for the
   * light theme, or null when there is none. Colours and gradients are
   * validated; image references resolve through the image pipeline so the
   * file travels with the export.
   */
  private async resolveEntryBackground(
    setting: BackgroundSetting | undefined
  ): Promise<{ css: string; isImage: boolean } | null> {
    // The light-theme look, auto-adjusted exactly as in the editor.
    const background = printBackground(setting);
    if (!background) return null;
    switch (background.type) {
      case 'color': {
        const color = sanitizeCssColor(background.color);
        return color ? { css: color, isImage: false } : null;
      }
      case 'gradient': {
        const gradient = sanitizeCssGradient(background.css);
        return gradient ? { css: gradient, isImage: false } : null;
      }
      case 'image': {
        const href = await this.resolveImageHref(background.src);
        return href
          ? { css: `url("${href.replaceAll('"', '%22')}")`, isImage: true }
          : null;
      }
    }
  }

  private async renderWorldbuildingEntry(
    entry: RenderedWorldbuildingEntry,
    imageHref: string | null,
    background: { css: string; isImage: boolean } | null
  ): Promise<string> {
    const esc = (v: string): string => this.escapeHtml(v);
    const classes = [
      'ink-wb-entry',
      `ink-wb-layout-${safeWorldbuildingLayout(entry.layout)}`,
    ];
    if (entry.schemaId) {
      classes.push(`ink-wb-schema-${this.cssSafe(entry.schemaId)}`);
    }
    if (background) {
      classes.push('ink-wb-has-bg');
      if (background.isImage) classes.push('ink-wb-has-bg-image');
    }
    const styleAttr = background
      ? ` style="--ink-wb-bg: ${esc(background.css)};"`
      : '';

    // Entry and tab anchors feed page outlines and in-page links.
    const anchor = this.uniqueHeadingId(entry.title);
    this.renderedHeadings.push({ level: 2, id: anchor, text: entry.title });

    const parts: string[] = [];
    parts.push(
      `<article class="${classes.join(' ')}" id="${anchor}"${styleAttr}>`,
      '<header class="ink-wb-entry-header">',
      this.renderIcon(entry.icon),
      `<h3 class="ink-wb-entry-title">${esc(entry.title)}</h3>`
    );
    if (entry.schemaLabel) {
      parts.push(
        `<span class="ink-wb-entry-schema">${esc(entry.schemaLabel)}</span>`
      );
    }
    parts.push('</header>');
    // The image sits beside the description (centred on its own when there
    // is none), as in the PDF.
    if (imageHref) {
      const introClass = entry.description
        ? 'ink-wb-entry-intro'
        : 'ink-wb-entry-intro ink-wb-entry-intro-image-only';
      parts.push(
        `<div class="${introClass}">`,
        `<img class="ink-wb-entry-image" src="${esc(imageHref)}" alt="${esc(entry.title)}" loading="lazy" />`
      );
      if (entry.description) {
        parts.push(
          `<p class="ink-wb-entry-description">${esc(entry.description)}</p>`
        );
      }
      parts.push('</div>');
    } else if (entry.description) {
      parts.push(
        `<p class="ink-wb-entry-description">${esc(entry.description)}</p>`
      );
    }
    // Sequential: headings take their anchors in the order they are read, and
    // images resolve into a shared cache.
    await forEachSequential(entry.tabs, async tab => {
      const tabId = this.uniqueHeadingId(`${entry.title} ${tab.label}`);
      this.renderedHeadings.push({ level: 3, id: tabId, text: tab.label });
      parts.push(
        `<section class="ink-wb-tab" id="${tabId}" data-tab="${this.cssSafe(tab.key)}">`,
        `<h4 class="ink-wb-tab-heading">${this.renderIcon(tab.icon)}${esc(tab.label)}</h4>`,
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
      const html = await this.getDocumentContent(
        tab.proseDocumentId,
        TAB_HEADING_LEVEL + 1
      );
      return `<div class="ink-wb-prose">${html}</div>`;
    }
    if (tab.canvasImage) {
      const href = await this.resolveImageHref(tab.canvasImage);
      const alt = this.escapeHtml(`${entry.title}: ${tab.label}`);
      return href
        ? `<img class="ink-wb-canvas" src="${this.escapeHtml(href)}" alt="${alt}" loading="lazy" />`
        : '';
    }
    const parts = ['<dl class="ink-wb-fields">'];
    const spans = tab.fields.map(f => fieldSpanOf(f));
    const starts = packFieldRows(spans);
    tab.fields.forEach((f, index) => {
      // A full-width field starts its own row in CSS anyway.
      const rowStart = starts[index] > 0 && spans[index] < 12;
      parts.push(this.renderWorldbuildingField(f, rowStart));
    });
    parts.push('</dl>');
    return parts.join('\n');
  }

  /**
   * One field as a `<div>`-wrapped dt/dd pair so it can occupy a grid cell
   * sized by the schema's layout span. Relationship values link to the
   * target's page when the current export has one.
   */
  private renderWorldbuildingField(
    f: RenderedWorldbuildingField,
    rowStart = false
  ): string {
    const esc = (v: string): string => this.escapeHtml(v);
    const span = Number(f.span);
    const spanClass =
      Number.isInteger(span) && span >= 1 && span <= 12
        ? ` ink-wb-span-${span}`
        : '';
    const typeClass = ` ink-wb-field-type-${this.cssSafe(String(f.type))}`;

    let value: string;
    if (f.links && f.links.length > 0) {
      value = f.links
        .map(link => {
          const href = this.elementRefHref?.(link.id);
          const name = esc(link.name);
          return href
            ? `<a class="ink-mark-link ink-element-ref" href="${esc(href)}">${name}</a>`
            : name;
        })
        .join(', ');
    } else {
      value = this.longTextHtml(f) ?? esc(f.displayValue);
    }
    // Starts a new grid row even though it would fit on this one, so a run
    // of same-width fields (ability scores) stays together.
    const rowClass = rowStart ? ' ink-wb-row-start' : '';

    return [
      `<div class="ink-wb-field${typeClass}${spanClass}${rowClass}">`,
      `<dt class="ink-wb-field-label">${esc(f.label)}</dt>`,
      `<dd class="ink-wb-field-value">${value}</dd>`,
      '</div>',
    ].join('');
  }

  /**
   * A multi-line long-text value as paragraphs and bullets, with stat-block
   * lead-ins ("Gaff Hook.") in bold italic; null for any other value.
   */
  private longTextHtml(f: RenderedWorldbuildingField): string | null {
    const lines = f.type === 'textarea' ? splitLongText(f.displayValue) : null;
    if (!lines) return null;
    const esc = (v: string): string => this.escapeHtml(v);
    const out: string[] = [];
    let inList = false;
    for (const line of lines) {
      if (line.kind === 'bullet') {
        if (!inList) out.push('<ul>');
        inList = true;
        out.push(`<li>${esc(line.text)}</li>`);
        continue;
      }
      if (inList) out.push('</ul>');
      inList = false;
      out.push(
        line.lead
          ? `<p><strong><em>${esc(line.lead)}</em></strong> ${esc(line.text)}</p>`
          : `<p>${esc(line.text)}</p>`
      );
    }
    if (inList) out.push('</ul>');
    return `<div class="ink-wb-long">${out.join('')}</div>`;
  }

  /**
   * Resolve every schema and tab icon used by the entries to inline SVG
   * ahead of the synchronous render pass. Icons are cached per run.
   */
  private async resolveIcons(
    entries: RenderedWorldbuildingEntry[]
  ): Promise<void> {
    const names = new Set<string>();
    for (const entry of entries) {
      if (entry.icon) names.add(entry.icon);
      for (const tab of entry.tabs) if (tab.icon) names.add(tab.icon);
    }
    // Sequential: icons are fetched one at a time into the per-run cache.
    await forEachSequential(names, async name => {
      if (this.resolvedIcons.has(name)) return;
      this.resolvedIcons.set(name, await this.iconSvg.getSvg(name));
    });
  }

  /**
   * A Material Symbols icon inlined as SVG, so exports need neither the
   * icon font nor a network connection. Unresolvable icons render nothing.
   */
  private renderIcon(name: string | undefined): string {
    const svg = name ? this.resolvedIcons.get(name) : null;
    if (!svg) return '';
    return `<span class="ink-wb-icon" aria-hidden="true">${svg}</span>`;
  }

  /** Shared with {@link HtmlSiteGeneratorService}. */
  cssSafe(s: string): string {
    return s.replaceAll(/[^a-zA-Z0-9_-]/g, '-');
  }

  private async processElement(
    item: ElementItem,
    elements: Element[],
    plan: PublishPlan,
    chapterNumber: number
  ): Promise<string> {
    const element = elements.find(e => e.id === item.elementId);
    if (!element) return '';

    if (isWorldbuildingType(element.type)) {
      // Worldbuilding element added inline (e.g. via "Add everything").
      // Render as a single-entry block wrapped in the standard WB section
      // so global WB styling still applies.
      return await this.renderAnchoredWbHtml(element);
    }
    if (element.type === ElementType.Item) {
      return await this.renderItemSection(item, element, plan, chapterNumber);
    }
    if (element.type === ElementType.Folder && item.includeChildren) {
      return await this.renderFolderChildrenHtml(
        element,
        elements,
        plan.options
      );
    }
    return '';
  }

  /**
   * Render a single worldbuilding element as its own section.
   * Shared with {@link HtmlSiteGeneratorService}.
   */
  async renderInlineWbHtml(element: Element): Promise<string> {
    const synthetic = this.singleEntryWbItem(element.id);
    return await this.processWorldbuilding(synthetic, [element]);
  }

  /**
   * Same, preceded by the target of its contents entry. The entry's own
   * heading id depends on render order, so the contents can't predict it.
   */
  private async renderAnchoredWbHtml(element: Element): Promise<string> {
    const html = await this.renderInlineWbHtml(element);
    return html ? `<a id="${this.inlineWbAnchor(element)}"></a>\n${html}` : '';
  }

  private inlineWbAnchor(element: Element): string {
    return `entry-${this.cssSafe(element.id)}`;
  }

  private async renderItemSection(
    item: ElementItem,
    element: Element,
    plan: PublishPlan,
    chapterNumber: number
  ): Promise<string> {
    // The user's document supplies its own heading unless the plan picks a
    // `chapterHeadingStyle`. We wrap it in a <section> so chapter-level
    // styling (page breaks, margins) can still target it. The id matches the
    // anchor produced by buildTOC so TOC links resolve to a real target in
    // the rendered document.
    const elemTitle = item.titleOverride || element.name;
    const content = withChapterHeading(
      await this.getDocumentContent(element.id),
      this.chapterHeading(
        elemTitle,
        chapterNumber,
        item.isChapter ?? false,
        plan.options
      ),
      text => this.escapeHtml(text)
    );
    const formattedTitle = this.formatChapterTitle(
      elemTitle,
      chapterNumber,
      item.isChapter ?? false,
      plan.options
    );
    const anchor = this.cssSafe(formattedTitle);
    return [
      `<section class="ink-chapter" id="${anchor}">`,
      content,
      `</section>`,
    ].join('\n');
  }

  private async renderFolderChildrenHtml(
    element: Element,
    elements: Element[],
    options: PublishOptions
  ): Promise<string> {
    const parts: string[] = [];
    const children = this.getChildElements(element, elements);
    // A folder of worldbuilding entries (NPCs, Locations…) is titled with
    // its name, as in the PDF. Folders of documents bring their own
    // chapter headings.
    if (
      children.length > 0 &&
      children.every(child => isWorldbuildingType(child.type))
    ) {
      const anchor = this.uniqueHeadingId(element.name);
      this.renderedHeadings.push({ level: 1, id: anchor, text: element.name });
      parts.push(
        `<h2 class="ink-wb-section-title" id="${anchor}">${this.escapeHtml(element.name)}</h2>`
      );
    }
    // Sequential: sections keep the project's reading order.
    await forEachSequential(children, async child => {
      if (this.isCancelled) return;
      if (
        child.type === ElementType.Item &&
        isPublishableByDefault(child.metadata)
      ) {
        // Folder children aren't numbered, so number styles reduce to the name.
        const content = withChapterHeading(
          await this.getDocumentContent(child.id),
          this.chapterHeading(child.name, 0, false, options),
          text => this.escapeHtml(text)
        );
        const childAnchor = this.cssSafe(child.name);
        parts.push(
          `<section class="ink-section" id="${childAnchor}">`,
          content,
          `</section>`
        );
      } else if (isWorldbuildingType(child.type)) {
        const html = await this.renderAnchoredWbHtml(child);
        if (html) parts.push(html);
      }
    });
    return parts.join('\n');
  }

  private processSeparator(
    item: SeparatorItem,
    options: PublishOptions
  ): string {
    switch (item.style) {
      case SeparatorStyle.PageBreak:
        return '<div class="ink-page-break"></div>';
      case SeparatorStyle.SceneBreak:
        return `<div class="ink-scene-break">${this.escapeHtml(item.customText || options.sceneBreakText || '* * *')}</div>`;
      case SeparatorStyle.ChapterBreak:
        return '<hr class="ink-chapter-break" />';
      default:
        return '';
    }
  }

  private processFrontmatter(
    item: FrontmatterItem,
    metadata: PublishMetadata,
    coverFullBleed = false
  ): string {
    switch (item.contentType) {
      case FrontmatterType.TitlePage:
        return this.generateTitlePage(metadata, coverFullBleed);
      case FrontmatterType.Copyright:
        return this.generateCopyrightPage(metadata);
      default:
        return this.renderMatter(item, metadata)?.html ?? '';
    }
  }

  /** The cover as a full-width page of its own, opening the document. */
  private generateFullBleedCover(): string {
    return `<section class="cover-page"><img src="${this.coverImageData}" alt="Cover" class="cover-image-full" /></section>`;
  }

  private generateTitlePage(
    metadata: PublishMetadata,
    fullBleed = false
  ): string {
    const parts: string[] = ['<section class="title-page">'];

    if (this.coverImageData && !fullBleed) {
      parts.push(
        `<img src="${this.coverImageData}" alt="Cover" class="cover-image" />`
      );
    }

    parts.push(`<h1 class="title">${this.escapeHtml(metadata.title)}</h1>`);

    if (metadata.subtitle) {
      parts.push(
        `<p class="subtitle">${this.escapeHtml(metadata.subtitle)}</p>`
      );
    }

    parts.push(
      `<p class="author">${this.escapeHtml(metadata.author)}</p>`,
      '</section>'
    );

    return parts.join('\n');
  }

  /** Shared with {@link HtmlSiteGeneratorService}. */
  generateCopyrightPage(metadata: PublishMetadata): string {
    const year = new Date().getFullYear();
    const parts: string[] = ['<section class="copyright">'];

    const copyrightText =
      metadata.copyright || `Copyright © ${year} ${metadata.author}`;
    parts.push(
      `<p>${this.escapeHtml(copyrightText)}</p>`,
      '<p>All rights reserved.</p>'
    );

    if (metadata.publisher) {
      parts.push(`<p>Published by ${this.escapeHtml(metadata.publisher)}</p>`);
    }

    if (metadata.isbn) {
      parts.push(`<p>ISBN: ${this.escapeHtml(metadata.isbn)}</p>`);
    }

    parts.push('</section>');
    return parts.join('\n');
  }

  /** Shared with {@link HtmlSiteGeneratorService}. */
  getChildElements(parent: Element, allElements: Element[]): Element[] {
    const parentIndex = allElements.indexOf(parent);
    const children: Element[] = [];
    for (let i = parentIndex + 1; i < allElements.length; i++) {
      if (allElements[i].level <= parent.level) break;
      children.push(allElements[i]);
    }
    return children;
  }

  private getFullDocumentId(elementId: string): string {
    if (elementId.includes(':')) return elementId;
    const project = this.projectStateService.project();
    if (!project) return elementId;
    return `${project.username}:${project.slug}:${elementId}`;
  }

  /**
   * Load a document and convert it to HTML.
   * Shared with {@link HtmlSiteGeneratorService}.
   *
   * @param headingLevel Level the shallowest heading should have, when the
   *   document is published under a heading of its own.
   */
  async getDocumentContent(
    elementId: string,
    headingLevel?: number
  ): Promise<string> {
    const fullDocId = this.getFullDocumentId(elementId);

    try {
      const content = flattenConversation(
        await this.documentService.getDocumentContent(fullDocId),
        id => this.projectStateService.elements().find(e => e.id === id)?.name
      );
      if (!content) return '<p>Document is empty</p>';
      const typeset = this.typography
        ? smartenDocument(content, this.typography)
        : content;
      await this.resolveDocumentImages(typeset);
      return this.prosemirrorToHtml(
        headingLevel ? nestHeadings(typeset, headingLevel) : typeset
      );
    } catch {
      return '<p>Content unavailable</p>';
    }
  }

  /**
   * Find every `media:` image in a document and resolve it to an href
   * ahead of the synchronous render pass. Results are cached per run so a
   * media file referenced from several documents is only loaded once.
   */
  private async resolveDocumentImages(content: unknown): Promise<void> {
    const ids = new Set<string>();
    this.collectMediaIds(content as ProseMirrorNode, ids);
    // Sequential: images are loaded one at a time into the per-run cache.
    await forEachSequential(ids, async id => {
      if (!this.resolvedImages.has(id)) await this.resolveMediaId(id);
    });
  }

  /** Resolve one media id into the per-run cache, warning when it fails. */
  private async resolveMediaId(id: string): Promise<void> {
    let href: string | null = null;
    try {
      href = this.imageHrefResolver
        ? ((await this.imageHrefResolver(id)) ?? null)
        : await this.mediaToDataUrl(id);
    } catch (error) {
      this.logger.warn('HtmlGenerator', `Failed to load image ${id}`, error);
    }
    if (!href) {
      this.pendingWarnings.push(`Image ${id} could not be loaded`);
    }
    this.resolvedImages.set(id, href);
  }

  private collectMediaIds(node: ProseMirrorNode, out: Set<string>): void {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const n of node) this.collectMediaIds(n, out);
      return;
    }
    if (this.getNodeTypeName(node).toLowerCase() === 'image') {
      const id = mediaIdFromSrc(this.nodeAttrs(node)?.['src']);
      if (id) out.add(id);
    }
    for (const child of this.getChildren(node)) {
      this.collectMediaIds(child, out);
    }
  }

  /** Default image resolution: local media blob → base64 data URL. */
  private async mediaToDataUrl(mediaId: string): Promise<string | null> {
    const project = this.projectStateService.project();
    if (!project) return null;
    const blob = await this.localStorage.getMedia(
      `${project.username}/${project.slug}`,
      mediaId
    );
    if (!blob) return null;
    return await this.blobToBase64(await this.shrinkForEmbedding(blob));
  }

  private nodeAttrs(node: ProseMirrorNode): Record<string, unknown> | null {
    if (typeof node !== 'object' || !node || Array.isArray(node)) return null;
    const attrs = node['attrs'];
    return attrs && typeof attrs === 'object'
      ? (attrs as Record<string, unknown>)
      : null;
  }

  /**
   * Convert ProseMirror document structure to HTML
   */
  private prosemirrorToHtml(data: unknown): string {
    if (!data) return '';
    if (Array.isArray(data)) {
      return data
        .map(node => this.nodeToHtml(node as ProseMirrorNode))
        .join('');
    }
    if (typeof data === 'object') {
      return this.nodeToHtml(data as ProseMirrorNode);
    }
    return '';
  }

  private nodeToHtml(node: ProseMirrorNode): string {
    if (!node) return '';
    if (typeof node === 'string') return this.escapeHtml(node);
    if (Array.isArray(node)) return node.map(n => this.nodeToHtml(n)).join('');

    // Handle ProseMirror text nodes (objects with 'text' property)
    if (
      typeof node === 'object' &&
      'text' in node &&
      typeof node['text'] === 'string'
    ) {
      const text = this.escapeHtml(node['text']);
      return this.applyMarks(text, node);
    }

    // Handle elementRef nodes
    const elementRefHtml = this.renderElementRef(node);
    if (elementRefHtml !== null) return elementRefHtml;

    const typeName = this.getNodeTypeName(node).toLowerCase();
    if (typeName === 'image') return this.renderImage(node);

    const { tagName, classNames } = this.getTagAndClass(node);
    const children = this.getChildren(node);
    let childHtml = children.map(c => this.nodeToHtml(c)).join('');

    if (['br', 'hr'].includes(tagName)) return `<${tagName} />`;

    const extraAttrs = this.blockExtraAttrs(tagName, node);
    if (tagName === 'pre') {
      childHtml = `<code>${childHtml}</code>`;
    }

    const classAttr = classNames.length
      ? ` class="${classNames.join(' ')}"`
      : '';
    return `<${tagName}${classAttr}${extraAttrs.join('')}>${childHtml}</${tagName}>`;
  }

  /**
   * Tag-specific attributes for a block: a unique anchor id on headings
   * (also recorded for page outlines) and `start` on ordered lists that
   * don't begin at one.
   */
  private blockExtraAttrs(tagName: string, node: ProseMirrorNode): string[] {
    if (tagName.length === 2 && tagName.startsWith('h')) {
      const level = Number(tagName[1]);
      const text = this.plainText(node);
      const id = this.uniqueHeadingId(text);
      this.renderedHeadings.push({ level, id, text });
      return [` id="${id}"`];
    }
    if (tagName === 'ol') {
      const order = Number(this.nodeAttrs(node)?.['order']);
      if (Number.isInteger(order) && order > 1) return [` start="${order}"`];
    }
    return [];
  }

  /**
   * Render an inline image. `media:` sources resolve through the cache
   * filled by {@link resolveDocumentImages}; http(s) and `data:image/`
   * sources pass through; anything else is dropped. A missing image
   * renders as a visible placeholder so the gap is obvious in the output.
   */
  private renderImage(node: ProseMirrorNode): string {
    const attrs = this.nodeAttrs(node);
    const rawSrc = attrs?.['src'];
    const alt = typeof attrs?.['alt'] === 'string' ? attrs['alt'] : '';
    const title = typeof attrs?.['title'] === 'string' ? attrs['title'] : '';

    let src: string | null = null;
    if (typeof rawSrc === 'string') {
      const id = mediaIdFromSrc(rawSrc);
      if (id) {
        src = this.resolvedImages.get(id) ?? null;
      } else if (isPassthroughImageSrc(rawSrc)) {
        src = rawSrc;
      }
    }

    if (!src) {
      const label = alt ? `Image unavailable: ${alt}` : 'Image unavailable';
      return `<span class="ink-doc-image-missing" role="img" aria-label="${this.escapeHtml(label)}">[${this.escapeHtml(label)}]</span>`;
    }

    const width = Number(attrs?.['width']);
    const widthAttr =
      Number.isFinite(width) && width > 0
        ? ` width="${Math.round(width)}"`
        : '';
    const titleAttr = title ? ` title="${this.escapeHtml(title)}"` : '';
    return `<img class="ink-doc-image" src="${this.escapeHtml(src)}" alt="${this.escapeHtml(alt)}"${titleAttr}${widthAttr} loading="lazy" />`;
  }

  /** Concatenated text content of a node subtree (no markup). */
  private plainText(node: ProseMirrorNode): string {
    if (!node) return '';
    if (typeof node === 'string') return node;
    if (Array.isArray(node)) return node.map(n => this.plainText(n)).join('');
    if ('text' in node && typeof node['text'] === 'string') return node['text'];
    return this.getChildren(node)
      .map(c => this.plainText(c))
      .join('');
  }

  /**
   * Build a unique, URL-safe id for a heading from its text. Falls back to
   * `section` for empty headings; duplicates get a numeric suffix.
   */
  private uniqueHeadingId(text: string): string {
    const base =
      trimHyphens(
        text
          .toLowerCase()
          .normalize('NFKD')
          .replaceAll(/[\u0300-\u036f]/g, '')
          .replaceAll(/[^a-z0-9]+/g, '-')
      ).slice(0, 64) || 'section';
    let id = base;
    let n = 2;
    while (this.usedHeadingIds.has(id)) {
      id = `${base}-${n}`;
      n++;
    }
    this.usedHeadingIds.add(id);
    return id;
  }

  private renderElementRef(node: ProseMirrorNode): string | null {
    if (typeof node !== 'object' || !node || Array.isArray(node)) return null;
    const nodeType =
      'type' in node ? (node['type'] as string) : (node['nodeName'] as string);
    if (nodeType !== 'elementRef') return null;

    const attrs =
      'attrs' in node ? (node['attrs'] as Record<string, unknown>) : null;
    const displayText = attrs?.['displayText'] as string | undefined;
    if (!displayText) return '';
    const safeText = this.escapeHtml(displayText);

    const elementId = attrs?.['elementId'];
    const href =
      this.elementRefHref && typeof elementId === 'string'
        ? this.elementRefHref(elementId)
        : undefined;
    if (!href) return safeText;
    return `<a class="ink-mark-link ink-element-ref" href="${this.escapeHtml(href)}">${safeText}</a>`;
  }

  private static readonly NODE_TAG_MAP: Record<
    string,
    { tag: string; cls: string }
  > = {
    paragraph: { tag: 'p', cls: 'ink-doc-paragraph' },
    blockquote: { tag: 'blockquote', cls: 'ink-doc-blockquote' },
    bullet_list: { tag: 'ul', cls: 'ink-doc-bullet-list' },
    bulletlist: { tag: 'ul', cls: 'ink-doc-bullet-list' },
    ordered_list: { tag: 'ol', cls: 'ink-doc-ordered-list' },
    orderedlist: { tag: 'ol', cls: 'ink-doc-ordered-list' },
    list_item: { tag: 'li', cls: 'ink-doc-list-item' },
    listitem: { tag: 'li', cls: 'ink-doc-list-item' },
    hard_break: { tag: 'br', cls: '' },
    horizontal_rule: { tag: 'hr', cls: 'ink-doc-horizontal-rule' },
    code_block: { tag: 'pre', cls: 'ink-doc-code-block' },
    codeblock: { tag: 'pre', cls: 'ink-doc-code-block' },
    image: { tag: 'img', cls: 'ink-doc-image' },
    figure: { tag: 'figure', cls: 'ink-doc-figure' },
    caption: { tag: 'figcaption', cls: 'ink-doc-caption' },
    table: { tag: 'table', cls: 'ink-doc-table' },
    table_row: { tag: 'tr', cls: 'ink-doc-table-row' },
    tablerow: { tag: 'tr', cls: 'ink-doc-table-row' },
    table_cell: { tag: 'td', cls: 'ink-doc-table-cell' },
    tablecell: { tag: 'td', cls: 'ink-doc-table-cell' },
    table_header: { tag: 'th', cls: 'ink-doc-table-header' },
    tableheader: { tag: 'th', cls: 'ink-doc-table-header' },
  };

  /** Cell node names that carry GFM column alignment. */
  private static readonly TABLE_CELL_NAMES = new Set([
    'table_cell',
    'tablecell',
    'table_header',
    'tableheader',
  ]);

  private getTagAndClass(node: ProseMirrorNode): {
    tagName: string;
    classNames: string[];
  } {
    if (typeof node !== 'object' || !node) {
      return { tagName: 'span', classNames: [] };
    }
    const lower = this.getNodeTypeName(node).toLowerCase();
    if (lower === 'heading') {
      const attrs =
        'attrs' in node ? (node['attrs'] as Record<string, unknown>) : null;
      const level = clampLevel(Number(attrs?.['level'] ?? 1));
      return {
        tagName: `h${level}`,
        classNames: [
          `ink-doc-heading-${level}`,
          ...this.blockLayoutClasses(node),
        ],
      };
    }
    const mapped = HtmlGeneratorService.NODE_TAG_MAP[lower];
    if (mapped) {
      const classNames = mapped.cls ? [mapped.cls] : [];
      // Column alignment travels as a class rather than a style attribute:
      // node attributes come from document JSON and are never emitted
      // verbatim (see the note on unknown node types below).
      if (HtmlGeneratorService.TABLE_CELL_NAMES.has(lower)) {
        const align = alignClass(node);
        if (align) classNames.push(align);
      }
      if (lower === 'paragraph' || lower === 'blockquote') {
        classNames.push(...this.blockLayoutClasses(node));
      }
      return { tagName: mapped.tag, classNames };
    }
    // Unknown node types render as a neutral container so a malicious
    // document JSON cannot smuggle in attacker-controlled tags like
    // <script>, <iframe>, or <object>.
    return { tagName: 'div', classNames: [] };
  }

  /**
   * Alignment and indent classes for block nodes that carry ngx-editor's
   * `align` / `indent` attributes. Values are whitelisted; indent is capped.
   */
  private blockLayoutClasses(node: ProseMirrorNode): string[] {
    const out: string[] = [];
    const align = alignClass(node);
    if (align) out.push(align);
    const indent = Number(this.nodeAttrs(node)?.['indent']);
    if (Number.isInteger(indent) && indent > 0) {
      out.push(`ink-doc-indent-${Math.min(indent, MAX_INDENT)}`);
    }
    return out;
  }

  private getNodeTypeName(node: ProseMirrorNode): string {
    if (typeof node !== 'object' || !node) return '';
    if ('nodeName' in node) {
      const v = node['nodeName'];
      return typeof v === 'string' ? v : '';
    }
    if ('type' in node) {
      const v = node['type'];
      return typeof v === 'string' ? v : '';
    }
    return '';
  }

  private getChildren(node: ProseMirrorNode): ProseMirrorNode[] {
    if (typeof node !== 'object' || !node) return [];
    if ('content' in node && Array.isArray(node['content']))
      return node['content'] as ProseMirrorNode[];
    if ('children' in node && Array.isArray(node['children']))
      return node['children'] as ProseMirrorNode[];
    return [];
  }

  private applyMarks(text: string, node: ProseMirrorNode): string {
    const markObjs = this.getMarksWithAttrs(node);
    let result = text;
    for (const m of markObjs) {
      result = this.applySingleMark(result, m);
    }
    return result;
  }

  private static readonly SIMPLE_MARK_WRAPPERS: Record<
    string,
    { tag: string; cls: string }
  > = {
    bold: { tag: 'strong', cls: 'ink-mark-bold' },
    strong: { tag: 'strong', cls: 'ink-mark-bold' },
    italic: { tag: 'em', cls: 'ink-mark-italic' },
    em: { tag: 'em', cls: 'ink-mark-italic' },
    underline: { tag: 'u', cls: 'ink-mark-underline' },
    strike: { tag: 's', cls: 'ink-mark-strike' },
    code: { tag: 'code', cls: 'ink-mark-code' },
    subscript: { tag: 'sub', cls: 'ink-mark-subscript' },
    sub: { tag: 'sub', cls: 'ink-mark-subscript' },
    superscript: { tag: 'sup', cls: 'ink-mark-superscript' },
    sup: { tag: 'sup', cls: 'ink-mark-superscript' },
  };

  private applySingleMark(
    text: string,
    m: { type: string; attrs?: Record<string, unknown> }
  ): string {
    const name = m.type;
    if (name === 'comment') return text; // comments stripped from publish output
    if (name === 'link') return this.applyLinkMark(text, m.attrs);
    if (name === 'text_color') {
      const color = sanitizeCssColor(m.attrs?.['color']);
      return color
        ? `<span class="ink-mark-color" style="color: ${color};">${text}</span>`
        : text;
    }
    if (name === 'text_background_color') {
      const color = sanitizeCssColor(m.attrs?.['backgroundColor']);
      return color
        ? `<span class="ink-mark-highlight" style="background-color: ${color};">${text}</span>`
        : text;
    }
    const wrapper = HtmlGeneratorService.SIMPLE_MARK_WRAPPERS[name];
    if (wrapper) {
      return `<${wrapper.tag} class="${wrapper.cls}">${text}</${wrapper.tag}>`;
    }
    return text;
  }

  private applyLinkMark(
    text: string,
    attrs: Record<string, unknown> | undefined
  ): string {
    const hrefRaw = attrs?.['href'];
    const safeHref = this.sanitizeUrl(
      typeof hrefRaw === 'string' ? hrefRaw : ''
    );
    if (!safeHref) {
      // Empty/disallowed href: drop the link wrapper but keep the text.
      return text;
    }
    // External http(s) links open in a new tab; we always strip
    // window.opener access for safety.
    const isExternal = /^https?:/i.test(safeHref);
    const relAttr = isExternal
      ? ' rel="noopener noreferrer" target="_blank"'
      : '';
    return `<a class="ink-mark-link" href="${this.escapeHtml(safeHref)}"${relAttr}>${text}</a>`;
  }

  private getMarksWithAttrs(
    node: ProseMirrorNode
  ): { type: string; attrs?: Record<string, unknown> }[] {
    if (typeof node !== 'object' || !node) return [];
    const marks = (node as Record<string, unknown>)['marks'];
    if (!Array.isArray(marks)) return [];
    return marks
      .map(m => {
        if (typeof m === 'string') return { type: m };
        if (typeof m === 'object' && m && 'type' in m) {
          const obj = m as Record<string, unknown>;
          return {
            type: String(obj['type']),
            attrs: (obj['attrs'] as Record<string, unknown>) ?? undefined,
          };
        }
        return { type: '' };
      })
      .filter(m => Boolean(m.type));
  }

  private getMarks(node: ProseMirrorNode): string[] {
    return this.getMarksWithAttrs(node).map(m => m.type);
  }

  private wrapInHtmlDocument(
    content: string,
    metadata: PublishMetadata,
    _options: PublishOptions,
    styles: PublishStyles
  ): string {
    const stylesheet = this.cssEmitter.emitHtmlStylesheet(styles);
    // Two-column pages need one wrapper to carry `column-count`; the
    // stylesheet only styles it when the page style asks for two columns.
    const body =
      this.styleResolver.resolvePage(styles).columns === 2
        ? `<div class="ink-columns">\n${content}\n</div>`
        : content;
    return `<!DOCTYPE html>
<html lang="${this.escapeHtml(metadata.language || 'en')}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${this.escapeHtml(metadata.title)}</title>
  <meta name="author" content="${this.escapeHtml(metadata.author)}">
  ${metadata.description ? `<meta name="description" content="${this.escapeHtml(metadata.description)}">` : ''}
  <style>
${escapeStyleElementText(stylesheet)}
  </style>
</head>
<body>
${body}
</body>
</html>`;
  }

  /**
   * Build an HTML table of contents listing each top-level Element item.
   * Folder entries appear as section headers; document entries link to a
   * generated id. Chapter numbering (when enabled) is reflected here only
   * — the document body never contains an auto-emitted heading.
   */
  private buildTOC(
    plan: PublishPlan,
    elements: Element[],
    title: string
  ): string {
    const lines: string[] = [
      `<nav class="ink-toc">`,
      `<h2 class="ink-toc-title">${this.escapeHtml(title)}</h2>`,
      `<ul class="ink-toc-list">`,
    ];
    let chapterNumber = 0;

    for (const item of plan.items) {
      if (item.type !== PublishPlanItemType.Element) continue;
      const element = elements.find(e => e.id === item.elementId);
      if (!element) continue;

      this.appendTocEntry(lines, item, element, elements, chapterNumber, plan);
      if (item.isChapter) chapterNumber++;
    }

    lines.push(`</ul>`, `</nav>`);
    return lines.join('\n');
  }

  private appendTocEntry(
    lines: string[],
    item: ElementItem,
    element: Element,
    elements: Element[],
    chapterNumber: number,
    plan: PublishPlan
  ): void {
    const elemTitle = item.titleOverride || element.name;
    const formattedTitle = this.formatChapterTitle(
      elemTitle,
      chapterNumber,
      item.isChapter ?? false,
      plan.options
    );
    const safe = this.escapeHtml(formattedTitle);
    const anchor = isWorldbuildingType(element.type)
      ? this.inlineWbAnchor(element)
      : this.cssSafe(formattedTitle);

    if (element.type === ElementType.Folder && item.includeChildren) {
      lines.push(`<li class="ink-toc-folder"><strong>${safe}</strong>`);
      this.appendTocFolderChildren(lines, element, elements);
      lines.push(`</li>`);
    } else {
      lines.push(
        `<li class="ink-toc-entry"><a href="#${anchor}">${safe}</a></li>`
      );
    }
  }

  private appendTocFolderChildren(
    lines: string[],
    element: Element,
    elements: Element[]
  ): void {
    const children = this.getChildElements(element, elements).filter(
      child =>
        isWorldbuildingType(child.type) ||
        (child.type === ElementType.Item &&
          isPublishableByDefault(child.metadata))
    );
    if (!children.length) return;
    lines.push(`<ul class="ink-toc-list">`);
    for (const child of children) {
      const anchor = isWorldbuildingType(child.type)
        ? this.inlineWbAnchor(child)
        : this.cssSafe(child.name);
      lines.push(
        `<li class="ink-toc-entry"><a href="#${anchor}">${this.escapeHtml(child.name)}</a></li>`
      );
    }
    lines.push(`</ul>`);
  }

  /** Shared with {@link HtmlSiteGeneratorService}. */
  chapterHeading(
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

  /** Shared with {@link HtmlSiteGeneratorService}. */
  formatChapterTitle(
    title: string,
    num: number,
    isChapter: boolean,
    options: PublishOptions
  ): string {
    if (!isChapter || options.chapterNumbering === ChapterNumbering.None)
      return title;

    const prefixes: Record<string, string> = {
      [ChapterNumbering.Numeric]: `Chapter ${num + 1}: `,
      [ChapterNumbering.Roman]: `Chapter ${this.toRoman(num + 1)}: `,
      [ChapterNumbering.Written]: `Chapter ${this.toWritten(num + 1)}: `,
    };

    return (prefixes[options.chapterNumbering] || '') + title;
  }

  private toRoman(num: number): string {
    const numerals: [number, string][] = [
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
    for (const [value, numeral] of numerals) {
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
    if (num < 60)
      return (
        tens[Math.floor(num / 10)] + (num % 10 > 0 ? '-' + words[num % 10] : '')
      );
    return String(num);
  }

  /** Shared with {@link HtmlSiteGeneratorService}. */
  escapeHtml(str: string): string {
    return str
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  /**
   * Returns the URL unchanged if it uses a safe scheme (http, https,
   * mailto, tel) or is a relative/anchor reference; otherwise returns
   * the empty string. This prevents `javascript:`, `data:`, `vbscript:`
   * and other potentially dangerous schemes from being emitted as the
   * `href` of a generated `<a>` tag.
   */
  private sanitizeUrl(url: string): string {
    const trimmed = url.trim();
    if (!trimmed) return '';
    if (/^(?:#|\/|\.{1,2}\/)/.test(trimmed)) return trimmed;
    if (/^(?:https?|mailto|tel):/i.test(trimmed)) return trimmed;
    return '';
  }

  private generateFilename(title: string): string {
    const safeName = trimHyphens(
      title.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')
    );
    return `${safeName || 'document'}.html`;
  }
}

/** Columns (of 12) a field spans: its schema span, or the full width. */
function fieldSpanOf(f: RenderedWorldbuildingField): number {
  const n = Number(f.span);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n : 12;
}

const WORLDBUILDING_LAYOUTS: ReadonlySet<string> = new Set<WorldbuildingLayout>(
  ['card', 'compact', 'detail', 'appendix']
);

/**
 * The layout as one of the known values. Plans come from collaborator-editable
 * project data, so an unknown value must not reach the class attribute.
 */
export function safeWorldbuildingLayout(layout: unknown): WorldbuildingLayout {
  return typeof layout === 'string' && WORLDBUILDING_LAYOUTS.has(layout)
    ? (layout as WorldbuildingLayout)
    : 'card';
}

/**
 * Makes CSS safe to place inside a `<style>` element. Escaping every `<` as
 * the CSS escape `\3c ` means no value from the plan can close the element
 * and start markup, and it reads back as `<` inside CSS strings and urls.
 */
export function escapeStyleElementText(css: string): string {
  return css.replaceAll('<', String.raw`\3c `);
}
