import { hasModifierKey } from '@angular/cdk/keycodes';
import { type ComponentType } from '@angular/cdk/overlay';
import {
  _closeDialogVia,
  type MatDialog,
  type MatDialogConfig,
  type MatDialogRef,
} from '@angular/material/dialog';
import { filter } from 'rxjs';

/**
 * Open a window in which somebody writes or decides something, so that a stray
 * click beside it doesn't throw that away.
 *
 * `disableClose` sees to that, but it also swallows Escape. Escape cancels the
 * window here (it closes with no result, like the Cancel button); MatDialog
 * then returns focus to the element that opened it, styled as keyboard focus.
 *
 * The window is also rendered at once and not a moment later. Until then its
 * fields are on the page but not bound to the form, which drops what somebody
 * types into them.
 */
export function openFormDialog<T, D = unknown, R = unknown>(
  dialog: MatDialog,
  component: ComponentType<T>,
  config: MatDialogConfig<D> = {}
): MatDialogRef<T, R> {
  const dialogRef = dialog.open<T, D, R>(component, {
    ...config,
    disableClose: true,
  });
  dialogRef.componentRef?.changeDetectorRef.detectChanges();
  dialogRef
    .keydownEvents()
    .pipe(filter(event => event.key === 'Escape' && !hasModifierKey(event)))
    .subscribe(event => {
      event.preventDefault();
      _closeDialogVia(dialogRef, 'keyboard');
    });
  return dialogRef;
}
