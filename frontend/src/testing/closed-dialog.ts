import { EMPTY, type Observable, of } from 'rxjs';

/** What `MatDialog.open` returns for a window that was closed with `result`. */
export function closedDialog(result?: unknown): {
  afterClosed: () => Observable<unknown>;
  keydownEvents: () => Observable<KeyboardEvent>;
} {
  return { afterClosed: () => of(result), keydownEvents: () => EMPTY };
}
