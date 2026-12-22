import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { type MockedObject, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  CanvasColorDialogComponent,
  type CanvasColorDialogData,
} from './canvas-color-dialog.component';

describe('CanvasColorDialogComponent', () => {
  let component: CanvasColorDialogComponent;
  let fixture: ComponentFixture<CanvasColorDialogComponent>;
  let mockDialogRef: MockedObject<MatDialogRef<CanvasColorDialogComponent>>;

  const mockData: CanvasColorDialogData = {
    title: 'Edit Colors',
    showFill: true,
    showStroke: true,
    fill: '#FF0000',
    stroke: '#000000',
  };

  beforeEach(async () => {
    mockDialogRef = {
      close: vi.fn(),
    } as Partial<MatDialogRef<CanvasColorDialogComponent>> as MockedObject<
      MatDialogRef<CanvasColorDialogComponent>
    >;

    await TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        CanvasColorDialogComponent,
        MatDialogModule,
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialogRef, useValue: mockDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: mockData },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(CanvasColorDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should initialize fill and stroke from data', () => {
    expect(component['selectedFill']).toBe('#FF0000');
    expect(component['selectedStroke']).toBe('#000000');
  });

  it('should close dialog on cancel', () => {
    component['onCancel']();
    expect(mockDialogRef.close).toHaveBeenCalledWith();
  });

  it('returns only the colours that were changed', () => {
    component['onStrokeChange']('#0000FF');
    component['onConfirm']();
    expect(mockDialogRef.close).toHaveBeenCalledWith({ stroke: '#0000FF' });
  });

  it('returns a null fill when the fill is removed', () => {
    component['onNoFill']();
    component['onConfirm']();
    expect(mockDialogRef.close).toHaveBeenCalledWith({ fill: null });
  });

  it('should update fill color', () => {
    component['onFillChange']('#00FF00');
    expect(component['selectedFill']).toBe('#00FF00');
  });

  it('should update stroke color', () => {
    component['onStrokeChange']('#0000FF');
    expect(component['selectedStroke']).toBe('#0000FF');
  });

  it('leaves an unfilled shape unfilled when only looked at', async () => {
    const fillOnlyData: CanvasColorDialogData = {
      title: 'Edit Colors',
      showFill: true,
      showStroke: false,
    };

    await TestBed.resetTestingModule()
      .configureTestingModule({
        imports: [
          translocoTestProvider(),
          CanvasColorDialogComponent,
          MatDialogModule,
        ],
        providers: [
          provideZonelessChangeDetection(),
          { provide: MatDialogRef, useValue: mockDialogRef },
          { provide: MAT_DIALOG_DATA, useValue: fillOnlyData },
        ],
      })
      .compileComponents();

    const newFixture = TestBed.createComponent(CanvasColorDialogComponent);
    const newComponent = newFixture.componentInstance;
    newFixture.detectChanges();

    vi.clearAllMocks();
    newComponent['onConfirm']();
    expect(mockDialogRef.close).toHaveBeenCalledWith({});
  });
});
