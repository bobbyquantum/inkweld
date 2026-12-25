import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  GREGORIAN_SYSTEM,
  ISO_YEAR_SYSTEM,
  type TimeSystem,
  unitStartTick,
} from '@models/time-system';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import { TimePointCalendarComponent } from './time-point-calendar.component';

const at = (...units: string[]) => ({ systemId: 'gregorian', units });

describe('TimePointCalendarComponent', () => {
  let fixture: ComponentFixture<TimePointCalendarComponent>;
  let picked: string[][];

  const el = <T extends HTMLElement>(id: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<T>(
      `[data-testid="date-calendar-${id}"]`
    );
  const click = async (id: string) => {
    el(id)!.click();
    await fixture.whenStable();
  };
  const press = async (key: string) => {
    el('grid')!
      .querySelector('[tabindex="0"]')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      );
    await fixture.whenStable();
  };
  const cells = () =>
    [...(fixture.nativeElement as HTMLElement).querySelectorAll('.cell')].map(
      cell => cell.textContent.trim()
    );
  const active = () =>
    (fixture.nativeElement as HTMLElement)
      .querySelector('.cell[tabindex="0"]')
      ?.textContent.trim();

  async function setup(inputs: Record<string, unknown> = {}) {
    fixture = TestBed.createComponent(TimePointCalendarComponent);
    fixture.componentRef.setInput('system', GREGORIAN_SYSTEM);
    for (const [name, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(name, value);
    }
    picked = [];
    fixture.componentInstance.picked.subscribe(units => picked.push(units));
    await fixture.whenStable();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), TimePointCalendarComponent],
      providers: [provideZonelessChangeDetection()],
    });
  });

  it('opens on the date it has', async () => {
    await setup({ value: at('1990', '5', '12') });
    expect(cells()).toHaveLength(30);
    expect(el('crumb-0')!.textContent.trim()).toBe('1990');
    expect(el('crumb-1')!.textContent.trim()).toBe('May');
    expect(el('value-12')!.getAttribute('aria-pressed')).toBe('true');
    expect(active()).toBe('12');
  });

  it('picks a year, a month, then a day', async () => {
    await setup({ eventTicks: [unitStartTick(GREGORIAN_SYSTEM, ['1204'])] });
    expect(cells()).toHaveLength(20);
    await click('value-1204');
    expect(cells().slice(0, 2)).toEqual(['Jan', 'Feb']);
    await click('value-2');
    expect(picked).toEqual([]);
    await click('value-7');
    expect(picked).toEqual([['1204', '2', '7']]);
  });

  it('goes back up to change the month or year', async () => {
    await setup({ value: at('1990', '5', '12') });
    await click('crumb-1');
    expect(cells()).toHaveLength(12);
    await click('crumb-0');
    expect(cells()).toContain('1990');
  });

  it('carries into the year when turning months', async () => {
    await setup({ value: at('1990', '12', '1') });
    await click('next');
    expect(el('crumb-0')!.textContent.trim()).toBe('1991');
    expect(el('crumb-1')!.textContent.trim()).toBe('Jan');
    await click('previous');
    expect(el('crumb-1')!.textContent.trim()).toBe('Dec');
  });

  it('turns pages of years, from the first year on', async () => {
    await setup({ value: at('25', '1', '1') });
    await click('crumb-0');
    expect(cells()[0]).toBe('20');
    await click('previous');
    expect(cells()[0]).toBe('1');
    expect(el<HTMLButtonElement>('previous')!.disabled).toBe(true);
    await press('ArrowLeft');
    await press('PageUp');
    expect(cells()[0]).toBe('1');
    expect(active()).toBe('1');
    await click('next');
    expect(cells()[0]).toBe('20');
  });

  it('has nothing before the first month', async () => {
    await setup({ value: at('1', '1', '3') });
    expect(el<HTMLButtonElement>('previous')!.disabled).toBe(true);
    await click('next');
    expect(el<HTMLButtonElement>('previous')!.disabled).toBe(false);
  });

  it('jumps to a typed year and ignores anything else', async () => {
    await setup();
    const type = async (value: string) => {
      const jump = el<HTMLInputElement>('jump')!;
      jump.value = value;
      jump.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await fixture.whenStable();
    };
    await type('');
    expect(el('jump')).not.toBeNull();
    const report = vi.spyOn(HTMLInputElement.prototype, 'reportValidity');
    await type('-350');
    expect(report).toHaveBeenCalled();
    expect(el('jump')).not.toBeNull();
    await type('350');
    expect(el('crumb-0')!.textContent.trim()).toBe('350');
  });

  it('marks and names the units that hold events', async () => {
    await setup({
      value: at('1990', '5', '12'),
      eventTicks: [
        unitStartTick(GREGORIAN_SYSTEM, ['1990', '5', '3']),
        unitStartTick(GREGORIAN_SYSTEM, ['1990', '5', '3']),
      ],
    });
    expect(el('value-3')!.querySelector('.dot')).not.toBeNull();
    expect(el('value-3')!.getAttribute('aria-label')).toBe('3, events: 2');
    expect(el('value-4')!.querySelector('.dot')).toBeNull();
  });

  it('moves with the keyboard, across pages too', async () => {
    await setup({ value: at('1990', '5', '1') });
    await press('ArrowRight');
    await press('ArrowDown');
    expect(active()).toBe('9');
    await press('ArrowUp');
    await press('ArrowLeft');
    await press('ArrowLeft');
    expect(el('crumb-1')!.textContent.trim()).toBe('Apr');
    expect(active()).toBe('30');
    await press('ArrowRight');
    expect(el('crumb-1')!.textContent.trim()).toBe('May');
    expect(active()).toBe('1');
    await press('End');
    expect(active()).toBe('30');
    await press('Home');
    expect(active()).toBe('1');
    await press('PageDown');
    expect(el('crumb-1')!.textContent.trim()).toBe('Jun');
    await press('PageUp');
    expect(el('crumb-1')!.textContent.trim()).toBe('May');
    await press('x');
    expect(active()).toBe('1');
  });

  it('pages units with more than 100 values', async () => {
    const days: TimeSystem = {
      id: 'days',
      name: 'Days',
      isBuiltIn: false,
      unitLabels: ['Year', 'Day'],
      subdivisions: [365],
      format: '{u0}-{u1}',
      parseSeparator: '-',
    };
    await setup({
      system: days,
      value: { systemId: 'days', units: ['3', '250'] },
    });
    expect([cells()[0], cells().at(-1)]).toEqual(['201', '300']);
    await click('next');
    expect([cells()[0], cells().at(-1)]).toEqual(['301', '365']);
    await click('next');
    expect(el('crumb-0')!.textContent.trim()).toBe('4');
    expect(cells()[0]).toBe('1');
    await click('previous');
    expect(cells().at(-1)).toBe('365');
  });

  it('keeps room for the longest month', async () => {
    const calendar: TimeSystem = {
      ...GREGORIAN_SYSTEM,
      unitSubdivisionOverrides: [undefined, { '2': 28 }],
    };
    await setup({ system: calendar, value: at('1990', '2', '12') });
    const rows = () => el('grid')!.style.getPropertyValue('--rows');
    expect(cells()).toHaveLength(28);
    expect(rows()).toBe('5');
    await click('next');
    expect(cells()).toHaveLength(30);
    expect(rows()).toBe('5');
  });

  it('goes to a typed value of any long unit', async () => {
    const ages: TimeSystem = {
      ...GREGORIAN_SYSTEM,
      id: 'ages',
      unitLabels: ['Age', 'Year', 'Day'],
      subdivisions: [5000, 365],
      unitAliases: undefined,
      unitSubdivisionOverrides: undefined,
      unitInputMode: undefined,
      unitAllowZero: undefined,
    };
    await setup({ system: ages });
    const go = async (text: string) => {
      const input = el<HTMLInputElement>('jump')!;
      input.value = text;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await fixture.whenStable();
    };
    await go('3');
    expect(cells()).toHaveLength(20);
    await go('5001');
    expect(el('crumb-1')).toBeNull();
    await go('3421');
    expect(el('crumb-1')!.textContent).toContain('3421');
    await go('250');
    expect(active()).toBe('250');
    expect(picked).toEqual([]);
    await click('value-250');
    expect(picked).toEqual([['3', '3421', '250']]);
  });

  it('shows a typed value of a calendar with a single unit', async () => {
    await setup({ system: ISO_YEAR_SYSTEM });
    for (const year of ['1', '19', '20', '3000']) {
      const input = el<HTMLInputElement>('jump')!;
      input.value = year;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      fixture.detectChanges();
      expect(active()).toBe(year);
    }
    expect(picked).toEqual([]);
  });

  it('has no box to type a value when all of them show', async () => {
    await setup({ value: at('1990', '5', '12') });
    expect(el('jump')).toBeNull();
  });

  it('gives long years wider cells', async () => {
    const columns = () => el('grid')!.style.getPropertyValue('--columns');
    await setup();
    expect(columns()).toBe('5');
    const eons = { ...GREGORIAN_SYSTEM, format: 'Y{u0} D{u1}' };
    await setup({ system: eons, value: at('13800000000', '1', '1') });
    await click('crumb-0');
    expect(columns()).toBe('3');
  });
});
