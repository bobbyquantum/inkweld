import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { GREGORIAN_SYSTEM } from '@models/time-system';
import { beforeEach, describe, expect, it } from 'vitest';

import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import type { StoryTimeline } from '../story-timelines.service';
import { TimePointTimelineComponent } from './time-point-timeline.component';

const at = (...units: string[]) => ({ systemId: 'gregorian', units });

const main: StoryTimeline = {
  id: 'main',
  name: 'Main',
  systemId: 'gregorian',
  tracks: [{ id: 't', name: 'T', color: 'red', order: 0, visible: true }],
  events: [
    { id: 'birth', title: 'Birth', trackId: 't', start: at('1900', '3', '4') },
    {
      id: 'war',
      title: 'War',
      trackId: 't',
      start: at('1950', '1', '1'),
      end: at('1955', '1', '1'),
    },
  ],
  eras: [
    {
      id: 'era',
      name: 'Old days',
      color: 'blue',
      start: at('1900', '1', '1'),
      end: at('1930', '1', '1'),
    },
  ],
};
const second: StoryTimeline = {
  ...main,
  id: 'second',
  name: 'Second',
  eras: [],
  events: [
    { id: 'later', title: 'Later', trackId: 't', start: at('2100', '1', '1') },
  ],
};

describe('TimePointTimelineComponent', () => {
  let fixture: ComponentFixture<TimePointTimelineComponent>;
  let picked: string[][];

  const el = (id: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      `[data-testid="date-timeline-${id}"]`
    );
  const pointer = async (
    type: string,
    x: number,
    init: MouseEventInit = {}
  ) => {
    const event = new MouseEvent(type, {
      clientX: x,
      bubbles: true,
      cancelable: true,
      detail: type === 'click' ? 1 : 0,
      ...init,
    });
    Object.assign(event, { pointerId: 1, pointerType: 'mouse' });
    el('surface')!.dispatchEvent(event);
    await fixture.whenStable();
  };
  const press = async (key: string) => {
    el('surface')!.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    );
    await fixture.whenStable();
  };
  /** What Enter does on a button. */
  const pick = async () => {
    el('surface')!.click();
    await fixture.whenStable();
  };
  const left = (id: string) => Number.parseFloat(el(id)!.style.left);
  const readout = () => el('readout')!.textContent.trim();

  async function setup(inputs: Record<string, unknown> = {}) {
    fixture = TestBed.createComponent(TimePointTimelineComponent);
    fixture.componentRef.setInput('system', GREGORIAN_SYSTEM);
    fixture.componentRef.setInput('timelines', [main]);
    for (const [name, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(name, value);
    }
    picked = [];
    fixture.componentInstance.picked.subscribe(units => picked.push(units));
    await fixture.whenStable();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), TimePointTimelineComponent],
      providers: [provideZonelessChangeDetection()],
    });
  });

  it('shows the events, eras and the current date', async () => {
    await setup({ value: at('1950', '1', '1') });
    expect(el('event-birth')).not.toBeNull();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('.era')!.textContent
    ).toContain('Old days');
    expect(left('marker')).toBeCloseTo(left('event-war'), 0);
  });

  it('moves to a date outside the story', async () => {
    await setup({ value: at('2500', '1', '1') });
    expect(left('marker')).toBeCloseTo(280, 0);
  });

  it("uses an event's own date", async () => {
    await setup();
    el('event-birth')!.click();
    expect(picked).toEqual([['1900', '3', '4']]);
  });

  it('brings the start of an event into view when it is picked', async () => {
    await setup();
    fixture.componentInstance['view'].update(view => ({
      ...view,
      offset: view.offset - left('event-war') - 20,
    }));
    await fixture.whenStable();
    expect(left('event-war')).toBeLessThan(0);
    el('event-war')!.click();
    await fixture.whenStable();
    expect(picked).toEqual([['1950', '1', '1']]);
    expect(left('event-war')).toBeCloseTo(280, 0);
  });

  it("offers no date before the calendar's first", async () => {
    await setup({
      timelines: [
        {
          ...main,
          eras: [],
          events: [
            { id: 'a', title: 'A', trackId: 't', start: at('1', '1', '1') },
          ],
        },
      ],
    });
    await pointer('pointermove', 5);
    expect(readout()).toBe('1-Jan-1');
    await pointer('click', 5);
    expect(picked).toEqual([['1', '1', '1']]);
  });

  it('picks the date named under the pointer', async () => {
    await setup();
    const x = left('event-war') + 1;
    await pointer('pointermove', x);
    expect(readout()).toMatch(/^19(49|50)-Jan-1$/);
    await pointer('click', x);
    expect(picked).toHaveLength(1);
    expect(readout()).toBe(`${picked[0][0]}-Jan-1`);
    await pointer('pointerleave', x);
    expect(readout()).toContain('Click the timeline');
  });

  it('pans by dragging without picking', async () => {
    await setup();
    const before = left('event-war');
    await pointer('pointerdown', 100);
    await pointer('pointermove', 102, { buttons: 1 });
    expect(left('event-war')).toBeCloseTo(before);
    await pointer('pointermove', 150, { buttons: 1 });
    // The browser sends the click in the same task as the release.
    await Promise.all([pointer('pointerup', 150), pointer('click', 150)]);
    expect(left('event-war')).toBeCloseTo(before + 50);
    expect(picked).toEqual([]);

    // A drag that ends without a click must not swallow the next one.
    await pointer('pointerdown', 150);
    await pointer('pointermove', 100, { buttons: 1 });
    await pointer('pointerup', 100);
    await new Promise(resolve => setTimeout(resolve));
    el('event-war')!.click();
    expect(picked).toEqual([['1950', '1', '1']]);
  });

  it('forgets a press released elsewhere', async () => {
    await setup();
    const before = left('event-war');
    await pointer('pointerdown', 100);
    await pointer('pointermove', 200, { buttons: 0 });
    await pointer('pointermove', 300, { buttons: 1 });
    expect(left('event-war')).toBeCloseTo(before);
  });

  it('zooms with the buttons and ctrl+wheel, and pans with the wheel', async () => {
    await setup();
    const gap = () => left('event-war') - left('event-birth');
    const start = gap();
    el('zoom-in')!.click();
    await fixture.whenStable();
    el('zoom-out')!.click();
    await fixture.whenStable();
    expect(gap()).toBeCloseTo(start, 0);

    const wheel = async (init: WheelEventInit) => {
      el('area')!.dispatchEvent(
        new WheelEvent('wheel', { cancelable: true, ...init })
      );
      await fixture.whenStable();
    };
    await wheel({ deltaY: 30, ctrlKey: true });
    expect(gap()).toBeLessThan(start);
    const before = left('event-war');
    await wheel({ deltaY: 20 });
    expect(left('event-war')).toBeCloseTo(before - 20);
  });

  it('keeps its place while someone else edits the timeline', async () => {
    await setup();
    el('zoom-out')!.click();
    await fixture.whenStable();
    const before = left('event-war');
    const added = { ...main.events[0], id: 'new', start: at('2050', '1', '1') };
    fixture.componentRef.setInput('timelines', [
      { ...main, events: [...main.events, added] },
    ]);
    await fixture.whenStable();
    expect(left('event-war')).toBe(before);
  });

  it('keeps its height while zooming', async () => {
    const events = Array.from({ length: 8 }, (_, i) => ({
      id: `e${i}`,
      title: `Event ${i}`,
      trackId: 't',
      start: at(String(1900 + i * 10), '1', '1'),
    }));
    await setup({ timelines: [{ ...main, events }] });
    const height = () =>
      (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
        '.lanes'
      )?.style.height;
    const start = height();
    expect(start).toBeTruthy();
    for (let i = 0; i < 6; i++) {
      el('zoom-out')!.click();
      await fixture.whenStable();
      expect(height()).toBe(start);
    }
  });

  it('works from the keyboard', async () => {
    await setup({ value: at('1950', '1', '1') });
    await pick();
    const start = Number(picked[0][0]);
    await press('ArrowRight');
    await pick();
    expect(Number(picked[1][0])).toBeGreaterThan(start);
    await press('ArrowLeft');
    await press('ArrowLeft');
    await pick();
    expect(Number(picked[2][0])).toBeLessThan(start);
    const at1950 = left('event-war') - left('event-birth');
    await press('-');
    expect(left('event-war') - left('event-birth')).toBeLessThan(at1950);
    await press('+');
    await press('a');
    expect(left('event-war') - left('event-birth')).toBeCloseTo(at1950, 0);
  });

  it('keeps the keyboard cursor in view', async () => {
    await setup({ value: at('1950', '1', '1') });
    for (let i = 0; i < 80; i++) await press('ArrowRight');
    await pick();
    expect(Number(picked[0][0])).toBeGreaterThan(1960);
    expect(readout()).toContain(picked[0][0]);
  });

  it('lets one of several timelines be chosen', async () => {
    await setup();
    expect(el('select')).toBeNull();
    await setup({ timelines: [main, second] });
    expect(el('select')).not.toBeNull();
    fixture.componentInstance['timelineId'].set('second');
    await fixture.whenStable();
    expect(el('event-later')).not.toBeNull();
  });

  it('zooms in on a bundle of events', async () => {
    const events = Array.from({ length: 9 }, (_, i) => ({
      id: `e${i}`,
      title: `Event number ${i}`,
      trackId: 't',
      start: at('1950', '1', String(i + 1)),
    }));
    await setup({
      timelines: [{ ...main, events: [...main.events, ...events] }],
    });
    const cluster = (
      fixture.nativeElement as HTMLElement
    ).querySelector<HTMLElement>('.cluster')!;
    const before = left('event-birth');
    cluster.click();
    await fixture.whenStable();
    expect(picked).toEqual([]);
    expect(el('event-birth') ? left('event-birth') : null).not.toBe(before);
  });
});
