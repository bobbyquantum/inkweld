import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import {
  PublishingPhase,
  type PublishingProgress,
  PublishService,
} from '@services/publish';
import { BehaviorSubject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  PublishingProgressDialogComponent,
  type PublishingProgressDialogData,
} from './publishing-progress-dialog.component';

describe('PublishingProgressDialogComponent', () => {
  let component: PublishingProgressDialogComponent;
  let dialogRefMock: { close: ReturnType<typeof vi.fn> };
  let publishServiceMock: {
    progress$: BehaviorSubject<PublishingProgress>;
    currentProgress: PublishingProgress;
    publish: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
  };
  const dialogData: PublishingProgressDialogData = {
    planId: 'plan-1',
    filename: 'test-output.epub',
    skipSync: false,
  };

  const initialProgress: PublishingProgress = {
    phase: PublishingPhase.IDLE,
    overallProgress: 0,
    message: '',
    cancellable: true,
  };

  beforeEach(async () => {
    dialogRefMock = {
      close: vi.fn(),
    };

    publishServiceMock = {
      progress$: new BehaviorSubject<PublishingProgress>(initialProgress),
      currentProgress: initialProgress,
      publish: vi.fn().mockResolvedValue({ success: true }),
      cancel: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        PublishingProgressDialogComponent,
        MatDialogModule,
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialogRef, useValue: dialogRefMock },
        { provide: MAT_DIALOG_DATA, useValue: dialogData },
        { provide: PublishService, useValue: publishServiceMock },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(PublishingProgressDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should start publishing on init', () => {
    expect(publishServiceMock.publish).toHaveBeenCalledWith('plan-1', {
      filename: 'test-output.epub',
      skipSync: false,
    });
  });

  describe('getPhaseIcon', () => {
    it('should return default icon for unknown phase', () => {
      expect(component.getPhaseIcon('unknown' as PublishingPhase)).toBe(
        'hourglass_empty'
      );
    });
  });

  describe('phaseKey', () => {
    it.each([
      [PublishingPhase.IDLE, 'publish.progress.phases.preparing'],
      [PublishingPhase.INITIALIZING, 'publish.progress.phases.initializing'],
      [PublishingPhase.SYNCING, 'publish.progress.phases.syncingDocuments'],
      [PublishingPhase.GENERATING, 'publish.progress.phases.generatingOutput'],
      [PublishingPhase.FINALIZING, 'publish.progress.phases.finalizing'],
      [PublishingPhase.COMPLETE, 'publish.progress.phases.complete'],
      [PublishingPhase.ERROR, 'publish.progress.phases.error'],
      [PublishingPhase.CANCELLED, 'publish.progress.phases.cancelled'],
      ['unknown' as PublishingPhase, 'publish.progress.phases.processing'],
    ])('should name %s "%s"', (phase, key) => {
      expect(component.phaseKey(phase)).toBe(key);
    });
  });

  describe('isFinalPhase', () => {
    it.each([
      [PublishingPhase.COMPLETE, true],
      [PublishingPhase.ERROR, true],
      [PublishingPhase.CANCELLED, true],
      [PublishingPhase.IDLE, false],
      [PublishingPhase.SYNCING, false],
      [PublishingPhase.GENERATING, false],
    ])('should return for %s: %s', (phase, final) => {
      expect(component.isFinalPhase(phase)).toBe(final);
    });
  });

  describe('onCancel', () => {
    it('should call cancel when cancellable', () => {
      publishServiceMock.currentProgress = {
        ...initialProgress,
        cancellable: true,
      };

      component.onCancel();

      expect(publishServiceMock.cancel).toHaveBeenCalled();
      expect(dialogRefMock.close).not.toHaveBeenCalled();
    });

    it('should close dialog when not cancellable', () => {
      publishServiceMock.currentProgress = {
        ...initialProgress,
        cancellable: false,
      };

      component.onCancel();

      expect(publishServiceMock.cancel).not.toHaveBeenCalled();
      expect(dialogRefMock.close).toHaveBeenCalledWith({
        success: false,
        cancelled: true,
      });
    });
  });

  describe('onClose', () => {
    it('should close with success on COMPLETE phase', () => {
      publishServiceMock.currentProgress = {
        phase: PublishingPhase.COMPLETE,
        overallProgress: 100,
        message: 'Done',
        cancellable: false,
      };

      component.onClose();

      expect(dialogRefMock.close).toHaveBeenCalledWith({
        success: true,
        error: undefined,
        cancelled: false,
      });
    });

    it('should close with error on ERROR phase', () => {
      publishServiceMock.currentProgress = {
        phase: PublishingPhase.ERROR,
        overallProgress: 50,
        message: 'Failed',
        error: 'Something went wrong',
        cancellable: false,
      };

      component.onClose();

      expect(dialogRefMock.close).toHaveBeenCalledWith({
        success: false,
        error: 'Something went wrong',
        cancelled: false,
      });
    });

    it('should close with cancelled on CANCELLED phase', () => {
      publishServiceMock.currentProgress = {
        phase: PublishingPhase.CANCELLED,
        overallProgress: 25,
        message: 'Cancelled',
        cancellable: false,
      };

      component.onClose();

      expect(dialogRefMock.close).toHaveBeenCalledWith({
        success: false,
        error: undefined,
        cancelled: true,
      });
    });
  });

  describe('progress subscription', () => {
    it('should auto-close on COMPLETE after delay', () => {
      vi.useFakeTimers();

      // Emit complete progress
      publishServiceMock.progress$.next({
        phase: PublishingPhase.COMPLETE,
        overallProgress: 100,
        message: 'Done',
        cancellable: false,
      });

      // Fast-forward through the timeout
      vi.advanceTimersByTime(1500);

      expect(dialogRefMock.close).toHaveBeenCalledWith({
        success: true,
      });

      vi.useRealTimers();
    });

    it('should close on CANCELLED', () => {
      publishServiceMock.progress$.next({
        phase: PublishingPhase.CANCELLED,
        overallProgress: 0,
        message: 'Cancelled',
        cancellable: false,
      });

      expect(dialogRefMock.close).toHaveBeenCalledWith({
        success: false,
        cancelled: true,
      });
    });

    it('should not close on ERROR phase', () => {
      publishServiceMock.progress$.next({
        phase: PublishingPhase.ERROR,
        overallProgress: 50,
        message: 'Error',
        error: 'Failed',
        cancellable: false,
      });

      expect(dialogRefMock.close).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('should handle publish failure', async () => {
      publishServiceMock.publish.mockResolvedValue({ success: false });

      // Re-initialize to trigger publish
      const fixture = TestBed.createComponent(
        PublishingProgressDialogComponent
      );
      fixture.detectChanges();
      await fixture.whenStable();

      expect(publishServiceMock.publish).toHaveBeenCalledTimes(2);
      // Stays open so the error can be read
      expect(dialogRefMock.close).not.toHaveBeenCalled();
    });

    it('should handle publish exception', async () => {
      publishServiceMock.publish.mockRejectedValue(new Error('Network error'));

      // Re-initialize to trigger publish
      const fixture = TestBed.createComponent(
        PublishingProgressDialogComponent
      );
      fixture.detectChanges();
      await fixture.whenStable();

      expect(publishServiceMock.publish).toHaveBeenCalledTimes(2);
      // Stays open so the error can be read
      expect(dialogRefMock.close).not.toHaveBeenCalled();
    });
  });
});
