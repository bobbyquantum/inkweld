import { CdkTrapFocus, InputModalityDetector } from '@angular/cdk/a11y';
import { Directive, inject, type OnInit } from '@angular/core';

/**
 * For the content of a `mat-menu` that holds controls, such as sliders and
 * colour swatches, instead of menu items.
 *
 * A menu only moves the focus among its items, and Tab, letters and arrow keys
 * are its own. Without items the focus would stay on the button that opened
 * the menu, and Tab would close it. So the first control gets the focus when
 * the menu was opened with the keyboard, Tab goes round the controls, and the
 * menu only gets Escape, which closes it. A click closes it as well, but not one
 * in a field: moving a slider ends with a click.
 */
@Directive({
  selector: '[appMenuPanel]',
  hostDirectives: [CdkTrapFocus],
  host: { '(keydown)': 'keepKey($event)', '(click)': 'keepClick($event)' },
})
export class MenuPanelDirective implements OnInit {
  private readonly trap = inject(CdkTrapFocus);
  private readonly modality = inject(InputModalityDetector);

  ngOnInit(): void {
    if (this.modality.mostRecentModality === 'keyboard') {
      void this.trap.focusTrap.focusInitialElementWhenReady();
    }
  }

  protected keepKey(event: KeyboardEvent): void {
    if (event.key !== 'Escape') event.stopPropagation();
  }

  protected keepClick(event: Event): void {
    if (event.target instanceof HTMLInputElement) event.stopPropagation();
  }
}
