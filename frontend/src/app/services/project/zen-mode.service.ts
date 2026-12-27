import { Injectable, signal } from '@angular/core';
import { type Observable, Subject } from 'rxjs';

/**
 * Lets components inside a project tab (e.g. the document editor's status
 * bar) ask the project shell to toggle zen mode. The shell owns the zen state
 * because it renders the full-screen overlay and decides whether the current
 * tab supports it.
 */
@Injectable({ providedIn: 'root' })
export class ZenModeService {
  private readonly toggleRequests = new Subject<void>();

  /** Emits each time a component asks for zen mode to be toggled. */
  readonly toggleRequested$: Observable<void> =
    this.toggleRequests.asObservable();

  /**
   * Whether the full-screen editor is up, and has taken over from the one in
   * the tab. That one lives on underneath, so everything the app has only
   * once (shortcuts, the @ list, the find bar, the cursor) belongs to the
   * editor in front.
   */
  readonly editorOpen = signal(false);

  requestToggle(): void {
    this.toggleRequests.next();
  }
}
