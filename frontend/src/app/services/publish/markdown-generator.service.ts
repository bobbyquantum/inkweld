import { inject, Injectable } from '@angular/core';
import { forEachSequential } from '@inkweld/async';
import { type Element, ElementType } from '@inkweld/index';
import { xmlToMarkdown } from '@inkweld/prosemirror/markdown';
import { TranslocoService } from '@jsverse/transloco';
import { isPublishableByDefault } from '@models/scene-metadata';
import { blobToDataUrl } from '@utils/base64-utils';
import { mediaIdFromReference } from '@utils/media-reference';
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
import { DocumentService } from '../project/document.service';
import { ProjectStateService } from '../project/project-state.service';
import {
  chapterHeadingFor,
  LEADING_MARKDOWN_HEADING_RE,
} from './chapter-heading';
import { flattenConversation } from './conversation-publish';
import { mediaIdFromSrc } from './html-generator.service';
import { emptyMatterWarning, matterContent } from './matter-content';
import { nestHeadings, TAB_HEADING_LEVEL } from './nested-headings';
import { shrinkImageToJpeg } from './publish-image-shrink';
import { countTextWords } from './publish-word-count';
import {
  smartenDocument,
  typesetElements,
  typesetPlan,
  typographyLanguageFor,
} from './typography';
import {
  type RenderedWorldbuildingEntry,
  WorldbuildingPublishRendererService,
} from './worldbuilding-publish-renderer.service';

export interface MarkdownProgress {
  phase: MarkdownPhase;
  overallProgress: number;
  message: string;
  totalItems: number;
  completedItems: number;
}

export enum MarkdownPhase {
  Idle = 'idle',
  Processing = 'processing',
  Complete = 'complete',
  Error = 'error',
}

export interface MarkdownResult {
  success: boolean;
  file?: Blob;
  filename?: string;
  stats?: PublishStats;
  warnings: string[];
  error?: string;
}

/**
 * Images larger than this are scaled down and re-encoded before they are
 * inlined, as in the single-file HTML export.
 */
const MARKDOWN_IMAGE_SHRINK_THRESHOLD_BYTES = 512 * 1024;

/**
 * Plain text typed into the plan, as Markdown that reads the same: markup in it
 * is escaped, and its line breaks and blank lines are kept.
 */
function escapeTypedText(text: string): string {
  return text
    .split(/\r?\n/)
    .map(line =>
      line
        .trim()
        .replaceAll(/[\\`*_~[\]<&|]/g, String.raw`\$&`)
        .replace(/^([#>+=-])/, String.raw`\$1`)
        .replace(/^(\d+)([.)])/, String.raw`$1\$2`)
    )
    .map((line, i, lines) => (line && lines[i + 1] ? `${line}  ` : line))
    .join('\n');
}

type ProseMirrorNode =
  string | { [key: string]: unknown } | ProseMirrorNode[] | null | undefined;

interface ProseMirrorMark {
  type: string;
  attrs?: Record<string, unknown>;
}

/**
 * Markdown Generator Service
 *
 * Generates a single Markdown file with all content.
 * Useful for importing into other tools or version control.
 *
 * The output is one self-contained file, so project images (document images
 * and worldbuilding identity images alike) are inlined as data URLs: a
 * `media:` reference only resolves inside Inkweld.
 */
@Injectable({
  providedIn: 'root',
})
export class MarkdownGeneratorService {
  private readonly logger = inject(LoggerService);
  private readonly transloco = inject(TranslocoService);
  private readonly documentService = inject(DocumentService);
  private readonly projectStateService = inject(ProjectStateService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly worldbuildingRenderer = inject(
    WorldbuildingPublishRendererService
  );

  private readonly progressSubject = new BehaviorSubject<MarkdownProgress>({
    phase: MarkdownPhase.Idle,
    overallProgress: 0,
    message: 'Ready',
    totalItems: 0,
    completedItems: 0,
  });

  private readonly completeSubject = new Subject<MarkdownResult>();

  /** Data URL per media id for the current run (null: could not be loaded). */
  private readonly resolvedImages = new Map<string, string | null>();
  private pendingWarnings: string[] = [];
  /** The language to typeset text in, or null to keep it as typed. */
  private typography: string | null = null;

  readonly progress$: Observable<MarkdownProgress> =
    this.progressSubject.asObservable();
  readonly complete$: Observable<MarkdownResult> =
    this.completeSubject.asObservable();

  private isCancelled = false;

  /** Stop the running {@link generateMarkdown} before its next item. */
  cancel(): void {
    this.isCancelled = true;
  }

  async generateMarkdown(sourcePlan: PublishPlan): Promise<MarkdownResult> {
    this.isCancelled = false;
    const plan = typesetPlan(sourcePlan);
    this.typography = typographyLanguageFor(plan);
    const startTime = Date.now();
    const result: MarkdownResult = { success: false, warnings: [] };
    this.resolvedImages.clear();
    this.pendingWarnings = [];

    try {
      this.updateProgress({
        phase: MarkdownPhase.Processing,
        overallProgress: 10,
        message: 'Generating Markdown...',
        totalItems: plan.items.length,
        completedItems: 0,
      });

      const mdContent = await this.buildMarkdown(plan, result);
      result.warnings.push(...this.pendingWarnings);
      if (this.isCancelled) {
        result.error = 'Generation cancelled';
        this.completeSubject.next(result);
        return result;
      }
      const blob = new Blob([mdContent], {
        type: 'text/markdown;charset=utf-8',
      });

      result.success = true;
      result.file = blob;
      result.filename = this.generateFilename(plan.metadata.title);
      result.stats = {
        wordCount: countTextWords(mdContent),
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
        phase: MarkdownPhase.Complete,
        overallProgress: 100,
        message: 'Markdown generated successfully',
      });

      this.completeSubject.next(result);
      return result;
    } catch (error) {
      this.logger.error('MarkdownGenerator', 'Generation failed', error);
      result.error = error instanceof Error ? error.message : 'Unknown error';
      this.updateProgress({
        phase: MarkdownPhase.Error,
        message: result.error,
      });
      this.completeSubject.next(result);
      return result;
    }
  }

  private updateProgress(updates: Partial<MarkdownProgress>): void {
    const current = this.progressSubject.getValue();
    this.progressSubject.next({ ...current, ...updates });
  }

  private async buildMarkdown(
    plan: PublishPlan,
    _result: MarkdownResult
  ): Promise<string> {
    const elements = typesetElements(
      this.projectStateService.elements(),
      this.typography
    );
    const sections: string[] = [];
    let chapterNumber = 0;

    // Add YAML frontmatter
    sections.push(this.generateFrontmatter(plan.metadata));

    // Sequential: chapter numbers depend on the items before them, and output
    // keeps the plan's order.
    await forEachSequential(plan.items, async item => {
      if (this.isCancelled) return;
      const content = await this.processItem(
        item,
        elements,
        plan.options,
        chapterNumber,
        plan
      );
      if (content.trim()) sections.push(content);

      if (item.type === PublishPlanItemType.Element && item.isChapter) {
        chapterNumber++;
      }
    });

    return sections.join('\n\n');
  }

  private generateFrontmatter(metadata: PublishMetadata): string {
    const keywordList = metadata.keywords?.length
      ? metadata.keywords.map(k => this.serializeYamlScalar(k)).join(', ')
      : null;
    const lines = [
      '---',
      `title: ${this.serializeYamlScalar(metadata.title)}`,
      `author: ${this.serializeYamlScalar(metadata.author)}`,
      ...(metadata.subtitle
        ? [`subtitle: ${this.serializeYamlScalar(metadata.subtitle)}`]
        : []),
      ...(metadata.description
        ? [`description: ${this.serializeYamlScalar(metadata.description)}`]
        : []),
      ...(metadata.language
        ? [`language: ${this.serializeYamlScalar(metadata.language)}`]
        : []),
      ...(keywordList ? [`keywords: [${keywordList}]`] : []),
      '---',
    ];
    return lines.join('\n');
  }

  private serializeYamlScalar(value: string): string {
    // JSON string encoding is valid YAML flow scalar syntax and safely escapes quotes/newlines.
    return JSON.stringify(value);
  }

  private processItem(
    item: PublishPlanItem,
    elements: Element[],
    options: PublishOptions,
    chapterNumber: number,
    plan: PublishPlan
  ): Promise<string> {
    switch (item.type) {
      case PublishPlanItemType.Element:
        return this.processElement(item, elements, options, chapterNumber);

      case PublishPlanItemType.Separator:
        return Promise.resolve(this.processSeparator(item, options));

      case PublishPlanItemType.Frontmatter:
        return Promise.resolve(this.processFrontmatter(item, plan.metadata));

      case PublishPlanItemType.Backmatter:
        return Promise.resolve(this.renderMatter(item, plan.metadata));

      case PublishPlanItemType.TableOfContents:
        return Promise.resolve(
          plan.options.includeToc === false ? '' : this.buildTOC(plan, elements)
        );

      case PublishPlanItemType.Worldbuilding:
        return this.processWorldbuilding(item, elements);

      default:
        return Promise.resolve('');
    }
  }

  private async processElement(
    item: ElementItem,
    elements: Element[],
    options: PublishOptions,
    chapterNumber: number
  ): Promise<string> {
    const element = elements.find(e => e.id === item.elementId);
    if (!element) return '';

    if (isWorldbuildingType(element.type)) {
      return await this.renderInlineWb(element);
    }
    if (element.type === ElementType.Item) {
      // The element name is emitted as a heading only when the plan picks a
      // `chapterHeadingStyle`; otherwise the user's document is responsible
      // for its own title (or none). Chapter numbering is reflected in the
      // TOC either way.
      return this.withHeading(
        await this.getDocumentContent(element.id),
        this.chapterHeading(
          item.titleOverride || element.name,
          chapterNumber,
          item.isChapter ?? false,
          options
        )
      );
    }
    if (element.type === ElementType.Folder && item.includeChildren) {
      return await this.renderFolderChildren(element, elements, options);
    }
    return '';
  }

  private async renderInlineWb(element: Element): Promise<string> {
    // A worldbuilding element added directly via "Add everything" is
    // rendered as a single-entry, untitled WB block so it shows up in
    // the output instead of being silently skipped.
    const synthetic = this.singleEntryWbItem(element.id);
    return await this.processWorldbuilding(synthetic, [element]);
  }

  /** Prepend a `#` heading unless the Markdown already opens with one. */
  private withHeading(body: string, heading: string | null): string {
    if (!heading || LEADING_MARKDOWN_HEADING_RE.test(body)) return body;
    return `# ${heading}\n\n${body}`;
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

  private async renderFolderChildren(
    element: Element,
    elements: Element[],
    options: PublishOptions
  ): Promise<string> {
    const parts: string[] = [];
    const children = this.getChildElements(element, elements);
    // Sequential: sections keep the project's reading order.
    await forEachSequential(children, async child => {
      if (this.isCancelled) return;
      if (
        child.type === ElementType.Item &&
        isPublishableByDefault(child.metadata)
      ) {
        // Folder children aren't numbered, so number styles reduce to the name.
        parts.push(
          this.withHeading(
            await this.getDocumentContent(child.id),
            this.chapterHeading(child.name, 0, false, options)
          )
        );
      } else if (isWorldbuildingType(child.type)) {
        const md = await this.renderInlineWb(child);
        if (md) parts.push(md);
      }
    });
    return parts.join('\n\n');
  }

  private processSeparator(
    item: SeparatorItem,
    options: PublishOptions
  ): string {
    switch (item.style) {
      case SeparatorStyle.PageBreak:
        return '---\n\n<div style="page-break-after: always;"></div>';
      case SeparatorStyle.SceneBreak:
        return `\n${item.customText || options.sceneBreakText || '* * *'}\n`;
      case SeparatorStyle.ChapterBreak:
        return '---';
      default:
        return '';
    }
  }

  private processFrontmatter(
    item: FrontmatterItem,
    metadata: PublishMetadata
  ): string {
    switch (item.contentType) {
      case FrontmatterType.TitlePage:
        return ''; // Already in YAML frontmatter
      case FrontmatterType.Copyright:
        return '## Copyright\n\nAll rights reserved.';
      default:
        return this.renderMatter(item, metadata);
    }
  }

  /**
   * A front or back matter page of typed text. Unlike the paged formats,
   * where a dedication stands alone on its page, every one gets a heading:
   * nothing else would mark where it starts.
   */
  private renderMatter(
    item: FrontmatterItem | BackmatterItem,
    metadata: PublishMetadata
  ): string {
    const content = matterContent(item, metadata);
    if (!content) {
      this.pendingWarnings.push(emptyMatterWarning(item, this.transloco));
      return '';
    }
    const untitledCustom =
      item.contentType === FrontmatterType.Custom && !content.heading;
    return [
      ...(untitledCustom ? [] : [`## ${escapeTypedText(content.title)}`]),
      escapeTypedText(content.text),
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  /**
   * Build a minimal {@link WorldbuildingItem} for a single worldbuilding
   * element added inline via the publish plan (e.g. through "Add
   * everything"). No section title is emitted; defaults match the
   * generic WB section behaviour.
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
   * Render a worldbuilding item as plain Markdown: a section heading,
   * one sub-heading per entry, optional description/identity, and one
   * sub-section per tab with bullet-list fields. Visual styling is
   * intentionally ignored — Markdown is semantic only.
   */
  private async processWorldbuilding(
    item: WorldbuildingItem,
    elements: Element[]
  ): Promise<string> {
    const entries = await this.worldbuildingRenderer.renderItem(item, elements);
    if (!entries.length) return '';

    const lines: string[] = [];
    if (item.title) lines.push(`## ${item.title}`, '');

    // Sequential: entries render in order.
    await forEachSequential(entries, async entry => {
      const imageRef =
        item.includeImages === false
          ? undefined
          : await this.inlineImageRef(entry.imageRef);
      lines.push(
        ...(await this.renderWorldbuildingEntryMarkdown(
          { ...entry, imageRef },
          item
        ))
      );
    });
    return lines.join('\n').trimEnd();
  }

  /**
   * Identity images are stored as `media://` references, which nothing
   * outside Inkweld can load, so they are inlined from the local media
   * library as data URLs (dropped when the file isn't available).
   */
  private async inlineImageRef(
    ref: string | undefined
  ): Promise<string | undefined> {
    if (!ref?.startsWith('media://')) return ref;
    return (await this.resolveMediaId(mediaIdFromReference(ref))) ?? undefined;
  }

  /**
   * Load a project media file as a data URL, once per run. A large image is
   * scaled down first; one that can't be loaded resolves to null and adds a
   * warning.
   */
  private async resolveMediaId(mediaId: string): Promise<string | null> {
    if (this.resolvedImages.has(mediaId)) {
      return this.resolvedImages.get(mediaId) ?? null;
    }
    let href: string | null = null;
    const project = this.projectStateService.project();
    try {
      const blob = project
        ? await this.localStorage.getMedia(
            `${project.username}/${project.slug}`,
            mediaId
          )
        : null;
      if (blob) href = await blobToDataUrl(await this.shrinkForEmbedding(blob));
    } catch (error) {
      this.logger.warn('MarkdownGenerator', `Failed to load ${mediaId}`, error);
    }
    if (!href)
      this.pendingWarnings.push(`Image ${mediaId} could not be loaded`);
    this.resolvedImages.set(mediaId, href);
    return href;
  }

  private async shrinkForEmbedding(blob: Blob): Promise<Blob> {
    if (blob.size <= MARKDOWN_IMAGE_SHRINK_THRESHOLD_BYTES) return blob;
    return (await shrinkImageToJpeg(blob))?.blob ?? blob;
  }

  /**
   * Load every project image a document uses ahead of the synchronous
   * conversion, so `renderImageXml` can inline them.
   */
  private async resolveDocumentImages(content: unknown): Promise<void> {
    const ids = new Set<string>();
    this.collectMediaIds(content as ProseMirrorNode, ids);
    // Sequential: images are loaded one at a time into the per-run cache.
    await forEachSequential(ids, async id => {
      await this.resolveMediaId(id);
    });
  }

  private collectMediaIds(node: ProseMirrorNode, out: Set<string>): void {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) this.collectMediaIds(child, out);
      return;
    }
    if (this.getNodeName(node) === 'image') {
      const attrs = node['attrs'] as Record<string, unknown> | undefined;
      const id = mediaIdFromSrc(attrs?.['src']);
      if (id) out.add(id);
    }
    for (const child of this.getChildren(node)) {
      this.collectMediaIds(child, out);
    }
  }

  private async renderWorldbuildingEntryMarkdown(
    entry: RenderedWorldbuildingEntry,
    item: WorldbuildingItem
  ): Promise<string[]> {
    const lines: string[] = [];
    const includeIdentity = item.includeIdentity !== false;
    const includeImages = item.includeImages !== false;

    lines.push(`### ${entry.title}`, '');
    if (includeIdentity && entry.schemaLabel) {
      lines.push(`*${entry.schemaLabel}*`, '');
    }
    if (entry.description) {
      lines.push(entry.description, '');
    }
    if (includeImages && entry.imageRef) {
      lines.push(`![${entry.title}](${entry.imageRef})`, '');
    }

    // Sequential: tabs render in order.
    await forEachSequential(entry.tabs, async tab => {
      if (tab.proseDocumentId) {
        const text = await this.getDocumentContent(
          tab.proseDocumentId,
          TAB_HEADING_LEVEL + 1
        );
        lines.push(`#### ${tab.label}`, '', text.trim(), '');
        return;
      }
      if (tab.canvasImage) {
        lines.push(
          `#### ${tab.label}`,
          '',
          `![${entry.title}: ${tab.label}](${tab.canvasImage})`,
          ''
        );
        return;
      }
      if (!tab.fields.length) return;
      lines.push(`#### ${tab.label}`, '');
      for (const field of tab.fields) {
        const value = field.displayValue || '';
        if (!value && !item.includeEmptyFields) continue;
        lines.push(`- **${field.label}:** ${value}`);
      }
      lines.push('');
    });
    return lines;
  }

  private getChildElements(parent: Element, allElements: Element[]): Element[] {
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

  private async getDocumentContent(
    elementId: string,
    headingLevel?: number
  ): Promise<string> {
    const fullDocId = this.getFullDocumentId(elementId);

    try {
      const content = flattenConversation(
        await this.documentService.getDocumentContent(fullDocId),
        id => this.projectStateService.elements().find(e => e.id === id)?.name
      );
      if (!content) return '*Document is empty*';
      const typeset = this.typography
        ? smartenDocument(content, this.typography)
        : content;
      await this.resolveDocumentImages(typeset);
      return this.prosemirrorToMarkdown(
        headingLevel ? nestHeadings(typeset, headingLevel) : typeset
      );
    } catch {
      return '*Content unavailable*';
    }
  }

  /**
   * Convert a ProseMirror document (JSON form) to Markdown by first
   * serializing it to canonical Inkweld XML, then handing it off to the
   * shared `xmlToMarkdown` converter. Centralising the markdown logic
   * in `@inkweld/prosemirror` keeps the publish pipeline, MCP layer,
   * and editor preview in lock-step.
   *
   * Lossy marks (`text_color`, `text_background_color`) are dropped
   * here at the JSON→XML stage because the publish output prefers a
   * clean, paste-ready document over a fully-reversible one. Comment
   * marks are likewise omitted from published output.
   */
  private prosemirrorToMarkdown(data: unknown): string {
    if (!data) return '';
    const xml = this.serializeProseMirrorToXml(data);
    if (!xml) return '';
    return xmlToMarkdown(xml);
  }

  /**
   * Walk a loosely-typed ProseMirror JSON tree and produce the canonical
   * Inkweld XML string consumed by `xmlToMarkdown`.
   */
  private serializeProseMirrorToXml(data: unknown): string {
    if (Array.isArray(data)) {
      return data.map(n => this.nodeToXml(n as ProseMirrorNode)).join('');
    }
    if (typeof data === 'object' && data !== null) {
      return this.nodeToXml(data as ProseMirrorNode);
    }
    return '';
  }

  private nodeToXml(node: ProseMirrorNode): string {
    if (!node) return '';
    if (typeof node === 'string') return this.escapeXmlText(node);
    if (Array.isArray(node)) return node.map(n => this.nodeToXml(n)).join('');

    // Text node — wrap in marks (innermost first).
    const textVal = (node as Record<string, unknown>)['text'];
    if (typeof textVal === 'string') {
      return this.textNodeToXml(textVal, this.getRawMarks(node));
    }

    const name = this.getNodeName(node);
    const children = this.getChildren(node);
    const inner = children.map(c => this.nodeToXml(c)).join('');
    return this.blockNodeToXml(node, name, inner);
  }

  /**
   * Wrap escaped text content in its mark tags. Order matches the legacy
   * publish output: code (innermost) → emphasis-like → link.
   *
   * Lossy marks (text_color, comment, …) are intentionally dropped.
   */
  private textNodeToXml(textVal: string, marks: ProseMirrorMark[]): string {
    let inner = this.escapeXmlText(textVal);
    if (marks.some(m => m.type === 'code')) {
      inner = `<code>${inner}</code>`;
    }
    inner = this.applyEmphasisMarks(inner, marks);
    const linkMark = marks.find(m => m.type === 'link');
    if (linkMark?.attrs) {
      inner = this.wrapWithLink(inner, linkMark.attrs);
    }
    return inner;
  }

  private applyEmphasisMarks(inner: string, marks: ProseMirrorMark[]): string {
    const tagByMark: Record<string, string> = {
      bold: 'strong',
      strong: 'strong',
      italic: 'em',
      em: 'em',
      strike: 's',
      s: 's',
      u: 'u',
      sup: 'sup',
      sub: 'sub',
    };
    let result = inner;
    for (const m of marks) {
      const tag = tagByMark[m.type];
      if (tag) result = `<${tag}>${result}</${tag}>`;
    }
    return result;
  }

  private wrapWithLink(inner: string, attrs: Record<string, unknown>): string {
    const href = this.safeStringAttr(attrs, 'href');
    const title = this.safeStringAttr(attrs, 'title');
    const titleAttr = title ? ` title="${this.escapeXmlAttr(title)}"` : '';
    return `<a href="${this.escapeXmlAttr(href)}"${titleAttr}>${inner}</a>`;
  }

  private blockNodeToXml(
    node: ProseMirrorNode,
    name: string,
    inner: string
  ): string {
    // Simple wrap-in-tag block elements with no attribute handling.
    const simpleWrappers: Record<string, string> = {
      paragraph: 'paragraph',
      blockquote: 'blockquote',
      bullet_list: 'bullet_list',
      bulletlist: 'bullet_list',
      ordered_list: 'ordered_list',
      orderedlist: 'ordered_list',
      list_item: 'list_item',
      listitem: 'list_item',
      table: 'table',
      table_row: 'table_row',
      tablerow: 'table_row',
    };
    const wrapper = simpleWrappers[name];
    if (wrapper) return `<${wrapper}>${inner}</${wrapper}>`;

    switch (name) {
      case 'doc':
        return inner;
      case 'heading': {
        const level = this.getAttr(node, 'level', 2);
        return `<heading level="${level}">${inner}</heading>`;
      }
      case 'code_block':
      case 'codeblock':
        return this.renderCodeBlockXml(node, inner);
      case 'table_cell':
      case 'tablecell':
        return this.renderTableCellXml(node, inner, 'table_cell');
      case 'table_header':
      case 'tableheader':
        return this.renderTableCellXml(node, inner, 'table_header');
      case 'image':
        return this.renderImageXml(node);
      case 'horizontal_rule':
      case 'horizontalrule':
      case 'hr':
        return '<horizontal_rule/>';
      case 'hard_break':
      case 'hardbreak':
      case 'br':
        return '<hard_break/>';
      case 'elementref':
      case 'elementRef': {
        const attrs = (node as Record<string, unknown>)['attrs'] as
          Record<string, unknown> | undefined;
        const display = this.safeStringAttr(attrs, 'displayText');
        // Render as plain text — publish output should not include
        // `inkweld://` URIs because they only resolve inside the app.
        return display ? this.escapeXmlText(display) : '';
      }
      default:
        return inner;
    }
  }

  /**
   * Serialize a table cell, preserving the attributes `xmlToMarkdown` needs:
   * `align` drives the GFM delimiter row, and `colspan` is expanded into
   * padding cells so the emitted rows stay rectangular.
   */
  private renderTableCellXml(
    node: ProseMirrorNode,
    inner: string,
    tag: 'table_cell' | 'table_header'
  ): string {
    const attrs = (node as Record<string, unknown>)['attrs'] as
      Record<string, unknown> | undefined;

    const align = this.safeStringAttr(attrs, 'align');
    const alignAttr = align ? ` align="${this.escapeXmlAttr(align)}"` : '';

    const colspan = this.getAttr(node, 'colspan', 1);
    const colspanAttr = colspan > 1 ? ` colspan="${colspan}"` : '';

    return `<${tag}${alignAttr}${colspanAttr}>${inner}</${tag}>`;
  }

  private renderCodeBlockXml(node: ProseMirrorNode, inner: string): string {
    const attrs = (node as Record<string, unknown>)['attrs'] as
      Record<string, unknown> | undefined;
    const lang = this.safeStringAttr(attrs, 'lang');
    const langAttr = lang ? ` lang="${this.escapeXmlAttr(lang)}"` : '';
    return `<code_block${langAttr}>${inner}</code_block>`;
  }

  private renderImageXml(node: ProseMirrorNode): string {
    const attrs = (node as Record<string, unknown>)['attrs'] as
      Record<string, unknown> | undefined;
    const alt = this.safeStringAttr(attrs, 'alt');
    const title = this.safeStringAttr(attrs, 'title');
    const src = this.imageSrc(this.safeStringAttr(attrs, 'src'));
    if (!src) return '';
    const titleAttr = title ? ` title="${this.escapeXmlAttr(title)}"` : '';
    return `<image src="${this.escapeXmlAttr(src)}" alt="${this.escapeXmlAttr(alt)}"${titleAttr}/>`;
  }

  /**
   * The source to write for an image: a project image becomes its data URL
   * (or nothing when it couldn't be loaded); any other source is kept.
   */
  private imageSrc(src: string): string {
    const mediaId = mediaIdFromSrc(src);
    if (!mediaId) return src;
    return this.resolvedImages.get(mediaId) ?? '';
  }

  private escapeXmlText(text: string): string {
    return text
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
  }

  private escapeXmlAttr(text: string): string {
    return text
      .replaceAll('&', '&amp;')
      .replaceAll('"', '&quot;')
      .replaceAll('<', '&lt;');
  }

  /**
   * Return raw mark objects (type + attrs) from a ProseMirror node.
   * Unlike the old getMarks(), this preserves attrs so link hrefs etc. are available.
   */
  private getRawMarks(node: ProseMirrorNode): ProseMirrorMark[] {
    if (typeof node !== 'object' || !node) return [];
    const marks = (node as Record<string, unknown>)['marks'];
    if (!Array.isArray(marks)) return [];
    return marks
      .map(m => {
        if (typeof m === 'string') return { type: m };
        if (typeof m === 'object' && m !== null) {
          const markObj = m as Record<string, unknown>;
          const typeVal = markObj['type'];
          // ProseMirror serialises mark type as a string; ngx-editor may also
          // produce objects with a `name` field depending on the version.
          let type: string;
          if (
            typeof typeVal === 'object' &&
            typeVal !== null &&
            'name' in typeVal
          ) {
            type = String((typeVal as Record<string, unknown>)['name']);
          } else if (typeof typeVal === 'string') {
            type = typeVal;
          } else {
            type = '';
          }
          const attrs = markObj['attrs'] as Record<string, unknown> | undefined;
          return { type, attrs };
        }
        return { type: '' };
      })
      .filter(m => Boolean(m.type));
  }

  /**
   * Safely extract a string attribute from a ProseMirror attrs object.
   * Returns an empty string if the value is absent or not a string,
   * avoiding the no-base-to-string lint error.
   */
  private safeStringAttr(
    attrs: Record<string, unknown> | undefined,
    key: string
  ): string {
    const value = attrs?.[key];
    return typeof value === 'string' ? value : '';
  }

  private getNodeName(node: ProseMirrorNode): string {
    if (typeof node !== 'object' || !node) return '';
    if ('nodeName' in node) return String(node['nodeName']).toLowerCase();
    if ('type' in node) return String(node['type']).toLowerCase();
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

  private getAttr(
    node: ProseMirrorNode,
    key: string,
    defaultValue: number
  ): number {
    if (typeof node !== 'object' || !node) return defaultValue;
    const attrs = (node as Record<string, unknown>)['attrs'];
    if (typeof attrs !== 'object' || !attrs) return defaultValue;
    const value = (attrs as Record<string, unknown>)[key];
    return typeof value === 'number' ? value : defaultValue;
  }

  private formatChapterTitle(
    title: string,
    num: number,
    isChapter: boolean,
    options: PublishOptions
  ): string {
    if (!isChapter || options.chapterNumbering === ChapterNumbering.None) {
      return title;
    }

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
    if (num < 60) {
      return (
        tens[Math.floor(num / 10)] + (num % 10 > 0 ? '-' + words[num % 10] : '')
      );
    }
    return String(num);
  }

  private generateFilename(title: string): string {
    const safeName = trimHyphens(
      title.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')
    );
    return `${safeName || 'document'}.md`;
  }

  /**
   * Build a real Markdown Table of Contents from the plan's element items.
   *
   * Each top-level element gets a TOC entry linked to a heading anchor that
   * matches the # heading emitted by processElement(). GitHub-Flavored Markdown
   * anchor rules are used (lowercase, hyphens for spaces/non-alphanum).
   */
  private buildTOC(plan: PublishPlan, elements: Element[]): string {
    const lines: string[] = ['## Table of Contents', ''];
    let chapterNumber = 0;

    for (const item of plan.items) {
      if (item.type !== PublishPlanItemType.Element) continue;

      const element = elements.find(e => e.id === item.elementId);
      if (!element) continue;

      this.appendTocEntry(lines, item, element, elements, chapterNumber, plan);
      if (item.isChapter) chapterNumber++;
    }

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
    const title = item.titleOverride || element.name;
    const formattedTitle = this.formatChapterTitle(
      title,
      chapterNumber,
      item.isChapter ?? false,
      plan.options
    );

    if (element.type === ElementType.Folder && item.includeChildren) {
      lines.push(`- **${formattedTitle}**`);
      const children = this.getChildElements(element, elements);
      for (const child of children) {
        if (
          isWorldbuildingType(child.type) ||
          (child.type === ElementType.Item &&
            isPublishableByDefault(child.metadata))
        ) {
          const childAnchor = this.headingToAnchor(child.name);
          lines.push(`  - [${child.name}](#${childAnchor})`);
        }
      }
    } else {
      const anchor = this.headingToAnchor(formattedTitle);
      lines.push(`- [${formattedTitle}](#${anchor})`);
    }
  }

  /**
   * Convert a heading string to a GitHub-Flavored Markdown anchor slug.
   * Rules: lowercase, spaces -> hyphens, strip non-alphanumeric/hyphen chars.
   */
  private headingToAnchor(heading: string): string {
    return trimHyphens(
      heading
        .toLowerCase()
        .replaceAll(/[^\w\s-]/g, '')
        .replaceAll(/\s+/g, '-')
        .split('-')
        .filter(Boolean)
        .join('-')
    );
  }
}
