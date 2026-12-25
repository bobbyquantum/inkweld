import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import {
  GREGORIAN_SYSTEM,
  RELATIVE_YEARS_SYSTEM,
  type TimeSystem,
} from '@models/time-system';
import type { TimelineTrack } from '@models/timeline.model';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  TimelineEventDialogComponent,
  type TimelineEventDialogData,
} from './timeline-event-dialog.component';

const mockTrack: TimelineTrack = {
  id: 'track-1',
  name: 'Main Track',
  color: '#ff0000',
  visible: true,
  order: 0,
};

const baseData: TimelineEventDialogData = {
  event: null,
  tracks: [mockTrack],
  system: GREGORIAN_SYSTEM,
};

const gateway = { openElementPickerDialog: vi.fn() };
const elements = signal([
  { id: 'elem-99', name: 'Elara' },
  { id: 'elem-1', name: 'Theron' },
]);

async function createComponent(data: TimelineEventDialogData = baseData) {
  const closeSpy = vi.fn();
  await TestBed.configureTestingModule({
    imports: [translocoTestProvider(), TimelineEventDialogComponent],
    providers: [
      { provide: MAT_DIALOG_DATA, useValue: data },
      { provide: MatDialogRef, useValue: { close: closeSpy } },
      { provide: DialogGatewayService, useValue: gateway },
      { provide: ProjectStateService, useValue: { elements } },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(TimelineEventDialogComponent);
  fixture.detectChanges();
  return { fixture, closeSpy, component: fixture.componentInstance };
}

function setStartUnit(
  component: TimelineEventDialogComponent,
  index: number,
  value: string
): void {
  component.model.update(m => ({
    ...m,
    startUnits: m.startUnits.map((v, i) => (i === index ? value : v)),
  }));
}

function setEndUnit(
  component: TimelineEventDialogComponent,
  index: number,
  value: string
): void {
  component.model.update(m => ({
    ...m,
    endUnits: m.endUnits.map((v, i) => (i === index ? value : v)),
  }));
}

describe('TimelineEventDialogComponent', () => {
  beforeEach(() => {
    gateway.openElementPickerDialog.mockReset();
    TestBed.resetTestingModule();
  });

  it('renders for creating a new event', async () => {
    const { fixture } = await createComponent();
    expect(fixture.nativeElement).toBeTruthy();
  });

  it('renders for editing an existing event', async () => {
    const data: TimelineEventDialogData = {
      ...baseData,
      event: {
        id: 'evt-1',
        trackId: 'track-1',
        title: 'Existing Event',
        start: { systemId: 'gregorian', units: ['2024', '6', '15'] },
      },
    };
    const { fixture } = await createComponent(data);
    expect(fixture.nativeElement).toBeTruthy();
  });

  it('initializes form with seeded values from existing event', async () => {
    const data: TimelineEventDialogData = {
      ...baseData,
      event: {
        id: 'evt-1',
        trackId: 'track-1',
        title: 'Test Event',
        start: { systemId: 'gregorian', units: ['2024', '3', '10'] },
      },
    };
    const { component } = await createComponent(data);
    expect(component.model().title).toBe('Test Event');
  });

  it('initializes defaultTrackId when provided', async () => {
    const data: TimelineEventDialogData = {
      ...baseData,
      defaultTrackId: 'track-1',
    };
    const { component } = await createComponent(data);
    expect(component.model().trackId).toBe('track-1');
  });

  it('starts a new event at the date it was given', async () => {
    const { component } = await createComponent({
      ...baseData,
      defaultStart: { systemId: 'gregorian', units: ['1802', '3', '4'] },
    });
    expect(component.model().startUnits).toEqual(['1802', '3', '4']);
    expect(component.model().endUnits).toEqual(['1802', '3', '4']);
  });

  describe('onCancel()', () => {
    it('closes dialog without a value', async () => {
      const { component, closeSpy } = await createComponent();
      (component as unknown as { onCancel: () => void }).onCancel();
      expect(closeSpy).toHaveBeenCalledWith();
    });
  });

  describe('onDelete()', () => {
    it('closes dialog with delete result for existing event', async () => {
      const data: TimelineEventDialogData = {
        ...baseData,
        event: {
          id: 'del-1',
          trackId: 'track-1',
          title: 'ToDelete',
          start: { systemId: 'gregorian', units: ['2024', '1', '1'] },
        },
      };
      const { component, closeSpy } = await createComponent(data);
      (component as unknown as { onDelete: () => void }).onDelete();
      expect(closeSpy).toHaveBeenCalledWith({
        kind: 'delete',
        eventId: 'del-1',
      });
    });

    it('does nothing when there is no event (new mode)', async () => {
      const { component, closeSpy } = await createComponent();
      (component as unknown as { onDelete: () => void }).onDelete();
      expect(closeSpy).not.toHaveBeenCalled();
    });
  });

  describe('onSave()', () => {
    it('does not save when form is invalid (empty title)', async () => {
      const { component, closeSpy } = await createComponent();
      (component as unknown as { onSave: () => void }).onSave();
      expect(closeSpy).not.toHaveBeenCalled();
    });

    it('saves event with valid Gregorian date', async () => {
      const data: TimelineEventDialogData = {
        ...baseData,
        event: null,
        tracks: [mockTrack],
        system: GREGORIAN_SYSTEM,
      };
      const { component, closeSpy } = await createComponent(data);
      component.form.title().value.set('My Event');
      component.form.trackId().value.set('track-1');
      setStartUnit(component, 0, '2024');
      setStartUnit(component, 1, '6');
      setStartUnit(component, 2, '15');
      (component as unknown as { onSave: () => void }).onSave();
      expect(closeSpy).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'save' })
      );
    });
  });

  describe('with non-Gregorian system', () => {
    it('renders unit fields for the system', async () => {
      const data: TimelineEventDialogData = {
        ...baseData,
        system: RELATIVE_YEARS_SYSTEM,
      };
      const { fixture } = await createComponent(data);
      const unitFields = fixture.nativeElement.querySelectorAll(
        '[data-testid^="timeline-event-start-unit-"]'
      );
      expect(unitFields.length).toBeGreaterThanOrEqual(1);
    });
  });

  // ─── Ranged event save ──────────────────────────────────────────────────────

  it('saves ranged event with end date', async () => {
    const { component, closeSpy } = await createComponent();
    component.form.title().value.set('Ranged Event');
    component.form.trackId().value.set('track-1');
    component.form.ranged().value.set(true);
    setStartUnit(component, 0, '2020');
    setStartUnit(component, 1, '1');
    setStartUnit(component, 2, '1');
    setEndUnit(component, 0, '2025');
    setEndUnit(component, 1, '6');
    setEndUnit(component, 2, '15');
    (component as unknown as { onSave: () => void }).onSave();
    expect(closeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'save',
        event: expect.objectContaining({
          title: 'Ranged Event',
          end: expect.objectContaining({
            units: ['2025', '6', '15'],
          }),
        }),
      })
    );
  });

  it('starts the end at the event when it is switched on', async () => {
    const { component, fixture } = await createComponent();
    ['2020', '5', '6'].forEach((v, i) => setStartUnit(component, i, v));
    const host = fixture.nativeElement as HTMLElement;
    const toggle = async () => {
      host
        .querySelector<HTMLElement>(
          '[data-testid="timeline-event-ranged"] input'
        )
        ?.click();
      await fixture.whenStable();
    };
    await toggle();
    expect(component.model().ranged).toBe(true);
    expect(component.model().endUnits).toEqual(['2020', '5', '6']);
    // A later end that was already there is kept.
    setEndUnit(component, 0, '2031');
    await toggle();
    await toggle();
    expect(component.model().endUnits).toEqual(['2031', '5', '6']);
  });

  it('takes dates typed in the boxes', async () => {
    const { component, fixture } = await createComponent();
    const year = (
      fixture.nativeElement as HTMLElement
    ).querySelector<HTMLInputElement>(
      '[data-testid="timeline-event-start-unit-0"]'
    );
    year!.value = '1066';
    year!.dispatchEvent(new Event('input'));
    expect(component.model().startUnits[0]).toBe('1066');
    year!.value = '';
    year!.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="timeline-event-invalid-error"]'
      )?.textContent
    ).toContain('Fill in every part');
  });

  // ─── endBeforeStart cross validator ────────────────────────────────────────

  it('marks form invalid when end is before start', async () => {
    const { component } = await createComponent();
    component.form.title().value.set('Test');
    component.form.trackId().value.set('track-1');
    component.form.ranged().value.set(true);
    setStartUnit(component, 0, '2025');
    setStartUnit(component, 1, '6');
    setStartUnit(component, 2, '1');
    setEndUnit(component, 0, '2020');
    setEndUnit(component, 1, '1');
    setEndUnit(component, 2, '1');
    expect(
      component
        .form()
        .errors()
        .some(e => e.kind === 'endBeforeStart')
    ).toBe(true);
  });

  // ─── Seed fallback path for different system ──────────────────────────────

  it('seeds units with per-unit minimums when event system differs from dialog system', async () => {
    const data: TimelineEventDialogData = {
      ...baseData,
      event: {
        id: 'e-diff',
        trackId: 'track-1',
        title: 'DiffSys',
        start: {
          systemId: 'other-system',
          units: ['100', '200', '300'],
        },
      },
    };
    const { component } = await createComponent(data);
    const startVals = component.model().startUnits;
    expect(startVals).toEqual(['1', '1', '1']);
  });

  // ─── Save with description & existing event metadata ──────────────────────

  it('preserves linkedElementId and color from existing event', async () => {
    const data: TimelineEventDialogData = {
      ...baseData,
      event: {
        id: 'meta-evt',
        trackId: 'track-1',
        title: 'Meta Event',
        start: { systemId: 'gregorian', units: ['2024', '6', '15'] },
        linkedElementId: 'elem-99',
        color: '#00ff00',
      },
    };
    const { component, closeSpy } = await createComponent(data);
    (component as unknown as { onSave: () => void }).onSave();
    expect(closeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'save',
        event: expect.objectContaining({
          linkedElementId: 'elem-99',
          color: '#00ff00',
        }),
      })
    );
  });

  describe('linked element and colour', () => {
    const existing: TimelineEventDialogData = {
      ...baseData,
      event: {
        id: 'e',
        trackId: 'track-1',
        title: 'Linked',
        start: { systemId: 'gregorian', units: ['2024', '6', '15'] },
        linkedElementId: 'elem-99',
        color: '#00ff00',
      },
    };
    const open = async (data = existing) => {
      const created = await createComponent(data);
      const host = created.fixture.nativeElement as HTMLElement;
      const find = (id: string) =>
        host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      const click = async (id: string) => {
        find(id)?.click();
        await created.fixture.whenStable();
        created.fixture.detectChanges();
      };
      return { ...created, find, click };
    };
    const saved = (closeSpy: ReturnType<typeof vi.fn>) =>
      (closeSpy.mock.lastCall as [{ event: Record<string, unknown> }])[0].event;

    it('links another element', async () => {
      const { find, click, closeSpy } = await open();
      expect(find('timeline-event-element')?.textContent).toContain('Elara');
      gateway.openElementPickerDialog.mockResolvedValueOnce(undefined);
      await click('timeline-event-choose-element');
      expect(find('timeline-event-element')?.textContent).toContain('Elara');
      gateway.openElementPickerDialog.mockResolvedValueOnce({
        elements: [{ id: 'elem-1' }],
      });
      await click('timeline-event-choose-element');
      expect(find('timeline-event-element')?.textContent).toContain('Theron');
      await click('timeline-event-save');
      expect(saved(closeSpy)['linkedElementId']).toBe('elem-1');
    });

    it('unlinks, and goes back to the colour of the track', async () => {
      const { click, closeSpy } = await open();
      await click('timeline-event-unlink-element');
      await click('timeline-color-inherited');
      await click('timeline-event-save');
      expect(saved(closeSpy)).not.toHaveProperty('linkedElementId');
      expect(saved(closeSpy)).not.toHaveProperty('color');
    });

    it('unlinks an element that no longer exists', async () => {
      const { find, click, closeSpy } = await open({
        ...existing,
        event: { ...existing.event!, linkedElementId: 'gone' },
      });
      expect(find('timeline-event-element')?.textContent).not.toContain(
        'Elara'
      );
      await click('timeline-event-unlink-element');
      await click('timeline-event-save');
      expect(saved(closeSpy)).not.toHaveProperty('linkedElementId');
    });

    it('keeps the element of an auto-built event', async () => {
      const { find } = await open({
        ...existing,
        event: { ...existing.event!, source: 'auto' },
      });
      expect(find('timeline-event-element')?.textContent).toContain('Elara');
      expect(find('timeline-event-choose-element')).toBeNull();
      expect(find('timeline-event-unlink-element')).toBeNull();
    });
  });

  it('saves event with trimmed description', async () => {
    const { component, closeSpy } = await createComponent();
    component.form.title().value.set('Desc Event');
    component.form.trackId().value.set('track-1');
    component.form.description().value.set('  Some description  ');
    setStartUnit(component, 0, '2024');
    setStartUnit(component, 1, '1');
    setStartUnit(component, 2, '1');
    (component as unknown as { onSave: () => void }).onSave();
    expect(closeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'save',
        event: expect.objectContaining({
          description: 'Some description',
        }),
      })
    );
  });

  // ─── Irregular month lengths ───────────────────────────────────────────────

  describe('with months of their own length', () => {
    /** 12 months of 36 days, but month 2 has 30 and month 10 has 40. */
    const longMonth: TimeSystem = {
      id: 'long-month',
      name: 'Long Month',
      isBuiltIn: false,
      unitLabels: ['Year', 'Month', 'Day'],
      subdivisions: [12, 36],
      format: '{u0}-{u1}-{u2}',
      parseSeparator: '-',
      unitInputMode: ['numeric', 'numeric', 'dropdown'],
      unitSubdivisionOverrides: [undefined, { '10': 40, '2': 30 }, undefined],
    };
    const data = { ...baseData, system: longMonth };

    async function fill(units: string[]) {
      const created = await createComponent(data);
      created.component.form.title().value.set('Festival');
      created.component.form.trackId().value.set('track-1');
      units.forEach((u, i) => setStartUnit(created.component, i, u));
      created.fixture.detectChanges();
      await created.fixture.whenStable();
      return created;
    }

    it('saves day 40 of the 40-day month', async () => {
      const { component, closeSpy, fixture } = await fill(['5', '10', '40']);
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="timeline-event-start-unit-range"]'
        )
      ).toBeNull();
      (component as unknown as { onSave: () => void }).onSave();
      expect(closeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'save',
          event: expect.objectContaining({
            start: { systemId: 'long-month', units: ['5', '10', '40'] },
          }),
        })
      );
    });

    it('says how long the month is when the day is past its end', async () => {
      const { component, closeSpy, fixture } = await fill(['5', '2', '31']);
      const hint = fixture.nativeElement.querySelector(
        '[data-testid="timeline-event-start-unit-range"]'
      ) as HTMLElement | null;
      expect(hint?.textContent?.trim()).toBe(
        'In Month 2, Day runs from 1 to 30.'
      );
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="timeline-event-invalid-error"]'
        )
      ).toBeNull();
      expect(component.form().invalid()).toBe(true);
      (component as unknown as { onSave: () => void }).onSave();
      expect(closeSpy).not.toHaveBeenCalled();
    });

    it('checks the end date of a ranged event too', async () => {
      const { component, fixture } = await fill(['5', '1', '1']);
      component.form.ranged().value.set(true);
      ['5', '10', '41'].forEach((u, i) => setEndUnit(component, i, u));
      fixture.detectChanges();
      await fixture.whenStable();
      const hint = fixture.nativeElement.querySelector(
        '[data-testid="timeline-event-end-unit-range"]'
      ) as HTMLElement | null;
      expect(hint?.textContent?.trim()).toBe(
        'In Month 10, Day runs from 1 to 40.'
      );
    });

    it('shows the general message when no unit range explains it', async () => {
      const { component, fixture } = await fill(['0', '1', '1']);
      expect(component.form().invalid()).toBe(true);
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="timeline-event-invalid-error"]'
        )
      ).not.toBeNull();
    });
  });
});
