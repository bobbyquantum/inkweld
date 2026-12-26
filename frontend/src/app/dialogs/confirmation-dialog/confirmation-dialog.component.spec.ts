import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { type MockedObject, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  ConfirmationDialogComponent,
  type ConfirmationDialogData,
} from './confirmation-dialog.component';

describe('ConfirmationDialogComponent', () => {
  let component: ConfirmationDialogComponent;
  let fixture: ComponentFixture<ConfirmationDialogComponent>;
  let dialogRef: MockedObject<MatDialogRef<ConfirmationDialogComponent>>;

  beforeEach(async () => {
    dialogRef = {
      close: vi.fn(),
    } as unknown as MockedObject<MatDialogRef<ConfirmationDialogComponent>>;

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), ConfirmationDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialogRef, useValue: dialogRef },
        {
          provide: MAT_DIALOG_DATA,
          useValue: {
            title: 'Confirmation',
            message: 'Are you sure you want to leave this page?',
            cancelText: 'Stay on Page',
            confirmText: 'Leave Page',
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ConfirmationDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should close dialog with false when canceling', () => {
    component.onCancel();
    expect(dialogRef.close).toHaveBeenCalledWith(false);
  });

  it('should close dialog with true when confirming', () => {
    component.onConfirm();
    expect(dialogRef.close).toHaveBeenCalledWith(true);
  });

  it('should render confirmation message and buttons', () => {
    const compiled = fixture.nativeElement as HTMLElement;

    expect(compiled.querySelector('mat-dialog-content')?.textContent).toContain(
      'Are you sure you want to leave this page?'
    );

    const buttons = compiled.querySelectorAll('button');
    expect(buttons[0].textContent).toContain('Stay on Page');
    expect(buttons[1].textContent).toContain('Leave Page');
  });

  it('should render details passed in data', async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), ConfirmationDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialogRef, useValue: dialogRef },
        {
          provide: MAT_DIALOG_DATA,
          useValue: {
            title: 'Confirm',
            message: 'Are you sure?',
            details: ['Some detail line'],
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ConfirmationDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.details-list')?.textContent).toContain(
      'Some detail line'
    );
  });

  describe('with something to check before the question', () => {
    let progress: (step: string) => void;
    let resolveCheck: (changes: Partial<ConfirmationDialogData>) => void;

    /** Ends the check and waits until the dialog has the question. */
    const finish = async (changes: Partial<ConfirmationDialogData>) => {
      resolveCheck(changes);
      await vi.waitFor(() =>
        expect(content().querySelector('mat-spinner')).toBeNull()
      );
    };
    const button = (name: string) =>
      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
        `[data-testid="${name}"]`
      )!;
    const content = () =>
      (fixture.nativeElement as HTMLElement).querySelector(
        'mat-dialog-content'
      )!;

    beforeEach(async () => {
      const data: ConfirmationDialogData = {
        title: 'Remove the copy?',
        message: 'The server keeps the project.',
        details: ['2 databases'],
        check: onProgress =>
          new Promise(resolve => {
            progress = onProgress;
            resolveCheck = resolve;
          }),
      };
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [translocoTestProvider(), ConfirmationDialogComponent],
        providers: [
          provideZonelessChangeDetection(),
          { provide: MatDialogRef, useValue: dialogRef },
          { provide: MAT_DIALOG_DATA, useValue: data },
        ],
      });
      fixture = TestBed.createComponent(ConfirmationDialogComponent);
      await fixture.whenStable();
    });

    it('shows its steps and only lets the user cancel meanwhile', async () => {
      progress('Sending chapter 5');
      await fixture.whenStable();

      expect(content().textContent?.trim()).toBe('Sending chapter 5');
      expect(content().querySelector('mat-spinner')).not.toBeNull();
      expect(button('confirm-delete-button').disabled).toBe(true);
      expect(button('cancel-dialog-button').disabled).toBe(false);
    });

    it('asks the question as given if nothing came up', async () => {
      await finish({});

      expect(content().textContent).toContain('The server keeps the project.');
      expect(content().textContent).toContain('2 databases');
      expect(content().querySelector('input')).toBeNull();
      expect(button('confirm-delete-button').disabled).toBe(false);
    });

    it('asks what the check found instead', async () => {
      await finish({
        message: 'Only this device has them.',
        details: ['Chapter 5'],
        requireConfirmationText: 'DELETE',
      });

      expect(content().textContent).toContain('Only this device has them.');
      expect(content().textContent).toContain('Chapter 5');
      expect(content().textContent).not.toContain('The server keeps');
      expect(content().textContent).not.toContain('2 databases');
      expect(button('confirm-delete-button').disabled).toBe(true);

      fixture.componentInstance.model.set({ confirmationInput: 'DELETE' });
      await fixture.whenStable();
      expect(button('confirm-delete-button').disabled).toBe(false);
    });
  });

  it('should update details reactively via setDetails', () => {
    component.setDetails(['Updated detail']);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.details-list')?.textContent).toContain(
      'Updated detail'
    );
  });
});
