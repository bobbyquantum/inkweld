import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type AutoBuildCandidate } from '@dialogs/timeline-auto-build-dialog/timeline-auto-build-dialog.models';
import { type Element, ElementType } from '@inkweld/index';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { type ElementTypeSchema, FieldType } from '../../models/schema-types';
import {
  GREGORIAN_SYSTEM,
  RELATIVE_YEARS_SYSTEM,
  TIME_SYSTEM_TEMPLATES,
  type TimeSystem,
} from '../../models/time-system';
import {
  createDefaultTimelineConfig,
  type TimelineEra,
  type TimelineEvent,
} from '../../models/timeline.model';
import { LoggerService } from '../core/logger.service';
import { ProjectStateService } from '../project/project-state.service';
import { WorldbuildingService } from '../worldbuilding/worldbuilding.service';
import { TimeSystemLibraryService } from './time-system-library.service';
import { TIMELINE_CONFIG_META_KEY, TimelineService } from './timeline.service';

function makeTimelineElement(overrides: Partial<Element> = {}): Element {
  return {
    id: 'timeline-1',
    name: 'Test Timeline',
    type: ElementType.Timeline,
    parentId: null,
    order: 0,
    level: 0,
    expandable: false,
    version: 1,
    metadata: {},
    ...overrides,
  };
}

describe('TimelineService', () => {
  let service: TimelineService;
  const mockElements = signal<Element[]>([]);

  const mockProjectState = {
    canWrite: vi.fn(() => true),
    elements: mockElements,
    updateElementMetadata: vi.fn(),
  };

  const installedSystems = signal<TimeSystem[]>([
    GREGORIAN_SYSTEM,
    { ...RELATIVE_YEARS_SYSTEM },
    ...TIME_SYSTEM_TEMPLATES.filter(
      t => t.id !== GREGORIAN_SYSTEM.id && t.id !== RELATIVE_YEARS_SYSTEM.id
    ).slice(0, 1),
  ]);

  const mockLibrary = {
    systems: installedSystems,
    templates: TIME_SYSTEM_TEMPLATES,
    findSystem: (id: string) => installedSystems().find(s => s.id === id),
    resolveSystem: (id: string | undefined) =>
      id ? (installedSystems().find(s => s.id === id) ?? null) : null,
  };

  const mockLogger = {
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
  };

  const mockWorldbuilding = {
    getSchemaForElement: vi.fn(),
    getWorldbuildingData: vi.fn(),
  };

  beforeEach(() => {
    mockProjectState.canWrite.mockReturnValue(true);
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        TimelineService,
        { provide: ProjectStateService, useValue: mockProjectState },
        { provide: TimeSystemLibraryService, useValue: mockLibrary },
        { provide: LoggerService, useValue: mockLogger },
        { provide: WorldbuildingService, useValue: mockWorldbuilding },
      ],
    });
    service = TestBed.inject(TimelineService);
    mockElements.set([]);
    vi.clearAllMocks();
  });

  // ───────────────────────────────────────────────────────────────────────
  // loadConfig / saveConfig
  // ───────────────────────────────────────────────────────────────────────

  describe('loadConfig', () => {
    it('returns defaults for an element with no metadata', () => {
      mockElements.set([makeTimelineElement()]);
      const config = service.loadConfig('timeline-1');
      expect(config.elementId).toBe('timeline-1');
      // New projects start with no system selected — UI prompts the user.
      expect(config.timeSystemId).toBe('');
      expect(config.tracks).toHaveLength(1);
      expect(config.events).toEqual([]);
      expect(config.eras).toEqual([]);
    });

    it('shows an event on the first track if its own is gone', () => {
      const stored = createDefaultTimelineConfig('timeline-1');
      const [main] = stored.tracks;
      const event = (id: string, trackId: string): TimelineEvent => ({
        id,
        trackId,
        title: id,
        start: { systemId: RELATIVE_YEARS_SYSTEM.id, units: ['0'] },
      });
      stored.events = [event('a', main.id), event('b', 'deleted elsewhere')];
      mockElements.set([
        makeTimelineElement({
          metadata: { [TIMELINE_CONFIG_META_KEY]: JSON.stringify(stored) },
        }),
      ]);
      const { events } = service.loadConfig('timeline-1');
      expect(events.map(({ id, trackId }) => [id, trackId])).toEqual([
        ['a', main.id],
        ['b', main.id],
      ]);
    });

    it('restores persisted config from metadata', () => {
      const stored = createDefaultTimelineConfig('timeline-1');
      stored.timeSystemId = RELATIVE_YEARS_SYSTEM.id;
      stored.events = [
        {
          id: 'e1',
          trackId: stored.tracks[0].id,
          title: 'Founding',
          start: { systemId: stored.timeSystemId, units: ['0'] },
        },
      ];
      mockElements.set([
        makeTimelineElement({
          metadata: {
            [TIMELINE_CONFIG_META_KEY]: JSON.stringify({
              version: stored.version,
              timeSystemId: stored.timeSystemId,
              tracks: stored.tracks,
              events: stored.events,
              eras: stored.eras,
            }),
          },
        }),
      ]);

      const config = service.loadConfig('timeline-1');
      expect(config.timeSystemId).toBe(RELATIVE_YEARS_SYSTEM.id);
      expect(config.events).toHaveLength(1);
      expect(config.events[0].title).toBe('Founding');
    });

    it('repairs persisted event and era units that overflow calendar bounds', () => {
      const stored = createDefaultTimelineConfig('timeline-1');
      stored.timeSystemId = GREGORIAN_SYSTEM.id;
      stored.events = [
        {
          id: 'e1',
          trackId: stored.tracks[0].id,
          title: 'Boundary Event',
          start: { systemId: 'gregorian', units: ['2020', '1', '0'] },
        },
      ];
      stored.eras = [
        {
          id: 'era1',
          name: 'Boundary Era',
          color: '#abcdef',
          start: { systemId: 'gregorian', units: ['2020', '1', '0'] },
          end: { systemId: 'gregorian', units: ['2020', '13', '1'] },
        },
      ];
      mockElements.set([
        makeTimelineElement({
          metadata: {
            [TIMELINE_CONFIG_META_KEY]: JSON.stringify({
              version: stored.version,
              timeSystemId: stored.timeSystemId,
              tracks: stored.tracks,
              events: stored.events,
              eras: stored.eras,
            }),
          },
        }),
      ]);

      const config = service.loadConfig('timeline-1');

      expect(config.events[0].start.units).toEqual(['2019', '12', '30']);
      expect(config.eras[0].start.units).toEqual(['2019', '12', '30']);
      expect(config.eras[0].end.units).toEqual(['2021', '1', '1']);
    });

    it('reads stored dates by the calendar’s own month lengths', () => {
      // Month 2 has 30 days and month 10 has 40, in a calendar of 36-day months.
      const longMonth: TimeSystem = {
        id: 'long-month',
        name: 'Long Month',
        isBuiltIn: false,
        unitLabels: ['Year', 'Month', 'Day'],
        subdivisions: [12, 36],
        format: '{u0}-{u1}-{u2}',
        parseSeparator: '-',
        unitSubdivisionOverrides: [undefined, { '10': 40, '2': 30 }, undefined],
      };
      const before = installedSystems();
      installedSystems.set([...before, longMonth]);
      try {
        const stored = createDefaultTimelineConfig('timeline-1');
        const trackId = stored.tracks[0].id;
        const event = (id: string, units: string[]) => ({
          id,
          trackId,
          title: id,
          start: { systemId: longMonth.id, units },
        });
        mockElements.set([
          makeTimelineElement({
            metadata: {
              [TIMELINE_CONFIG_META_KEY]: JSON.stringify({
                version: stored.version,
                timeSystemId: longMonth.id,
                tracks: stored.tracks,
                // Day 31 of month 2 was accepted before short months were
                // enforced; it now reads as the day after month 2 ends.
                events: [
                  event('long', ['5', '10', '40']),
                  event('short', ['5', '2', '31']),
                ],
                eras: [],
              }),
            },
          }),
        ]);

        const config = service.loadConfig('timeline-1');

        expect(config.events.map(e => e.start.units)).toEqual([
          ['5', '10', '40'],
          ['5', '3', '1'],
        ]);
      } finally {
        installedSystems.set(before);
      }
    });

    it('falls back to defaults on malformed JSON', () => {
      mockElements.set([
        makeTimelineElement({
          metadata: { [TIMELINE_CONFIG_META_KEY]: '{not valid' },
        }),
      ]);
      const config = service.loadConfig('timeline-1');
      expect(config.tracks).toHaveLength(1);
      expect(mockLogger.warn).toHaveBeenCalled();
    });

    it('repairs missing tracks/events/eras arrays', () => {
      mockElements.set([
        makeTimelineElement({
          metadata: {
            [TIMELINE_CONFIG_META_KEY]: JSON.stringify({
              timeSystemId: 'gregorian',
            }),
          },
        }),
      ]);
      const config = service.loadConfig('timeline-1');
      expect(config.tracks.length).toBeGreaterThan(0);
      expect(config.events).toEqual([]);
      expect(config.eras).toEqual([]);
    });
  });

  describe('saveConfig', () => {
    it('serializes to metadata without the elementId', () => {
      mockElements.set([makeTimelineElement()]);
      const config = service.loadConfig('timeline-1');
      service.saveConfig({ ...config, timeSystemId: RELATIVE_YEARS_SYSTEM.id });

      expect(mockProjectState.updateElementMetadata).toHaveBeenCalledWith(
        'timeline-1',
        expect.objectContaining({
          [TIMELINE_CONFIG_META_KEY]: expect.any(String),
        })
      );
      const call = mockProjectState.updateElementMetadata.mock.calls.at(-1);
      expect(call).toBeDefined();
      const stored = JSON.parse(
        (call?.[1] as Record<string, string>)[TIMELINE_CONFIG_META_KEY]
      );
      expect(stored.elementId).toBeUndefined();
      expect(stored.timeSystemId).toBe(RELATIVE_YEARS_SYSTEM.id);
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // Remote sync (regression: timeline edits from other users appear live)
  // ───────────────────────────────────────────────────────────────────────

  describe('remote sync', () => {
    it('updates activeConfig when the bound element metadata changes remotely', () => {
      const baseline = createDefaultTimelineConfig('timeline-1');
      baseline.timeSystemId = RELATIVE_YEARS_SYSTEM.id;
      mockElements.set([
        makeTimelineElement({
          metadata: {
            [TIMELINE_CONFIG_META_KEY]: JSON.stringify({
              version: baseline.version,
              timeSystemId: baseline.timeSystemId,
              tracks: baseline.tracks,
              events: [],
              eras: [],
            }),
          },
        }),
      ]);
      service.loadConfig('timeline-1');
      expect(service.activeConfig()?.events).toHaveLength(0);

      const remoteEvent: TimelineEvent = {
        id: 'ev-remote',
        trackId: baseline.tracks[0].id,
        title: 'Remote Event',
        start: { systemId: baseline.timeSystemId, units: ['5'] },
      };
      const remoteEra: TimelineEra = {
        id: 'era-remote',
        name: 'Remote Era',
        color: '#abcdef',
        start: { systemId: baseline.timeSystemId, units: ['0'] },
        end: { systemId: baseline.timeSystemId, units: ['10'] },
      };

      mockElements.set([
        makeTimelineElement({
          metadata: {
            [TIMELINE_CONFIG_META_KEY]: JSON.stringify({
              version: baseline.version,
              timeSystemId: baseline.timeSystemId,
              tracks: baseline.tracks,
              events: [remoteEvent],
              eras: [remoteEra],
            }),
          },
        }),
      ]);
      TestBed.flushEffects();

      const active = service.activeConfig()!;
      expect(active.events).toHaveLength(1);
      expect(active.events[0].title).toBe('Remote Event');
      expect(active.eras).toHaveLength(1);
      expect(active.eras[0].name).toBe('Remote Era');
    });

    it('skips re-parsing on echoes of its own writes', () => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
      const warnBefore = mockLogger.warn.mock.calls.length;

      service.setTimeSystem(RELATIVE_YEARS_SYSTEM.id);
      const call = mockProjectState.updateElementMetadata.mock.calls.at(-1) as [
        string,
        Record<string, string>,
      ];
      const serialized = call[1][TIMELINE_CONFIG_META_KEY];
      const afterSave = service.activeConfig();

      mockElements.set([
        makeTimelineElement({
          metadata: { [TIMELINE_CONFIG_META_KEY]: serialized },
        }),
      ]);
      TestBed.flushEffects();

      expect(service.activeConfig()).toBe(afterSave);
      expect(mockLogger.warn.mock.calls).toHaveLength(warnBefore);
    });

    it('rebinds when loadConfig is called with a different elementId', () => {
      mockElements.set([
        makeTimelineElement({ id: 'timeline-1', name: 'One' }),
        makeTimelineElement({ id: 'timeline-2', name: 'Two' }),
      ]);
      service.loadConfig('timeline-1');
      service.loadConfig('timeline-2');
      expect(service.activeConfig()?.elementId).toBe('timeline-2');

      // A remote edit to timeline-1 must not affect the now-bound timeline-2.
      const firstConfig = createDefaultTimelineConfig('timeline-1');
      mockElements.set([
        makeTimelineElement({
          id: 'timeline-1',
          metadata: {
            [TIMELINE_CONFIG_META_KEY]: JSON.stringify({
              version: firstConfig.version,
              timeSystemId: 'relative-years',
              tracks: firstConfig.tracks,
              events: [],
              eras: [],
            }),
          },
        }),
        makeTimelineElement({ id: 'timeline-2', name: 'Two' }),
      ]);
      TestBed.flushEffects();

      expect(service.activeConfig()?.elementId).toBe('timeline-2');
      expect(service.activeConfig()?.timeSystemId).not.toBe('relative-years');
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // Time system
  // ───────────────────────────────────────────────────────────────────────

  describe('time systems', () => {
    it('returns installed systems from the library', () => {
      const systems = service.getAvailableSystems();
      expect(systems.map(s => s.id)).toContain('gregorian');
      expect(systems.map(s => s.id)).toContain('relative-years');
    });

    it('setTimeSystem updates config', () => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
      service.setTimeSystem('relative-years');
      expect(service.activeConfig()?.timeSystemId).toBe('relative-years');
    });

    it('setTimeSystem ignores unknown ids', () => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
      service.setTimeSystem('gregorian');
      service.setTimeSystem('not-a-real-system');
      expect(service.activeConfig()?.timeSystemId).toBe('gregorian');
    });

    it('getActiveSystem returns null when no system selected', () => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
      expect(service.getActiveSystem()).toBeNull();
    });

    it('getActiveSystem returns the selected system when installed', () => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
      service.setTimeSystem('gregorian');
      expect(service.getActiveSystem()?.id).toBe('gregorian');
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // Tracks
  // ───────────────────────────────────────────────────────────────────────

  describe('tracks', () => {
    beforeEach(() => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
    });

    it('adds a track with incremented order', () => {
      const id = service.addTrack('B');
      const tracks = service.activeConfig()?.tracks ?? [];
      expect(tracks).toHaveLength(2);
      expect(tracks.find(t => t.id === id)?.order).toBe(1);
    });

    it('removeTrack refuses to remove the last track', () => {
      service.removeTrack(service.activeConfig()!.tracks[0].id);
      expect(service.activeConfig()?.tracks).toHaveLength(1);
    });

    it('removeTrack drops events on the removed track', () => {
      const origTrack = service.activeConfig()!.tracks[0].id;
      const otherTrack = service.addTrack();
      service.addEvent({
        trackId: origTrack,
        title: 'A',
        start: { systemId: 'gregorian', units: ['1', '1', '1'] },
      });
      service.addEvent({
        trackId: otherTrack,
        title: 'B',
        start: { systemId: 'gregorian', units: ['2', '1', '1'] },
      });
      service.removeTrack(origTrack);
      const events = service.activeConfig()?.events ?? [];
      expect(events).toHaveLength(1);
      expect(events[0].title).toBe('B');
    });

    it('updateTrack preserves id', () => {
      const id = service.activeConfig()!.tracks[0].id;
      service.updateTrack(id, { name: 'Renamed', id: 'ignored' });
      expect(service.activeConfig()?.tracks[0].id).toBe(id);
      expect(service.activeConfig()?.tracks[0].name).toBe('Renamed');
    });

    it('getSortedTracks returns ascending by order', () => {
      service.addTrack('B');
      service.addTrack('C');
      const sorted = service.getSortedTracks();
      expect(sorted.map(t => t.order)).toEqual([0, 1, 2]);
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // Events
  // ───────────────────────────────────────────────────────────────────────

  describe('events', () => {
    beforeEach(() => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
    });

    const base = (): Omit<TimelineEvent, 'id'> => ({
      trackId: service.activeConfig()!.tracks[0].id,
      title: 'Founding',
      start: { systemId: 'gregorian', units: ['1', '1', '1'] },
    });

    it('addEvent returns an id and appends', () => {
      const id = service.addEvent(base());
      expect(id).toMatch(/^.+$/);
      expect(service.activeConfig()?.events).toHaveLength(1);
      expect(service.activeConfig()?.events[0].id).toBe(id);
    });

    it('updateEvent merges fields', () => {
      const id = service.addEvent(base());
      service.updateEvent(id, { title: 'Updated', description: 'note' });
      const event = service.activeConfig()?.events.find(e => e.id === id);
      expect(event?.title).toBe('Updated');
      expect(event?.description).toBe('note');
    });

    it('normalizes overflowed time points in event updates', () => {
      service.setTimeSystem(GREGORIAN_SYSTEM.id);
      const id = service.addEvent(base());

      service.updateEvent(id, {
        start: { systemId: 'gregorian', units: ['2020', '1', '0'] },
      });

      const event = service.activeConfig()?.events.find(e => e.id === id);
      expect(event?.start.units).toEqual(['2019', '12', '30']);
    });

    it('removeEvent drops it', () => {
      const id = service.addEvent(base());
      service.removeEvent(id);
      expect(service.activeConfig()?.events).toHaveLength(0);
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // Eras
  // ───────────────────────────────────────────────────────────────────────

  describe('eras', () => {
    beforeEach(() => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
    });

    const era = (): Omit<TimelineEra, 'id'> => ({
      name: 'First Age',
      start: { systemId: 'gregorian', units: ['1', '1', '1'] },
      end: { systemId: 'gregorian', units: ['100', '1', '1'] },
      color: '#abcdef',
    });

    it('addEra appends', () => {
      const id = service.addEra(era());
      expect(service.activeConfig()?.eras).toHaveLength(1);
      expect(service.activeConfig()?.eras[0].id).toBe(id);
    });

    it('updateEra merges', () => {
      const id = service.addEra(era());
      service.updateEra(id, { name: 'Golden Age' });
      expect(service.activeConfig()?.eras[0].name).toBe('Golden Age');
    });

    it('normalizes overflowed time points in era updates', () => {
      service.setTimeSystem(GREGORIAN_SYSTEM.id);
      const id = service.addEra(era());

      service.updateEra(id, {
        start: { systemId: 'gregorian', units: ['2020', '1', '0'] },
        end: { systemId: 'gregorian', units: ['2020', '13', '1'] },
      });

      const eraConfig = service.activeConfig()?.eras.find(e => e.id === id);
      expect(eraConfig?.start.units).toEqual(['2019', '12', '30']);
      expect(eraConfig?.end.units).toEqual(['2021', '1', '1']);
    });

    it('removeEra drops it', () => {
      const id = service.addEra(era());
      service.removeEra(id);
      expect(service.activeConfig()?.eras).toHaveLength(0);
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // Orphan cleanup
  // ───────────────────────────────────────────────────────────────────────

  describe('clearLinksToElement', () => {
    it('removes linkedElementId from matching events', () => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
      const trackId = service.activeConfig()!.tracks[0].id;
      const id = service.addEvent({
        trackId,
        title: 'Linked',
        start: { systemId: 'gregorian', units: ['1', '1', '1'] },
        linkedElementId: 'character-42',
      });
      service.clearLinksToElement('character-42');
      expect(
        service.activeConfig()?.events.find(e => e.id === id)?.linkedElementId
      ).toBeUndefined();
    });

    it('is a no-op when no events match', () => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
      const writesBefore =
        mockProjectState.updateElementMetadata.mock.calls.length;
      service.clearLinksToElement('does-not-exist');
      expect(mockProjectState.updateElementMetadata.mock.calls).toHaveLength(
        writesBefore
      );
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // Auto-build from elements
  // ───────────────────────────────────────────────────────────────────────

  describe('scanAutoBuildCandidates', () => {
    const schemaWithDateField: ElementTypeSchema = {
      id: 'schema-char',
      name: 'Character',
      icon: 'person',
      description: '',
      version: 1,
      tabs: [
        {
          key: 'bio',
          label: 'Biography',
          fields: [
            {
              key: 'birthDate',
              label: 'Birth Date',
              type: FieldType.DATE,
            },
          ],
        },
      ],
    };

    const schemaNoDate: ElementTypeSchema = {
      id: 'schema-place',
      name: 'Place',
      icon: 'place',
      description: '',
      version: 1,
      tabs: [
        {
          key: 'geo',
          label: 'Geography',
          fields: [{ key: 'climate', label: 'Climate', type: FieldType.TEXT }],
        },
      ],
    };

    function makeWorldbuildingElement(
      id: string,
      name: string,
      schemaId: string
    ): Element {
      return {
        id,
        name,
        type: ElementType.Worldbuilding,
        parentId: null,
        order: 0,
        level: 0,
        expandable: false,
        version: 1,
        metadata: {},
        schemaId,
      };
    }

    beforeEach(() => {
      mockWorldbuilding.getSchemaForElement.mockReset();
      mockWorldbuilding.getWorldbuildingData.mockReset();
    });

    it('returns null when no time system is active', async () => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
      const result = await service.scanAutoBuildCandidates('user', 'slug');
      expect(result).toBeNull();
    });

    it('returns candidates for elements with date field values', async () => {
      const timelineEl = makeTimelineElement();
      const charEl = makeWorldbuildingElement('char-1', 'Alice', 'schema-char');
      mockElements.set([timelineEl, charEl]);
      service.loadConfig('timeline-1');
      service.setTimeSystem(GREGORIAN_SYSTEM.id);

      mockWorldbuilding.getSchemaForElement.mockResolvedValue(
        schemaWithDateField
      );
      mockWorldbuilding.getWorldbuildingData.mockResolvedValue({
        birthDate: '1999-3-15',
      });

      const candidates = await service.scanAutoBuildCandidates('user', 'slug');

      expect(candidates).toHaveLength(1);
      expect(candidates![0].elementId).toBe('char-1');
      expect(candidates![0].elementName).toBe('Alice');
      expect(candidates![0].fieldKey).toBe('birthDate');
      expect(candidates![0].fieldLabel).toBe('Birth Date');
      expect(candidates![0].rawValue).toBe('1999-3-15');
      expect(candidates![0].timePoint.units).toEqual(['1999', '3', '15']);
      expect(candidates![0].alreadyOnTimeline).toBe(false);
    });

    it('skips dates written in another calendar', async () => {
      const charEl = makeWorldbuildingElement('char-1', 'Alice', 'schema-char');
      mockElements.set([makeTimelineElement(), charEl]);
      service.loadConfig('timeline-1');
      service.setTimeSystem(GREGORIAN_SYSTEM.id);
      const inCalendar = (timeSystemId: string): ElementTypeSchema => {
        const [tab] = schemaWithDateField.tabs;
        const fields = tab.fields.map(field => ({ ...field, timeSystemId }));
        return { ...schemaWithDateField, tabs: [{ ...tab, fields }] };
      };
      mockWorldbuilding.getWorldbuildingData.mockResolvedValue({
        birthDate: '1999-3-15',
      });
      const count = async (timeSystemId: string) => {
        mockWorldbuilding.getSchemaForElement.mockResolvedValue(
          inCalendar(timeSystemId)
        );
        const found = await service.scanAutoBuildCandidates('user', 'slug');
        return found?.length;
      };
      expect(await count(RELATIVE_YEARS_SYSTEM.id)).toBe(0);
      expect(await count(GREGORIAN_SYSTEM.id)).toBe(1);
      expect(await count('not-installed')).toBe(0);
    });

    it('keeps an event whose field moved to another calendar', async () => {
      const charEl = makeWorldbuildingElement('char-1', 'Alice', 'schema-char');
      mockElements.set([makeTimelineElement(), charEl]);
      service.loadConfig('timeline-1');
      service.setTimeSystem(GREGORIAN_SYSTEM.id);
      mockWorldbuilding.getSchemaForElement.mockResolvedValue(
        schemaWithDateField
      );
      mockWorldbuilding.getWorldbuildingData.mockResolvedValue({
        birthDate: '1999-3-15',
      });
      const first = await service.scanAutoBuildCandidates('user', 'slug');
      service.applyAutoBuild(first!);

      const [tab] = schemaWithDateField.tabs;
      const fields = tab.fields.map(field => ({
        ...field,
        timeSystemId: RELATIVE_YEARS_SYSTEM.id,
      }));
      mockWorldbuilding.getSchemaForElement.mockResolvedValue({
        ...schemaWithDateField,
        tabs: [{ ...tab, fields }],
      });
      const second = await service.scanAutoBuildCandidates('user', 'slug');
      expect(second).toEqual([]);
      expect(service.applyAutoBuild(second!)?.removed).toBe(0);
      expect(service.activeConfig()?.events).toHaveLength(1);
    });

    it('skips elements with no date fields', async () => {
      const timelineEl = makeTimelineElement();
      const placeEl = makeWorldbuildingElement(
        'place-1',
        'Rivendell',
        'schema-place'
      );
      mockElements.set([timelineEl, placeEl]);
      service.loadConfig('timeline-1');
      service.setTimeSystem(GREGORIAN_SYSTEM.id);

      mockWorldbuilding.getSchemaForElement.mockResolvedValue(schemaNoDate);
      mockWorldbuilding.getWorldbuildingData.mockResolvedValue({
        climate: 'temperate',
      });

      const candidates = await service.scanAutoBuildCandidates('user', 'slug');
      expect(candidates).toEqual([]);
    });

    it('skips empty or unparseable date values', async () => {
      const timelineEl = makeTimelineElement();
      const charEl = makeWorldbuildingElement('char-1', 'Bob', 'schema-char');
      mockElements.set([timelineEl, charEl]);
      service.loadConfig('timeline-1');
      service.setTimeSystem(GREGORIAN_SYSTEM.id);

      mockWorldbuilding.getSchemaForElement.mockResolvedValue(
        schemaWithDateField
      );
      mockWorldbuilding.getWorldbuildingData.mockResolvedValue({
        birthDate: '',
      });

      const candidates = await service.scanAutoBuildCandidates('user', 'slug');
      expect(candidates).toEqual([]);

      mockWorldbuilding.getWorldbuildingData.mockResolvedValue({
        birthDate: 'not-a-date',
      });
      const candidates2 = await service.scanAutoBuildCandidates('user', 'slug');
      expect(candidates2).toEqual([]);
    });

    it('marks candidates already on the timeline', async () => {
      const timelineEl = makeTimelineElement();
      const charEl = makeWorldbuildingElement('char-1', 'Alice', 'schema-char');
      mockElements.set([timelineEl, charEl]);
      service.loadConfig('timeline-1');
      service.setTimeSystem(GREGORIAN_SYSTEM.id);

      mockWorldbuilding.getSchemaForElement.mockResolvedValue(
        schemaWithDateField
      );
      mockWorldbuilding.getWorldbuildingData.mockResolvedValue({
        birthDate: '1999-3-15',
      });

      // First scan + build to create the auto event
      const candidates1 = await service.scanAutoBuildCandidates('user', 'slug');
      service.applyAutoBuild(candidates1!);

      // Second scan should mark it as already on timeline
      const candidates2 = await service.scanAutoBuildCandidates('user', 'slug');
      expect(candidates2).toHaveLength(1);
      expect(candidates2![0].alreadyOnTimeline).toBe(true);
    });

    it('handles nested date fields', async () => {
      const schemaWithNestedDate: ElementTypeSchema = {
        id: 'schema-nested',
        name: 'Nested',
        icon: 'person',
        description: '',
        version: 1,
        tabs: [
          {
            key: 'bio',
            label: 'Biography',
            fields: [
              {
                key: 'appearance',
                label: 'Appearance',
                type: FieldType.TEXT,
                isNested: true,
                nestedFields: [
                  {
                    key: 'appearance.born',
                    label: 'Born',
                    type: FieldType.DATE,
                    isNested: true,
                  },
                ],
              },
            ],
          },
        ],
      };

      const timelineEl = makeTimelineElement();
      const charEl = makeWorldbuildingElement(
        'char-nested',
        'NestedChar',
        'schema-nested'
      );
      mockElements.set([timelineEl, charEl]);
      service.loadConfig('timeline-1');
      service.setTimeSystem(GREGORIAN_SYSTEM.id);

      mockWorldbuilding.getSchemaForElement.mockResolvedValue(
        schemaWithNestedDate
      );
      mockWorldbuilding.getWorldbuildingData.mockResolvedValue({
        appearance: { born: '1500-7-3' },
      });

      const candidates = await service.scanAutoBuildCandidates('user', 'slug');

      expect(candidates).toHaveLength(1);
      expect(candidates![0].fieldKey).toBe('appearance.born');
      expect(candidates![0].timePoint.units).toEqual(['1500', '7', '3']);
    });

    it('returns null and logs error when getSchemaForElement throws', async () => {
      const timelineEl = makeTimelineElement();
      const charEl = makeWorldbuildingElement('char-err', 'Err', 'schema-char');
      mockElements.set([timelineEl, charEl]);
      service.loadConfig('timeline-1');
      service.setTimeSystem(GREGORIAN_SYSTEM.id);

      mockWorldbuilding.getSchemaForElement.mockRejectedValue(
        new Error('Yjs connection lost')
      );

      const result = await service.scanAutoBuildCandidates('user', 'slug');
      expect(result).toBeNull();
      expect(mockLogger.error).toHaveBeenCalled();
    });

    it('returns null and logs error when getWorldbuildingData throws', async () => {
      const timelineEl = makeTimelineElement();
      const charEl = makeWorldbuildingElement('char-2', 'Err2', 'schema-char');
      mockElements.set([timelineEl, charEl]);
      service.loadConfig('timeline-1');
      service.setTimeSystem(GREGORIAN_SYSTEM.id);

      mockWorldbuilding.getSchemaForElement.mockResolvedValue(
        schemaWithDateField
      );
      mockWorldbuilding.getWorldbuildingData.mockRejectedValue(
        new Error('Data read failed')
      );

      const result = await service.scanAutoBuildCandidates('user', 'slug');
      expect(result).toBeNull();
      expect(mockLogger.error).toHaveBeenCalled();
    });

    it('skips non-string date values', async () => {
      const timelineEl = makeTimelineElement();
      const charEl = makeWorldbuildingElement('char-3', 'Num', 'schema-char');
      mockElements.set([timelineEl, charEl]);
      service.loadConfig('timeline-1');
      service.setTimeSystem(GREGORIAN_SYSTEM.id);

      mockWorldbuilding.getSchemaForElement.mockResolvedValue(
        schemaWithDateField
      );
      mockWorldbuilding.getWorldbuildingData.mockResolvedValue({
        birthDate: 12345,
      });

      const candidates = await service.scanAutoBuildCandidates('user', 'slug');
      expect(candidates).toEqual([]);
    });
  });

  describe('applyAutoBuild', () => {
    function makeCandidate(
      elementId: string,
      elementName: string,
      fieldKey: string,
      fieldLabel: string,
      rawValue: string,
      units: string[]
    ): AutoBuildCandidate {
      return {
        elementId,
        elementName,
        fieldKey,
        fieldLabel,
        rawValue,
        timePoint: { systemId: GREGORIAN_SYSTEM.id, units },
        alreadyOnTimeline: false,
      };
    }

    it('returns null when no config is active', () => {
      const result = service.applyAutoBuild([]);
      expect(result).toBeNull();
    });

    it('returns null when no time system is active', () => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
      const result = service.applyAutoBuild([
        makeCandidate('e1', 'Alice', 'birth', 'Birth', '2000-1-1', [
          '2000',
          '1',
          '1',
        ]),
      ]);
      expect(result).toBeNull();
    });

    it('creates events from selected candidates', () => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
      service.setTimeSystem(GREGORIAN_SYSTEM.id);

      const result = service.applyAutoBuild([
        makeCandidate(
          'char-1',
          'Alice',
          'birthDate',
          'Birth Date',
          '1999-3-15',
          ['1999', '3', '15']
        ),
      ]);

      expect(result).toEqual({ created: 1, updated: 0, removed: 0 });
      const events = service.activeConfig()?.events ?? [];
      expect(events).toHaveLength(1);
      expect(events[0].source).toBe('auto');
      expect(events[0].linkedElementId).toBe('char-1');
      expect(events[0].sourceFieldKey).toBe('birthDate');
      expect(events[0].title).toBe('Alice: Birth Date');
    });

    it('updates existing auto events when re-applied', () => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
      service.setTimeSystem(GREGORIAN_SYSTEM.id);

      service.applyAutoBuild([
        makeCandidate(
          'char-1',
          'Alice',
          'birthDate',
          'Birth Date',
          '1999-3-15',
          ['1999', '3', '15']
        ),
      ]);
      service.applyAutoBuild([
        makeCandidate(
          'char-1',
          'Alice',
          'birthDate',
          'Birth Date',
          '2001-6-20',
          ['2001', '6', '20']
        ),
      ]);

      const events = service.activeConfig()?.events ?? [];
      expect(events).toHaveLength(1);
      expect(events[0].start.units).toEqual(['2001', '6', '20']);
    });

    it('preserves manual events', () => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
      service.setTimeSystem(GREGORIAN_SYSTEM.id);
      const trackId = service.activeConfig()!.tracks[0].id;

      service.addEvent({
        trackId,
        title: 'Manual Event',
        start: { systemId: GREGORIAN_SYSTEM.id, units: ['2000', '1', '1'] },
      });
      service.applyAutoBuild([
        makeCandidate(
          'char-1',
          'Alice',
          'birthDate',
          'Birth Date',
          '1999-3-15',
          ['1999', '3', '15']
        ),
      ]);

      const events = service.activeConfig()?.events ?? [];
      expect(events).toHaveLength(2);
      expect(events.some(e => e.title === 'Manual Event')).toBe(true);
      expect(events.some(e => e.source === 'auto')).toBe(true);
    });

    it('removes stale auto events not in selection', () => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
      service.setTimeSystem(GREGORIAN_SYSTEM.id);

      service.applyAutoBuild([
        makeCandidate(
          'char-1',
          'Alice',
          'birthDate',
          'Birth Date',
          '1999-3-15',
          ['1999', '3', '15']
        ),
      ]);
      expect(service.activeConfig()?.events).toHaveLength(1);

      const result = service.applyAutoBuild([]);
      expect(result).toEqual({ created: 0, updated: 0, removed: 1 });
      expect(service.activeConfig()?.events).toHaveLength(0);
    });

    it('returns null and logs error on failure', () => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
      service.setTimeSystem(GREGORIAN_SYSTEM.id);

      // Pass invalid data to trigger an error
      const result = service.applyAutoBuild(
        null as unknown as readonly AutoBuildCandidate[]
      );
      expect(result).toBeNull();
    });
  });

  describe('undo and redo', () => {
    const titles = () => service.activeConfig()?.events.map(e => e.title);
    const add = (title: string) =>
      service.addEvent({
        trackId: service.activeConfig()?.tracks[0].id ?? '',
        title,
        start: { systemId: RELATIVE_YEARS_SYSTEM.id, units: ['1'] },
      });

    beforeEach(() => {
      mockElements.set([
        makeTimelineElement(),
        { ...makeTimelineElement(), id: 'timeline-2' },
      ]);
      service.loadConfig('timeline-1');
      service.setTimeSystem(RELATIVE_YEARS_SYSTEM.id);
    });

    it('steps back and forward through edits', () => {
      expect(service.canUndo()).toBe(false);
      const id = add('One');
      service.updateEvent(id, { title: 'Uno' });
      service.undo();
      expect(titles()).toEqual(['One']);
      service.undo();
      expect(titles()).toEqual([]);
      expect(service.canUndo()).toBe(false);
      service.redo();
      service.redo();
      expect(titles()).toEqual(['Uno']);
      expect(service.canRedo()).toBe(false);
    });

    it('brings back the events of a deleted track', () => {
      const track = service.addTrack('Second');
      service.updateEvent(add('One'), { trackId: track });
      service.removeTrack(track);
      expect(titles()).toEqual([]);
      service.undo();
      expect(titles()).toEqual(['One']);
      expect(service.activeConfig()?.tracks.map(t => t.id)).toContain(track);
    });

    it('forgets what was undone once something else is edited', () => {
      add('One');
      service.undo();
      add('Two');
      expect(service.canRedo()).toBe(false);
      service.redo();
      expect(titles()).toEqual(['Two']);
    });

    it('starts afresh on another timeline', () => {
      add('One');
      service.loadConfig('timeline-2');
      expect(service.canUndo()).toBe(false);
    });

    it('passes over an edit that a collaborator has replaced', () => {
      const id = add('One');
      add('Two');
      service.updateEvent(id, { title: 'Uno' });
      const config = service.activeConfig()!;
      const events = config.events.map(event =>
        event.id === id ? { ...event, title: 'Theirs' } : event
      );
      mockElements.set([
        {
          ...makeTimelineElement(),
          metadata: { timelineConfig: JSON.stringify({ ...config, events }) },
        },
      ]);
      service.loadConfig('timeline-1');
      service.undo();
      expect(titles()).toEqual(['Theirs']);
      expect(service.canUndo()).toBe(true);
    });

    it('does nothing without write access', () => {
      add('One');
      mockProjectState.canWrite.mockReturnValue(false);
      service.undo();
      expect(titles()).toEqual(['One']);
      expect(service.canUndo()).toBe(true);
    });
  });

  describe('moveTrack', () => {
    it('swaps a track with its neighbour, within the list', () => {
      mockElements.set([makeTimelineElement()]);
      service.loadConfig('timeline-1');
      service.addTrack('B');
      const c = service.addTrack('C');
      const names = () => service.getSortedTracks().map(t => t.name);
      const [first] = names();
      service.moveTrack(c, 1);
      expect(names()).toEqual([first, 'B', 'C']);
      service.moveTrack(c, -1);
      service.moveTrack(c, -1);
      service.moveTrack(c, -1);
      expect(names()).toEqual(['C', first, 'B']);
      service.moveTrack('nope', 1);
      expect(names()).toEqual(['C', first, 'B']);
    });
  });
});
