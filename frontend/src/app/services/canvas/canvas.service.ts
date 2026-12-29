/**
 * Canvas Service
 *
 * Owns the canvas being edited and its layer/object operations.
 *
 * Persistence goes through the sync provider one object at a time rather than
 * as a single serialized config, so two people drawing on the same canvas keep
 * both sets of strokes and a stroke costs a small delta instead of a rewrite
 * of the project's element array.
 *
 * NOT provided at root — each CanvasTabComponent provides its own
 * instance so multiple canvas tabs never share config state.
 */

import {
  computed,
  DestroyRef,
  effect,
  type EffectRef,
  inject,
  Injectable,
  Injector,
  signal,
  untracked,
} from '@angular/core';
import { type Element } from '@inkweld/index';
import {
  type CanvasConfig,
  type CanvasFrame,
  type CanvasFrameKind,
  type CanvasLayer,
  type CanvasObject,
  type CanvasPageSettings,
  type CanvasToolSettings,
  type CanvasViewport,
  createDefaultCanvasConfig,
  createDefaultLayer,
  isBackgroundImage,
  isLinkableObject,
  normalizeToolSettings,
} from '@models/canvas.model';
import {
  type CanvasContents,
  canvasMetadataKey,
  diffCanvasContents,
  isEmptyCanvasEdit,
  parseCanvasContents,
  parseCanvasId,
  seedCanvasEdit,
} from '@models/canvas-edit';
import { UndoHistory } from '@services/canvas/canvas-history';
import { CanvasLinks } from '@services/canvas/canvas-links';
import { LoggerService } from '@services/core/logger.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { CoverSourceService } from '@services/project/cover-source.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { RelationshipService } from '@services/relationship/relationship.service';
import { nanoid } from 'nanoid';
import { type Subscription } from 'rxjs';

/** Optional parameters for createPin */
export interface PinOptions {
  color?: string;
  icon?: string;
  linkedElementId?: string;
  relationshipId?: string;
}

/** Options controlling how a config change is recorded and persisted */
export interface SaveOptions {
  /**
   * Groups rapid changes into a single undo step. Consecutive saves sharing a
   * key (a slider drag, a multi-object nudge) collapse to one entry.
   */
  coalesceKey?: string;
  /** Skip the undo stack entirely — for tidying up, not for an edit. */
  skipHistory?: boolean;
}

/** Demote any canvas-size frame to a crop frame (at most one canvas size). */
function demoteCanvasFrames(frames: CanvasFrame[]): CanvasFrame[] {
  return frames.map(f =>
    f.kind === 'canvas' ? { ...f, kind: 'crop' as const } : f
  );
}

/**
 * What an object lies in one pile with: all pins, which are drawn above every
 * layer, the backdrops of a layer, or the artwork above them.
 */
function pileOf(obj: CanvasObject): string {
  if (obj.type === 'pin') return 'pins';
  return `${isBackgroundImage(obj) ? 'backdrops' : 'artwork'} of ${obj.layerId}`;
}

/** The order of a layer that goes above all others. */
function nextLayerOrder(layers: readonly CanvasLayer[]): number {
  return layers.reduce((max, l) => Math.max(max, l.order), -1) + 1;
}

/** LocalStorage key prefix for per-user canvas viewport */
const CANVAS_STATE_BASE_PREFIX = 'inkweld-canvas-state:';

/** LocalStorage key for per-user drawing tool settings */
const CANVAS_TOOLS_BASE_KEY = 'inkweld-canvas-tools';

/**
 * NOT provided at root — each CanvasTabComponent provides its own
 * instance so multiple canvas tabs never share config state.
 */
@Injectable()
export class CanvasService {
  private readonly logger = inject(LoggerService);
  private readonly injector = inject(Injector);
  private readonly projectState = inject(ProjectStateService);
  private readonly coverSource = inject(CoverSourceService);
  private readonly storageContext = inject(StorageContextService);
  private readonly destroyRef = inject(DestroyRef);

  // ─────────────────────────────────────────────────────────────────────────
  // Active canvas state
  // ─────────────────────────────────────────────────────────────────────────

  /** Currently active canvas config */
  private readonly activeConfigSignal = signal<CanvasConfig | null>(null);
  readonly activeConfig = this.activeConfigSignal.asReadonly();

  /** ID of the canvas whose config is mirrored into `activeConfigSignal`. */
  private boundCanvasId: string | null = null;

  /**
   * Contents as last handed to (or received from) the sync provider. `null`
   * while the provider holds none, so that the first edit stores everything.
   */
  private lastSyncedContents: CanvasContents | null = null;

  /** Subscription to the bound canvas's remote changes. */
  private remoteSubscription: Subscription | null = null;

  /** Waits for the project to load before reading the bound canvas. */
  private loadEffect: EffectRef | null = null;
  private linkEffect: EffectRef | null = null;

  /** Whether the bound canvas's contents have been read yet. */
  private contentsLoaded = false;

  /**
   * Goes up when a stored canvas takes the place of the empty one that stands
   * in for it. Both can have a layer with the same id.
   */
  private readonly loadCountSignal = signal(0);
  readonly loadCount = this.loadCountSignal.asReadonly();

  // ─────────────────────────────────────────────────────────────────────────
  // Undo / redo
  // ─────────────────────────────────────────────────────────────────────────

  private readonly history = new UndoHistory<CanvasConfig>();

  // Resolved lazily: RelationshipService is root-provided and only needed for
  // canvases with links.
  private readonly links = new CanvasLinks(() =>
    this.injector.get(RelationshipService)
  );

  /** Bumped whenever the history stack changes so the UI can re-read it. */
  private readonly historyVersion = signal(0);

  readonly canUndo = computed(() => {
    this.historyVersion();
    return this.history.canUndo;
  });

  readonly canRedo = computed(() => {
    this.historyVersion();
    return this.history.canRedo;
  });

  constructor() {
    this.destroyRef.onDestroy(() => this.unbind());
  }

  /** Undo the last local change. Returns true when something was undone. */
  undo(): boolean {
    return this.step(current => this.history.undo(current));
  }

  /** Redo the most recently undone change. */
  redo(): boolean {
    return this.step(current => this.history.redo(current));
  }

  private step(move: (current: CanvasConfig) => CanvasConfig | null): boolean {
    const current = this.activeConfigSignal();
    const config = current && move(current);
    if (!config) return false;
    this.links.follow(current.objects, config.objects);
    this.applyConfig(config);
    this.historyVersion.update(v => v + 1);
    // An element can be gone since the object that comes back was linked to it.
    this.unlinkDanglingObjects(this.projectState.elements());
    return true;
  }

  private clearHistory(): void {
    this.history.clear();
    this.links.forget();
    this.historyVersion.update(v => v + 1);
  }

  /**
   * Retained for callers that used to force a queued write out. Edits now
   * reach the sync provider as they happen, so there is nothing to flush.
   */
  flush(): void {
    // Intentionally empty: writes are no longer queued.
  }

  /** Stop tracking the current canvas. */
  private unbind(): void {
    // Closing the tab must not lose a cover edit still waiting on the idle
    // timer.
    if (this.boundCanvasId) void this.coverSource.flush();
    this.remoteSubscription?.unsubscribe();
    this.remoteSubscription = null;
    this.loadEffect?.destroy();
    this.loadEffect = null;
    this.linkEffect?.destroy();
    this.linkEffect = null;
    this.boundCanvasId = null;
    this.lastSyncedContents = null;
    this.contentsLoaded = false;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Config Management
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Load or create the config of a canvas (an element's, or the one in a
   * worldbuilding tab, see `tabCanvasId`), and bind the service to it so
   * remote changes are reflected live.
   * Reads from element metadata if it exists, otherwise creates defaults.
   */
  loadConfig(canvasId: string): CanvasConfig {
    this.unbind();
    this.clearHistory();

    this.boundCanvasId = canvasId;
    this.activeConfigSignal.set(createDefaultCanvasConfig(canvasId));
    this.tryLoadContents(canvasId, this.projectState.elements());

    // A canvas tab can open before the project has finished loading, when
    // there is nothing to read yet. Wait for the element to appear rather than
    // concluding the canvas is empty — seeding an empty canvas over a
    // populated one would throw the drawing away.
    this.loadEffect = effect(
      () => {
        const elements = this.projectState.elements();
        untracked(() => this.tryLoadContents(canvasId, elements));
      },
      { injector: this.injector }
    );

    this.linkEffect = effect(
      () => {
        const elements = this.projectState.elements();
        untracked(() => this.unlinkDanglingObjects(elements));
      },
      { injector: this.injector }
    );

    // Remote-only: the provider does not echo our own edits back at us.
    this.remoteSubscription = this.projectState
      .canvasContents$(canvasId)
      .subscribe(remote => this.applyRemoteContents(canvasId, remote));

    return this.activeConfigSignal() ?? createDefaultCanvasConfig(canvasId);
  }

  /** Read the bound canvas once its element is visible in the project. */
  private tryLoadContents(canvasId: string, elements: Element[]): void {
    if (this.contentsLoaded || this.boundCanvasId !== canvasId) return;
    const { elementId } = parseCanvasId(canvasId);
    if (!elements.some(e => e.id === elementId)) return;

    this.contentsLoaded = true;
    const synced = this.projectState.getCanvasContents(canvasId);
    const stored =
      synced && (synced.layers.length > 0 || synced.objects.length > 0)
        ? synced
        : null;
    this.lastSyncedContents = stored;
    this.loadCountSignal.update(count => count + 1);
    this.activeConfigSignal.set(
      this.toConfig(canvasId, stored ?? this.readUnstoredContents(canvasId))
    );
  }

  /**
   * What to show for a canvas the sync provider holds nothing for: the
   * element's `canvasConfig` metadata if it came from an archive or template,
   * otherwise an empty canvas.
   *
   * This must not store anything. The device may only not have received the
   * canvas yet, and contents written over a newer drawing can win against it
   * for everybody. The first edit stores the whole canvas.
   */
  private readUnstoredContents(canvasId: string): CanvasContents {
    const { elementId } = parseCanvasId(canvasId);
    const element = this.projectState.elements().find(e => e.id === elementId);
    const serialized = element?.metadata?.[canvasMetadataKey(canvasId)];
    const seed = parseCanvasContents(serialized);
    if (serialized && !seed) {
      this.logger.warn('Canvas', 'Failed to parse canvas config from metadata');
    }
    const defaults = createDefaultCanvasConfig(canvasId);
    const contents: CanvasContents = {
      layers: seed?.layers.length ? seed.layers : defaults.layers,
      objects: seed?.objects ?? [],
      background: seed?.background ?? defaults.background,
      inkColor: seed?.inkColor ?? defaults.inkColor,
    };
    if (seed?.frames) contents.frames = seed.frames;
    return contents;
  }

  /** Adopt contents that arrived from another peer. */
  private applyRemoteContents(
    canvasId: string,
    contents: CanvasContents
  ): void {
    if (this.boundCanvasId !== canvasId) return;

    this.contentsLoaded = true;
    if (!this.lastSyncedContents) {
      this.loadCountSignal.update(count => count + 1);
    }
    this.lastSyncedContents = contents;
    this.activeConfigSignal.set(this.toConfig(canvasId, contents));

    // Someone else's work landed underneath us. Every snapshot on the stack
    // predates it, so undoing one would send deletes for objects the other
    // author just added — drop the history instead.
    this.clearHistory();
  }

  /**
   * Build a config, falling back to a default layer for an empty canvas and
   * to a light page for a canvas seeded without page colours.
   */
  private toConfig(canvasId: string, contents: CanvasContents): CanvasConfig {
    const defaults = createDefaultCanvasConfig(canvasId);
    return {
      elementId: canvasId,
      layers: contents.layers.length > 0 ? contents.layers : defaults.layers,
      objects: contents.objects,
      frames: contents.frames,
      background: contents.background ?? defaults.background,
      inkColor: contents.inkColor ?? defaults.inkColor,
    };
  }

  /**
   * Persist a canvas config and record the previous state on the undo stack.
   * Only the objects that actually changed are sent to the sync provider, and
   * a link that goes takes its relationship along. Excludes viewport
   * (local-only state).
   */
  saveConfig(config: CanvasConfig, options?: SaveOptions): void {
    if (!this.projectState.canWrite()) {
      this.logger.warn('CanvasService', 'Cannot save a read-only canvas');
      return;
    }
    const previous = this.activeConfigSignal();
    if (previous && !options?.skipHistory) {
      this.history.push(previous, options?.coalesceKey);
      this.historyVersion.update(v => v + 1);
      this.links.follow(previous.objects, config.objects);
    }
    this.applyConfig(config);
  }

  /**
   * When the first change of a canvas that is not stored yet deletes something,
   * store what was shown before it. Otherwise the deletion is nowhere, and
   * another device that stores the same canvas brings the objects back.
   */
  private storeBeforeDeleting(next: CanvasConfig): void {
    const shown = this.activeConfigSignal();
    if (shown?.elementId !== next.elementId) return;
    const kept = new Set(next.objects.map(o => o.id));
    if (shown.objects.every(o => kept.has(o.id))) return;

    const { elementId, ...contents } = shown;
    this.projectState.applyCanvasEdit(elementId, seedCanvasEdit(contents));
    this.lastSyncedContents = contents;
  }

  /**
   * Push a config into local state and send only what changed to the sync
   * provider — the added, modified and removed objects rather than the whole
   * canvas.
   */
  private applyConfig(config: CanvasConfig): void {
    if (!this.lastSyncedContents) this.storeBeforeDeleting(config);
    this.activeConfigSignal.set(config);

    const contents: CanvasContents = {
      layers: config.layers,
      objects: config.objects,
      frames: config.frames,
      background: config.background,
      inkColor: config.inkColor,
    };
    const edit = diffCanvasContents(this.lastSyncedContents, contents);
    this.lastSyncedContents = contents;

    if (!isEmptyCanvasEdit(edit)) {
      this.projectState.applyCanvasEdit(config.elementId, edit);
      // Local edits are the trigger for re-rendering a live cover.
      this.coverSource.notifyCanvasChanged(config.elementId, contents);
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Page Settings
  // ─────────────────────────────────────────────────────────────────────────

  /** Change the page background and/or default ink colour. */
  updatePageSettings(settings: Partial<CanvasPageSettings>): void {
    const config = this.activeConfigSignal();
    if (!config) return;

    const next = { ...config };
    if (settings.background) next.background = settings.background;
    if (settings.inkColor) next.inkColor = settings.inkColor;
    if (
      next.background === config.background &&
      next.inkColor === config.inkColor
    ) {
      return;
    }
    this.saveConfig(next);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Layer Operations
  // ─────────────────────────────────────────────────────────────────────────

  /** Add a new layer and return its ID */
  addLayer(name?: string): string {
    const config = this.activeConfigSignal();
    if (!config) return '';

    const layer = createDefaultLayer(
      name ?? `Layer ${config.layers.length + 1}`,
      nextLayerOrder(config.layers)
    );

    this.saveConfig({
      ...config,
      layers: [...config.layers, layer],
    });
    return layer.id;
  }

  /**
   * Remove a layer and its artwork. Pins survive — they are annotations on
   * the annotations overlay, not layer content; their vestigial `layerId` is
   * reassigned so old clients (which still render pins per layer) keep
   * showing them.
   */
  removeLayer(layerId: string): void {
    const config = this.activeConfigSignal();
    if (!config) return;
    // Don't allow removing the last layer
    if (config.layers.length <= 1) return;

    const layers = config.layers.filter(l => l.id !== layerId);
    const fallbackLayerId = [...layers].sort((a, b) => a.order - b.order)[0].id;

    this.saveConfig({
      ...config,
      layers,
      objects: config.objects
        .filter(o => o.type === 'pin' || o.layerId !== layerId)
        .map(o =>
          o.type === 'pin' && o.layerId === layerId
            ? { ...o, layerId: fallbackLayerId }
            : o
        ),
    });
  }

  /**
   * Add a copy of a layer and its artwork above all others, as one edit: one
   * undo step, and one write however much is on the layer. Pins are
   * annotations rather than artwork, so they are not copied, and a copied
   * region has no link: every link has a relationship of its own behind it.
   */
  duplicateLayer(layerId: string, name: string): void {
    const config = this.activeConfigSignal();
    const source = config?.layers.find(l => l.id === layerId);
    if (!config || !source) return;

    const layer: CanvasLayer = {
      ...createDefaultLayer(name, nextLayerOrder(config.layers)),
      opacity: source.opacity,
    };
    const copies = config.objects
      .filter(o => o.layerId === layerId && o.type !== 'pin')
      .map((o): CanvasObject => ({
        ...o,
        id: nanoid(),
        layerId: layer.id,
        ...(isLinkableObject(o) && {
          linkedElementId: undefined,
          relationshipId: undefined,
        }),
      }));

    this.saveConfig({
      ...config,
      layers: [...config.layers, layer],
      objects: [...config.objects, ...copies],
    });
  }

  /** Update layer properties */
  updateLayer(
    layerId: string,
    updates: Partial<CanvasLayer>,
    options?: SaveOptions
  ): void {
    const config = this.activeConfigSignal();
    if (!config) return;

    this.saveConfig(
      {
        ...config,
        layers: config.layers.map(l =>
          l.id === layerId ? { ...l, ...updates, id: layerId } : l
        ),
      },
      options
    );
  }

  /** Reorder layers by setting new order values */
  reorderLayers(orderedLayerIds: string[]): void {
    const config = this.activeConfigSignal();
    if (!config) return;

    const layerMap = new Map(config.layers.map(l => [l.id, l]));
    const orderedSet = new Set(orderedLayerIds);
    const reordered = orderedLayerIds
      .map((id, idx) => {
        const layer = layerMap.get(id);
        return layer ? { ...layer, order: idx } : null;
      })
      .filter((l): l is CanvasLayer => l !== null);

    // Preserve any layers that were not included in orderedLayerIds
    if (reordered.length !== config.layers.length) {
      const missing = config.layers.filter(l => !orderedSet.has(l.id));
      reordered.push(
        ...missing.map((l, i) => ({ ...l, order: reordered.length + i }))
      );
    }

    this.saveConfig({
      ...config,
      layers: reordered,
    });
  }

  /** Get layers sorted by order (ascending — bottom layer first) */
  getSortedLayers(): CanvasLayer[] {
    const config = this.activeConfigSignal();
    if (!config) return [];
    return [...config.layers].sort((a, b) => a.order - b.order);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Frame Operations (canvas size + crop frames)
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Add a frame. When adding a `canvas` frame, any existing canvas-size
   * frame is demoted to a crop frame in the same edit — there is at most one
   * canvas size.
   */
  addFrame(frame: CanvasFrame): void {
    const config = this.activeConfigSignal();
    if (!config) return;

    const existing = config.frames ?? [];
    const frames =
      frame.kind === 'canvas'
        ? [...demoteCanvasFrames(existing), frame]
        : [...existing, frame];

    this.saveConfig({ ...config, frames });
  }

  /** Update frame properties. `kind` changes go through setFrameKind. */
  updateFrame(
    frameId: string,
    updates: Partial<Omit<CanvasFrame, 'id' | 'kind'>>,
    options?: SaveOptions
  ): void {
    const config = this.activeConfigSignal();
    if (!config?.frames?.some(f => f.id === frameId)) return;

    this.saveConfig(
      {
        ...config,
        frames: config.frames.map(f =>
          f.id === frameId ? { ...f, ...updates, id: frameId } : f
        ),
      },
      options
    );
  }

  /** Remove a frame. */
  removeFrame(frameId: string): void {
    const config = this.activeConfigSignal();
    if (!config?.frames?.some(f => f.id === frameId)) return;

    this.saveConfig({
      ...config,
      frames: config.frames.filter(f => f.id !== frameId),
    });
  }

  /**
   * Promote a frame to be THE canvas size (demoting any other), or demote it
   * back to a crop frame.
   */
  setFrameKind(frameId: string, kind: CanvasFrameKind): void {
    const config = this.activeConfigSignal();
    if (!config?.frames?.some(f => f.id === frameId)) return;

    const base =
      kind === 'canvas' ? demoteCanvasFrames(config.frames) : config.frames;
    this.saveConfig({
      ...config,
      frames: base.map(f => (f.id === frameId ? { ...f, kind } : f)),
    });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Object Operations
  // ─────────────────────────────────────────────────────────────────────────

  /** Add a canvas object */
  addObject(object: CanvasObject): void {
    const config = this.activeConfigSignal();
    if (!config) return;

    this.saveConfig({
      ...config,
      objects: [...config.objects, object],
    });
  }

  /** Add several canvas objects as one undo step. */
  addObjects(objects: CanvasObject[]): void {
    const config = this.activeConfigSignal();
    if (!config || objects.length === 0) return;

    this.saveConfig({
      ...config,
      objects: [...config.objects, ...objects],
    });
  }

  /** Remove a canvas object by ID */
  removeObject(objectId: string): void {
    this.removeObjects([objectId]);
  }

  /**
   * Remove several objects in one edit — one undo step and one write for a
   * whole eraser sweep or multi-object delete.
   */
  removeObjects(objectIds: string[]): void {
    const config = this.activeConfigSignal();
    if (!config || objectIds.length === 0) return;

    const doomed = new Set(objectIds);
    const objects = config.objects.filter(o => !doomed.has(o.id));
    if (objects.length === config.objects.length) return;

    this.saveConfig({ ...config, objects });
  }

  /**
   * Drop links to elements that no longer exist; a link to an element in the
   * Trash stays for when it is restored. The project-level cleanup sends its
   * unlink as an external edit, which reaches an open editor, but an element
   * can also go without it (a collaborator's delete), so an open editor
   * checks on its own — otherwise its next edit would resurrect the link.
   */
  private unlinkDanglingObjects(elements: Element[]): void {
    if (!this.contentsLoaded || elements.length === 0) return;
    // Tidying up must not be what stores a canvas; see readUnstoredContents.
    if (!this.lastSyncedContents) return;
    const config = this.activeConfigSignal();
    if (!config) return;

    const ids = new Set([
      ...elements.map(e => e.id),
      ...this.projectState.trashedElementIds(),
    ]);
    const dangling = new Set(
      config.objects
        .filter(
          o =>
            isLinkableObject(o) &&
            o.linkedElementId &&
            !ids.has(o.linkedElementId)
        )
        .map(o => o.id)
    );
    if (dangling.size === 0) return;

    const objects = config.objects.map(o =>
      dangling.has(o.id)
        ? ({
            ...o,
            linkedElementId: undefined,
            relationshipId: undefined,
          } as CanvasObject)
        : o
    );
    this.saveConfig({ ...config, objects }, { skipHistory: true });
  }

  /** Update an existing canvas object */
  updateObject(
    objectId: string,
    updates: Partial<CanvasObject>,
    options?: SaveOptions
  ): void {
    this.updateObjects([{ id: objectId, updates }], options);
  }

  /**
   * Apply updates to several objects in a single edit. Used for multi-select
   * drags and transforms, which would otherwise rewrite the project once per
   * node.
   */
  updateObjects(
    edits: { id: string; updates: Partial<CanvasObject> }[],
    options?: SaveOptions
  ): void {
    const config = this.activeConfigSignal();
    if (!config || edits.length === 0) return;

    const editMap = new Map(edits.map(e => [e.id, e.updates]));
    let changed = false;

    const objects = config.objects.map(o => {
      const updates = editMap.get(o.id);
      if (!updates) return o;
      changed = true;
      return { ...o, ...updates, id: o.id } as CanvasObject;
    });

    if (!changed) return;
    this.saveConfig({ ...config, objects }, options);
  }

  /**
   * Reorder an object within its pile. Object z-order is determined by
   * position in the `objects` array — later entries render on top. Objects of
   * other piles are passed over: nobody would see a change of places with them.
   */
  reorderObject(
    objectId: string,
    direction: 'front' | 'back' | 'forward' | 'backward'
  ): void {
    const config = this.activeConfigSignal();
    if (!config) return;
    const myGlobal = config.objects.findIndex(o => o.id === objectId);
    if (myGlobal === -1) return;

    // Indices within the global objects array of all objects in this pile
    const pile = pileOf(config.objects[myGlobal]);
    const pileIndices: number[] = [];
    config.objects.forEach((o, i) => {
      if (pileOf(o) === pile) pileIndices.push(i);
    });
    const myPos = pileIndices.indexOf(myGlobal);

    const next = this.computeReorderedObjects(
      config.objects,
      myGlobal,
      myPos,
      pileIndices,
      direction
    );
    if (next === null) return;

    this.saveConfig({ ...config, objects: next });
  }

  private computeReorderedObjects(
    objects: CanvasObject[],
    myGlobal: number,
    myPos: number,
    pileIndices: number[],
    direction: 'front' | 'back' | 'forward' | 'backward'
  ): CanvasObject[] | null {
    if (direction === 'forward' || direction === 'backward') {
      const swapPos = direction === 'forward' ? myPos + 1 : myPos - 1;
      if (swapPos < 0 || swapPos >= pileIndices.length) return null;
      const swapGlobal = pileIndices[swapPos];
      const next = [...objects];
      [next[myGlobal], next[swapGlobal]] = [next[swapGlobal], next[myGlobal]];
      return next;
    }

    // front / back
    const targetGlobal =
      direction === 'front' ? pileIndices.at(-1) : pileIndices[0];
    if (targetGlobal === undefined || targetGlobal === myGlobal) return null;
    const next = [...objects];
    const [moved] = next.splice(myGlobal, 1);
    next.splice(targetGlobal, 0, moved);
    return next;
  }

  /** Get all objects on a specific layer */
  getObjectsForLayer(layerId: string): CanvasObject[] {
    const config = this.activeConfigSignal();
    if (!config) return [];
    return config.objects.filter(o => o.layerId === layerId);
  }

  /** Batch-update multiple object positions (e.g. after drag) */
  updateObjectPositions(
    updates: { id: string; x: number; y: number }[],
    options?: SaveOptions
  ): void {
    this.updateObjects(
      updates.map(({ id, x, y }) => ({ id, updates: { x, y } })),
      options
    );
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Pin Helpers
  // ─────────────────────────────────────────────────────────────────────────

  /** Create a new pin object */
  createPin(
    layerId: string,
    x: number,
    y: number,
    label: string,
    options?: PinOptions
  ): CanvasObject {
    const {
      color = '#E53935',
      icon = 'place',
      linkedElementId,
      relationshipId,
    } = options ?? {};
    return {
      id: nanoid(),
      layerId,
      type: 'pin',
      x,
      y,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visible: true,
      locked: false,
      label,
      icon,
      color,
      name: label,
      linkedElementId,
      relationshipId,
    };
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Local Viewport State (per-user, not synced)
  // ─────────────────────────────────────────────────────────────────────────

  /** Save viewport state to localStorage */
  saveViewport(elementId: string, viewport: CanvasViewport): void {
    try {
      const key = this.storageContext.prefixKey(
        `${CANVAS_STATE_BASE_PREFIX}${elementId}`
      );
      localStorage.setItem(key, JSON.stringify(viewport));
    } catch {
      // localStorage full or unavailable — ignore
    }
  }

  /** Load viewport state from localStorage */
  loadViewport(elementId: string): CanvasViewport | null {
    try {
      const key = this.storageContext.prefixKey(
        `${CANVAS_STATE_BASE_PREFIX}${elementId}`
      );
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const viewport = JSON.parse(raw) as CanvasViewport;
      return viewport.zoom > 0 ? viewport : null;
    } catch {
      return null;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Tool Settings (per-user, shared by every canvas, not synced)
  // ─────────────────────────────────────────────────────────────────────────

  /** Persist the drawing tool settings so they survive a reload. */
  saveToolSettings(settings: CanvasToolSettings): void {
    try {
      localStorage.setItem(
        this.storageContext.prefixKey(CANVAS_TOOLS_BASE_KEY),
        JSON.stringify(settings)
      );
    } catch {
      // localStorage full or unavailable — settings just won't persist
    }
  }

  /** Load tool settings, falling back to defaults for anything missing. */
  loadToolSettings(): CanvasToolSettings {
    try {
      const raw = localStorage.getItem(
        this.storageContext.prefixKey(CANVAS_TOOLS_BASE_KEY)
      );
      return normalizeToolSettings(raw ? JSON.parse(raw) : null);
    } catch {
      return normalizeToolSettings(null);
    }
  }
}
