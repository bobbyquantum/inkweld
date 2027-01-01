import { OverlayContainer } from '@angular/cdk/overlay';
import {
  ApplicationRef,
  Component,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { form, FormField } from '@angular/forms/signals';
import { MatDialog, type MatDialogRef } from '@angular/material/dialog';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

import { openFormDialog } from './form-dialog';

@Component({ template: '<textarea></textarea>' })
class NoteComponent {}

@Component({
  imports: [FormField],
  template: '<input [formField]="form.name" />',
})
class NameComponent {
  readonly model = signal({ name: '' });
  readonly form = form(this.model);
}

describe('openFormDialog', () => {
  let dialog: MatDialog;
  let dialogRef: MatDialogRef<NoteComponent, string>;
  let closedWith: Mock<(result?: string) => void>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection()],
    });
    dialog = TestBed.inject(MatDialog);
    dialogRef = openFormDialog<NoteComponent, unknown, string>(
      dialog,
      NoteComponent,
      { width: '400px' }
    );
    closedWith = vi.fn();
    dialogRef.beforeClosed().subscribe(closedWith);
  });

  afterEach(() => {
    dialog.closeAll();
    TestBed.inject(OverlayContainer).ngOnDestroy();
  });

  /** Send a key to the text field, as somebody does who writes in it. */
  function press(init: KeyboardEventInit): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ...init,
    });
    const field = TestBed.inject(OverlayContainer)
      .getContainerElement()
      .querySelector('textarea');
    field?.dispatchEvent(event);
    return event;
  }

  it('stays open when somebody clicks beside it', () => {
    const backdrop = TestBed.inject(OverlayContainer)
      .getContainerElement()
      .querySelector<HTMLElement>('.cdk-overlay-backdrop');
    expect(backdrop).not.toBeNull();

    backdrop?.click();

    expect(closedWith).not.toHaveBeenCalled();
  });

  it('keeps a word that is typed as soon as it is on the page', async () => {
    const { componentInstance } = openFormDialog(dialog, NameComponent);
    const field = TestBed.inject(OverlayContainer)
      .getContainerElement()
      .querySelector('input')!;

    field.value = 'Mira';
    field.dispatchEvent(new Event('input'));
    await TestBed.inject(ApplicationRef).whenStable();

    expect(componentInstance.model().name).toBe('Mira');
    expect(field.value).toBe('Mira');
  });

  it('is cancelled with Escape', () => {
    const escape = press({ key: 'Escape', keyCode: 27 });

    expect(closedWith).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(escape.defaultPrevented).toBe(true);
  });

  it.each([
    ['another key', { key: 'Enter', keyCode: 13 }],
    ['Escape with a modifier', { key: 'Escape', keyCode: 27, shiftKey: true }],
  ])('stays open on %s', (_, init) => {
    press(init);

    expect(closedWith).not.toHaveBeenCalled();
  });

  it('closes with the result of its own buttons', () => {
    dialogRef.close('A note');

    expect(closedWith).toHaveBeenCalledExactlyOnceWith('A note');
  });
});
