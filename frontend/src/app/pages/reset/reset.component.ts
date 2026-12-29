import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Router, RouterLink } from '@angular/router';
import { forEachSequential } from '@inkweld/async';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { StorageContextService } from '@services/core/storage-context.service';

/**
 * Component for resetting all browser storage and logging the user out.
 * Clears IndexedDB databases, localStorage, sessionStorage, and cookies.
 */
@Component({
  selector: 'app-reset',
  templateUrl: './reset.component.html',
  styleUrls: ['./reset.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    MatCardModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    RouterLink,
    TranslocoModule,
  ],
})
export class ResetComponent {
  private readonly router = inject(Router);
  private readonly storageContext = inject(StorageContextService);
  private readonly transloco = inject(TranslocoService);

  readonly isClearing = signal(false);
  readonly error = signal<string | null>(null);

  /**
   * Clear all browser storage and redirect to setup/login
   */
  async clearAllData(): Promise<void> {
    this.isClearing.set(true);
    this.error.set(null);

    try {
      // 1. Delete all IndexedDB databases
      await this.clearIndexedDB();

      // 2. Clear localStorage
      localStorage.clear();

      // 3. Clear sessionStorage
      sessionStorage.clear();

      // 4. Clear all cookies
      this.clearCookies();

      // 5. Navigate to setup page
      await this.router.navigate(['/setup']);
    } catch (err) {
      console.error('Error clearing data:', err);
      this.error.set(this.transloco.translate('errors.unknown'));
      this.isClearing.set(false);
    }
  }

  /**
   * Delete all IndexedDB databases
   */
  private async clearIndexedDB(): Promise<void> {
    // Or a document that is open would be stored again
    this.storageContext.databaseRemoval$.next({ prefix: '' });

    // Known database names used by Inkweld
    const knownDatabases = ['inkweld-media', 'inkweld-sync'];

    // Try to get all databases (not supported in all browsers)
    if ('databases' in indexedDB) {
      try {
        const databases = await indexedDB.databases();
        // Sequential: one database deletion at a time; a failure falls back to
        // the known databases below.
        await forEachSequential(databases, async db => {
          if (db.name) {
            await this.deleteDatabase(db.name);
          }
        });
        return;
      } catch {
        // Fall through to known databases
      }
    }

    // Fallback: delete known databases
    await forEachSequential(knownDatabases, name => this.deleteDatabase(name));
  }

  /**
   * Delete a single IndexedDB database
   */
  private deleteDatabase(name: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () =>
        reject(new Error(`Failed to delete database: ${name}`));
      request.onblocked = () => {
        // Database is blocked, but we'll resolve anyway
        console.warn(`Database ${name} delete was blocked`);
        resolve();
      };
    });
  }

  /**
   * Clear all cookies for the current domain
   */
  private clearCookies(): void {
    const cookies = document.cookie.split(';');

    for (const cookie of cookies) {
      const eqPos = cookie.indexOf('=');
      const name =
        eqPos > -1 ? cookie.substring(0, eqPos).trim() : cookie.trim();
      if (name) {
        // Try to delete with various path combinations
        document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
        document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;domain=${globalThis.location.hostname}`;
      }
    }
  }
}
