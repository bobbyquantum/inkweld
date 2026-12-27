import { DestroyRef, inject, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NavigationError, Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

/**
 * How browsers word a failed `import()`: Chromium and Firefox, then Safari,
 * whose second message is for a server that sends the app's page instead.
 */
const FAILED_IMPORT =
  /dynamically imported module|importing a module script failed|is not a valid JavaScript MIME type/i;

/** How long the notice stays up. */
const NOTICE_DURATION_MS = 10_000;

/** A server that takes longer than this counts as out of reach. */
const SERVER_ANSWER_MS = 5_000;

/**
 * Says why nothing happens when a page or dialog can't be opened because its
 * code can't be loaded.
 *
 * Most pages and dialogs are loaded when they are first opened. After an
 * update the server no longer has the files of the version before, which a
 * window that stayed open still asks for. A service worker keeps them, but
 * there is none over plain http or in Home Assistant.
 */
@Injectable({
  providedIn: 'root',
})
export class LoadFailureService {
  private readonly router = inject(Router);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  /** A notice is on its way: one failure can be heard in both places. */
  private telling = false;

  /** Listen for failed pages (the router) and dialogs (nobody caught it). */
  initialize(): void {
    this.router.events
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => {
        if (event instanceof NavigationError) this.check(event.error);
      });

    const onRejection = (event: PromiseRejectionEvent): void => {
      this.check(event.reason);
    };
    globalThis.addEventListener('unhandledrejection', onRejection);
    this.destroyRef.onDestroy(() => {
      globalThis.removeEventListener('unhandledrejection', onRejection);
    });
  }

  private check(error: unknown): void {
    if (error instanceof Error && FAILED_IMPORT.test(error.message)) {
      void this.tell();
    }
  }

  private async tell(): Promise<void> {
    if (this.telling) return;
    this.telling = true;
    try {
      const [canReload] = await Promise.all([
        this.serverAnswers(),
        // The first page can fail before the translations are there
        firstValueFrom(this.transloco.selectTranslation()),
      ]);
      this.showNotice(canReload);
    } finally {
      this.telling = false;
    }
  }

  /**
   * Offer to reload only if that works. Without a connection it would take
   * away the page somebody is writing on.
   */
  private showNotice(canReload: boolean): void {
    const ref = this.snackBar.open(
      this.transloco.translate(
        canReload ? 'app.loadFailure.updated' : 'app.loadFailure.unreachable'
      ),
      this.transloco.translate(canReload ? 'app.loadFailure.reload' : 'close'),
      { duration: NOTICE_DURATION_MS }
    );
    if (canReload) {
      ref.onAction().subscribe(() => globalThis.location.reload());
    }
  }

  /** Whether the app's own page can be fetched right now. */
  private async serverAnswers(): Promise<boolean> {
    try {
      const response = await fetch(document.baseURI, {
        cache: 'no-store',
        signal: AbortSignal.timeout(SERVER_ANSWER_MS),
      });
      return response.ok;
    } catch {
      return false;
    }
  }
}
