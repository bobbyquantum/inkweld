import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, Router } from '@angular/router';
import { type AutoBuildCandidate } from '@dialogs/timeline-auto-build-dialog/timeline-auto-build-dialog.models';
import {
  TimelineEraDialogComponent,
  type TimelineEraDialogData,
} from '@dialogs/timeline-era-dialog/timeline-era-dialog.component';
import {
  TimelineEventDialogComponent,
  type TimelineEventDialogData,
} from '@dialogs/timeline-event-dialog/timeline-event-dialog.component';
import {
  RELATIVE_YEARS_SYSTEM,
  type TimePoint,
  type TimeSystem,
} from '@models/time-system';
import type { TimelineConfig, TimelineEvent } from '@models/timeline.model';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { LoggerService } from '@services/core/logger.service';
import { SetupService } from '@services/core/setup.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import { PresenceService } from '@services/presence/presence.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { TimeSystemLibraryService } from '@services/timeline/time-system-library.service';
import {
  TIMELINE_CONFIG_META_KEY,
  TimelineService,
} from '@services/timeline/timeline.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { closedDialog } from '../../../../../testing/closed-dialog';
import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { TimelineTabComponent } from './timeline-tab.component';

const YEARS = RELATIVE_YEARS_SYSTEM;
const CENTURIES: TimeSystem = {
  id: 'centuries',
  name: 'Centuries',
  isBuiltIn: true,
  unitLabels: ['Century', 'Year'],
  subdivisions: [100],
  unitAllowZero: [true, true],
  format: '{u0}/{u1}',
  parseSeparator: '/',
};

const year = (n: number): TimePoint => ({
  systemId: YEARS.id,
  units: [String(n)],
});

const track = (id: string, order: number, visible = true) => ({
  id,
  name: `Track ${id}`,
  color: `var(--timeline-color-${order + 1})`,
  visible,
  order,
});

function config(overrides: Partial<TimelineConfig> = {}): string {
  return JSON.stringify({
    version: 1,
    timeSystemId: YEARS.id,
    tracks: [track('a', 0), track('b', 1)],
    events: [
      { id: 'born', trackId: 'a', title: 'Born', start: year(100) },
      {
        id: 'war',
        trackId: 'b',
        title: 'War',
        start: year(130),
        end: year(149),
        description: 'It was long.',
        linkedElementId: 'hero',
      },
    ],
    eras: [
      {
        id: 'old',
        name: 'Old age',
        start: year(90),
        end: year(119),
        color: '#8844ee',
      },
    ],
    ...overrides,
  });
}

describe('TimelineTabComponent', () => {
  let fixture: ComponentFixture<TimelineTabComponent>;
  let host: HTMLElement;
  let service: TimelineService;
  let dialogResult: unknown;
  let narrow: boolean;

  const elements = signal<{ id: string; name: string; metadata?: object }[]>(
    []
  );
  const canWrite = signal(true);
  const installed = signal<TimeSystem[]>([YEARS]);
  const params = new Subject<unknown>();
  const dialog = { open: vi.fn() };
  const gateway = {
    openRenameDialog: vi.fn(),
    openConfirmationDialog: vi.fn(),
  };
  const router = { navigate: vi.fn() };
  const navigation = { openElement: vi.fn() };
  const presence = {
    setActiveLocation: vi.fn(),
    setSelection: vi.fn(),
    usersAtLocation: () => signal([]).asReadonly(),
    users: signal([]).asReadonly(),
  };
  const logger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };
  const library = {
    systems: installed,
    templates: [YEARS, CENTURIES],
    findSystem: (id: string) => installed().find(s => s.id === id),
    resolveSystem: (id: string) => installed().find(s => s.id === id) ?? null,
    installTemplate: vi.fn((id: string) => {
      installed.update(all => [
        ...all,
        ...library.templates.filter(t => t.id === id),
      ]);
    }),
  };

  const routeParams: Record<string, string> = {
    tabId: 'time',
    username: 'ann',
    slug: 'book',
  };
  const paramMap = { get: (key: string) => routeParams[key] ?? null };

  async function render(metadata = config()): Promise<void> {
    elements.set([
      { id: 'time', name: 'Timeline', metadata: { timelineConfig: metadata } },
      { id: 'hero', name: 'Hero' },
    ]);
    fixture = TestBed.createComponent(TimelineTabComponent);
    host = fixture.nativeElement as HTMLElement;
    service = fixture.debugElement.injector.get(TimelineService);
    await settle();
  }

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const query = (testId: string) =>
    host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const get = (testId: string): HTMLElement => {
    const element = query(testId);
    if (!element) throw new Error(`No ${testId}`);
    return element;
  };
  async function click(testId: string): Promise<void> {
    get(testId).click();
    // Let whatever the click started (a dialog, say) run to its end.
    await new Promise(resolve => setTimeout(resolve));
    await settle();
  }
  /** Menus and dialogs open outside the component. */
  async function clickMenu(testId: string): Promise<void> {
    document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.click();
    await new Promise(resolve => setTimeout(resolve));
    await settle();
  }
  const pointer = (type: string, x: number, y = 0, init = {}) =>
    new PointerEvent(type, {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      buttons: 1,
      clientX: x,
      clientY: y,
      bubbles: true,
      cancelable: true,
      ...init,
    });
  async function drag(
    target: HTMLElement,
    from: number,
    to: number,
    y = 0,
    init = {}
  ): Promise<void> {
    target.dispatchEvent(pointer('pointerdown', from, 0, init));
    target.dispatchEvent(pointer('pointermove', to, y, init));
    await settle();
    target.dispatchEvent(pointer('pointerup', to, y, init));
    await settle();
  }
  async function key(
    target: HTMLElement,
    name: string,
    init: KeyboardEventInit = {}
  ): Promise<void> {
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: name,
        bubbles: true,
        cancelable: true,
        ...init,
      })
    );
    await settle();
  }
  const event = (id: string): TimelineEvent => {
    const found = service.activeConfig()?.events.find(e => e.id === id);
    if (!found) throw new Error(`No event ${id}`);
    return found;
  };
  const ticks = () => {
    const { start, end } = fixture.componentInstance['visible']();
    return { start: Number(start), end: Number(end) };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    canWrite.set(true);
    installed.set([YEARS]);
    routeParams['tabId'] = 'time';
    dialogResult = undefined;
    narrow = false;
    dialog.open.mockImplementation(() => closedDialog(dialogResult));
    // No gliding, so the view is where it's going at once.
    vi.stubGlobal('matchMedia', (media: string) => ({
      matches:
        media.includes('reduced-motion') ||
        (narrow && media.includes('max-width')),
      media,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));

    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), TimelineTabComponent],
      providers: [
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap }, paramMap: params },
        },
        { provide: Router, useValue: router },
        { provide: MatDialog, useValue: dialog },
        { provide: LoggerService, useValue: logger },
        {
          provide: ProjectStateService,
          useValue: {
            canWrite,
            project: signal(null),
            elements,
            updateElementMetadata: (
              id: string,
              metadata: Record<string, string>
            ) =>
              elements.update(all =>
                all.map(e => (e.id === id ? { ...e, metadata } : e))
              ),
          },
        },
        { provide: ElementNavigationService, useValue: navigation },
        { provide: DialogGatewayService, useValue: gateway },
        { provide: TimeSystemLibraryService, useValue: library },
        { provide: WorldbuildingService, useValue: {} },
        {
          provide: LocalStorageService,
          useValue: { getMediaUrl: vi.fn().mockResolvedValue('blob:sky') },
        },
        { provide: MediaSyncService, useValue: {} },
        { provide: SetupService, useValue: { getMode: () => 'local' } },
        { provide: PresenceService, useValue: presence },
      ],
    });
  });

  describe('what it shows', () => {
    it('shows tracks, events and eras', async () => {
      await render();
      expect(get('timeline-track-label-a').textContent).toContain('Track a');
      expect(get('timeline-event-born').getAttribute('aria-label')).toContain(
        'Born'
      );
      expect(get('timeline-event-born').classList).toContain('moment');
      expect(get('timeline-event-war').classList).not.toContain('moment');
      expect(get('timeline-era-label-old').textContent).toContain('Old age');
      expect(get('timeline-era-range-old').textContent).toContain('–');
      expect(get('timeline-era-body-old')).toBeTruthy();
      expect(query('timeline-empty')).toBeNull();
    });

    it('fits everything when it opens, and again on request', async () => {
      await render();
      expect(ticks().start).toBeLessThan(90);
      expect(ticks().end).toBeGreaterThan(149);
      const opened = ticks();
      await click('timeline-zoom-in');
      expect(ticks().end - ticks().start).toBeLessThan(
        opened.end - opened.start
      );
      await click('timeline-zoom-out');
      await click('timeline-zoom-out');
      expect(ticks().end - ticks().start).toBeGreaterThan(
        opened.end - opened.start
      );
      await click('timeline-fit');
      expect(ticks()).toEqual(opened);
    });

    it('leaves out dates from another calendar', async () => {
      await render(
        config({
          events: [
            {
              id: 'other',
              trackId: 'a',
              title: 'Other',
              start: { systemId: 'gone', units: ['1'] },
            },
          ],
        })
      );
      expect(query('timeline-event-other')).toBeNull();
    });

    it('shows an event whose track was deleted elsewhere', async () => {
      await render(
        config({
          events: [
            { id: 'lost', trackId: 'zzz', title: 'Lost', start: year(1) },
          ],
        })
      );
      expect(query('timeline-event-lost')).not.toBeNull();
    });

    it('shows the background picture of an era', async () => {
      await render(
        config({
          eras: [
            {
              id: 'old',
              name: 'Old age',
              start: year(90),
              end: year(119),
              color: '#8844ee',
              imageUrl: 'media:sky',
            },
          ],
        })
      );
      await vi.waitFor(async () => {
        await settle();
        expect(
          get('timeline-era-header-image-old').getAttribute('src')
        ).toContain('blob:sky');
      });
    });

    it('gathers events that do not fit, and zooms in on them', async () => {
      const crowd = Array.from({ length: 12 }, (_, i) => ({
        id: `c${i}`,
        trackId: 'a',
        title: `A fairly long title ${i}`,
        start: year(100 + i),
      }));
      const far = { id: 'far', trackId: 'b', title: 'Far', start: year(9000) };
      await render(config({ events: [...crowd, far], eras: [] }));
      expect(get('timeline-cluster').textContent).toMatch(/\+\d+/);
      const before = ticks();
      await click('timeline-cluster');
      expect(ticks().end - ticks().start).toBeLessThan(
        before.end - before.start
      );
    });

    it('shows every event on one date, however many', async () => {
      const crowd = Array.from({ length: 9 }, (_, i) => ({
        id: `c${i}`,
        trackId: 'a',
        title: `Event ${i}`,
        start: year(100),
      }));
      await render(config({ events: crowd, eras: [] }));
      expect(query('timeline-cluster')).toBeNull();
      for (const { id } of crowd) get(`timeline-event-${id}`);
    });

    it('opens every bundle after some clicks', async () => {
      const crowd = Array.from({ length: 27 }, (_, i) => ({
        id: `c${i}`,
        trackId: 'a',
        title: `A fairly long title ${i}`,
        start: year(100 + Math.floor(i / 9)),
      }));
      const far = { id: 'far', trackId: 'b', title: 'Far', start: year(9000) };
      await render(config({ events: [...crowd, far], eras: [] }));
      for (let i = 0; i < 6 && query('timeline-cluster'); i++) {
        await click('timeline-cluster');
      }
      expect(query('timeline-cluster')).toBeNull();
      for (const { id } of crowd) get(`timeline-event-${id}`);
    });

    it('opens another timeline when the route changes', async () => {
      await render();
      elements.update(all => [...all, { id: 'two', name: 'Two' }]);
      routeParams['tabId'] = 'two';
      params.next(paramMap);
      await settle();
      expect(query('timeline-setup')).toBeTruthy();
      expect(presence.setActiveLocation).toHaveBeenLastCalledWith({
        kind: 'timeline',
        elementId: 'two',
      });
    });

    it('logs a route without a timeline', async () => {
      delete routeParams['tabId'];
      await render();
      expect(logger.error).toHaveBeenCalled();
    });
  });

  describe('choosing a calendar', () => {
    it('offers installed and built-in calendars, and installs on use', async () => {
      await render(config({ timeSystemId: '', events: [], eras: [] }));
      expect(query('timeline-canvas')).toBeNull();
      const installedChoice = get(
        `timeline-setup-system-${YEARS.id}`
      ) as HTMLInputElement;
      expect(installedChoice.checked).toBe(true);
      get('timeline-setup-system-centuries').click();
      await settle();
      await click('timeline-setup-commit');
      expect(library.installTemplate).toHaveBeenCalledWith('centuries');
      expect(service.activeConfig()?.timeSystemId).toBe('centuries');
      expect(get('timeline-empty')).toBeTruthy();
    });

    it('uses an installed calendar without installing it again', async () => {
      await render(config({ timeSystemId: '', events: [], eras: [] }));
      await click('timeline-setup-commit');
      expect(library.installTemplate).not.toHaveBeenCalled();
      expect(service.activeConfig()?.timeSystemId).toBe(YEARS.id);
    });

    it('links to the settings to design one', async () => {
      await render(config({ timeSystemId: '' }));
      await click('timeline-setup-manage');
      expect(router.navigate).toHaveBeenCalledWith(
        ['/project', 'ann', 'book', 'settings'],
        { queryParams: { section: 'time-systems' } }
      );
    });

    it('asks again when the calendar was removed from the project', async () => {
      await render(config({ timeSystemId: 'gone' }));
      expect(query('timeline-setup')).toBeTruthy();
    });
  });

  describe('selecting', () => {
    it('shows details of the clicked event', async () => {
      await render();
      await click('timeline-event-war');
      const card = get('timeline-item-card');
      expect(card.textContent).toContain('War');
      expect(card.textContent).toContain('Track b');
      expect(card.textContent).toContain('It was long.');
      expect(presence.setSelection).toHaveBeenCalledWith({
        kind: 'timeline',
        elementId: 'time',
        start: 130,
        end: 149,
      });
      await click('timeline-item-card-open-element');
      expect(navigation.openElement).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'hero' })
      );
      await click('timeline-item-card-close');
      expect(query('timeline-item-card')).toBeNull();
    });

    it('closes the details on a click elsewhere', async () => {
      await render();
      await click('timeline-era-header-chip-old');
      expect(query('timeline-item-card')).toBeTruthy();
      await drag(get('timeline-lanes'), 400, 400);
      expect(query('timeline-item-card')).toBeNull();
    });

    it('zooms to an item, duplicates and deletes it', async () => {
      await render();
      await click('timeline-event-war');
      await click('timeline-item-card-zoom');
      expect(ticks().start).toBeGreaterThan(100);

      await click('timeline-event-war');
      await click('timeline-item-card-duplicate');
      const copy = service.activeConfig()?.events.at(-1);
      expect(copy).toMatchObject({ title: 'War (copy)', trackId: 'b' });
      expect(copy?.id).not.toBe('war');

      await click('timeline-event-war');
      await click('timeline-item-card-delete');
      expect(query('timeline-event-war')).toBeNull();
      await click('timeline-undo');
      expect(query('timeline-event-war')).toBeTruthy();
      await click('timeline-redo');
      expect(query('timeline-event-war')).toBeNull();
    });

    it('makes the copy of an auto-built event an ordinary one', async () => {
      await render(
        config({
          events: [
            {
              id: 'auto',
              trackId: 'a',
              title: 'Auto',
              start: year(1),
              source: 'auto',
              sourceFieldKey: 'born',
            },
          ],
        })
      );
      await click('timeline-event-auto');
      await click('timeline-item-card-duplicate');
      const copy = service.activeConfig()?.events.at(-1);
      expect(copy?.source).toBeUndefined();
      expect(copy?.sourceFieldKey).toBeUndefined();
    });

    it('deletes an era', async () => {
      await render();
      await click('timeline-era-header-chip-old');
      await click('timeline-item-card-delete');
      expect(service.activeConfig()?.eras).toEqual([]);
    });

    it('jumps to something picked from the list', async () => {
      await render(
        config({
          events: [
            { id: 'born', trackId: 'a', title: 'Born', start: year(100) },
            { id: 'far', trackId: 'a', title: 'Far', start: year(5000) },
          ],
        })
      );
      get('timeline-event-born').click();
      await settle();
      await click('timeline-item-card-zoom');
      expect(ticks().end).toBeLessThan(5000);
      await click('timeline-list-toggle');
      await click('timeline-list-item-far');
      expect(ticks().start).toBeLessThan(5000);
      expect(ticks().end).toBeGreaterThan(5000);
      expect(get('timeline-item-card').textContent).toContain('Far');
      await click('timeline-list-close');
      expect(query('timeline-list')).toBeNull();
    });

    it('scrolls the tracks to something picked from the list', async () => {
      const tracks = Array.from({ length: 30 }, (_, i) => ({
        id: `t${i}`,
        name: `Track ${i}`,
        color: '#123456',
        visible: true,
        order: i,
      }));
      await render(
        config({
          tracks,
          events: [
            { id: 'top', trackId: 't0', title: 'Top', start: year(100) },
            { id: 'low', trackId: 't29', title: 'Low', start: year(120) },
          ],
        })
      );
      const scroller = get('timeline-tracks-scroll');
      scroller.style.height = '200px';
      scroller.style.overflow = 'auto';
      get('timeline-lanes').style.height = '1488px';
      await click('timeline-list-toggle');
      await click('timeline-list-item-low');
      const lowest = scroller.scrollTop;
      expect(lowest).toBeGreaterThan(0);
      await click('timeline-list-item-top');
      expect(scroller.scrollTop).toBe(0);
    });

    it('scrolls overlapping eras to one picked from the list', async () => {
      await render(
        config({
          eras: Array.from({ length: 12 }, (_, i) => ({
            id: `e${i}`,
            name: `Era ${i}`,
            start: year(100 + i),
            end: year(200),
            color: '#123456',
          })),
        })
      );
      const eras = get('timeline-eras');
      const rows = eras.firstElementChild as HTMLElement;
      const height = Number.parseInt(rows.style.height, 10);
      expect(height).toBeGreaterThan(200);
      Object.defineProperty(eras, 'clientHeight', { value: 60 });
      await click('timeline-list-toggle');
      await click('timeline-list-item-e11');
      expect(eras.scrollTop).toBe(height - 60);
      await click('timeline-list-item-e0');
      expect(eras.scrollTop).toBe(0);
    });

    it('gets the list out of the way on a phone', async () => {
      narrow = true;
      await render();
      await click('timeline-list-toggle');
      await click('timeline-list-item-war');
      expect(query('timeline-list')).toBeNull();
      expect(query('timeline-item-card')).toBeTruthy();
    });
  });

  describe('dragging', () => {
    /** How far to drag for a number of years. */
    const px = (years: number) =>
      years * fixture.componentInstance['view']().scale;

    it('moves an event, without counting as a click', async () => {
      await render();
      const target = get('timeline-event-born');
      await drag(target, 100, 100 + px(10));
      target.click();
      await settle();
      expect(event('born').start.units).toEqual(['110']);
      expect(query('timeline-item-card')).toBeNull();
    });

    it('shows the date on the way', async () => {
      await render();
      const target = get('timeline-event-born');
      target.dispatchEvent(pointer('pointerdown', 100));
      target.dispatchEvent(pointer('pointermove', 100 + px(20)));
      await settle();
      expect(get('timeline-drag-date').textContent).toContain('120');
      await key(get('timeline-canvas'), 'Escape');
      expect(query('timeline-drag-date')).toBeNull();
      expect(event('born').start.units).toEqual(['100']);
    });

    it('moves an event to the track it is dropped on', async () => {
      await render();
      // Tracks are 48px high here.
      await drag(get('timeline-event-born'), 100, 100, 70);
      expect(event('born').trackId).toBe('b');
      expect(event('born').start.units).toEqual(['100']);
    });

    it('keeps the date when the hand slips on the way to a track', async () => {
      await render();
      await drag(get('timeline-event-born'), 100, 112, 70);
      expect(event('born').trackId).toBe('b');
      expect(event('born').start.units).toEqual(['100']);
    });

    it('keeps the date when an event is let go beside the tracks', async () => {
      await render();
      await drag(get('timeline-event-born'), 100, 103, 900);
      await drag(get('timeline-event-born'), 100, 97, -40);
      await drag(get('timeline-event-born'), 100, 101, 5);
      expect(event('born').trackId).toBe('a');
      expect(event('born').start.units).toEqual(['100']);
    });

    it('keeps the date when an event goes back to its own track', async () => {
      await render();
      const target = get('timeline-event-born');
      target.dispatchEvent(pointer('pointerdown', 100));
      target.dispatchEvent(pointer('pointermove', 110, 70));
      await settle();
      target.dispatchEvent(pointer('pointermove', 112, 0));
      await settle();
      target.dispatchEvent(pointer('pointerup', 112, 0));
      await settle();
      expect(event('born').trackId).toBe('a');
      expect(event('born').start.units).toEqual(['100']);
    });

    it('changes the track and the date in one go', async () => {
      await render();
      const dx = Math.max(60, px(10));
      await drag(get('timeline-event-born'), 100, 100 + dx, 70);
      expect(event('born').trackId).toBe('b');
      expect(Number(event('born').start.units[0])).toBeGreaterThan(100);
    });

    it('keeps the view while others edit, once something is dragged', async () => {
      await render();
      const before = ticks();
      const target = get('timeline-event-born');
      target.dispatchEvent(pointer('pointerdown', 100));
      target.dispatchEvent(pointer('pointermove', 100 + px(20)));
      service.addEvent({ trackId: 'b', title: 'Far', start: year(9000) });
      await settle();
      expect(ticks()).toEqual(before);
    });

    it('resizes a range from either end, never inside out', async () => {
      await render();
      await drag(get('timeline-event-handle-end-war'), 100, 100 + px(10));
      expect(event('war')).toMatchObject({
        start: { units: ['130'] },
        end: { units: ['159'] },
      });
      await drag(get('timeline-event-handle-start-war'), 100, 100 + px(900));
      expect(Number(event('war').start.units[0])).toBeLessThanOrEqual(159);
      expect(event('war').end?.units).toEqual(['159']);
    });

    it('moves and resizes eras by their header', async () => {
      await render();
      await drag(get('timeline-era-header-chip-old'), 100, 100 + px(10));
      expect(service.activeConfig()?.eras[0]).toMatchObject({
        start: { units: ['100'] },
        end: { units: ['129'] },
      });
      await drag(get('timeline-era-header-handle-end-old'), 100, 100 + px(10));
      expect(service.activeConfig()?.eras[0].end.units).toEqual(['139']);
    });

    it('drags to exact dates with Alt', async () => {
      await render(
        config({
          events: [
            { id: 'x', trackId: 'a', title: 'X', start: year(1) },
            { id: 'y', trackId: 'a', title: 'Y', start: year(90000) },
          ],
          eras: [],
        })
      );
      await drag(get('timeline-event-x'), 100, 100 + px(1234), 0, {
        altKey: true,
      });
      expect(event('x').start.units).toEqual(['1235']);
    });

    it("stops at the calendar's first year", async () => {
      await render(
        config({
          events: [{ id: 'x', trackId: 'a', title: 'X', start: year(3) }],
          eras: [],
        })
      );
      await drag(get('timeline-event-x'), 100, 100 - px(50), 0, {
        altKey: true,
      });
      const first = Number(event('x').start.units[0]);
      expect(first).toBeLessThan(3);
      expect(first).toBeGreaterThanOrEqual(0);
      expect(query('timeline-event-x')).toBeTruthy();
      get('timeline-lanes').dispatchEvent(
        pointer('pointermove', 0, 0, { buttons: 0 })
      );
      await settle();
      expect(get('timeline-hover-date').textContent).toMatch(/\d+/);
    });

    it('pans when the background is dragged', async () => {
      await render();
      const before = ticks();
      await drag(get('timeline-lanes'), 400, 400 - px(20));
      expect(ticks().start - before.start).toBeGreaterThanOrEqual(19);
      expect(ticks().start - before.start).toBeLessThanOrEqual(21);
    });

    it('ignores other buttons and small movements', async () => {
      await render();
      const before = ticks();
      await drag(get('timeline-lanes'), 400, 200, 0, { button: 2 });
      await drag(get('timeline-event-born'), 100, 102);
      expect(ticks()).toEqual(before);
      expect(event('born').start.units).toEqual(['100']);
    });

    it('stops when the button was released elsewhere', async () => {
      await render();
      const before = ticks();
      get('timeline-lanes').dispatchEvent(pointer('pointerdown', 400));
      get('timeline-lanes').dispatchEvent(
        pointer('pointermove', 100, 0, { buttons: 0 })
      );
      await settle();
      expect(ticks()).toEqual(before);
    });

    it('pans on touch over an event, and drags it once selected', async () => {
      await render();
      const touch = { pointerType: 'touch' };
      const before = ticks();
      await drag(get('timeline-event-born'), 100, 100 + px(10), 0, touch);
      expect(event('born').start.units).toEqual(['100']);
      expect(ticks().start).toBeLessThan(before.start);
      // The press is forgotten a moment later, once its click has passed.
      await new Promise(resolve => setTimeout(resolve));
      await click('timeline-event-born');
      await drag(get('timeline-event-born'), 100, 100 + px(10), 0, touch);
      expect(event('born').start.units).toEqual(['110']);
    });

    it('zooms with two fingers', async () => {
      await render();
      const before = ticks();
      const lanes = get('timeline-lanes');
      const finger = (id: number) => ({ pointerId: id, pointerType: 'touch' });
      lanes.dispatchEvent(pointer('pointerdown', 300, 0, finger(1)));
      lanes.dispatchEvent(pointer('pointerdown', 400, 0, finger(2)));
      lanes.dispatchEvent(pointer('pointermove', 600, 0, finger(2)));
      lanes.dispatchEvent(pointer('pointerup', 600, 0, finger(2)));
      lanes.dispatchEvent(pointer('pointercancel', 300, 0, finger(1)));
      await settle();
      expect(ticks().end - ticks().start).toBeLessThan(
        (before.end - before.start) / 2
      );
    });

    it('does not jump when a second finger joins one that moved', async () => {
      await render();
      const lanes = get('timeline-lanes');
      const finger = (id: number) => ({ pointerId: id, pointerType: 'touch' });
      lanes.dispatchEvent(pointer('pointerdown', 100, 0, finger(1)));
      lanes.dispatchEvent(pointer('pointermove', 200, 0, finger(1)));
      lanes.dispatchEvent(pointer('pointerdown', 400, 0, finger(2)));
      await settle();
      const before = ticks();
      lanes.dispatchEvent(pointer('pointermove', 201, 0, finger(1)));
      await settle();
      const width = before.end - before.start;
      expect(Math.abs(ticks().end - ticks().start - width)).toBeLessThan(
        width * 0.05
      );
      lanes.dispatchEvent(pointer('pointercancel', 201, 0, finger(1)));
      lanes.dispatchEvent(pointer('pointercancel', 400, 0, finger(2)));
    });

    it('moves the view with the overview strip', async () => {
      await render();
      await click('timeline-zoom-in');
      const before = ticks();
      host
        .querySelector('app-timeline-overview .strip')
        ?.dispatchEvent(pointer('pointerdown', 10));
      await settle();
      expect(ticks().start).toBeLessThan(before.start);
    });

    it('shows the date under the pointer', async () => {
      await render();
      get('timeline-lanes').dispatchEvent(
        pointer('pointermove', 400, 0, { buttons: 0 })
      );
      await settle();
      expect(get('timeline-hover-date').textContent).toMatch(/\d+/);
      get('timeline-canvas').dispatchEvent(new PointerEvent('pointerleave'));
      await settle();
      expect(query('timeline-hover-date')).toBeNull();
    });
  });

  describe('wheel', () => {
    async function wheel(
      init: WheelEventInit,
      target = 'timeline-tracks-scroll'
    ): Promise<boolean> {
      const wheelEvent = new WheelEvent('wheel', {
        cancelable: true,
        bubbles: true,
        clientX: 400,
        ...init,
      });
      get(target).dispatchEvent(wheelEvent);
      await settle();
      return wheelEvent.defaultPrevented;
    }

    it('zooms with Ctrl and pans otherwise', async () => {
      await render();
      const before = ticks();
      expect(await wheel({ deltaY: -100, ctrlKey: true })).toBe(true);
      const zoomed = ticks();
      expect(zoomed.end - zoomed.start).toBeLessThan(before.end - before.start);
      await wheel({ deltaY: 100 });
      expect(ticks().start).toBeGreaterThan(zoomed.start);
      await wheel({ deltaX: -3, deltaMode: WheelEvent.DOM_DELTA_LINE });
      await wheel({ deltaY: -1, deltaMode: WheelEvent.DOM_DELTA_PAGE });
      expect(ticks().start).toBeLessThan(zoomed.start);
    });

    it('leaves scrolling to the browser when the tracks overflow', async () => {
      await render();
      const scroller = get('timeline-tracks-scroll');
      Object.defineProperty(scroller, 'scrollHeight', { value: 900 });
      Object.defineProperty(scroller, 'clientHeight', { value: 300 });
      const before = ticks();
      expect(await wheel({ deltaY: 100 })).toBe(false);
      expect(ticks()).toEqual(before);
      expect(await wheel({ deltaY: 100, shiftKey: true })).toBe(true);
      expect(ticks().start).toBeGreaterThan(before.start);
    });

    it('leaves scrolling to the browser over eras that overflow', async () => {
      await render();
      const eras = get('timeline-eras');
      Object.defineProperty(eras, 'scrollHeight', { value: 200 });
      Object.defineProperty(eras, 'clientHeight', { value: 60 });
      const before = ticks();
      expect(await wheel({ deltaY: 100 }, 'timeline-eras')).toBe(false);
      expect(ticks()).toEqual(before);
      expect(await wheel({ deltaY: 100 })).toBe(true);
      expect(ticks().start).toBeGreaterThan(before.start);
    });
  });

  describe('keyboard', () => {
    it('pans, zooms and fits', async () => {
      await render();
      const canvas = get('timeline-keys');
      const opened = ticks();
      await key(canvas, 'ArrowRight');
      expect(ticks().start).toBeGreaterThan(opened.start);
      await key(canvas, 'ArrowLeft');
      await key(canvas, '+');
      expect(ticks().end - ticks().start).toBeLessThan(
        opened.end - opened.start
      );
      await key(canvas, '-');
      await key(canvas, '0');
      expect(ticks()).toEqual(opened);
      await key(canvas, '+');
      await click('timeline-keys');
      expect(ticks()).toEqual(opened);
    });

    it('moves between events in order of date', async () => {
      await render();
      document.body.append(host);
      get('timeline-event-born').focus();
      await key(get('timeline-event-born'), 'ArrowRight');
      expect(document.activeElement).toBe(get('timeline-event-war'));
      await key(get('timeline-event-war'), 'ArrowRight');
      expect(document.activeElement).toBe(get('timeline-event-war'));
      await key(get('timeline-event-war'), 'ArrowLeft');
      expect(document.activeElement).toBe(get('timeline-event-born'));
    });

    it('deletes with Delete, and undoes and redoes', async () => {
      await render();
      document.body.append(host);
      const canvas = get('timeline-keys');
      await key(get('timeline-event-born'), 'Delete');
      expect(query('timeline-event-born')).toBeNull();
      expect(document.activeElement).toBe(canvas);
      await key(canvas, 'z', { ctrlKey: true });
      expect(query('timeline-event-born')).toBeTruthy();
      await key(canvas, 'Z', { metaKey: true, shiftKey: true });
      expect(query('timeline-event-born')).toBeNull();
      await key(canvas, 'z', { ctrlKey: true });
      await key(canvas, 'y', { ctrlKey: true });
      expect(query('timeline-event-born')).toBeNull();
    });

    it('leaves typing in the list alone', async () => {
      await render();
      await click('timeline-list-toggle');
      const before = ticks();
      await key(get('timeline-list-search'), 'ArrowRight');
      await key(get('timeline-list-search'), '0');
      expect(ticks()).toEqual(before);
    });

    it('closes the details with Escape', async () => {
      await render();
      await click('timeline-event-born');
      await key(get('timeline-event-born'), 'Escape');
      expect(query('timeline-item-card')).toBeNull();
    });
  });

  describe('adding and editing', () => {
    const dialogData = () =>
      (dialog.open.mock.lastCall as [unknown, { data: unknown }])[1].data;

    it('adds an event at the date shown', async () => {
      await render();
      dialogResult = {
        kind: 'save',
        event: { id: '', trackId: 'a', title: 'New', start: year(125) },
      };
      await click('timeline-add-event');
      const data = dialogData() as TimelineEventDialogData;
      const start = Number(data.defaultStart?.units[0]);
      expect(start).toBeGreaterThan(ticks().start);
      expect(start).toBeLessThan(ticks().end);
      const added = service.activeConfig()?.events.at(-1);
      expect(added).toMatchObject({ title: 'New' });
      expect(added?.id).not.toBe('');
    });

    it('adds where the track was double-clicked', async () => {
      await render();
      get('timeline-lanes').dispatchEvent(
        new MouseEvent('dblclick', { clientX: 400, clientY: 70, bubbles: true })
      );
      await settle();
      const data = dialogData() as TimelineEventDialogData;
      expect(data.defaultTrackId).toBe('b');
      expect(service.activeConfig()?.events).toHaveLength(2);
    });

    it('goes to a new event that is out of view', async () => {
      await render();
      dialogResult = {
        kind: 'save',
        event: { id: '', trackId: 'a', title: 'Far', start: year(9000) },
      };
      await click('timeline-add-event');
      expect(ticks().start).toBeLessThan(9000);
      expect(ticks().end).toBeGreaterThan(9000);
    });

    it('edits an event from its details, clearing what was cleared', async () => {
      await render();
      dialogResult = {
        kind: 'save',
        event: { id: 'war', trackId: 'a', title: 'Truce', start: year(131) },
      };
      await click('timeline-event-war');
      await click('timeline-item-card-edit');
      expect(dialogData()).toMatchObject({ readOnly: false });
      expect(event('war')).toMatchObject({ title: 'Truce', trackId: 'a' });
      expect(event('war').end).toBeUndefined();
      expect(event('war').linkedElementId).toBeUndefined();
    });

    it('goes along when an event is given a date out of view', async () => {
      await render();
      document.body.append(host);
      dialogResult = {
        kind: 'save',
        event: { id: 'born', trackId: 'a', title: 'Born', start: year(5000) },
      };
      await click('timeline-event-born');
      await click('timeline-item-card-edit');
      expect(document.activeElement).toBe(get('timeline-event-born'));
      await key(get('timeline-event-born'), 'z', { ctrlKey: true });
      expect(event('born').start.units).toEqual(['100']);
    });

    it('takes the focus to an event it glides to', async () => {
      vi.stubGlobal('matchMedia', () => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }));
      await render();
      document.body.append(host);
      dialogResult = {
        kind: 'save',
        event: { id: 'born', trackId: 'a', title: 'Born', start: year(5000) },
      };
      await click('timeline-event-born');
      await click('timeline-item-card-edit');
      expect(document.activeElement).toBe(get('timeline-keys'));
      await vi.waitFor(async () => {
        await settle();
        expect(document.activeElement).toBe(get('timeline-event-born'));
      });
    });

    it('leaves the keyboard on what was edited', async () => {
      await render();
      document.body.append(host);
      for (const [button, item] of [
        ['timeline-event-war', 'war'],
        ['timeline-era-header-chip-old', 'old'],
      ]) {
        await click(button);
        await click('timeline-item-card-edit');
        expect((document.activeElement as HTMLElement).dataset['item']).toBe(
          item
        );
      }
      const before = fixture.componentInstance['view']().scale;
      for (let i = 0; i < 6; i++) {
        await key(document.activeElement as HTMLElement, '+');
      }
      expect(fixture.componentInstance['view']().scale).toBeGreaterThan(before);
      expect((document.activeElement as HTMLElement).dataset['item']).toBe(
        'old'
      );
      dialogResult = { kind: 'delete', eventId: 'war' };
      await click('timeline-fit');
      await click('timeline-event-war');
      await click('timeline-item-card-edit');
      expect(document.activeElement).toBe(get('timeline-keys'));
      await key(get('timeline-keys'), 'z', { ctrlKey: true });
      expect(query('timeline-event-war')).toBeTruthy();
    });

    it('opens the editor on a double click, and deletes from it', async () => {
      await render();
      dialogResult = { kind: 'delete', eventId: 'born' };
      get('timeline-event-born').dispatchEvent(
        new MouseEvent('dblclick', { bubbles: true })
      );
      await settle();
      expect(dialog.open).toHaveBeenCalledExactlyOnceWith(
        TimelineEventDialogComponent,
        expect.objectContaining({ disableClose: true })
      );
      expect(query('timeline-event-born')).toBeNull();
    });

    it('adds an era over the middle of the view', async () => {
      await render(config({ events: [], eras: [] }));
      dialogResult = {
        kind: 'save',
        era: {
          id: '',
          name: 'New era',
          start: year(1),
          end: year(5),
          color: '#123456',
        },
      };
      await click('timeline-add-era');
      expect(dialog.open).toHaveBeenCalledWith(
        TimelineEraDialogComponent,
        expect.objectContaining({ disableClose: true })
      );
      const data = dialogData() as TimelineEraDialogData;
      expect(data).toMatchObject({ username: 'ann', slug: 'book', era: null });
      expect(Number(data.defaultStart?.units[0])).toBeLessThan(
        Number(data.defaultEnd?.units[0])
      );
      expect(service.activeConfig()?.eras[0].name).toBe('New era');
    });

    it('edits and deletes eras', async () => {
      await render();
      dialogResult = {
        kind: 'save',
        era: {
          id: 'old',
          name: 'Older',
          start: year(80),
          end: year(119),
          color: '#8844ee',
        },
      };
      await click('timeline-era-header-chip-old');
      await click('timeline-item-card-edit');
      expect(get('timeline-era-label-old').textContent).toContain('Older');
      dialogResult = { kind: 'delete', eraId: 'old' };
      await click('timeline-era-header-chip-old');
      await click('timeline-item-card-edit');
      expect(service.activeConfig()?.eras).toEqual([]);
    });

    it('changes nothing when a dialog is dismissed', async () => {
      await render();
      const before = service.activeConfig();
      await click('timeline-add-event');
      await click('timeline-add-era');
      await click('timeline-event-war');
      await click('timeline-item-card-edit');
      expect(service.activeConfig()).toBe(before);
    });
  });

  describe('tracks', () => {
    async function menu(id: string, item: string): Promise<void> {
      await click(`timeline-track-menu-${id}`);
      await clickMenu(item);
    }
    const order = () =>
      Array.from(
        host.querySelectorAll('[data-testid^="timeline-track-label-"]')
      ).map(label => label.textContent?.trim());

    it('adds one with a suggested name', async () => {
      await render();
      gateway.openRenameDialog.mockResolvedValueOnce(' Villains ');
      await click('timeline-add-track');
      expect(gateway.openRenameDialog).toHaveBeenCalledWith(
        expect.objectContaining({ currentName: 'Track 3' })
      );
      expect(order()).toEqual(['Track a', 'Track b', 'Villains']);
      gateway.openRenameDialog.mockResolvedValueOnce('  ');
      await click('timeline-add-track');
      expect(order()).toHaveLength(3);
    });

    it('renames on a click on the name', async () => {
      await render();
      gateway.openRenameDialog.mockResolvedValueOnce('Heroes');
      await click('timeline-track-label-a');
      expect(order()).toEqual(['Heroes', 'Track b']);
      gateway.openRenameDialog.mockResolvedValueOnce(null);
      await click('timeline-track-label-a');
      expect(order()).toEqual(['Heroes', 'Track b']);
    });

    it('moves a track', async () => {
      await render();
      await menu('a', 'timeline-track-down');
      expect(order()).toEqual(['Track b', 'Track a']);
      await menu('a', 'timeline-track-up');
      expect(order()).toEqual(['Track a', 'Track b']);
    });

    it('hides a track and its events, and shows it again', async () => {
      await render();
      await menu('a', 'timeline-track-toggle');
      expect(query('timeline-event-born')).toBeNull();
      expect(order()).toContain('Track a');
      await click('timeline-track-show-a');
      expect(query('timeline-event-born')).toBeTruthy();
    });

    it('colours a track', async () => {
      await render();
      dialogResult = undefined;
      await menu('a', 'timeline-track-color');
      const before = service.activeConfig()?.tracks[0].color;
      expect(before).toContain('--timeline-color-1');
      dialogResult = '#123456';
      await menu('a', 'timeline-track-color');
      expect(service.activeConfig()?.tracks[0].color).toBe('#123456');
    });

    it('asks before deleting a track with events', async () => {
      await render();
      gateway.openConfirmationDialog.mockResolvedValueOnce(false);
      await menu('a', 'timeline-track-delete');
      expect(order()).toHaveLength(2);
      gateway.openConfirmationDialog.mockResolvedValueOnce(true);
      await menu('a', 'timeline-track-delete');
      expect(order()).toEqual(['Track b']);
      expect(service.activeConfig()?.events.map(e => e.id)).toEqual(['war']);
    });

    it('deletes an empty track right away', async () => {
      await render(config({ events: [] }));
      await menu('b', 'timeline-track-delete');
      expect(gateway.openConfirmationDialog).not.toHaveBeenCalled();
      expect(order()).toEqual(['Track a']);
    });

    it('adds an event to a track', async () => {
      await render();
      await menu('b', 'timeline-track-add-event');
      expect(dialog.open).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          data: expect.objectContaining({ defaultTrackId: 'b' }),
        })
      );
    });
  });

  describe('auto-build', () => {
    const candidate: AutoBuildCandidate = {
      elementId: 'hero',
      elementName: 'Hero',
      fieldKey: 'born',
      fieldLabel: 'Born',
      rawValue: '100',
      timePoint: year(100),
      alreadyOnTimeline: false,
    };

    it('adds the chosen dates', async () => {
      await render(config({ events: [], eras: [] }));
      vi.spyOn(service, 'scanAutoBuildCandidates').mockResolvedValue([
        candidate,
      ]);
      dialogResult = { kind: 'build', selected: [candidate] };
      await click('timeline-empty-auto-build');
      expect(service.activeConfig()?.events[0]).toMatchObject({
        source: 'auto',
        linkedElementId: 'hero',
      });
    });

    it('does nothing when cancelled or when there is nothing to scan', async () => {
      await render();
      const before = service.activeConfig();
      const scan = vi
        .spyOn(service, 'scanAutoBuildCandidates')
        .mockResolvedValueOnce([candidate]);
      await click('timeline-auto-build');
      scan.mockResolvedValueOnce(null);
      await click('timeline-auto-build');
      expect(dialog.open).toHaveBeenCalledTimes(1);
      expect(service.activeConfig()).toBe(before);
    });

    it('logs a failed scan and can be tried again', async () => {
      await render();
      vi.spyOn(service, 'scanAutoBuildCandidates').mockRejectedValue(
        new Error('no')
      );
      await click('timeline-auto-build');
      expect(logger.error).toHaveBeenCalled();
      expect((get('timeline-auto-build') as HTMLButtonElement).disabled).toBe(
        false
      );
    });
  });

  it('can be read but not changed without write access', async () => {
    canWrite.set(false);
    await render();
    for (const id of [
      'timeline-add-event',
      'timeline-undo',
      'timeline-add-track',
      'timeline-track-menu-a',
      'timeline-event-handle-end-war',
    ]) {
      expect(query(id)).toBeNull();
    }
    const saved = elements()[0].metadata;
    await drag(get('timeline-event-born'), 100, 300);
    await key(get('timeline-event-born'), 'Delete');
    get('timeline-lanes').dispatchEvent(new MouseEvent('dblclick'));
    await settle();
    expect(dialog.open).not.toHaveBeenCalled();
    expect(elements()[0].metadata).toBe(saved);
    // Forget the drag, whose click would have been ignored.
    await new Promise(resolve => setTimeout(resolve));
    await click('timeline-fit');
    await click('timeline-event-born');
    expect(query('timeline-item-card')).toBeTruthy();
    expect(query('timeline-item-card-edit')).toBeNull();
    expect(TIMELINE_CONFIG_META_KEY in (saved ?? {})).toBe(true);
  });
});
