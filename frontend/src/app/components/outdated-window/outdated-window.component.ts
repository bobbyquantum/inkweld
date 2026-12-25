import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { TranslocoModule } from '@jsverse/transloco';

import { ThemeService } from '../../../themes/theme.service';
import { acceptOlderProtocol } from '../../services/core/protocol-marker';

/**
 * Takes the place of the app in a window whose build is older than one that
 * has already run in this browser (`start-app.ts`). A native modal dialog, so
 * it covers the app's own dialogs and takes all input while the app behind it
 * is taken down.
 */
@Component({
  selector: 'app-outdated-window',
  imports: [MatButtonModule, TranslocoModule],
  templateUrl: './outdated-window.component.html',
  styleUrl: './outdated-window.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OutdatedWindowComponent {
  /**
   * The page was loaded in this state, so a reload may not help: the
   * installation can have been put back to an older version. Offers a way on.
   */
  readonly reloaded = input(false);

  /** The app behind the notice is storing its last edits: no reload yet. */
  readonly saving = input(false);

  private readonly dialog =
    viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    inject(ThemeService).initTheme();
    afterNextRender(() => this.open());
  }

  /** Also called when the browser closes the dialog, as Escape can. */
  protected open(): void {
    this.dialog().nativeElement.showModal();
  }

  protected reload(): void {
    globalThis.location.reload();
  }

  protected useOlderVersion(): void {
    acceptOlderProtocol();
    this.reload();
  }
}
