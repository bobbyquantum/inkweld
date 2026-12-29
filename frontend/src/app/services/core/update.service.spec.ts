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

  it('should open dialog when VERSION_READY event is emitted', () => {
    const event: VersionReadyEvent = {
      type: 'VERSION_READY',
      currentVersion: { hash: 'v1' },
      latestVersion: { hash: 'v2' },
    };

    versionUpdatesSubject.next(event);

    expect(dialogMock.open).toHaveBeenCalledWith(
      ConfirmationDialogComponent,
      expect.objectContaining({
        data: expect.objectContaining({
          title: 'Update Available',
        }),
        // Not on a button, or a space typed into the text presses it.
        autoFocus: 'dialog',
      })
    );
  });

  it('should not reload page when dialog is cancelled', () => {
    dialogMock.open.mockReturnValue({
      afterClosed: vi.fn().mockReturnValue(of(false)),
    });

    const event: VersionReadyEvent = {
      type: 'VERSION_READY',
      currentVersion: { hash: 'v1' },
      latestVersion: { hash: 'v2' },
    };

    versionUpdatesSubject.next(event);

    expect(window.location.reload).not.toHaveBeenCalled();
  });

  it('should apply update by reloading the page', () => {
    service.applyUpdate();
    expect(window.location.reload).toHaveBeenCalled();
  });

  it('should not open a second dialog while one is already open', () => {
    dialogMock.open.mockReturnValue({
      afterClosed: vi.fn().mockReturnValue(new Subject<any>().asObservable()),
    });

    const event: VersionReadyEvent = {
      type: 'VERSION_READY',
      currentVersion: { hash: 'v1' },
      latestVersion: { hash: 'v2' },
    };

    versionUpdatesSubject.next(event);
    versionUpdatesSubject.next(event);

    expect(dialogMock.open).toHaveBeenCalledTimes(1);
  });

  function readyWith(appData: object | undefined): VersionReadyEvent {
    return {
      type: 'VERSION_READY',
      currentVersion: { hash: 'v1' },
      latestVersion: { hash: 'v2', appData },
    };
  }

  function openedData(): any {
    return dialogMock.open.mock.calls[0][1].data;
  }

  it('names the version, bump and highlights from the build appData', () => {
    versionUpdatesSubject.next(
      readyWith({
        version: '1.0.0-beta.3',
        releases: [
          { version: '1.0.0-beta.3', highlights: ['Word sprints'], more: 2 },
          { version: '1.0.0-beta.2', highlights: ['Faster sync'], more: 0 },
          { version: '1.0.0-beta.1', highlights: ['Old news'], more: 0 },
        ],
      })
    );

    expect(openedData()).toEqual(
      expect.objectContaining({
        title: 'Beta Update Available',
        message:
          "Inkweld 1.0.0-beta.3 is ready to install (you have 1.0.0-beta.1). What's new:",
        details: [
          'Word sprints',
          'Faster sync',
          '…and 2 more changes in About → Changelog',
        ],
      })
    );
  });

  it('labels a move from beta to a stable release', () => {
    versionUpdatesSubject.next(readyWith({ version: '1.0.0', releases: [] }));

    expect(openedData()).toEqual(
      expect.objectContaining({
        title: 'Stable Release Available',
        message:
          'Inkweld 1.0.0 is ready to install (you have 1.0.0-beta.1). Update now?',
        details: [],
      })
    );
  });

  it('marks the new version as seen when the update is accepted', () => {
    versionUpdatesSubject.next(
      readyWith({ version: '1.0.0-beta.2', releases: [] })
    );

    expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe('1.0.0-beta.2');
    expect(window.location.reload).toHaveBeenCalled();
  });

  it('uses the generic prompt when the build has the same version', () => {
    // A preview build between releases keeps the released version.
    versionUpdatesSubject.next(
      readyWith({ version: '1.0.0-beta.1', releases: [] })
    );

    expect(openedData()).toEqual(
      expect.objectContaining({
        title: 'Update Available',
        message: 'A new version of Inkweld is available. Update now?',
      })
    );
    expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBeNull();
  });

  it('uses the generic prompt when the build has no appData', () => {
    versionUpdatesSubject.next(readyWith(undefined));

    expect(openedData().title).toBe('Update Available');
    expect(openedData().details).toBeUndefined();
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
      dialogMock.open.mockReturnValue({ afterClosed: () => of(false) });
      versionUpdatesSubject.next(detected());
      versionUpdatesSubject.next(detected());
      expect(prefetchUpdate).toHaveBeenCalledTimes(1);

      versionUpdatesSubject.next(readyWith(undefined));
      versionUpdatesSubject.next(detected());
      versionUpdatesSubject.next(readyWith(undefined));
      expect(service.download()).toBeNull();
      expect(dialogMock.open).toHaveBeenCalledTimes(1);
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
