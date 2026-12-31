/**
 * Timeline Service
 *
 * Manages timeline configuration persistence via element metadata. Provides
 * CRUD operations for tracks, events, and eras. Mirrors {@link CanvasService}:
 * not provided at root — each {@link TimelineTabComponent} provides its own
 * instance so multiple open timelines never share state.
 */

import {
  computed,
  effect,
  inject,
  Injectable,
  signal,
  untracked,
  type WritableSignal,
} from '@angular/core';
import { type AutoBuildCandidate } from '@dialogs/timeline-auto-build-dialog/timeline-auto-build-dialog.models';
import { forEachSequential } from '@inkweld/async';
import { type Element, ElementType } from '@inkweld/index';
import { type ElementTypeSchema, type FieldSchema } from '@models/schema-types';
import {
  normalizeTimePoint,
  parseTimePoint,
  type TimeSystem,
} from '@models/time-system';
import {
  createDefaultTimelineConfig,
  onExistingTracks,
  pickNextColor,
  TIMELINE_CONFIG_VERSION,
  type TimelineConfig,
  type TimelineEra,
  type TimelineEvent,
  type TimelineTrack,
} from '@models/timeline.model';
import { LoggerService } from '@services/core/logger.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { TimeSystemLibraryService } from '@services/timeline/time-system-library.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import {
  applyEdit,
  diffTimeline,
  type TimelineEdit,
} from '@utils/timeline/history';
import { nanoid } from 'nanoid';

/** Key used to store the serialized timeline config in element metadata */
export const TIMELINE_CONFIG_META_KEY = 'timelineConfig';

/** Most edits that can be undone. */
const HISTORY_LIMIT = 100;

@Injectable()
export class TimelineService {
  private readonly logger = inject(LoggerService);
  private readonly projectState = inject(ProjectStateService);
  private readonly library = inject(TimeSystemLibraryService);
  private readonly worldbuilding = inject(WorldbuildingService);

  // ─────────────────────────────────────────────────────────────────────────
  // Active timeline state
  // ─────────────────────────────────────────────────────────────────────────

  private readonly activeConfigSignal = signal<TimelineConfig | null>(null);
  readonly activeConfig = this.activeConfigSignal.asReadonly();

  /** ID of the element whose config is mirrored into `activeConfigSignal`. */
  private readonly boundElementId = signal<string | null>(null);

  /**
   * Last serialized config we either wrote via `saveConfig` or applied from
   * remote metadata. Used to short-circuit echoes of our own writes.
   */
  private lastAppliedSerialized: string | null = null;

  /** Edits made here, for undo; collaborators' edits are never in it. */
  private readonly undoStack = signal<readonly TimelineEdit[]>([]);
  private readonly redoStack = signal<readonly TimelineEdit[]>([]);
  /** Date fields the last auto-build scan left out for their calendar. */
  private readonly otherCalendarKeys = new Set<string>();
  readonly canUndo = computed(() => this.undoStack().length > 0);
  readonly canRedo = computed(() => this.redoStack().length > 0);

  constructor() {
    // React to remote updates to the bound element's metadata. When another
    // collaborator edits the timeline, the elements signal re-emits and we
    // re-parse the new metadata into `activeConfigSignal`.
    effect(() => {
      const id = this.boundElementId();
      if (!id) return;
      const elements = this.projectState.elements();
      const element = elements.find(e => e.id === id);
      const serialized = element?.metadata?.[TIMELINE_CONFIG_META_KEY] ?? null;
      if (serialized === this.lastAppliedSerialized) return;
      untracked(() => {
        this.applySerializedConfig(id, serialized);
      });
    });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Config Management
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Load or create a timeline config for a given element, and bind the
   * service to that element so remote metadata edits re-render live. Reads
   * from element metadata if it exists; otherwise creates defaults.
   */
  loadConfig(elementId: string): TimelineConfig {
    if (untracked(this.boundElementId) !== elementId) {
      this.undoStack.set([]);
      this.redoStack.set([]);
    }
    const element = this.projectState.elements().find(e => e.id === elementId);
    const serialized = element?.metadata?.[TIMELINE_CONFIG_META_KEY] ?? null;
    this.applySerializedConfig(elementId, serialized);
    this.boundElementId.set(elementId);
    return this.activeConfigSignal() ?? createDefaultTimelineConfig(elementId);
  }

  /** Persist an edit to element metadata (synced via Yjs); it can be undone. */
  saveConfig(config: TimelineConfig): void {
    const before = this.activeConfigSignal();
    if (!this.writeConfig(config)) return;
    if (before?.elementId !== config.elementId) return;
    const edit = diffTimeline(before, config);
    if (edit.length === 0) return;
    this.undoStack.update(stack => [...stack, edit].slice(-HISTORY_LIMIT));
    this.redoStack.set([]);
  }

  /** Take back the last edit made here. */
  undo(): void {
    this.stepHistory(this.undoStack, this.redoStack, 'undo');
  }

  /** Apply the last undone edit again. */
  redo(): void {
    this.stepHistory(this.redoStack, this.undoStack, 'redo');
  }

  private stepHistory(
    from: WritableSignal<readonly TimelineEdit[]>,
    to: WritableSignal<readonly TimelineEdit[]>,
    direction: 'undo' | 'redo'
  ): void {
    const config = this.activeConfigSignal();
    if (!config) return;
    // Pass over edits that a collaborator's changes have replaced entirely.
    let stack = from();
    let next = config;
    let edit: TimelineEdit | undefined;
    while (stack.length > 0 && diffTimeline(config, next).length === 0) {
      edit = stack[stack.length - 1];
      stack = stack.slice(0, -1);
      next = applyEdit(config, edit, direction);
    }
    if (!edit) return;
    if (diffTimeline(config, next).length === 0) {
      from.set(stack);
      return;
    }
    if (!this.writeConfig(next)) return;
    from.set(stack);
    const done = edit;
    to.update(edits => [...edits, done]);
  }

  private writeConfig(config: TimelineConfig): boolean {
    if (!this.projectState.canWrite()) {
      this.logger.warn('TimelineService', 'Cannot save a read-only timeline');
      return false;
    }
    this.activeConfigSignal.set(config);

    const toSerialize: Omit<TimelineConfig, 'elementId'> = {
      version: config.version,
      timeSystemId: config.timeSystemId,
      tracks: config.tracks,
      events: config.events,
      eras: config.eras,
    };
    const serialized = JSON.stringify(toSerialize);
    this.lastAppliedSerialized = serialized;

    this.projectState.updateElementMetadata(config.elementId, {
      [TIMELINE_CONFIG_META_KEY]: serialized,
    });
    return true;
  }

  /**
   * Parse a serialized config from element metadata and push it into
   * `activeConfigSignal`. Falls back to defaults when `serialized` is null
   * or unparseable. Also stamps `lastAppliedSerialized` so echoes are
   * skipped.
   */
  private applySerializedConfig(
    elementId: string,
    serialized: string | null
  ): void {
    this.lastAppliedSerialized = serialized;

    if (serialized) {
      try {
        const parsed = JSON.parse(serialized) as Partial<TimelineConfig>;
        const defaults = createDefaultTimelineConfig(elementId);
        const tracks =
          Array.isArray(parsed.tracks) && parsed.tracks.length > 0
            ? parsed.tracks
            : defaults.tracks;
        const config: TimelineConfig = {
          ...defaults,
          ...parsed,
          version: TIMELINE_CONFIG_VERSION,
          elementId,
          tracks,
          events: Array.isArray(parsed.events)
            ? onExistingTracks(parsed.events, tracks)
            : [],
          eras: Array.isArray(parsed.eras) ? parsed.eras : [],
          timeSystemId: parsed.timeSystemId ?? defaults.timeSystemId,
        };
        this.activeConfigSignal.set(this.normalizeConfigTimePoints(config));
        return;
      } catch {
        this.logger.warn(
          'Timeline',
          'Failed to parse timeline config from metadata; using defaults'
        );
      }
    }

    this.activeConfigSignal.set(createDefaultTimelineConfig(elementId));
  }

  private normalizeConfigTimePoints(config: TimelineConfig): TimelineConfig {
    const system = this.library.resolveSystem(config.timeSystemId);
    if (!system) return config;

    return {
      ...config,
      events: config.events.map(event => this.normalizeEvent(event, system)),
      eras: config.eras.map(era => this.normalizeEra(era, system)),
    };
  }

  private normalizeEvent(
    event: TimelineEvent,
    system: TimeSystem
  ): TimelineEvent {
    return {
      ...event,
      start: normalizeTimePoint(event.start, system) ?? event.start,
      ...(event.end
        ? { end: normalizeTimePoint(event.end, system) ?? event.end }
        : {}),
    };
  }

  private normalizeEra(era: TimelineEra, system: TimeSystem): TimelineEra {
    return {
      ...era,
      start: normalizeTimePoint(era.start, system) ?? era.start,
      end: normalizeTimePoint(era.end, system) ?? era.end,
    };
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Time system
  // ─────────────────────────────────────────────────────────────────────────

  /** All time systems installed in the current project. */
  getAvailableSystems(): readonly TimeSystem[] {
    return this.library.systems();
  }

  /**
   * Resolve the active {@link TimeSystem}. Returns null if no system is
   * selected OR if the referenced system is not installed in this project.
   */
  getActiveSystem(): TimeSystem | null {
    const config = this.activeConfigSignal();
    if (!config?.timeSystemId) return null;
    return this.library.resolveSystem(config.timeSystemId);
  }

  setTimeSystem(systemId: string): void {
    const config = this.activeConfigSignal();
    if (!config) return;
    // Allow empty string to clear; otherwise require an installed system.
    if (systemId && !this.library.findSystem(systemId)) return;
    if (config.timeSystemId === systemId) return;
    this.saveConfig({ ...config, timeSystemId: systemId });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Track operations
  // ─────────────────────────────────────────────────────────────────────────

  addTrack(name?: string): string {
    const config = this.activeConfigSignal();
    if (!config) return '';
    const order = config.tracks.reduce((m, t) => Math.max(m, t.order), -1) + 1;
    const track: TimelineTrack = {
      id: nanoid(),
      name: name ?? `Track ${config.tracks.length + 1}`,
      color: pickNextColor(order),
      visible: true,
      order,
    };
    this.saveConfig({ ...config, tracks: [...config.tracks, track] });
    return track.id;
  }

  removeTrack(trackId: string): void {
    const config = this.activeConfigSignal();
    if (!config) return;
    if (config.tracks.length <= 1) return;
    this.saveConfig({
      ...config,
      tracks: config.tracks.filter(t => t.id !== trackId),
      events: config.events.filter(e => e.trackId !== trackId),
    });
  }

  updateTrack(trackId: string, updates: Partial<TimelineTrack>): void {
    const config = this.activeConfigSignal();
    if (!config) return;
    this.saveConfig({
      ...config,
      tracks: config.tracks.map(t =>
        t.id === trackId ? { ...t, ...updates, id: trackId } : t
      ),
    });
  }

  /** Move a track up (`-1`) or down (`1`) past its neighbour. */
  moveTrack(trackId: string, delta: 1 | -1): void {
    const config = this.activeConfigSignal();
    if (!config) return;
    const sorted = this.getSortedTracks();
    const from = sorted.findIndex(t => t.id === trackId);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= sorted.length) return;
    [sorted[from], sorted[to]] = [sorted[to], sorted[from]];
    this.saveConfig({
      ...config,
      tracks: sorted.map((track, order) => ({ ...track, order })),
    });
  }

  getSortedTracks(): TimelineTrack[] {
    const config = this.activeConfigSignal();
    if (!config) return [];
    return [...config.tracks].sort((a, b) => a.order - b.order);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Event operations
  // ─────────────────────────────────────────────────────────────────────────

  addEvent(event: Omit<TimelineEvent, 'id'>): string {
    const config = this.activeConfigSignal();
    if (!config) return '';
    const id = nanoid();
    this.saveConfig({
      ...config,
      events: [...config.events, { ...event, id }],
    });
    return id;
  }

  updateEvent(eventId: string, updates: Partial<TimelineEvent>): void {
    const config = this.activeConfigSignal();
    if (!config) return;
    const system = this.library.resolveSystem(config.timeSystemId);
    this.saveConfig({
      ...config,
      events: config.events.map(e => {
        if (e.id !== eventId) return e;
        const next = { ...e, ...updates, id: eventId };
        return system ? this.normalizeEvent(next, system) : next;
      }),
    });
  }

  removeEvent(eventId: string): void {
    const config = this.activeConfigSignal();
    if (!config) return;
    this.saveConfig({
      ...config,
      events: config.events.filter(e => e.id !== eventId),
    });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Era operations
  // ─────────────────────────────────────────────────────────────────────────

  addEra(era: Omit<TimelineEra, 'id'>): string {
    const config = this.activeConfigSignal();
    if (!config) return '';
    const id = nanoid();
    this.saveConfig({ ...config, eras: [...config.eras, { ...era, id }] });
    return id;
  }

  updateEra(eraId: string, updates: Partial<TimelineEra>): void {
    const config = this.activeConfigSignal();
    if (!config) return;
    const system = this.library.resolveSystem(config.timeSystemId);
    this.saveConfig({
      ...config,
      eras: config.eras.map(era => {
        if (era.id !== eraId) return era;
        const next = { ...era, ...updates, id: eraId };
        return system ? this.normalizeEra(next, system) : next;
      }),
    });
  }

  removeEra(eraId: string): void {
    const config = this.activeConfigSignal();
    if (!config) return;
    this.saveConfig({
      ...config,
      eras: config.eras.filter(era => era.id !== eraId),
    });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Orphan cleanup
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Called when an element is deleted project-wide. Any event whose
   * `linkedElementId` points to the removed element has the link cleared.
   */
  clearLinksToElement(deletedElementId: string): void {
    const config = this.activeConfigSignal();
    if (!config) return;
    let touched = false;
    const events = config.events.map(event => {
      if (event.linkedElementId === deletedElementId) {
        touched = true;
        const { linkedElementId: _removed, ...rest } = event;
        return rest;
      }
      return event;
    });
    if (touched) this.saveConfig({ ...config, events });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Auto-build from element date fields
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Scan every worldbuilding element in the project for date-type schema
   * fields with populated values, and return a list of candidates the user
   * can select from in the auto-build dialog.
   *
   * Each candidate includes the element name, field label, raw date string,
   * parsed {@link TimePoint}, and whether an auto-built event already exists
   * on the timeline for this element+field combination.
   */
  async scanAutoBuildCandidates(
    username: string,
    slug: string
  ): Promise<AutoBuildCandidate[] | null> {
    const config = this.activeConfigSignal();
    if (!config) return null;
    const system = this.getActiveSystem();
    if (!system) return null;

    try {
      const worldbuildingElements = this.projectState
        .elements()
        .filter(e => e.type === ElementType.Worldbuilding);

      const existingKeys = new Set(
        config.events
          .filter(isAutoEvent)
          .map(ev => `${ev.linkedElementId}::${ev.sourceFieldKey}`)
      );

      const candidates: AutoBuildCandidate[] = [];
      this.otherCalendarKeys.clear();

      // Sequential: each element opens its Yjs document, and candidates are
      // collected in element order.
      await forEachSequential(worldbuildingElements, async element => {
        const schema = await this.worldbuilding.getSchemaForElement(
          element.id,
          username,
          slug
        );
        if (!schema) return;
        const dateFields = collectDateFields(schema);
        if (dateFields.length === 0) return;

        const data = await this.worldbuilding.getWorldbuildingData(
          element.id,
          username,
          slug
        );
        if (!data) return;

        this.collectCandidatesForElement(
          element,
          dateFields,
          data,
          system,
          existingKeys,
          candidates
        );
      });

      return candidates;
    } catch (err) {
      this.logger.error('Timeline', 'Scan auto-build candidates failed', err);
      return null;
    }
  }

  private collectCandidatesForElement(
    element: Element,
    dateFields: FieldSchema[],
    data: Record<string, unknown>,
    system: TimeSystem,
    existingKeys: Set<string>,
    candidates: AutoBuildCandidate[]
  ): void {
    for (const field of dateFields) {
      // The same text can be a date in several calendars, so go by the one
      // the template sets.
      if (field.timeSystemId && field.timeSystemId !== system.id) {
        this.otherCalendarKeys.add(`${element.id}::${field.key}`);
        continue;
      }
      const raw = readNestedValue(data, field.key);
      if (
        raw === null ||
        raw === undefined ||
        raw === '' ||
        typeof raw !== 'string'
      )
        continue;
      const point = parseTimePoint(raw, system);
      if (!point) continue;
      const key = `${element.id}::${field.key}`;
      candidates.push({
        elementId: element.id,
        elementName: element.name,
        fieldKey: field.key,
        fieldLabel: field.label,
        rawValue: raw,
        timePoint: point,
        alreadyOnTimeline: existingKeys.has(key),
      });
    }
  }

  /**
   * Generate or update timeline events from the user-selected candidates.
   * Existing auto-built events for the same element+field are updated in
   * place. Auto-built events not in the selection are removed, except those
   * whose field now uses another calendar: the dialog didn't offer them. Manual
   * events are always preserved.
   */
  applyAutoBuild(
    candidates: readonly AutoBuildCandidate[]
  ): { created: number; updated: number; removed: number } | null {
    const config = this.activeConfigSignal();
    if (!config) return null;
    const system = this.getActiveSystem();
    if (!system) return null;

    try {
      const keyOf = (elementId: string, fieldKey: string) =>
        `${elementId}::${fieldKey}`;
      const autoByKey = buildAutoEventIndex(config.events, keyOf);
      const selectedKeys = new Set(
        candidates.map(c => keyOf(c.elementId, c.fieldKey))
      );
      const generatedEvents: TimelineEvent[] = [];
      const summary = { created: 0, updated: 0, removed: 0 };

      for (const candidate of candidates) {
        const normalized =
          normalizeTimePoint(candidate.timePoint, system) ??
          candidate.timePoint;
        const key = keyOf(candidate.elementId, candidate.fieldKey);
        const existing = autoByKey.get(key);
        const title = `${candidate.elementName}: ${candidate.fieldLabel}`;
        if (existing) {
          generatedEvents.push({ ...existing, start: normalized, title });
          summary.updated++;
        } else {
          generatedEvents.push({
            id: nanoid(),
            trackId: config.tracks[0]?.id ?? '',
            start: normalized,
            title,
            linkedElementId: candidate.elementId,
            source: 'auto' as const,
            sourceFieldKey: candidate.fieldKey,
          });
          summary.created++;
        }
      }

      for (const [key, event] of autoByKey) {
        if (selectedKeys.has(key)) continue;
        if (this.otherCalendarKeys.has(key)) generatedEvents.push(event);
        else summary.removed++;
      }

      const currentConfig = this.activeConfigSignal();
      if (!currentConfig) return summary;

      const manualEvents = currentConfig.events.filter(isManualEvent);
      this.saveConfig({
        ...currentConfig,
        events: [...manualEvents, ...generatedEvents],
      });

      return summary;
    } catch (err) {
      this.logger.error('Timeline', 'Apply auto-build failed', err);
      return null;
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Auto-build helpers
// ─────────────────────────────────────────────────────────────────────────

/** Collect every {@link FieldSchema} of type `date` across all tabs. */
function collectDateFields(schema: ElementTypeSchema): FieldSchema[] {
  const out: FieldSchema[] = [];
  for (const tab of schema.tabs) {
    collectDateFieldsFromFields(tab.fields, out);
  }
  return out;
}

function collectDateFieldsFromFields(
  fields: FieldSchema[],
  out: FieldSchema[]
): void {
  for (const field of fields) {
    if (field.type === 'date') {
      out.push(field);
    }
    if (field.isNested && field.nestedFields) {
      collectDateFieldsFromFields(field.nestedFields, out);
    }
  }
}

/**
 * Read a value from a nested record following a dotted key
 * (e.g. `appearance.born`). Returns `null` when any segment is missing.
 */
function readNestedValue(data: Record<string, unknown>, key: string): unknown {
  const parts = key.split('.');
  let current: unknown = data;
  for (const part of parts) {
    if (current === null || current === undefined) return null;
    if (typeof current !== 'object') return null;
    current = (current as Record<string, unknown>)[part] ?? null;
  }
  return current;
}

function isAutoEvent(ev: TimelineEvent): boolean {
  return ev.source === 'auto' && !!ev.linkedElementId && !!ev.sourceFieldKey;
}

function isManualEvent(ev: TimelineEvent): boolean {
  return !isAutoEvent(ev);
}

function buildAutoEventIndex(
  events: readonly TimelineEvent[],
  keyOf: (elementId: string, fieldKey: string) => string
): Map<string, TimelineEvent> {
  const map = new Map<string, TimelineEvent>();
  for (const ev of events) {
    if (isAutoEvent(ev)) {
      map.set(keyOf(ev.linkedElementId!, ev.sourceFieldKey!), ev);
    }
  }
  return map;
}
