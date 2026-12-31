import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { UnitEditorDialogComponent } from '@dialogs/unit-editor-dialog/unit-editor-dialog.component';
import {
  FANTASY_SEASONS_SYSTEM,
  GREGORIAN_SYSTEM,
  TIME_SYSTEM_TEMPLATES,
  type TimeSystem,
} from '@models/time-system';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { type IElementSyncProvider } from '@services/sync/element-sync-provider.interface';
import { TimeSystemLibraryService } from '@services/timeline/time-system-library.service';
import { BehaviorSubject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { closedDialog } from '../../../testing/closed-dialog';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { TimeSystemEditPageComponent } from './time-system-edit-page.component';

function makeLibraryMock(initialSystems: TimeSystem[] = []) {
  const systemsSignal = signal<TimeSystem[]>(initialSystems);
  return {
    systems: systemsSignal.asReadonly(),
    templates: [],
    findSystem: vi.fn((id: string) => initialSystems.find(s => s.id === id)),
    addCustomSystem: vi.fn(),
    updateSystem: vi.fn(),
    installTemplate: vi.fn(),
    removeSystem: vi.fn(),
  };
}

async function createComponent(
  systemId: string | null = null,
  initialSystems: TimeSystem[] = []
) {
  const libraryMock = makeLibraryMock(initialSystems);
  const dialogMock = { open: vi.fn().mockReturnValue(closedDialog(null)) };

  await TestBed.configureTestingModule({
    imports: [translocoTestProvider(), TimeSystemEditPageComponent],
    providers: [
      { provide: TimeSystemLibraryService, useValue: libraryMock },
      { provide: MatDialog, useValue: dialogMock },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(TimeSystemEditPageComponent);
  if (systemId !== null) {
    fixture.componentRef.setInput('systemId', systemId);
  }
  fixture.detectChanges();
  return {
    fixture,
    component: fixture.componentInstance,
    libraryMock,
    dialogMock,
  };
}

describe('TimeSystemEditPageComponent', () => {
  beforeEach(() => {
    TestBed.resetTestingModule();
    vi.clearAllMocks();
  });

  it('shows templates section in create mode', async () => {
    const { fixture } = await createComponent(null);
    const templates = fixture.nativeElement.querySelector(
      '[data-testid="time-system-edit-templates"]'
    );
    expect(templates).not.toBeNull();
  });

  it('does not show templates section in edit mode', async () => {
    const existing = { ...GREGORIAN_SYSTEM, id: 'my-sys', isBuiltIn: false };
    const { fixture } = await createComponent('my-sys', [existing]);
    const templates = fixture.nativeElement.querySelector(
      '[data-testid="time-system-edit-templates"]'
    );
    expect(templates).toBeNull();
  });

  it('shows error when systemId not found in library', async () => {
    const { fixture } = await createComponent('nonexistent', []);
    const error = fixture.nativeElement.querySelector(
      '[data-testid="time-system-edit-error"]'
    );
    expect(error).not.toBeNull();
  });

  it('initialises blank with default units in create mode', async () => {
    const { component } = await createComponent(null);
    const units = (
      component as unknown as { units: () => Array<{ name: string }> }
    ).units();
    expect(units.length).toBeGreaterThan(0);
    expect(units[0].name).toBe('Year');
  });

  it('loads system from library in edit mode', async () => {
    const existing = { ...GREGORIAN_SYSTEM, id: 'load-me', isBuiltIn: false };
    const { component } = await createComponent('load-me', [existing]);
    expect(component.model().name).toBe(GREGORIAN_SYSTEM.name);
  });

  describe('loadTemplate()', () => {
    it('loads a template into the form', async () => {
      const { component } = await createComponent(null);
      (
        component as unknown as { loadTemplate: (tpl: TimeSystem) => void }
      ).loadTemplate(GREGORIAN_SYSTEM);
      expect(component.model().name).toBe(GREGORIAN_SYSTEM.name);
    });
  });

  describe('unit operations', () => {
    it('can add a unit', async () => {
      const { component } = await createComponent(null);
      const before = (
        component as unknown as { units: () => unknown[] }
      ).units().length;
      (component as unknown as { onAddUnit: () => void }).onAddUnit();
      const after = (component as unknown as { units: () => unknown[] }).units()
        .length;
      expect(after).toBe(before + 1);
    });

    it('can remove a unit (at least 2 units remain)', async () => {
      const { component } = await createComponent(null);
      const before = (
        component as unknown as { units: () => unknown[] }
      ).units().length;
      (
        component as unknown as { onRemoveUnit: (i: number) => void }
      ).onRemoveUnit(before - 1);
      const after = (component as unknown as { units: () => unknown[] }).units()
        .length;
      expect(after).toBe(before - 1);
    });

    it('can move a unit up', async () => {
      const { component } = await createComponent(null);
      const unitsBefore = (
        component as unknown as { units: () => Array<{ name: string }> }
      ).units();
      const secondName = unitsBefore[1].name;
      (
        component as unknown as {
          onMoveUnit: (i: number, delta: number) => void;
        }
      ).onMoveUnit(1, -1);
      const unitsAfter = (
        component as unknown as { units: () => Array<{ name: string }> }
      ).units();
      expect(unitsAfter[0].name).toBe(secondName);
    });
  });

  describe('canSave()', () => {
    it('returns false when form is invalid (empty name)', async () => {
      const { component } = await createComponent(null);
      component.form.name().value.set('');
      expect(
        (component as unknown as { canSave: () => boolean }).canSave()
      ).toBe(false);
    });

    it('returns true with valid form and units', async () => {
      const { component } = await createComponent(null);
      component.form.name().value.set('My Calendar');
      expect(
        (component as unknown as { canSave: () => boolean }).canSave()
      ).toBe(true);
    });
  });

  describe('onCancel()', () => {
    it('emits done event', async () => {
      const { component } = await createComponent(null);
      const doneSpy = vi.fn();
      component.done.subscribe(doneSpy);
      (component as unknown as { onCancel: () => void }).onCancel();
      expect(doneSpy).toHaveBeenCalled();
    });
  });

  describe('onSave()', () => {
    it('calls addCustomSystem in create mode and emits done', async () => {
      const { component, libraryMock } = await createComponent(null);
      const doneSpy = vi.fn();
      component.done.subscribe(doneSpy);
      component.form.name().value.set('New Calendar');
      (component as unknown as { onSave: () => void }).onSave();
      expect(libraryMock.addCustomSystem).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'New Calendar' })
      );
      expect(doneSpy).toHaveBeenCalled();
    });

    it('calls updateSystem in edit mode and emits done', async () => {
      const existing = {
        ...GREGORIAN_SYSTEM,
        id: 'sys-to-save',
        isBuiltIn: false,
      };
      const { component, libraryMock } = await createComponent('sys-to-save', [
        existing,
      ]);
      const doneSpy = vi.fn();
      component.done.subscribe(doneSpy);
      component.form.name().value.set('Updated Calendar');
      (component as unknown as { onSave: () => void }).onSave();
      expect(libraryMock.updateSystem).toHaveBeenCalledWith(
        'sys-to-save',
        expect.objectContaining({ name: 'Updated Calendar' })
      );
      expect(doneSpy).toHaveBeenCalled();
    });

    it('does not save when canSave() is false', async () => {
      const { component, libraryMock } = await createComponent(null);
      component.form.name().value.set('');
      (component as unknown as { onSave: () => void }).onSave();
      expect(libraryMock.addCustomSystem).not.toHaveBeenCalled();
    });
  });

  describe('previewText()', () => {
    it('returns a string preview of the format', async () => {
      const { component } = await createComponent(null);
      const preview = (
        component as unknown as { previewText: () => string }
      ).previewText();
      expect(preview).toBe('Year / 12 × Month / 30 × Day');
    });
  });

  describe('describeUnit()', () => {
    it('describes top unit', async () => {
      const { component } = await createComponent(null);
      const units = (
        component as unknown as { units: () => unknown[] }
      ).units();
      const desc = (
        component as unknown as {
          describeUnit: (i: number, u: unknown) => string;
        }
      ).describeUnit(0, units[0]);
      expect(desc).toContain('top unit');
    });

    it('describes child unit with subdivision count', async () => {
      const { component } = await createComponent(null);
      const units = (
        component as unknown as { units: () => unknown[] }
      ).units();
      const desc = (
        component as unknown as {
          describeUnit: (i: number, u: unknown) => string;
        }
      ).describeUnit(1, units[1]);
      expect(desc).toContain('12');
      expect(desc).toContain('per');
    });

    it('describes unit with allowZero flag', async () => {
      const { component } = await createComponent(null);

      (component as any).units.update((list: any[]) => {
        const copy = [...list];
        copy[1] = { ...copy[1], allowZero: true };
        return copy;
      });
      const units = (
        component as unknown as { units: () => unknown[] }
      ).units();
      const desc = (
        component as unknown as {
          describeUnit: (i: number, u: unknown) => string;
        }
      ).describeUnit(1, units[1]);
      expect(desc).toContain('allow 0');
    });

    it('describes unit with dropdown inputMode', async () => {
      const { component } = await createComponent(null);

      (component as any).units.update((list: any[]) => {
        const copy = [...list];
        copy[1] = { ...copy[1], inputMode: 'dropdown' };
        return copy;
      });
      const units = (
        component as unknown as { units: () => unknown[] }
      ).units();
      const desc = (
        component as unknown as {
          describeUnit: (i: number, u: unknown) => string;
        }
      ).describeUnit(1, units[1]);
      expect(desc).toContain('dropdown');
    });

    it('describes unit with override count', async () => {
      const { component } = await createComponent(null);

      (component as any).units.update((list: any[]) => {
        const copy = [...list];
        copy[1] = { ...copy[1], aliases: { '1': 'January', '2': 'February' } };
        return copy;
      });
      const units = (
        component as unknown as { units: () => unknown[] }
      ).units();
      const desc = (
        component as unknown as {
          describeUnit: (i: number, u: unknown) => string;
        }
      ).describeUnit(1, units[1]);
      expect(desc).toContain('2 override(s)');
    });
  });

  // ─── Move unit edge cases ──────────────────────────────────────────────────

  it('onMoveUnit ignores out-of-bounds move', async () => {
    const { component } = await createComponent(null);
    const unitsBefore = (
      component as unknown as { units: () => Array<{ name: string }> }
    ).units();
    const firstBefore = unitsBefore[0].name;
    (
      component as unknown as {
        onMoveUnit: (i: number, delta: number) => void;
      }
    ).onMoveUnit(0, -1);
    const unitsAfter = (
      component as unknown as { units: () => Array<{ name: string }> }
    ).units();
    expect(unitsAfter[0].name).toBe(firstBefore);
  });

  it('onMoveUnit down promotes former-second to top (null subdivision)', async () => {
    const { component } = await createComponent(null);
    (
      component as unknown as {
        onMoveUnit: (i: number, delta: number) => void;
      }
    ).onMoveUnit(0, 1);
    const units = (
      component as unknown as {
        units: () => Array<{ name: string; subdivision: number | null }>;
      }
    ).units();
    // The new top unit should have null subdivision
    expect(units[0].subdivision).toBeNull();
    // The demoted unit should have a non-null subdivision
    expect(units[1].subdivision).not.toBeNull();
  });

  // ─── Remove unit edge cases ────────────────────────────────────────────────

  it('onRemoveUnit does not remove when only 1 unit exists', async () => {
    const { component } = await createComponent(null);
    // Remove units until only 1 left
    const units = (component as unknown as { units: () => unknown[] }).units();
    for (let i = units.length - 1; i > 0; i--) {
      (
        component as unknown as { onRemoveUnit: (i: number) => void }
      ).onRemoveUnit(i);
    }
    const remaining = (
      component as unknown as { units: () => unknown[] }
    ).units();
    expect(remaining).toHaveLength(1);
    // Try removing the last one — should be prevented
    (
      component as unknown as { onRemoveUnit: (i: number) => void }
    ).onRemoveUnit(0);
    expect(
      (component as unknown as { units: () => unknown[] }).units()
    ).toHaveLength(1);
  });

  it('onRemoveUnit promotes next unit to top when first is removed', async () => {
    const { component } = await createComponent(null);
    (
      component as unknown as { onRemoveUnit: (i: number) => void }
    ).onRemoveUnit(0);
    const units = (
      component as unknown as {
        units: () => Array<{ name: string; subdivision: number | null }>;
      }
    ).units();
    // New first unit should be top unit (null subdivision)
    expect(units[0].subdivision).toBeNull();
  });

  // ─── Edit unit via dialog ──────────────────────────────────────────────────

  it('onEditUnit opens dialog and updates unit on save', async () => {
    const { component, dialogMock } = await createComponent(null);
    const unitsBefore = (
      component as unknown as { units: () => Array<{ name: string }> }
    ).units();
    const oldName = unitsBefore[1].name;

    dialogMock.open.mockReturnValueOnce(
      closedDialog({
        kind: 'save',
        unit: {
          name: 'Updated Month',
          subdivision: 12,
          allowZero: false,
          inputMode: 'numeric' as const,
          aliases: {},
          subdivisionOverrides: {},
        },
      })
    );

    (component as unknown as { onEditUnit: (i: number) => void }).onEditUnit(1);
    const unitsAfter = (
      component as unknown as { units: () => Array<{ name: string }> }
    ).units();
    expect(unitsAfter[1].name).toBe('Updated Month');
    expect(dialogMock.open).toHaveBeenCalledWith(
      UnitEditorDialogComponent,
      expect.objectContaining({ disableClose: true })
    );
    expect(oldName).not.toBe('Updated Month');
  });

  it('onEditUnit does nothing when dialog is cancelled', async () => {
    const { component, dialogMock } = await createComponent(null);
    const unitsBefore = (
      component as unknown as { units: () => Array<{ name: string }> }
    ).units();

    dialogMock.open.mockReturnValueOnce(closedDialog({ kind: 'cancel' }));

    (component as unknown as { onEditUnit: (i: number) => void }).onEditUnit(1);
    const unitsAfter = (
      component as unknown as { units: () => Array<{ name: string }> }
    ).units();
    expect(unitsAfter[1].name).toBe(unitsBefore[1].name);
  });

  it('onEditUnit does nothing for invalid index', async () => {
    const { component, dialogMock } = await createComponent(null);
    (component as unknown as { onEditUnit: (i: number) => void }).onEditUnit(
      99
    );
    expect(dialogMock.open).not.toHaveBeenCalled();
  });

  // ─── An existing system, with the real library ─────────────────────────────

  describe('changing an existing system', () => {
    interface Unit {
      name: string;
      subdivision: number | null;
      allowZero: boolean;
      inputMode: 'numeric' | 'dropdown';
      aliases: Record<string, string>;
      subdivisionOverrides: Record<string, number>;
    }

    async function editStored(system: TimeSystem, confirmed = true) {
      const stored = new BehaviorSubject<TimeSystem[]>([system]);
      const openConfirmationDialog = vi.fn().mockResolvedValue(confirmed);
      await TestBed.configureTestingModule({
        imports: [translocoTestProvider(), TimeSystemEditPageComponent],
        providers: [
          { provide: MatDialog, useValue: { open: vi.fn() } },
          {
            provide: DialogGatewayService,
            useValue: { openConfirmationDialog },
          },
        ],
      }).compileComponents();
      TestBed.inject(TimeSystemLibraryService).setSyncProvider({
        getTimeSystems: () => stored.value,
        timeSystems$: stored,
        updateTimeSystems: (next: TimeSystem[]) => stored.next(next),
      } as unknown as IElementSyncProvider);

      const fixture = TestBed.createComponent(TimeSystemEditPageComponent);
      fixture.componentRef.setInput('systemId', system.id);
      fixture.detectChanges();
      const component = fixture.componentInstance;
      const done = vi.fn();
      component.done.subscribe(done);
      const units = (
        component as unknown as {
          units: { update: (change: (list: Unit[]) => Unit[]) => void };
        }
      ).units;
      return {
        fixture,
        component,
        stored,
        done,
        openConfirmationDialog,
        changeUnit: (index: number, change: Partial<Unit>) =>
          units.update(list =>
            list.map((unit, i) => (i === index ? { ...unit, ...change } : unit))
          ),
        dropLastUnit: () => units.update(list => list.slice(0, -1)),
        save: async () => {
          const button = fixture.nativeElement.querySelector(
            '[data-testid="time-system-edit-save"]'
          ) as HTMLButtonElement;
          fixture.detectChanges();
          button.click();
          await fixture.whenStable();
        },
      };
    }

    it.each(TIME_SYSTEM_TEMPLATES.map(template => [template.id, template]))(
      'saves a new name for %s and keeps the rest',
      async (_id, template) => {
        const { component, stored, done, openConfirmationDialog, save } =
          await editStored(template);
        component.form.name().value.set('Our calendar');

        await save();

        expect(stored.value).toEqual([{ ...template, name: 'Our calendar' }]);
        expect(openConfirmationDialog).not.toHaveBeenCalled();
        expect(done).toHaveBeenCalledTimes(1);
      }
    );

    it('removes the names of values that no unit has any more', async () => {
      const { stored, done, changeUnit, save } = await editStored({
        ...FANTASY_SEASONS_SYSTEM,
        id: 'own',
        unitAliases: [undefined, { '1': 'Thaw' }, undefined],
        unitInputMode: ['numeric', 'dropdown', 'numeric'],
      });
      changeUnit(1, { aliases: {}, inputMode: 'numeric' });

      await save();

      expect(done).toHaveBeenCalled();
      expect(stored.value[0]).not.toHaveProperty('unitAliases');
      expect(stored.value[0]).not.toHaveProperty('unitInputMode');
    });

    it('asks before it counts in another way', async () => {
      const own = { ...GREGORIAN_SYSTEM, id: 'own', name: 'Court Calendar' };
      const { stored, done, openConfirmationDialog, changeUnit, save } =
        await editStored(own);
      changeUnit(2, { subdivision: 28 });

      await save();

      expect(openConfirmationDialog).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Change how this calendar counts?',
          message:
            'Dates that already use "Court Calendar" keep their numbers, so some of them will fall on another day.',
          confirmText: 'Save changes',
        })
      );
      expect(stored.value[0].subdivisions.at(-1)).toBe(28);
      expect(done).toHaveBeenCalled();
    });

    it('says that events go missing when the number of units changes', async () => {
      const own = { ...GREGORIAN_SYSTEM, id: 'own', name: 'Court Calendar' };
      const { openConfirmationDialog, dropLastUnit, save } =
        await editStored(own);
      dropLastUnit();

      await save();

      expect(openConfirmationDialog.mock.calls[0][0].message).toContain(
        'With 2, their events are missing from the timelines.'
      );
    });

    it('stays open and stores nothing when the question is answered with no', async () => {
      const own = { ...GREGORIAN_SYSTEM, id: 'own' };
      const { stored, done, changeUnit, save } = await editStored(own, false);
      changeUnit(2, { subdivision: 28 });

      await save();

      expect(stored.value).toEqual([own]);
      expect(done).not.toHaveBeenCalled();
    });

    it('keeps what is typed when somebody else changes a calendar', async () => {
      const own = { ...GREGORIAN_SYSTEM, id: 'own' };
      const { fixture, component, stored } = await editStored(own);
      component.form.name().value.set('Half typed');

      stored.next([own, { ...FANTASY_SEASONS_SYSTEM, id: 'theirs' }]);
      fixture.detectChanges();

      expect(component.model().name).toBe('Half typed');
    });

    it('saves on top of what somebody else changed meanwhile', async () => {
      const own = { ...GREGORIAN_SYSTEM, id: 'own' };
      const { component, stored, openConfirmationDialog, save } =
        await editStored(own);
      component.form.name().value.set('Court Calendar');
      const [years, , ...others] = own.subdivisions;
      const theirs = { ...own, subdivisions: [years, 28, ...others] };
      stored.next([theirs]);

      await save();

      expect(stored.value).toEqual([{ ...theirs, name: 'Court Calendar' }]);
      expect(openConfirmationDialog).not.toHaveBeenCalled();
    });

    it('keeps what was typed when somebody else deleted the calendar', async () => {
      const own = { ...GREGORIAN_SYSTEM, id: 'own' };
      const { component, stored, done, save } = await editStored(own);
      component.form.name().value.set('Court Calendar');
      stored.next([]);

      await save();

      expect(stored.value).toHaveLength(1);
      expect(stored.value[0]).toMatchObject({
        name: 'Court Calendar',
        unitLabels: own.unitLabels,
      });
      expect(done).toHaveBeenCalledTimes(1);
    });
  });

  // ─── previewText edge case ─────────────────────────────────────────────────
});
