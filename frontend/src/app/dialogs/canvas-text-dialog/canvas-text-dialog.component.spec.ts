import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { CANVAS_BUNDLED_FONTS } from '@inkweld/canvas';
import { type MockedObject, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  CanvasTextDialogComponent,
  type CanvasTextDialogData,
} from './canvas-text-dialog.component';

describe('CanvasTextDialogComponent', () => {
  let component: CanvasTextDialogComponent;
  let fixture: ComponentFixture<CanvasTextDialogComponent>;
  let mockDialogRef: MockedObject<MatDialogRef<CanvasTextDialogComponent>>;
  let data: CanvasTextDialogData;

  const mockData: CanvasTextDialogData = {
    title: 'Add Text',
    text: 'Hello',
    color: '#333333',
    fontFamily: 'Arial',
    fontStyle: 'normal',
    fontSize: 18,
  };

  beforeEach(async () => {
    data = { ...mockData };
    mockDialogRef = {
      close: vi.fn(),
    } as Partial<MatDialogRef<CanvasTextDialogComponent>> as MockedObject<
      MatDialogRef<CanvasTextDialogComponent>
    >;

    await TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        CanvasTextDialogComponent,
        MatDialogModule,
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialogRef, useValue: mockDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: data },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(CanvasTextDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  describe('the text field', () => {
    /** The part of the text that typing would replace. */
    async function selectedText(isSample: boolean): Promise<string> {
      fixture.destroy();
      data.isSample = isSample;
      fixture = TestBed.createComponent(CanvasTextDialogComponent);
      await fixture.whenStable();
      const { value, selectionStart, selectionEnd } = (
        fixture.nativeElement as HTMLElement
      ).querySelector('textarea')!;
      expect(value).toBe('Hello');
      return value.slice(selectionStart, selectionEnd);
    }

    it('selects a sample, so that typing replaces it', async () => {
      expect(await selectedText(true)).toBe('Hello');
    });

    it('does not select a text that somebody wrote', async () => {
      expect(await selectedText(false)).toBe('');
    });
  });

  it('should initialize text control with provided text', () => {
    expect(component['form'].text().value()).toBe('Hello');
  });

  it('should initialize selected color', () => {
    expect(component['selectedColor']).toBe('#333333');
  });

  it('should close dialog on cancel', () => {
    component['onCancel']();
    expect(mockDialogRef.close).toHaveBeenCalledWith();
  });

  it('should close with result on confirm when valid', () => {
    component['form'].text().value.set('New text');
    component['selectedColor'] = '#FF0000';
    component['onConfirm']();
    expect(mockDialogRef.close).toHaveBeenCalledWith({
      text: 'New text',
      color: '#FF0000',
      fontFamily: 'Arial',
      fontStyle: 'normal',
      fontSize: 18,
      lineHeight: undefined,
      letterSpacing: undefined,
    });
  });

  it('should offer the fonts Inkweld ships, and the one the text has', () => {
    const fonts = component['fonts'];
    for (const font of CANVAS_BUNDLED_FONTS) expect(fonts).toContain(font);
    expect(fonts).toContain('Arial');
    expect(new Set(fonts).size).toBe(fonts.length);
  });

  it('should return the typography that was chosen', () => {
    component['form'].fontFamily().value.set('EB Garamond');
    component['form'].fontStyle().value.set('bold italic');
    component['form'].fontSize().value.set(72);
    component['form'].lineHeight().value.set(1.4);
    component['form'].letterSpacing().value.set(6);
    component['onConfirm']();

    expect(mockDialogRef.close).toHaveBeenCalledWith(
      expect.objectContaining({
        fontFamily: 'EB Garamond',
        fontStyle: 'bold italic',
        fontSize: 72,
        lineHeight: 1.4,
        letterSpacing: 6,
      })
    );
  });

  it.each([
    ['a font size of zero', 'fontSize', 0],
    ['a line height of zero', 'lineHeight', 0],
    ['a huge line height', 'lineHeight', 11],
    ['huge letter spacing', 'letterSpacing', 2000],
  ] as const)('should not close with %s', (_name, field, value) => {
    component['form'][field]().value.set(value);
    component['onConfirm']();
    expect(mockDialogRef.close).not.toHaveBeenCalled();
  });

  it('should not close on confirm when text is empty', () => {
    component['form'].text().value.set('');
    component['onConfirm']();
    expect(mockDialogRef.close).not.toHaveBeenCalled();
  });

  it('should update color on colorChange', () => {
    component['onColorChange']('#00FF00');
    expect(component['selectedColor']).toBe('#00FF00');
  });
});
