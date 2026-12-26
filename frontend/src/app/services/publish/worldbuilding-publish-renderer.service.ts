import { inject, Injectable } from '@angular/core';
import { forEachSequential } from '@inkweld/async';
import {
  canvasMetadataKey,
  LIGHT_PAGE,
  MAX_RENDER_SIZE,
  planCanvasRender,
  resolveCanvasContents,
  tabCanvasId,
} from '@inkweld/canvas';
import { type Element } from '@inkweld/index';
import {
  proseTabDocumentId,
  worldbuildingTabType,
} from '@inkweld/project-library';
import { type ElementAppearance } from '@models/element-appearance';
import { type ElementRelationship } from '@models/element-ref.model';
import { type WorldbuildingItem } from '@models/publish-plan';
import { type WorldbuildingLayout } from '@models/publish-style';
import {
  type ElementTypeSchema,
  type FieldSchema,
  type FieldType,
  type TabSchema,
} from '@models/schema-types';
import {
  CanvasRasterizerService,
  settleCanvasFonts,
} from '@services/canvas/canvas-rasterizer.service';
import { LoggerService } from '@services/core/logger.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { RelationshipService } from '@services/relationship/relationship.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { blobToDataUrl } from '@utils/base64-utils';
import { proseTabHasContent } from '@utils/prose-tabs';
import { isWorldbuildingType } from '@utils/worldbuilding.utils';

import { browserTextMeasurer } from '../../pages/project/tabs/canvas/canvas-svg-export';

/**
 * Format-agnostic representation of a single rendered worldbuilding entry,
 * ready to be serialized by the format-specific generator.
 */
export interface RenderedWorldbuildingEntry {
  elementId: string;
  /** Display name (from element name / identity). */
  title: string;
  /** Schema id (when known) so the generator can pick per-schema CSS classes. */
  schemaId?: string;
  /** Schema display label. */
  schemaLabel?: string;
  /** Material Symbols icon name from the schema, when known. */
  icon?: string;
  /**
   * Raw per-element appearance (content/menu backgrounds) as authored in the
   * editor. Generators decide how much of it to honour for their medium.
   */
  appearance?: ElementAppearance;
  /** Resolved layout requested for this entry. */
  layout: WorldbuildingLayout;
  /** Optional description from identity block. */
  description?: string;
  /** Optional image (data URL or path) from identity block. */
  imageRef?: string;
  /** Tab-grouped fields with values. */
  tabs: RenderedWorldbuildingTab[];
}

export interface RenderedWorldbuildingTab {
  /** Stable tab key (matches schema). */
  key: string;
  /** Display label from schema. */
  label: string;
  /** Material Symbols icon name from the schema tab, when set. */
  icon?: string;
  /** Empty for a prose or canvas tab. */
  fields: RenderedWorldbuildingField[];
  /**
   * Prose tab: the document id its text is read by. Generators render it as
   * they render any document, with its headings below the tab's own.
   */
  proseDocumentId?: string;
  /** Canvas tab: a picture of the canvas, as a data URL. */
  canvasImage?: string;
}

export interface RenderedWorldbuildingField {
  /** Dotted key (e.g., "stats.height"). */
  key: string;
  label: string;
  /** Raw value from Yjs map. */
  rawValue: unknown;
  /** Pre-formatted display string (always a string, "" if blank). */
  displayValue: string;
  type: FieldType | string;
  /** Layout span (1-12 columns) from the schema, when set. */
  span?: number;
  /** Relationship fields only: the linked elements in display order. */
  links?: { id: string; name: string }[];
}

/**
 * Per-element rendering options shared by the field-collection helpers.
 */
interface FieldRenderContext {
  /** Yjs data-map snapshot for the element being rendered. */
  data: Record<string, unknown>;
  /** When set, only these dotted field keys are rendered. */
  includeKeys: Set<string> | null;
  /** When set, these dotted field keys are skipped. */
  excludeKeys: Set<string> | null;
  /** Render fields with no value. */
  includeEmpty: boolean;
  /** Element whose relationship fields are resolved from the store. */
  elementId: string;
}

/** What the prose and canvas tabs of one entry are read from. */
interface TabContentContext extends FieldRenderContext {
  element: Element;
  username: string;
  slug: string;
  /** Publish canvas tabs, which come out as pictures. */
  includeImages: boolean;
}

/** Longest side of a published canvas, in pixels: sharp across a page. */
const CANVAS_IMAGE_SIZE = MAX_RENDER_SIZE;

/**
 * Loads worldbuilding entries for a {@link WorldbuildingItem} and produces a
 * format-agnostic {@link RenderedWorldbuildingEntry} list. The HTML, EPUB,
 * and PDF generators each translate the rendered structure into their own
 * markup using styles emitted by the CSS or Typst emitter services.
 */
@Injectable({ providedIn: 'root' })
export class WorldbuildingPublishRendererService {
  private readonly logger = inject(LoggerService);
  private readonly projectState = inject(ProjectStateService);
  private readonly worldbuilding = inject(WorldbuildingService);
  private readonly relationshipService = inject(RelationshipService);
  private readonly rasterizer = inject(CanvasRasterizerService);

  /** Relationships of the running publish, see {@link holdRelationships}. */
  private heldRelationships: ElementRelationship[] | null = null;

  /**
   * Keep the relationships as they are now: leaving the project empties the
   * live list, and a book that is still being made would miss them.
   */
  holdRelationships(): void {
    this.heldRelationships = this.relationshipService.relationships();
  }

  releaseRelationships(): void {
    this.heldRelationships = null;
  }

  /**
   * Renders the entries selected by the publish item, in element order.
   * Filters by category (matching schema name or id) when the item lists
   * any. Skips elements that are not worldbuilding type.
   */
  async renderItem(
    item: WorldbuildingItem,
    elements: Element[]
  ): Promise<RenderedWorldbuildingEntry[]> {
    const project = this.projectState.project();
    if (!project) return [];

    const layout: WorldbuildingLayout = item.layout ?? 'card';
    const entries: RenderedWorldbuildingEntry[] = [];
    const schemas = this.worldbuilding.getAllSchemas();

    // Sequential: each entry opens the element's Yjs document, and entries are
    // returned in element order.
    await forEachSequential(elements, async element => {
      if (!isWorldbuildingType(element.type)) return;
      const rendered = await this.renderEntry(
        element,
        project.username,
        project.slug,
        layout,
        schemas,
        item
      );
      if (!rendered) return;
      if (!matchesCategoryFilter(rendered, item.categories)) return;
      entries.push(rendered);
    });

    return entries;
  }

  private async renderEntry(
    element: Element,
    username: string,
    slug: string,
    layout: WorldbuildingLayout,
    schemas: ElementTypeSchema[],
    item: WorldbuildingItem
  ): Promise<RenderedWorldbuildingEntry | null> {
    const schema = await this.loadSchemaSafe(element.id, username, slug);
    const data = await this.loadDataSafe(element.id, username, slug);
    const identity = await this.loadIdentitySafe(
      element.id,
      username,
      slug,
      item
    );

    const includeKeys = item.includedFieldKeys
      ? new Set(item.includedFieldKeys)
      : null;
    const excludeKeys = item.excludedFieldKeys
      ? new Set(item.excludedFieldKeys)
      : null;

    const context: TabContentContext = {
      data,
      includeKeys,
      excludeKeys,
      includeEmpty: item.includeEmptyFields ?? false,
      elementId: element.id,
      element,
      username,
      slug,
      includeImages: item.includeImages !== false,
    };

    const tabs = schema
      ? await this.renderTabsFromSchema(schema, context)
      : this.renderSyntheticTab(
          data,
          includeKeys,
          excludeKeys,
          context.includeEmpty
        );

    return {
      elementId: element.id,
      title: element.name,
      schemaId: schema?.id,
      schemaLabel: schema?.name,
      icon: schema ? schema.icon || 'category' : undefined,
      appearance:
        item.includeIdentity === false ? undefined : identity.appearance,
      layout,
      description:
        item.includeIdentity === false ? undefined : identity.description,
      imageRef: item.includeImages === false ? undefined : identity.image,
      tabs,
    };
  }

  private async loadSchemaSafe(
    elementId: string,
    username: string,
    slug: string
  ): Promise<ElementTypeSchema | null> {
    try {
      return await this.worldbuilding.getSchemaForElement(
        elementId,
        username,
        slug
      );
    } catch (err) {
      this.logger.warn(
        'WorldbuildingPublishRenderer',
        `Failed to load schema for ${elementId}`,
        err
      );
      return null;
    }
  }

  private async loadDataSafe(
    elementId: string,
    username: string,
    slug: string
  ): Promise<Record<string, unknown>> {
    try {
      const data = await this.worldbuilding.getWorldbuildingData(
        elementId,
        username,
        slug
      );
      return data ?? {};
    } catch (err) {
      this.logger.warn(
        'WorldbuildingPublishRenderer',
        `Failed to load data for ${elementId}`,
        err
      );
      return {};
    }
  }

  private async loadIdentitySafe(
    elementId: string,
    username: string,
    slug: string,
    item: WorldbuildingItem
  ): Promise<{
    image?: string;
    description?: string;
    appearance?: ElementAppearance;
  }> {
    if (item.includeIdentity === false && item.includeImages === false) {
      return {};
    }
    try {
      const identity = await this.worldbuilding.getIdentityData(
        elementId,
        username,
        slug
      );
      return {
        image: identity.image,
        description: identity.description,
        appearance: identity.appearance,
      };
    } catch {
      // identity data is optional
      return {};
    }
  }

  private async renderTabsFromSchema(
    schema: ElementTypeSchema,
    ctx: TabContentContext
  ): Promise<RenderedWorldbuildingTab[]> {
    const tabs: RenderedWorldbuildingTab[] = [];
    const orderedTabs = [...schema.tabs].sort(
      (a, b) => (a.order ?? 0) - (b.order ?? 0)
    );
    // Sequential: canvases are drawn one at a time, and tabs keep their order.
    await forEachSequential(orderedTabs, async tab => {
      const content = await this.renderTabContent(tab, ctx);
      if (!content) return;
      tabs.push({
        key: tab.key,
        label: tab.label,
        icon: tab.icon || 'article',
        ...content,
      });
    });
    return tabs;
  }

  /** What a tab holds, or null when it has nothing to publish. */
  private async renderTabContent(
    tab: TabSchema,
    ctx: TabContentContext
  ): Promise<Pick<
    RenderedWorldbuildingTab,
    'fields' | 'proseDocumentId' | 'canvasImage'
  > | null> {
    const type = worldbuildingTabType(tab);
    // Fields left over from before a tab changed type are not shown in the
    // editor either.
    if (type === 'fields') {
      const fields = this.collectTabFields(tab, ctx);
      return fields.length > 0 ? { fields } : null;
    }
    if (ctx.includeKeys && !ctx.includeKeys.has(tab.key)) return null;
    if (ctx.excludeKeys?.has(tab.key)) return null;
    if (type === 'prose') {
      const proseDocumentId = await this.findProse(tab, ctx);
      return proseDocumentId ? { fields: [], proseDocumentId } : null;
    }
    const canvasImage = await this.drawCanvas(tab, ctx);
    return canvasImage ? { fields: [], canvasImage } : null;
  }

  /** The document id of a prose tab, or null when nothing is written in it. */
  private async findProse(
    tab: TabSchema,
    { elementId, username, slug }: TabContentContext
  ): Promise<string | null> {
    try {
      const doc = await this.worldbuilding.openElementDocument(
        elementId,
        username,
        slug
      );
      return doc && proseTabHasContent(doc.ydoc, tab.key)
        ? proseTabDocumentId(`${username}:${slug}:${elementId}`, tab.key)
        : null;
    } catch (err) {
      this.logger.warn(
        'WorldbuildingPublishRenderer',
        `Failed to load tab ${tab.key} of ${elementId}`,
        err
      );
      return null;
    }
  }

  /**
   * A canvas tab as a picture of its page, or of everything on it when it has
   * no page. Null when it is empty or the browser can't draw it.
   */
  private async drawCanvas(
    tab: TabSchema,
    { element, includeImages }: TabContentContext
  ): Promise<string | null> {
    if (!includeImages) return null;
    try {
      const canvasId = tabCanvasId(element.id, tab.key);
      const { contents } = resolveCanvasContents(
        this.projectState.getCanvasContents(canvasId),
        element.metadata?.[canvasMetadataKey(canvasId)]
      );
      if (contents.objects.length === 0) return null;
      // Text is measured in its own font, as it is drawn. An estimate could
      // crop the text at the edge of a canvas without a page.
      await settleCanvasFonts(contents);
      const plan = planCanvasRender(
        contents,
        { maxSize: CANVAS_IMAGE_SIZE },
        browserTextMeasurer()
      );
      if ('error' in plan) return null;
      const image = await this.rasterizer.renderRegion(contents, plan.region, {
        pixelRatio: plan.scale,
        mimeType: 'image/png',
        background: contents.background ?? LIGHT_PAGE.background,
      });
      if (image) return await blobToDataUrl(image);
      this.logger.warn(
        'WorldbuildingPublishRenderer',
        `The canvas in tab ${tab.key} of ${element.id} could not be drawn`
      );
    } catch (err) {
      this.logger.warn(
        'WorldbuildingPublishRenderer',
        `Failed to draw tab ${tab.key} of ${element.id}`,
        err
      );
    }
    return null;
  }

  private renderSyntheticTab(
    data: Record<string, unknown>,
    includeKeys: Set<string> | null,
    excludeKeys: Set<string> | null,
    includeEmpty: boolean
  ): RenderedWorldbuildingTab[] {
    const fields: RenderedWorldbuildingField[] = [];
    for (const [key, value] of Object.entries(data)) {
      if (key.startsWith('_') || key === 'lastModified') continue;
      if (includeKeys && !includeKeys.has(key)) continue;
      if (excludeKeys?.has(key)) continue;
      const display = formatFieldValue(value);
      if (!display && !includeEmpty) continue;
      fields.push({
        key,
        label: humanizeKey(key),
        rawValue: value,
        displayValue: display,
        type: 'text',
      });
    }
    return fields.length ? [{ key: 'fields', label: 'Fields', fields }] : [];
  }

  private collectTabFields(
    tab: TabSchema,
    ctx: FieldRenderContext,
    keyPrefix = ''
  ): RenderedWorldbuildingField[] {
    const out: RenderedWorldbuildingField[] = [];
    for (const field of tab.fields) {
      this.collectField(field, ctx, keyPrefix, out);
    }
    return out;
  }

  private collectField(
    field: FieldSchema,
    ctx: FieldRenderContext,
    keyPrefix: string,
    out: RenderedWorldbuildingField[]
  ): void {
    const fullKey = keyPrefix ? `${keyPrefix}.${field.key}` : field.key;

    if (field.isNested && field.nestedFields?.length) {
      for (const nested of field.nestedFields) {
        this.collectField(nested, ctx, fullKey, out);
      }
      return;
    }

    if (ctx.includeKeys && !ctx.includeKeys.has(fullKey)) return;
    if (ctx.excludeKeys?.has(fullKey)) return;
    if (fullKey.startsWith('_') || fullKey === 'lastModified') return;

    if (field.type === 'relationship') {
      const linked = this.getLinkedElementsForField(ctx.elementId, field);
      const display = linked.map(e => e.name).join(', ');
      if (!display && !ctx.includeEmpty) return;
      out.push({
        key: fullKey,
        label: field.label,
        rawValue: linked.map(e => e.id),
        displayValue: display,
        type: field.type,
        span: field.layout?.span,
        links: linked.map(e => ({ id: e.id, name: e.name })),
      });
      return;
    }

    const value = readDottedKey(ctx.data, fullKey);
    const display = formatFieldValue(value);
    if (!display && !ctx.includeEmpty) return;

    out.push({
      key: fullKey,
      label: field.label,
      rawValue: value,
      displayValue: display,
      type: field.type,
      span: field.layout?.span,
    });
  }

  /**
   * Resolve the elements linked to `elementId` through a relationship field.
   * Relationship field values live in the central relationships store, so we
   * look up outgoing relationships of the field's backing type and resolve
   * each target element.
   */
  private getLinkedElementsForField(
    elementId: string,
    field: FieldSchema
  ): Element[] {
    const typeId = field.relationshipTypeId;
    if (!typeId) return [];
    const elements = this.projectState.elements();
    const live = this.relationshipService.relationships();
    const all = live.length > 0 ? live : (this.heldRelationships ?? live);
    return all
      .filter(
        r => r.sourceElementId === elementId && r.relationshipTypeId === typeId
      )
      .map(r => elements.find(e => e.id === r.targetElementId))
      .filter((e): e is Element => !!e);
  }
}

/**
 * Reads a dotted-path value from a nested object/Y.Map JSON snapshot.
 */
function readDottedKey(data: Record<string, unknown>, key: string): unknown {
  if (!key.includes('.')) {
    return data[key];
  }
  const parts = key.split('.');
  let current: unknown = data;
  for (const part of parts) {
    if (current && typeof current === 'object' && part in current) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return current;
}

function formatFieldValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    // Drop only null/undefined entries — `0`, `false`, and `''` are
    // legitimate values that `formatFieldValue` knows how to render
    // ("0", "No", "" respectively); the join below skips empties.
    return value
      .filter(v => v !== null && v !== undefined)
      .map(v => formatFieldValue(v))
      .filter(s => s !== '')
      .join(', ');
  }
  if (typeof value === 'object') return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number' || typeof value === 'bigint') {
    return String(value);
  }
  return '';
}

function humanizeKey(key: string): string {
  return key
    .replace(/[._]/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, c => c.toUpperCase());
}

/**
 * Returns true when `entry` matches the (case-insensitive) category filter.
 * An empty/undefined category list matches every entry. The filter accepts
 * either schema id or schema label.
 */
function matchesCategoryFilter(
  entry: RenderedWorldbuildingEntry,
  categories: string[] | undefined
): boolean {
  if (!categories?.length) return true;
  const cats = new Set(categories.map(c => c.toLowerCase()));
  const candidates = [
    entry.schemaId?.toLowerCase(),
    entry.schemaLabel?.toLowerCase(),
  ].filter(Boolean) as string[];
  return candidates.some(c => cats.has(c));
}
