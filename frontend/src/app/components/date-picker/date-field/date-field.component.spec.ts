import { OverlayContainer } from '@angular/cdk/overlay';
import {
  Component,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { form } from '@angular/forms/signals';
import { GREGORIAN_SYSTEM, type TimeSystem } from '@models/time-system';
import { TimeSystemLibraryService } from '@services/timeline/time-system-library.service';
import { beforeEach, describe, expect, it } from 'vitest';

import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import { StoryTimelinesService } from '../story-timelines.service';
import { DateFieldComponent } from './date-field.component';

const moon: TimeSystem = {
  id: 'moon',
  name: 'Moon Count',
  isBuiltIn: false,
  unitLabels: ['Cycle', 'Night'],
  subdivisions: [28],
  format: 'C{u0} N{u1}',
  parseSeparator: '/',
};
/** Reads the same text as the Gregorian calendar. */
const twin: TimeSystem = {
  ...GREGORIAN_SYSTEM,
  id: 'twin',
  name: 'Twin',
  format: 'Y{u0} M{u1} D{u2}',
};

@Component({
  selector: 'app-date-field-host',
  imports: [DateFieldComponent],
  template: `<app-date-field [field]="field()" [control]="tree.born" />`,
})
class HostComponent {
  readonly field = signal({
    key: 'born',
    label: 'Born',
    type: 'date',
    description: 'Day of birth',
  });
  readonly model = signal({ born: '' });
  readonly tree = form(this.model);
}

describe('DateFieldComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  const systems = signal<TimeSystem[]>([]);
  const timelines = signal<{ systemId: string }[]>([]);

  const el = <T extends HTMLElement>(id: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<T>(
      `[data-testid="${id}"]`
    );
  /** The first line below the field: the date, if there is one. */
  const hint = () => hints()[0];
  const hints = () =>
    [...(fixture.nativeElement as HTMLElement).querySelectorAll('.hint')].map(
      line => line.textContent?.trim()
    );
  const show = async (text: string) => {
    host.model.set({ born: text });
    await fixture.whenStable();
  };
  const pick = async (id: string) => {
    if (!inPanel('date-picker-panel')) {
      el('field-date-pick-born')!.click();
      await fixture.whenStable();
    }
    inPanel(id)!.click();
    await fixture.whenStable();
  };
  const inPanel = (id: string) =>
    TestBed.inject(OverlayContainer)
      .getContainerElement()
      .querySelector<HTMLElement>(`[data-testid="${id}"]`);

  beforeEach(async () => {
    systems.set([GREGORIAN_SYSTEM, moon]);
    timelines.set([]);
    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), HostComponent],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: TimeSystemLibraryService,
          useValue: {
            systems,
            resolveSystem: (id: string) =>
              systems().find(system => system.id === id) ?? null,
          },
        },
        {
          provide: StoryTimelinesService,
          useValue: { timelines, withContent: () => [] },
        },
      ],
    });
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('still takes any text', async () => {
    const input = el<HTMLInputElement>('field-input-born')!;
    input.value = 'before the war';
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(host.model().born).toBe('before the war');
    expect(hint()).toBe('Day of birth');
  });

  it('spells out a date it can read, in the calendar that fits', async () => {
    await show('1990-5-12');
    expect(hint()).toBe('1990-May-12');
    await show('4/20');
    expect(hint()).toBe('C4 N20');
    await show('1990-13-12');
    expect(hint()).toBe('Day of birth');
  });

  it('still shows the help text below a date', async () => {
    await show('1990-5-12');
    expect(hints()).toEqual(['1990-May-12', 'Day of birth']);
  });

  it('is plain text when the calendar the template sets is gone', async () => {
    host.field.update(field => ({ ...field, timeSystemId: 'gone' }));
    await show('1990-5-12');
    expect(hints()).toEqual(['Day of birth']);
    expect(el('field-date-pick-born')).toBeNull();
  });

  it("prefers the calendar of the project's timelines", async () => {
    systems.set([GREGORIAN_SYSTEM, twin]);
    await show('1990-5-12');
    expect(hint()).toBe('1990-May-12 · Gregorian (simplified)');
    timelines.set([{ systemId: 'twin' }]);
    await fixture.whenStable();
    expect(hint()).toBe('Y1990 M5 D12 · Twin');
  });

  it('keeps to the calendar a date was picked from', async () => {
    systems.set([GREGORIAN_SYSTEM, twin]);
    timelines.set([{ systemId: 'twin' }]);
    await show('1990-5-12');
    await pick('date-calendar-value-20');
    timelines.set([{ systemId: 'gregorian' }]);
    await fixture.whenStable();
    expect(hint()).toBe('Y1990 M5 D20 · Twin');
  });

  it('reads a number that was imported as the date', async () => {
    systems.set([{ ...moon, unitLabels: ['Cycle'], subdivisions: [] }]);
    await show(1198 as unknown as string);
    expect(hint()).toContain('C1198');
  });

  it('uses the calendar the template sets', async () => {
    systems.set([GREGORIAN_SYSTEM, twin]);
    host.field.update(field => ({ ...field, timeSystemId: 'twin' }));
    await show('1990-5-12');
    expect(hint()).toBe('Y1990 M5 D12');
  });

  it('writes a picked date the way it would be typed', async () => {
    await show('1990-5-12');
    await pick('date-calendar-value-20');
    expect(host.model().born).toBe('1990-5-20');
  });

  it('clears the date', async () => {
    await show('1990-5-12');
    await pick('date-picker-clear');
    expect(host.model().born).toBe('');
  });

  it('is a plain text field without calendars', async () => {
    systems.set([]);
    await show('1990-5-12');
    expect(el('field-input-born')).not.toBeNull();
    expect(el('field-date-pick-born')).toBeNull();
  });
});
