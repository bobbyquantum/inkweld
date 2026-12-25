import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  AddMediaDialogComponent,
  type AddMediaDialogData,
} from './add-media-dialog.component';

describe('AddMediaDialogComponent', () => {
  let component: AddMediaDialogComponent;
  let fixture: ComponentFixture<AddMediaDialogComponent>;
  let dialogRef: MatDialogRef<AddMediaDialogComponent>;

  function setup(data: AddMediaDialogData = { canGenerate: true }) {
    dialogRef = {
      close: vi.fn(),
    } as unknown as MatDialogRef<AddMediaDialogComponent>;

    TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        AddMediaDialogComponent,
        MatDialogModule,
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: MAT_DIALOG_DATA, useValue: data },
      ],
    });

    fixture = TestBed.createComponent(AddMediaDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  it('should close with upload on select("upload")', () => {
    setup();
    component.select('upload');
    expect(dialogRef.close).toHaveBeenCalledWith('upload');
  });

  it('should close with generate on select("generate")', () => {
    setup();
    component.select('generate');
    expect(dialogRef.close).toHaveBeenCalledWith('generate');
  });

  it('should disable generating when canGenerate is false', () => {
    setup({ canGenerate: false, generateTooltip: 'Not available' });
    const button: HTMLButtonElement = fixture.nativeElement.querySelector(
      '[data-testid="add-media-generate"]'
    );
    expect(button.disabled).toBe(true);
    expect(button.textContent).toContain('Not available');
  });
});
