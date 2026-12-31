import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { type UnifiedSnapshot } from '@services/project/unified-snapshot.service';
import { type MockedObject, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  RestoreSnapshotDialogComponent,
  type RestoreSnapshotDialogData,
} from './restore-snapshot-dialog.component';

describe('RestoreSnapshotDialogComponent', () => {
  let component: RestoreSnapshotDialogComponent;
  let fixture: ComponentFixture<RestoreSnapshotDialogComponent>;
  let dialogRefMock: MockedObject<MatDialogRef<RestoreSnapshotDialogComponent>>;

  const mockSnapshot: UnifiedSnapshot = {
    id: 'snap-1',
    documentId: 'doc-1',
    name: 'Test Snapshot',
    description: 'A test snapshot',
    wordCount: 1000,
    createdAt: '2024-01-15T10:30:00Z',
    isLocal: true,
    isSynced: false,
  };

  /** Opens the window for a chapter; `data` is what differs from that. */
  const open = (data: Partial<RestoreSnapshotDialogData> = {}) => {
    dialogRefMock = {
      close: vi.fn(),
    } as unknown as MockedObject<MatDialogRef<RestoreSnapshotDialogComponent>>;

    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), RestoreSnapshotDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialogRef, useValue: dialogRefMock },
        {
          provide: MAT_DIALOG_DATA,
          useValue: {
            snapshot: mockSnapshot,
            currentWordCount: 1500,
            canUndo: true,
            ...data,
          } satisfies RestoreSnapshotDialogData,
        },
      ],
    });

    fixture = TestBed.createComponent(RestoreSnapshotDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  };

  const shownText = () => (fixture.nativeElement as HTMLElement).textContent;

  it.each([
    ['says that Undo brings the text of a chapter back', true],
    ['warns when the restore is final, as for a character', false],
  ])('%s', (_name, canUndo) => {
    open({ canUndo });

    expect(shownText().includes('Undo brings your current text back')).toBe(
      canUndo
    );
    expect(shownText().includes('This action cannot be undone')).toBe(!canUndo);
  });

  describe('onConfirm', () => {
    it('should close dialog with true', () => {
      open();
      component.onConfirm();

      expect(dialogRefMock.close).toHaveBeenCalledWith(true);
    });
  });

  describe('onCancel', () => {
    it('should close dialog with false', () => {
      open();
      component.onCancel();

      expect(dialogRefMock.close).toHaveBeenCalledWith(false);
    });
  });

  describe('formatDate', () => {
    it('should format date string correctly', () => {
      open();
      const result = component.formatDate('2024-01-15T10:30:00Z');

      // The exact format depends on locale
      expect(result).toContain('2024');
    });

    it('should handle invalid date gracefully', () => {
      open();
      const result = component.formatDate('invalid-date');

      // Invalid date should return "Invalid Date" string
      expect(result).toBe('Invalid Date');
    });
  });

  describe('with undefined currentWordCount', () => {
    it('should handle undefined current word count', () => {
      open({ currentWordCount: undefined });

      expect(shownText()).not.toContain('Current document:');
    });
  });
});
