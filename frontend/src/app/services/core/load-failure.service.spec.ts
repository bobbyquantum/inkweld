import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NavigationEnd, NavigationError, Router } from '@angular/router';
import { Subject } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { LoadFailureService } from './load-failure.service';

describe('LoadFailureService', () => {
  let routerEvents: Subject<NavigationEnd | NavigationError>;
  let action: Subject<void>;
  let snackBar: { open: Mock };
  let fetchMock: Mock;

  const FAILED_IMPORT =
    'Failed to fetch dynamically imported module: http://nas:8333/chunk-A.js';

  const pageFailed = (error: unknown = new TypeError(FAILED_IMPORT)): void =>
    routerEvents.next(new NavigationError(1, '/alice/novel/settings', error));

  /** What the browser reports when nobody catches a rejected promise. */
  const nobodyCaught = (reason: unknown): void => {
    globalThis.dispatchEvent(
      Object.assign(new Event('unhandledrejection'), { reason })
    );
  };

  const settled = (): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, 0));

  beforeEach(() => {
    routerEvents = new Subject();
    action = new Subject();
    snackBar = {
      open: vi.fn().mockReturnValue({ onAction: () => action.asObservable() }),
    };
    fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        { provide: Router, useValue: { events: routerEvents.asObservable() } },
        { provide: MatSnackBar, useValue: snackBar },
      ],
    });
    TestBed.inject(LoadFailureService).initialize();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('offers to reload when a page cannot be loaded and the server answers', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });

    pageFailed();
    await vi.waitFor(() => expect(snackBar.open).toHaveBeenCalled());

    expect(fetchMock).toHaveBeenCalledWith(
      document.baseURI,
      expect.objectContaining({ cache: 'no-store' })
    );
    expect(snackBar.open).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('Inkweld was updated'),
      'Reload',
      expect.anything()
    );
    expect(reload).not.toHaveBeenCalled();
    action.next();
    expect(reload).toHaveBeenCalledOnce();
  });

  it.each([
    ['is out of reach', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['is starting up', () => Promise.resolve({ ok: false })],
  ])(
    'offers no reload while the server %s: it would take the page away',
    async (_, answer) => {
      const reload = vi.fn();
      vi.stubGlobal('location', { reload });
      fetchMock.mockImplementation(answer);

      pageFailed();
      await vi.waitFor(() => expect(snackBar.open).toHaveBeenCalled());

      expect(snackBar.open).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('Check your connection'),
        'Close',
        expect.anything()
      );
      action.next();
      expect(reload).not.toHaveBeenCalled();
    }
  );

  it.each([
    FAILED_IMPORT,
    'error loading dynamically imported module: http://nas:8333/chunk-A.js',
    'Importing a module script failed.',
    "'text/html' is not a valid JavaScript MIME type.",
  ])('tells of a dialog that cannot be loaded (%s)', async message => {
    nobodyCaught(new TypeError(message));

    await vi.waitFor(() =>
      expect(snackBar.open).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('Inkweld was updated'),
        'Reload',
        expect.anything()
      )
    );
  });

  it('says it once when the router and the browser both report a page', async () => {
    pageFailed();
    nobodyCaught(new TypeError(FAILED_IMPORT));
    await vi.waitFor(() => expect(snackBar.open).toHaveBeenCalled());
    await settled();

    expect(snackBar.open).toHaveBeenCalledOnce();
  });

  it('says it again when the page is opened again', async () => {
    pageFailed();
    await vi.waitFor(() => expect(snackBar.open).toHaveBeenCalledTimes(1));
    await settled();

    pageFailed();
    await vi.waitFor(() => expect(snackBar.open).toHaveBeenCalledTimes(2));
  });

  it('stays quiet about pages that open and about other errors', async () => {
    routerEvents.next(new NavigationEnd(1, '/', '/'));
    pageFailed(new Error('Something else'));
    nobodyCaught(new Error('Something else'));
    nobodyCaught('a string');
    nobodyCaught(undefined);
    await settled();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(snackBar.open).not.toHaveBeenCalled();
  });

  it('stops listening with the app', async () => {
    TestBed.resetTestingModule();

    pageFailed();
    nobodyCaught(new TypeError(FAILED_IMPORT));
    await settled();

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
