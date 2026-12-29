import { computed, inject, Injectable, signal } from '@angular/core';

import { LoggerService } from './logger.service';
import { isRunningStandalone, isWebKit } from './pwa-install.service';
import { StorageContextService } from './storage-context.service';

/** Set once a browser that shows the question to the writer was asked */
export const PERSISTENCE_ASKED_KEY = 'inkweld-persistence-asked';
/** When the warning on the bookshelf was closed, in milliseconds */
export const STORAGE_WARNING_CLOSED_KEY = 'inkweld-storage-warning-closed';
/** How long a closed warning stays away */
export const STORAGE_WARNING_PAUSE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Asks the browser to keep the projects of a Browser profile, of which there
 * is no second copy. Without its yes it may delete them: Safari when Inkweld
 * wasn't opened for some weeks, the others when the disk is nearly full.
 *
 * Safari says yes only to an app on the home screen or in the Dock, and to
 * people who switched off its tracking prevention. Those are the ones whose
 * data it leaves alone, so its answer decides about {@link warns}.
 */
@Injectable({ providedIn: 'root' })
export class StoragePersistenceService {
  private readonly logger = inject(LoggerService);
  private readonly storageContext = inject(StorageContextService);
  private readonly navigator: Navigator | undefined = globalThis.navigator;

  /** What the browser answered last, null as long as it wasn't asked */
  private readonly kept = signal<boolean | null>(null);
  private readonly warningClosed = signal(this.wasClosedLately());

  /** Whether this browser deletes what a website stored after some weeks */
  readonly deletesUnvisited =
    isWebKit(this.navigator) && !isRunningStandalone(globalThis.window);

  /** Whether the bookshelf has to say that its projects can be deleted */
  readonly warns = computed(
    () =>
      this.deletesUnvisited &&
      this.kept() === false &&
      this.holdsOnlyCopy() &&
      !this.warningClosed()
  );

  /** Asks every browser, because the writer knows now what it is about. */
  async projectOpened(): Promise<void> {
    if (!this.holdsOnlyCopy()) return;
    if (this.showsQuestion() && !this.isFirstQuestion()) return;
    await this.ask();
  }

  /** Asks only the browsers that decide by themselves. */
  async shelfOpened(): Promise<void> {
    if (this.holdsOnlyCopy() && !this.showsQuestion()) await this.ask();
  }

  /** Close the warning. The danger stays, so it comes back after a while. */
  closeWarning(): void {
    this.warningClosed.set(true);
    try {
      localStorage.setItem(STORAGE_WARNING_CLOSED_KEY, String(Date.now()));
    } catch {
      // Storage is full or unavailable: gone until the page is loaded again
    }
  }

  private async ask(): Promise<void> {
    try {
      // Missing over plain http and in old browsers
      this.kept.set((await this.navigator?.storage?.persist?.()) ?? false);
    } catch (err) {
      this.logger.warn('StoragePersistence', 'The browser did not answer', err);
      this.kept.set(false);
    }
  }

  /** Projects that went to another profile are old copies here. */
  private holdsOnlyCopy(): boolean {
    const active = this.storageContext.activeConfig();
    return active?.type === 'local' && !active.migratedTo;
  }

  /** Firefox asks the person. Its iOS version calls itself FxiOS. */
  private showsQuestion(): boolean {
    return /\bFirefox\//.test(this.navigator?.userAgent ?? '');
  }

  /** Nobody wants to see the question with every project they open. */
  private isFirstQuestion(): boolean {
    try {
      if (localStorage.getItem(PERSISTENCE_ASKED_KEY)) return false;
      localStorage.setItem(PERSISTENCE_ASKED_KEY, 'true');
      return true;
    } catch {
      return false;
    }
  }

  private wasClosedLately(): boolean {
    try {
      const closedAt = Number(localStorage.getItem(STORAGE_WARNING_CLOSED_KEY));
      return Date.now() - closedAt < STORAGE_WARNING_PAUSE_MS;
    } catch {
      return false;
    }
  }
}
