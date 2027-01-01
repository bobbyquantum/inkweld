import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { SwUpdate, type VersionReadyEvent } from '@angular/service-worker';
import { ConfirmationDialogComponent } from '@dialogs/confirmation-dialog/confirmation-dialog.component';
import type { prefetchUpdate as prefetchUpdateFn } from '@utils/update-download';
import { of, Subject } from 'rxjs';
import { type Mock, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { UpdateService } from './update.service';
import { LAST_SEEN_VERSION_KEY } from './whats-new.service';

describe('UpdateService', () => {
  let service: UpdateService;
  let swUpdateMock: any;
  let dialogMock: any;
  let versionUpdatesSubject: Subject<any>;
  let unrecoverableSubject: Subject<any>;
  let prefetchUpdate: Mock<typeof prefetchUpdateFn>;

  beforeEach(() => {
    localStorage.removeItem(LAST_SEEN_VERSION_KEY);
    prefetchUpdate = vi
      .fn<typeof prefetchUpdateFn>()
      .mockResolvedValue(undefined);
    versionUpdatesSubject = new Subject();
    unrecoverableSubject = new Subject();
    swUpdateMock = {
      isEnabled: true,
      versionUpdates: versionUpdatesSubject.asObservable(),
      unrecoverable: unrecoverableSubject.asObservable(),
      checkForUpdate: vi.fn().mockResolvedValue(true),
    };

    dialogMock = {
      open: vi.fn().mockReturnValue({
        afterClosed: vi.fn().mockReturnValue(of(true)),
      }),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        UpdateService,
        { provide: SwUpdate, useValue: swUpdateMock },
        { provide: MatDialog, useValue: dialogMock },
      ],
    });

    // Mock window.location.reload
    Object.defineProperty(window, 'location', {
      writable: true,
      value: { reload: vi.fn() },
    });

    // Default to online. `configurable` matters: without it the property is
    // frozen for the whole worker, and any later spec that spies on the getter
    // fails with "Cannot redefine property: onLine".
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      writable: true,
      value: true,
    });

    service = TestBed.inject(UpdateService);
    // Pin the running version so the spec doesn't depend on the release.
    (service as { currentVersion: string }).currentVersion = '1.0.0-beta.1';
    (service as unknown as { prefetchUpdate: unknown }).prefetchUpdate =
      prefetchUpdate;
    service.initialize();
  });

  function readyWith(
    appData: object | undefined,
    hash = 'v2'
  ): VersionReadyEvent {
    return {
      type: 'VERSION_READY',
      currentVersion: { hash: 'v1' },
      latestVersion: { hash, appData },
    };
  }

  const beta3 = {
    version: '1.0.0-beta.3',
    releases: [
      { version: '1.0.0-beta.3', highlights: ['Word sprints'], more: 2 },
      { version: '1.0.0-beta.2', highlights: ['Faster sync'], more: 0 },
      { version: '1.0.0-beta.1', highlights: ['Old news'], more: 0 },
    ],
  };

  function answerDialog(answer: boolean | undefined): void {
    dialogMock.open.mockReturnValue({ afterClosed: () => of(answer) });
  }

  it('should apply update by reloading the page', () => {
    service.applyUpdate();
    expect(window.location.reload).toHaveBeenCalled();
  });

  describe('once an update is ready', () => {
    it('offers it without opening a dialog', () => {
      versionUpdatesSubject.next(readyWith(beta3));

      expect(service.ready()).toMatchObject({
        hash: 'v2',
        version: '1.0.0-beta.3',
      });
      expect(service.updateAvailable()).toBe(true);
      expect(dialogMock.open).not.toHaveBeenCalled();
      expect(window.location.reload).not.toHaveBeenCalled();
    });

    it('shows what is new since the running version when asked to update', () => {
      versionUpdatesSubject.next(readyWith(beta3));
      service.showUpdate();

      expect(dialogMock.open).toHaveBeenCalledExactlyOnceWith(
        ConfirmationDialogComponent,
        {
          data: {
            title: 'Beta Update Available',
            message:
              "Inkweld 1.0.0-beta.3 is ready to install (you have 1.0.0-beta.1). What's new:",
            details: [
              'Word sprints',
              'Faster sync',
              '…and 2 more changes in About → Changelog',
            ],
            confirmText: 'Update now',
            cancelText: 'Later',
          },
        }
      );
    });

    it('labels a move from beta to a stable release', () => {
      versionUpdatesSubject.next(
        readyWith({
          version: '1.0.0',
          releases: [{ version: '1.0.0', highlights: ['Done'], more: 0 }],
        })
      );
      service.showUpdate();

      const { data } = dialogMock.open.mock.lastCall[1];
      expect(data.title).toBe('Stable Release Available');
      expect(data.details).toEqual(['Done']);
    });

    it('updates from the notes, and does not announce them again', () => {
      versionUpdatesSubject.next(readyWith(beta3));
      service.showUpdate();

      expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe('1.0.0-beta.3');
      expect(window.location.reload).toHaveBeenCalledTimes(1);
    });

    it.each([false, undefined])(
      'puts the update off when the notes are closed with %s',
      answer => {
        answerDialog(answer);
        versionUpdatesSubject.next(readyWith(beta3));
        service.showUpdate();

        expect(service.ready()).toBeNull();
        expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBeNull();
        expect(window.location.reload).not.toHaveBeenCalled();
      }
    );

    it.each([
      ['no appData', undefined, null],
      // A preview build between releases keeps the released version.
      ['the running version', { ...beta3, version: '1.0.0-beta.1' }, null],
      [
        'no highlights',
        { version: '1.0.0-beta.2', releases: [] },
        '1.0.0-beta.2',
      ],
    ])('updates at once to a build with %s', (_, appData, version) => {
      versionUpdatesSubject.next(readyWith(appData));
      expect(service.ready()).toEqual({ hash: 'v2', version, notes: null });

      service.showUpdate();
      expect(dialogMock.open).not.toHaveBeenCalled();
      expect(window.location.reload).toHaveBeenCalledTimes(1);
      // Nobody saw any notes, so the "updated" notice may still show.
      expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBeNull();
    });

    it('does not offer a build again that was put off', () => {
      versionUpdatesSubject.next(readyWith(undefined));
      service.dismissUpdate('v2');
      versionUpdatesSubject.next(readyWith(undefined));
      expect(service.ready()).toBeNull();

      service.showUpdate();
      expect(window.location.reload).not.toHaveBeenCalled();
    });

    it('keeps offering a newer build that became ready meanwhile', () => {
      const closed = new Subject<boolean>();
      dialogMock.open.mockReturnValue({ afterClosed: () => closed });
      versionUpdatesSubject.next(readyWith(beta3));
      service.showUpdate();
      versionUpdatesSubject.next(readyWith(undefined, 'v3'));
      closed.next(false);

      expect(service.ready()?.hash).toBe('v3');
    });
  });

  describe('while an update downloads', () => {
    const detected = (hash = 'v2', appData?: object) => ({
      type: 'VERSION_DETECTED',
      version: { hash, appData },
    });
    /** The progress callback and signal of the latest prefetch. */
    const prefetch = () => {
      const [signal, onProgress] = prefetchUpdate.mock.lastCall!;
      return { signal, onProgress };
    };

    afterEach(() => vi.useRealTimers());

    it('says which version it is and how far it got', () => {
      versionUpdatesSubject.next(
        detected('v2', { version: '1.0.0-beta.2', releases: [] })
      );
      expect(service.download()).toEqual({
        hash: 'v2',
        version: '1.0.0-beta.2',
        progress: null,
      });

      prefetch().onProgress(50, 200);
      expect(service.download()?.progress).toBe(25);
    });

    it('names no version when the build has the same one', () => {
      versionUpdatesSubject.next(
        detected('v2', { version: '1.0.0-beta.1', releases: [] })
      );
      expect(service.download()?.version).toBeNull();
    });

    it('ends when the update is ready', () => {
      versionUpdatesSubject.next(detected());
      versionUpdatesSubject.next(readyWith(undefined));
      expect(service.download()).toBeNull();
      expect(prefetch().signal.aborted).toBe(true);

      prefetch().onProgress(200, 200);
      expect(service.download()).toBeNull();
    });

    it('ends when the download fails, and can start again', () => {
      versionUpdatesSubject.next(detected());
      versionUpdatesSubject.next({
        type: 'VERSION_INSTALLATION_FAILED',
        version: { hash: 'v2' },
        error: 'offline',
      });
      expect(service.download()).toBeNull();

      versionUpdatesSubject.next(detected());
      expect(service.download()).not.toBeNull();
    });

    it('goes on when the prefetch fails', async () => {
      prefetchUpdate.mockRejectedValue(new Error('offline'));
      versionUpdatesSubject.next(detected());
      await Promise.resolve();
      expect(service.download()).not.toBeNull();
    });

    it('takes a second check that finds the same build as one download', () => {
      versionUpdatesSubject.next(detected());
      versionUpdatesSubject.next(detected());
      expect(prefetchUpdate).toHaveBeenCalledTimes(1);

      versionUpdatesSubject.next(readyWith(undefined));
      versionUpdatesSubject.next(detected());
      versionUpdatesSubject.next(readyWith(undefined));
      expect(service.download()).toBeNull();
    });

    it('moves on to a newer build', () => {
      versionUpdatesSubject.next(detected('v2'));
      const first = prefetch();
      versionUpdatesSubject.next(detected('v3'));
      expect(first.signal.aborted).toBe(true);

      versionUpdatesSubject.next(readyWith(undefined));
      expect(service.download()?.hash).toBe('v3');
    });

    it('stops saying so when nothing has come for a while', () => {
      vi.useFakeTimers();
      versionUpdatesSubject.next(detected());
      vi.advanceTimersByTime(4 * 60 * 1000);
      prefetch().onProgress(1, 200);
      vi.advanceTimersByTime(4 * 60 * 1000);
      expect(service.download()).not.toBeNull();

      vi.advanceTimersByTime(60 * 1000);
      expect(service.download()).toBeNull();
    });
  });

  it('checks again on coming back after a while', () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now');
    swUpdateMock.checkForUpdate.mockClear();

    clock.mockReturnValue(now + 60 * 1000);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(swUpdateMock.checkForUpdate).not.toHaveBeenCalled();

    clock.mockReturnValue(now + 60 * 60 * 1000);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(swUpdateMock.checkForUpdate).toHaveBeenCalledTimes(1);
    clock.mockRestore();
  });

  it('should handle checkForUpdate error gracefully', async () => {
    swUpdateMock.checkForUpdate.mockRejectedValue(new Error('Network error'));
    const result = await service.checkForUpdate();
    expect(result).toBe(false);
  });

  it('should skip update check when offline', async () => {
    swUpdateMock.checkForUpdate.mockClear();
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      writable: true,
      value: false,
    });
    const result = await service.checkForUpdate();
    expect(result).toBe(false);
    expect(swUpdateMock.checkForUpdate).not.toHaveBeenCalled();
  });

  it('should reload on unrecoverable state when online', () => {
    unrecoverableSubject.next({ reason: 'Hash mismatch' });
    expect(window.location.reload).toHaveBeenCalled();
  });

  it('should not reload on unrecoverable state when offline', () => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      writable: true,
      value: false,
    });
    unrecoverableSubject.next({ reason: 'Hash mismatch' });
    expect(window.location.reload).not.toHaveBeenCalled();
  });
});

describe('UpdateService without SwUpdate', () => {
  let service: UpdateService;
  let dialogMock: any;

  beforeEach(() => {
    dialogMock = {
      open: vi.fn().mockReturnValue({
        afterClosed: vi.fn().mockReturnValue(of(true)),
      }),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        UpdateService,
        { provide: MatDialog, useValue: dialogMock },
        // No SwUpdate provider - it will be null via optional injection
      ],
    });

    service = TestBed.inject(UpdateService);
  });

  it('should return false when checking for update without SwUpdate', async () => {
    const result = await service.checkForUpdate();
    expect(result).toBe(false);
  });

  it('should report updateAvailable as false', () => {
    expect(service.updateAvailable()).toBe(false);
  });
});
